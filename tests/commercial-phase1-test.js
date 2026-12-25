/* Commercial Phase 1 comprehensive test (LOCAL Postgres only).
   Tests: waiter auth/permissions, suppliers, ingredients, recipes/BOM, COGS/margins, unit-tracked items,
   atomic row-locked deduction, concurrent oversell protection, auto-86 + manual hide respect,
   void before prep (void_return) vs after prep (waste), purchase weighted moving-avg cost,
   stock count variance, ledger reconciliation + CSV, Kitchen & Bar Ready -> Waiter SSE notifications,
   ack/pickup, overdue ready escalation, waiter table payment + receipt, and public /api/menu ETag/304. */
"use strict";
const assert = require("assert");
const { Client } = require("pg");

const B = process.argv[2] || "http://127.0.0.1:3199";
const DB = process.env.LOCAL_DB;
if (!DB || !/127\.0\.0\.1|localhost/.test(DB)) {
  console.error("REFUSING: LOCAL_DB must point to a local test database");
  process.exit(2);
}

let pass = 0, fail = 0;
function ok(cond, msg, detail) {
  if (cond) { pass++; console.log("ok   " + msg); }
  else { fail++; console.log("FAIL " + msg + (detail !== undefined ? " -> " + JSON.stringify(detail) : "")); }
}
const near = (a, b, tol = 0.01) => Math.abs(Number(a) - Number(b)) <= tol;

function client(role) {
  let ck = "", csrf = "";
  const f = async (method, p, body) => {
    const h = { Origin: B };
    if (ck) h.Cookie = ck;
    if (csrf) h["X-CSRF-Token"] = csrf;
    if (body !== undefined) h["Content-Type"] = "application/json";
    const r = await fetch(B + "/api/" + role + p, {
      method,
      headers: h,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const sc = r.headers.get("set-cookie");
    if (sc && (sc.split(";")[0].split("=")[1] || "").length > 5) ck = sc.split(";")[0];
    const t = await r.text();
    let d;
    try { d = JSON.parse(t); } catch { d = t; }
    return { s: r.status, d, h: r.headers };
  };
  f.csrf = c => { csrf = c; };
  f.cookie = () => ck;
  return f;
}

(async () => {
  const db = new Client({ connectionString: DB });
  await db.connect();

  const A = client("admin"), Csh = client("cashier"), Ki = client("kitchen"), Ba = client("bar");
  const W1 = client("waiter"), W2 = client("waiter");

  // 1. Login admin/cashier/kitchen/bar
  ok((await A("POST", "/login", { pin: "111111" })).s === 200, "admin login");
  A.csrf((await A("GET", "/state")).d.csrf);
  ok((await Csh("POST", "/login", { name: "Test", pin: "4444" })).s === 200, "cashier login");
  Csh.csrf((await Csh("GET", "/state")).d.csrf);
  ok((await Ki("POST", "/login", { pin: "2222" })).s === 200, "kitchen login");
  Ki.csrf((await Ki("GET", "/state")).d.csrf);
  ok((await Ba("POST", "/login", { pin: "3333" })).s === 200, "bar login");
  Ba.csrf((await Ba("GET", "/state")).d.csrf);

  // 2. Public /api/menu ETag + 304 + Cache-Control
  const m1 = await fetch(B + "/api/menu");
  const etag = m1.headers.get("etag");
  const cc = m1.headers.get("cache-control") || "";
  ok(m1.status === 200 && !!etag && /s-maxage=30/.test(cc), "public /api/menu returns ETag & edge Cache-Control", { etag, cc });
  const m2 = await fetch(B + "/api/menu", { headers: { "If-None-Match": etag } });
  ok(m2.status === 304, "public /api/menu returns 304 on matching ETag", m2.status);
  const pubMenu = await m1.json();
  ok(pubMenu.items.every(i => !("unit_cogs" in i) && !("gross_margin_pct" in i)), "public /api/menu never leaks COGS/margins");

  // 3. Admin creates waiters with PIN, zone, can_take_payment
  const w1Res = await A("POST", "/waiters", { name: "Abebe", zone: "Terrace", can_take_payment: true, pin: "5555" });
  const w2Res = await A("POST", "/waiters", { name: "Tigist", zone: "Indoor", can_take_payment: false, pin: "6666" });
  ok(w1Res.s === 201 && w1Res.d.waiter.has_pin === true && !("pin_hash" in w1Res.d.waiter), "admin creates waiter with PIN (pin_hash never leaked)", w1Res.d);
  ok(w2Res.s === 201 && w2Res.d.waiter.can_take_payment === false, "admin creates waiter with can_take_payment=false");
  const w1Id = w1Res.d.id, w2Id = w2Res.d.id;

  const wList = (await A("GET", "/waiters")).d.waiters;
  ok(wList.every(w => !("pin_hash" in w)), "GET /api/admin/waiters omits pin_hash");

  // 4. Waiter login & auth guards
  const wNames = (await fetch(B + "/api/waiter/names").then(r => r.json())).names;
  ok(wNames.includes("Abebe") && wNames.includes("Tigist"), "GET /api/waiter/names lists PIN-enabled waiters");
  ok((await W1("GET", "/me")).s === 401, "waiter /me requires auth");
  ok((await W1("POST", "/login", { waiter_id: w1Id, pin: "9999" })).s === 401, "wrong waiter PIN rejected");
  ok((await W1("POST", "/login", { waiter_id: w1Id, pin: "5555" })).s === 200, "waiter1 login by waiter_id");
  const w1Me = (await W1("GET", "/me")).d;
  W1.csrf(w1Me.csrf);
  ok(w1Me.name === "Abebe" && w1Me.zone === "Terrace" && w1Me.can_take_payment === true, "waiter1 /me profile exact");
  ok((await W2("POST", "/login", { name: "Tigist", pin: "6666" })).s === 200, "waiter2 login by name");
  W2.csrf((await W2("GET", "/me")).d.csrf);

  // 5. Suppliers & Ingredients CRUD
  const supRes = await A("POST", "/inventory/suppliers", { name: "Addis Roasters", phone: "0911000001", notes: "Daily beans" });
  ok(supRes.s === 201, "supplier created");
  const supId = supRes.d.id;

  const ingCoffee = await A("POST", "/inventory/ingredients", {
    name: "Coffee Beans Test", category: "Coffee", base_unit: "g", purchase_unit: "kg",
    purchase_to_base: 1000, current_stock: 100, min_stock: 50, avg_unit_cost: 0.5, supplier_id: supId,
  });
  const ingMilk = await A("POST", "/inventory/ingredients", {
    name: "Fresh Milk Test", category: "Dairy", base_unit: "ml", purchase_unit: "L",
    purchase_to_base: 1000, current_stock: 1000, min_stock: 200, avg_unit_cost: 0.1, supplier_id: supId,
  });
  const ingWater = await A("POST", "/inventory/ingredients", {
    name: "Bottled Water 500ml Test", category: "Beverages", base_unit: "pcs", purchase_unit: "pack",
    purchase_to_base: 12, current_stock: 2, min_stock: 5, avg_unit_cost: 20, supplier_id: supId, is_sellable_unit: true,
  });
  ok(ingCoffee.s === 201 && ingMilk.s === 201 && ingWater.s === 201, "ingredients created (g, ml, pcs)");
  const coffeeId = ingCoffee.d.id, milkId = ingMilk.d.id, waterId = ingWater.d.id;

  // 6. Purchase receiving & weighted moving-average cost
  // Coffee starts: 100 g @ 0.50 ETB/g (value = 50). Buy 0.2 kg (= 200 g) for 200 ETB (1.00 ETB/g).
  // Expected: stock = 300 g, avg_unit_cost = (50 + 200) / 300 = 0.833333 ETB/g
  const purRes = await A("POST", "/inventory/purchases", {
    supplier_id: supId, invoice_ref: "INV-T1",
    lines: [{ ingredient_id: coffeeId, purchase_qty: 0.2, line_total: 200 }],
  });
  ok(purRes.s === 201, "purchase received");
  const coffeeAfter = (await A("GET", "/inventory/ingredients")).d.ingredients.find(i => i.id === coffeeId);
  ok(near(coffeeAfter.current_stock, 300) && near(coffeeAfter.avg_unit_cost, 250 / 300, 0.001), "weighted moving-avg cost exact", { stock: coffeeAfter.current_stock, avg: coffeeAfter.avg_unit_cost });

  // 7. Create test dishes: one recipe-tracked kitchen dish, one recipe-tracked bar drink, one unit-tracked water
  const secs = (await A("GET", "/sections")).d.sections;
  const foodSec = secs.find(s => !/drink|coffee|tea|juice/i.test(s.name_en)) || secs[0];
  const drinkSec = secs.find(s => /drink|coffee|tea|juice/i.test(s.name_en)) || secs[0];

  const dFood = await A("POST", "/items", { section_id: foodSec.id, name_en: "Test Signature Latte Cake", price: 200, station: "kitchen" });
  const dBar = await A("POST", "/items", { section_id: drinkSec.id, name_en: "Test Signature Macchiato", price: 100, station: "bar" });
  const dUnit = await A("POST", "/items", { section_id: drinkSec.id, name_en: "Test Bottled Water", price: 50, station: "bar" });
  const foodId = dFood.d.id, barId = dBar.d.id, unitId = dUnit.d.id;

  // Set recipes & track modes
  // Bar drink: 20g coffee (10% waste => 22g) + 150ml milk (0% waste => 150ml)
  // Coffee 300g / 22g = 13 portions; Milk 1000ml / 150ml = 6 portions => available = 6!
  // COGS = 22 * (250/300) + 150 * 0.1 = 18.3333 + 15 = 33.33 ETB; margin = 66.67%
  const recBar = await A("PUT", `/inventory/dishes/${barId}/recipe`, {
    track_mode: "recipe", auto_86: true, low_stock_threshold: 3,
    recipe: [
      { ingredient_id: coffeeId, qty_per_serving: 20, waste_factor: 0.1 },
      { ingredient_id: milkId, qty_per_serving: 150, waste_factor: 0 },
    ],
  });
  ok(recBar.s === 200 && recBar.d.available_portions === 6, "recipe available_portions = min across ingredients (6)", recBar.d);
  ok(near(recBar.d.unit_cogs, 33.33, 0.05) && near(recBar.d.gross_margin_pct, 66.67, 0.1), "recipe COGS & gross margin exact", { cogs: recBar.d.unit_cogs, margin: recBar.d.gross_margin_pct });

  // Kitchen dish: 50g coffee (0% waste) => 6 portions available
  const recFood = await A("PUT", `/inventory/dishes/${foodId}/recipe`, {
    track_mode: "recipe", auto_86: true, low_stock_threshold: 2,
    recipe: [{ ingredient_id: coffeeId, qty_per_serving: 50, waste_factor: 0 }],
  });
  ok(recFood.s === 200 && recFood.d.available_portions === 6, "kitchen dish recipe configured");

  // Unit-tracked water: 2 pcs in stock
  const recUnit = await A("PUT", `/inventory/dishes/${unitId}/recipe`, {
    track_mode: "unit", stock_ingredient_id: waterId, auto_86: true, low_stock_threshold: 3,
  });
  ok(recUnit.s === 200 && recUnit.d.available_portions === 2 && recUnit.d.low_stock === true && near(recUnit.d.unit_cogs, 20), "unit-tracked item portions, low_stock & COGS exact", recUnit.d);

  // 8. Start waiter SSE stream to capture real-time Ready notifications
  const sseCtl = new AbortController();
  const sseReadyEvents = [];
  const ssePromise = (async () => {
    try {
      const r = await fetch(B + "/api/stream?role=waiter", { headers: { Cookie: W1.cookie() }, signal: sseCtl.signal });
      const rd = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      while (true) {
        const { done, value } = await rd.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n\n")) !== -1) {
          const chunk = buf.slice(0, idx); buf = buf.slice(idx + 2);
          if (chunk.includes("event: ready")) {
            const m = /data: (.*)/.exec(chunk);
            if (m) sseReadyEvents.push(JSON.parse(m[1]));
          }
        }
      }
    } catch {}
  })();
  await new Promise(r => setTimeout(r, 300));

  // 9. Waiter opens table T-W1, adds kitchen dish + bar drink + unit water, sends to Kitchen & Bar
  const o1 = (await W1("POST", "/orders", { table: "W1" })).d.id;
  ok(!!o1, "waiter opens table W1");
  ok((await W1("POST", `/orders/${o1}/lines`, { item_id: foodId, qty: 1 })).s === 200, "waiter adds recipe kitchen dish");
  ok((await W1("POST", `/orders/${o1}/lines`, { item_id: barId, qty: 1 })).s === 200, "waiter adds recipe bar drink");
  ok((await W1("POST", `/orders/${o1}/lines`, { item_id: unitId, qty: 1 })).s === 200, "waiter adds unit water");

  const sendRes = await W1("POST", `/orders/${o1}/send`, { key: "waitersend00001" });
  ok(sendRes.s === 200 && !!sendRes.d.sent.stations.kitchen && !!sendRes.d.sent.stations.bar, "send splits into kitchen & bar tickets", sendRes.d.sent);
  const kTicketId = sendRes.d.sent.stations.kitchen.ticket_id;
  const bTicketId = sendRes.d.sent.stations.bar.ticket_id;

  // Verify stock deducted atomically:
  // Coffee: 300 - 50 (cake) - 22 (macchiato w/ 10% waste) = 228g
  // Milk: 1000 - 150 = 850ml
  // Water: 2 - 1 = 1 pcs
  const ingsAfterSend = (await A("GET", "/inventory/ingredients")).d.ingredients;
  const cof1 = ingsAfterSend.find(i => i.id === coffeeId).current_stock;
  const mlk1 = ingsAfterSend.find(i => i.id === milkId).current_stock;
  const wat1 = ingsAfterSend.find(i => i.id === waterId).current_stock;
  ok(near(cof1, 228) && near(mlk1, 850) && near(wat1, 1), "atomic deduction exact on send (incl. waste factor)", { cof1, mlk1, wat1 });

  // Verify tickets carry waiter_id & waiter_name
  const kSnap = (await Ki("GET", "/tickets")).d.tickets.find(t => t.id === kTicketId);
  const bSnap = (await Ba("GET", "/tickets")).d.tickets.find(t => t.id === bTicketId);
  ok(kSnap.waiter_id === w1Id && kSnap.waiter_name === "Abebe", "kitchen ticket linked to waiter");
  ok(bSnap.waiter_id === w1Id && bSnap.waiter_name === "Abebe", "bar ticket linked to waiter");

  // 10. Kitchen & Bar both transition new -> preparing -> ready -> notify waiter in real time!
  ok((await Ki("POST", `/tickets/${kTicketId}/status`, { status: "preparing" })).s === 200, "kitchen preparing");
  const kReady = await Ki("POST", `/tickets/${kTicketId}/status`, { status: "ready" });
  ok(kReady.s === 200 && kReady.d.notified === true, "kitchen marks ready & notifies waiter");

  ok((await Ba("POST", `/tickets/${bTicketId}/status`, { status: "preparing" })).s === 200, "bar preparing");
  const bReady = await Ba("POST", `/tickets/${bTicketId}/status`, { status: "ready" });
  ok(bReady.s === 200 && bReady.d.notified === true, "bar marks ready & notifies waiter");

  await new Promise(r => setTimeout(r, 400));
  sseCtl.abort();
  await ssePromise;
  ok(sseReadyEvents.some(e => e.ticket_id === kTicketId && e.station === "kitchen" && e.waiter_id === w1Id), "waiter SSE received kitchen ready event", sseReadyEvents);
  ok(sseReadyEvents.some(e => e.ticket_id === bTicketId && e.station === "bar" && e.waiter_id === w1Id), "waiter SSE received bar ready event", sseReadyEvents);

  // 11. Waiter ack & pickup + overdue escalation check
  // Backdate bar ticket ready_at by 5 minutes to test overdue (>3 min) visibility
  await db.query("UPDATE kitchen_tickets SET ready_at = now() - interval '5 minutes' WHERE id=$1", [bTicketId]);
  const overdueCash = (await Csh("GET", "/state")).d.overdue_ready;
  const overdueAdmin = (await A("GET", "/overdue-ready")).d.tickets;
  ok(overdueCash.some(t => t.id === bTicketId) && overdueAdmin.some(t => t.id === bTicketId), "overdue unack ready ticket (>3m) visible to cashier & admin");

  ok((await W1("POST", `/tickets/${bTicketId}/ack`, {})).s === 200, "waiter acks bar ready ticket");
  ok((await W1("POST", `/tickets/${bTicketId}/pickup`, {})).s === 200, "waiter picks up bar ticket (marks served)");
  const bAfterPickup = (await db.query("SELECT status, waiter_ack_at, picked_up_at, served_at FROM kitchen_tickets WHERE id=$1", [bTicketId])).rows[0];
  ok(bAfterPickup.status === "served" && !!bAfterPickup.waiter_ack_at && !!bAfterPickup.picked_up_at && !!bAfterPickup.served_at, "pickup sets served, ack & picked_up timestamps");

  const overdueAfterAck = (await A("GET", "/overdue-ready")).d.tickets;
  ok(!overdueAfterAck.some(t => t.id === bTicketId), "acknowledged ticket removed from overdue list");

  // 12. Waiter payment permission check (W2 blocked 403, W1 succeeds with cash change + receipt)
  ok((await W2("POST", `/orders/${o1}/pay`, { method: "cash", tendered: 500 })).s === 403, "waiter without can_take_payment blocked (403)");
  const payRes = await W1("POST", `/orders/${o1}/pay`, { method: "cash", tendered: 500 });
  ok(payRes.s === 200 && payRes.d.order.status === "paid" && payRes.d.order.collected_by_role === "waiter" && payRes.d.order.change_given === 150 && /TOTAL: 350/.test(payRes.d.receipt_text), "waiter table payment + receipt generated", { status: payRes.s, change: payRes.d?.order?.change_given });
  const rcpRes = await W1("GET", `/orders/${o1}/receipt`);
  ok(rcpRes.s === 200 && /Abebe/.test(rcpRes.d.receipt_text), "waiter printable receipt fetch ok");

  // 13. Concurrent oversell protection + Auto-86 + Manual hide respect
  // Water has 1 pc left. Open TWO tables W2 & W3, add 1 water to each, send simultaneously!
  const o2 = (await W1("POST", "/orders", { table: "W2" })).d.id;
  const o3 = (await W1("POST", "/orders", { table: "W3" })).d.id;
  await W1("POST", `/orders/${o2}/lines`, { item_id: unitId, qty: 1 });
  await W1("POST", `/orders/${o3}/lines`, { item_id: unitId, qty: 1 });
  const [s2, s3] = await Promise.all([
    W1("POST", `/orders/${o2}/send`, { key: "racewater000001" }),
    W1("POST", `/orders/${o3}/send`, { key: "racewater000002" }),
  ]);
  const statuses = [s2.s, s3.s].sort();
  ok(statuses[0] === 200 && statuses[1] === 409, "concurrent send on last 1 pc: 1 succeeds (200), 1 rejected (409)", statuses);
  const loser = s2.s === 409 ? s2.d : s3.d;
  ok(loser.code === "insufficient_stock" && Array.isArray(loser.shortages) && loser.shortages.length === 1, "409 includes structured shortages", loser);

  const watZero = (await A("GET", "/inventory/ingredients")).d.ingredients.find(i => i.id === waterId).current_stock;
  ok(watZero === 0, "water stock never goes negative (exact 0)");

  // Check auto-86 on public /api/menu
  const pubAfter86 = await fetch(B + "/api/menu").then(r => r.json());
  const pubWater = pubAfter86.items.find(i => i.id === unitId);
  ok(pubWater && pubWater.available === false && pubWater.auto_86d === true, "auto-86 sets public menu available=false at 0 stock", pubWater);

  // Restock via purchase -> automatically becomes available again
  await A("POST", "/inventory/purchases", { supplier_id: supId, invoice_ref: "INV-W2", lines: [{ ingredient_id: waterId, purchase_qty: 1, line_total: 240 }] });
  const pubRestocked = await fetch(B + "/api/menu").then(r => r.json());
  const pubWaterRestocked = pubRestocked.items.find(i => i.id === unitId);
  ok(pubWaterRestocked && pubWaterRestocked.available === true && pubWaterRestocked.available_portions === 12, "restock automatically clears auto-86", pubWaterRestocked);

  // Manual hide MUST NOT be overridden by restock
  await A("PUT", `/items/${unitId}`, { available: false });
  await A("POST", "/inventory/purchases", { supplier_id: supId, invoice_ref: "INV-W3", lines: [{ ingredient_id: waterId, purchase_qty: 1, line_total: 240 }] });
  const pubManualHide = await fetch(B + "/api/menu").then(r => r.json());
  ok(pubManualHide.items.find(i => i.id === unitId).available === false, "restock NEVER overrides manual available=false");

  // 14. Void handling: unsent (none) vs sent+new (void_return) vs sent+preparing (waste)
  const stockBeforeVoid = (await A("GET", "/inventory/ingredients")).d.ingredients.find(i => i.id === waterId).current_stock;
  const o4 = (await W1("POST", "/orders", { table: "W4" })).d.id;
  const addUnsent = await W1("POST", `/orders/${o4}/lines`, { item_id: foodId, qty: 1 });
  const unsentLineId = addUnsent.d.lines[0].id;
  const cofBefore = (await A("GET", "/inventory/ingredients")).d.ingredients.find(i => i.id === coffeeId).current_stock;
  await W1("POST", `/orders/${o4}/line`, { line_id: unsentLineId, void: true, reason: "Changed mind" });
  const cofAfterUnsentVoid = (await A("GET", "/inventory/ingredients")).d.ingredients.find(i => i.id === coffeeId).current_stock;
  ok(near(cofBefore, cofAfterUnsentVoid), "unsent line void produces zero stock change");

  // Sent line void when ticket is 'new' -> void_return restores coffee (50g)
  const addNewSent = await W1("POST", `/orders/${o4}/lines`, { item_id: foodId, qty: 1 });
  const sentNewLineId = addNewSent.d.lines.find(l => !l.voided).id;
  const sNew = await W1("POST", `/orders/${o4}/send`, { key: "voidnewkey00001" });
  const tNewId = sNew.d.sent.stations.kitchen.ticket_id;
  const cofAfterDeduct = (await A("GET", "/inventory/ingredients")).d.ingredients.find(i => i.id === coffeeId).current_stock;
  ok(near(cofAfterDeduct, cofBefore - 50), "coffee deducted 50g for void-before-prep test");
  const voidNewRes = await W1("POST", `/orders/${o4}/line`, { line_id: sentNewLineId, void: true, reason: "Customer left" });
  const cofAfterReturn = (await A("GET", "/inventory/ingredients")).d.ingredients.find(i => i.id === coffeeId).current_stock;
  ok(near(cofAfterReturn, cofBefore) && voidNewRes.d.inventory.returned.length === 1, "void while ticket is 'new' restores stock (void_return)", { cofAfterReturn, cofBefore });

  // Sent line void when ticket is 'preparing' -> waste (stock NOT restored)
  const o5 = (await W1("POST", "/orders", { table: "W5" })).d.id;
  const addPrepSent = await W1("POST", `/orders/${o5}/lines`, { item_id: foodId, qty: 1 });
  const sentPrepLineId = addPrepSent.d.lines[0].id;
  const sPrep = await W1("POST", `/orders/${o5}/send`, { key: "voidprepkey0001" });
  const tPrepId = sPrep.d.sent.stations.kitchen.ticket_id;
  await Ki("POST", `/tickets/${tPrepId}/status`, { status: "preparing" });
  const cofPrepDeduct = (await A("GET", "/inventory/ingredients")).d.ingredients.find(i => i.id === coffeeId).current_stock;
  const voidPrepBlocked = await W1("POST", `/orders/${o5}/line`, { line_id: sentPrepLineId, void: true, reason: "Burnt" });
  ok(voidPrepBlocked.s === 403, "void while 'preparing' blocked without Manager PIN");
  const voidPrepRes = await W1("POST", `/orders/${o5}/line`, { line_id: sentPrepLineId, void: true, reason: "Burnt", manager_pin: "111111", stock_disposition: "waste" });
  const cofPrepAfterVoid = (await A("GET", "/inventory/ingredients")).d.ingredients.find(i => i.id === coffeeId).current_stock;
  ok(near(cofPrepAfterVoid, cofPrepDeduct) && voidPrepRes.d.inventory.wasted.length === 1, "void while 'preparing' logs waste & does NOT restore stock", { cofPrepDeduct, cofPrepAfterVoid });

  // 15. Manual waste adjustment, stock count variance, ledger reconciliation & CSV export
  ok((await A("POST", "/inventory/adjust", { ingredient_id: milkId, type: "spoilage", qty_delta: -50, reason: "Expired carton" })).s === 200, "spoilage adjustment recorded");
  const scRes = await A("POST", "/inventory/stock-counts", { ingredient_id: milkId, counted_stock: 790, reason: "Evening count" });
  // Milk: 1000 - 150 (bar drink) - 50 (spoilage) = 800 expected -> counted 790 -> variance -10
  ok(scRes.s === 201 && near(scRes.d.count.expected_stock, 800) && near(scRes.d.count.variance, -10), "stock count variance exact (-10 ml)", scRes.d.count);

  // Reconcile append-only ledger sum === current_stock for ALL 3 test ingredients
  for (const [label, iid] of [["coffee", coffeeId], ["milk", milkId], ["water", waterId]]) {
    const ledger = (await A("GET", `/inventory/ledger?ingredient_id=${iid}&limit=2000`)).d.movements;
    const sumDelta = ledger.reduce((a, m) => a + Number(m.qty_delta), 0);
    const curStk = (await A("GET", "/inventory/ingredients")).d.ingredients.find(i => i.id === iid).current_stock;
    ok(near(sumDelta, curStk, 0.01), `ledger sum reconciles exactly with current_stock (${label})`, { sumDelta, curStk });
  }

  const csvRes = await A("GET", "/inventory/ledger.csv");
  ok(csvRes.s === 200 && csvRes.d.includes("order_deduction") && csvRes.d.includes("void_return") && csvRes.d.includes("stock_count"), "ledger CSV export contains all movement types");

  const cogsRep = await A("GET", "/inventory/reports/cogs");
  ok(cogsRep.s === 200 && cogsRep.d.total_stock_value > 0 && cogsRep.d.avg_gross_margin_pct > 0, "COGS & stock valuation report ok", { value: cogsRep.d.total_stock_value, avgMargin: cogsRep.d.avg_gross_margin_pct });

  await db.end();
  console.log(`\nCOMMERCIAL PHASE 1: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("TEST ERROR:", e); process.exit(1); });
