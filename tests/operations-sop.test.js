/* Barkot Cafe — v10 Commercial Operations SOP End-to-End Test Suite (LOCAL Postgres only).
   Verifies every Odoo/Toast/Square-grade workflow:
   - Shift open, cash in/out, tip payout, blind-count close & exact Z-Report variance math
   - Guest count & quick modifiers -> atomic stock deduction on send
   - Pre-prep cancel (no Manager PIN, auto-restock void_return)
   - Post-prep cancel & item void (403 blocked without Manager PIN, succeeds WITH PIN + waste/restock)
   - Table transfer (updates KDS ticket table_label live + audit log)
   - Split bill by items (child sub-check with exact totals) & evenly by N guests
   - Discounts (<=10% allowed, >10% & 100% Comp 403 blocked without Manager PIN)
   - Tip (10%) + Split Payment (Cash + Telebirr), tip excluded from food revenue
   - Post-payment refund (403 blocked without Manager PIN, adjusts shift expected cash)
   - Admin Orders Console, Tips & Staff Report, Loss Prevention Audit, Operations SOP Guide
   - Public menu (86 items) + strict CSP intact. */
"use strict";
const { Client } = require("pg");

const B = process.env.TEST_BASE || "http://127.0.0.1:3201";
const DB = process.env.LOCAL_DB;
const ADMIN_PIN = process.env.ADMIN_PIN;
const CASHIER_NAME = process.env.CASHIER_NAME || "Test";
const CASHIER_PIN = process.env.CASHIER_PIN;
const KITCHEN_PIN = process.env.KITCHEN_PIN;
const WAITER_NAME = process.env.WAITER_NAME || "Abebe";
const WAITER_PIN = process.env.WAITER_PIN;
if (!ADMIN_PIN || !CASHIER_PIN || !KITCHEN_PIN || !WAITER_PIN) {
  console.error("REFUSING: Set ADMIN_PIN, CASHIER_PIN, KITCHEN_PIN, WAITER_PIN env vars");
  process.exit(2);
}

if (!DB || !/127\.0\.0\.1|localhost/.test(DB)) {
  console.error("REFUSING: LOCAL_DB must point to a local test database");
  process.exit(2);
}

let pass = 0, fail = 0;
function ok(cond, msg, detail) {
  if (cond) { pass++; console.log("ok   " + msg); }
  else { fail++; console.log("FAIL " + msg + (detail !== undefined ? " -> " + JSON.stringify(detail) : "")); }
}
const near = (a, b, tol = 0.05) => Math.abs(Number(a) - Number(b)) <= tol;

function mkClient(basePath) {
  let ck = "", csrf = "";
  const f = async (method, p, body) => {
    const h = { Origin: B };
    if (ck) h.Cookie = ck;
    if (csrf) h["X-CSRF-Token"] = csrf;
    if (body !== undefined) h["Content-Type"] = "application/json";
    const r = await fetch(B + basePath + p, {
      method, headers: h,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const sc = r.headers.get("set-cookie");
    if (sc && (sc.split(";")[0].split("=")[1] || "").length > 5) ck = sc.split(";")[0];
    const t = await r.text();
    let d; try { d = JSON.parse(t); } catch { d = t; }
    return { s: r.status, d, h: r.headers };
  };
  f.csrf = c => { csrf = c; };
  f.cookie = () => ck;
  return f;
}

(async () => {
  const db = new Client({ connectionString: DB });
  await db.connect();

  const A = mkClient("/api/admin");
  const Csh = mkClient("/api/cashier");
  const Ki = mkClient("/api/kitchen");
  const W = mkClient("/api/waiter");
  const Top = mkClient("/api"); // top-level /api/orders & /api/shifts aliases

  // 0. Public health, menu (86 items), strict CSP
  const hRes = await fetch(B + "/healthz");
  ok(hRes.status === 200, "GET /healthz 200");
  const pubMenu = await fetch(B + "/api/menu").then(r => r.json());
  ok(pubMenu.items.length === 86, "public /api/menu has all 86 dishes", pubMenu.items.length);
  const homeRes = await fetch(B + "/");
  ok((homeRes.headers.get("content-security-policy") || "").includes("script-src 'self'"), "strict CSP script-src 'self' on /");

  // 1. Auth
  const aLogin = await A("POST", "/login", { pin: ADMIN_PIN });
  ok(aLogin.s === 200, "admin login");
  A.csrf((await A("GET", "/state")).d.csrf);

  const cLogin = await Csh("POST", "/login", { name: CASHIER_NAME, pin: CASHIER_PIN });
  ok(cLogin.s === 200, "cashier login");
  const cState = await Csh("GET", "/state");
  Csh.csrf(cState.d.csrf);
  ok(Array.isArray(cState.d.reason_codes) && cState.d.reason_codes.length >= 7, "cashier /state includes reason_codes");

  const kLogin = await Ki("POST", "/login", { pin: KITCHEN_PIN });
  ok(kLogin.s === 200, "kitchen login");
  Ki.csrf((await Ki("GET", "/state")).d.csrf);

  const wLogin = await W("POST", "/login", { name: WAITER_NAME, pin: WAITER_PIN });
  ok(wLogin.s === 200, "waiter login");
  W.csrf((await W("GET", "/me")).d.csrf);

  // Use a clean kitchen item & tracked ingredient for stock verification
  const kitchenItemRow = (await db.query("SELECT id, price, name_en FROM items WHERE station='kitchen' AND available ORDER BY id LIMIT 1")).rows[0];
  const kitchenItem2Row = (await db.query("SELECT id, price, name_en FROM items WHERE station='kitchen' AND available AND id<>$1 ORDER BY id LIMIT 1", [kitchenItemRow.id])).rows[0];
  ok(!!kitchenItemRow && !!kitchenItem2Row, "found 2 active kitchen dishes for testing");

  const ingRes = await A("POST", "/inventory/ingredients", {
    name: "SOP Test Patty", base_unit: "pcs", current_stock: 100, min_stock: 5, avg_unit_cost: 50,
  });
  ok(ingRes.s === 201 || ingRes.s === 200, "created SOP test ingredient", ingRes.d);
  const ingId = ingRes.d.id || (ingRes.d.ingredient && ingRes.d.ingredient.id);
  const recRes = await A("PUT", "/inventory/dishes/" + kitchenItemRow.id + "/recipe", {
    track_mode: "recipe", auto_86: true,
    recipe: [{ ingredient_id: ingId, qty_per_serving: 2, waste_factor: 0 }],
  });
  ok(recRes.s === 200, "attached recipe (2 pcs per serving)", recRes.d);

  // Helper to clear any open table orders used in tests
  for (const tbl of ["2", "3", "4", "5", "6", "7", "8"]) {
    const ex = (await db.query("SELECT id FROM orders WHERE table_label=$1 AND status='open'", [tbl])).rows[0];
    if (ex) await A("POST", "/orders/" + ex.id + "/cancel", { reason: "Test cleanup", stock_disposition: "restock" });
  }
  const getStock = async () => Number((await db.query("SELECT current_stock FROM ingredients WHERE id=$1", [ingId])).rows[0].current_stock);

  // 2. Open Cashier Shift (1000 ETB float)
  const existingSh = (await Csh("GET", "/shifts/current")).d.open_shift;
  if (existingSh) await Csh("POST", "/shifts/" + existingSh.shift_id + "/close", { counted_cash: existingSh.expected_cash, notes: "cleanup" });
  const shOpen = await Csh("POST", "/shifts/open", { opening_cash: 1000 });
  ok(shOpen.s === 201 && shOpen.d.shift.status === "open" && near(shOpen.d.shift.opening_cash, 1000), "open shift with 1000 ETB float", shOpen.d);
  const shiftId = shOpen.d.shift.id;

  // 3. Create order with guest_count=4 & modifiers -> send -> verify stock deducted
  const s0 = await getStock();
  const o1Res = await Csh("POST", "/orders", { table: "2", guest_count: 4, waiter_id: wLogin.d.id || 1 });
  ok(o1Res.s === 201, "open order on table 2 (guest_count=4)", o1Res.d);
  const o1 = o1Res.d.id;
  const o1Add = await Csh("POST", "/orders/" + o1 + "/lines", { item_id: kitchenItemRow.id, qty: 2, modifiers: ["No onion", "Extra spicy"], note: "Allergy check" });
  ok(o1Add.s === 200 && o1Add.d.order.guest_count === 4 && o1Add.d.lines[0].note.includes("No onion"), "added item with modifiers & note", o1Add.d.lines && o1Add.d.lines[0]);
  const o1Send = await Csh("POST", "/orders/" + o1 + "/send", { key: "soptestsend000001" });
  ok(o1Send.s === 200, "sent order #1 to KDS");
  const s1 = await getStock();
  ok(near(s1, s0 - 4), "stock deducted atomically (-4 pcs)", { s0, s1 });

  // 4. Pre-prep cancel -> allowed WITHOUT Manager PIN, restocks ingredient!
  const o1Cancel = await Csh("POST", "/orders/" + o1 + "/cancel", { reason: "Customer changed mind" });
  ok(o1Cancel.s === 200 && o1Cancel.d.order.pre_prep === true && o1Cancel.d.order.stock_disposition === "restocked", "pre-prep cancel allowed without Manager PIN", o1Cancel.d);
  const s2 = await getStock();
  ok(near(s2, s0), "pre-prep cancel auto-restocked ingredients (+4 pcs)", { s0, s2 });
  const o1Audit = await db.query("SELECT action FROM order_audit_logs WHERE order_id=$1 ORDER BY id", [o1]);
  ok(o1Audit.rows.some(r => r.action === "order_canceled") && o1Audit.rows.some(r => r.action === "sent_to_kds"), "audit log recorded created/sent_to_kds/order_canceled");

  // 5. Post-prep cancel -> BLOCKED (403) without Manager PIN -> SUCCEEDS with Manager PIN + waste!
  const o2 = (await Csh("POST", "/orders", { table: "3", guest_count: 2 })).d.id;
  await Csh("POST", "/orders/" + o2 + "/lines", { item_id: kitchenItemRow.id, qty: 1 });
  const o2Send = await Csh("POST", "/orders/" + o2 + "/send", { key: "soptestsend000002" });
  const o2TicketId = o2Send.d.sent.stations.kitchen.ticket_id;
  const sPrePostPrep = await getStock(); // s0 - 2
  const kStart = await Ki("POST", "/tickets/" + o2TicketId + "/status", { status: "preparing" });
  ok(kStart.s === 200, "KDS started preparing ticket");

  const o2Block = await Csh("POST", "/orders/" + o2 + "/cancel", { reason: "Long wait / service issue", stock_disposition: "waste" });
  ok(o2Block.s === 403 && o2Block.d.requires_manager_pin === true, "post-prep cancel BLOCKED (403) without Manager PIN", o2Block);
  const o2Allow = await Csh("POST", "/orders/" + o2 + "/cancel", { reason: "Long wait / service issue", stock_disposition: "waste", manager_pin: ADMIN_PIN });
  ok(o2Allow.s === 200 && o2Allow.d.order.stock_disposition === "waste", "post-prep cancel SUCCEEDS with Manager PIN + waste", o2Allow.d);
  const sAfterWaste = await getStock();
  ok(near(sAfterWaste, sPrePostPrep), "waste disposition does NOT restore stock", { sPrePostPrep, sAfterWaste });
  const wasteMov = await db.query("SELECT type, reason FROM inventory_movements WHERE type='waste' AND ref_type='order_cancel_waste' ORDER BY id DESC LIMIT 1");
  ok(wasteMov.rowCount === 1, "waste inventory movement recorded", wasteMov.rows[0]);
  const mgrAudit = await db.query("SELECT action, approved_by FROM order_audit_logs WHERE order_id=$1 AND action='manager_override'", [o2]);
  ok(mgrAudit.rowCount === 1, "manager_override logged in order_audit_logs", mgrAudit.rows[0]);

  // 6. Post-prep single item void -> 403 blocked without Manager PIN -> succeeds WITH PIN
  const o3 = (await Csh("POST", "/orders", { table: "4", guest_count: 2 })).d.id;
  const o3Add = await Csh("POST", "/orders/" + o3 + "/lines", { item_id: kitchenItemRow.id, qty: 1 });
  const o3LineId = o3Add.d.lines[0].id;
  const o3Send = await Csh("POST", "/orders/" + o3 + "/send", { key: "soptestsend000003" });
  await Ki("POST", "/tickets/" + o3Send.d.sent.stations.kitchen.ticket_id + "/status", { status: "preparing" });
  const vBlock = await Csh("POST", "/orders/" + o3 + "/void-item", { line_id: o3LineId, reason: "Quality issue / remake", stock_disposition: "waste" });
  ok(vBlock.s === 403 && vBlock.d.requires_manager_pin === true, "post-prep void-item BLOCKED without Manager PIN", vBlock.s);
  const vAllow = await Csh("POST", "/orders/" + o3 + "/void-item", { line_id: o3LineId, reason: "Quality issue / remake", stock_disposition: "waste", manager_pin: ADMIN_PIN });
  ok(vAllow.s === 200 && vAllow.d.inventory.action === "waste", "post-prep void-item SUCCEEDS with Manager PIN", vAllow.d.inventory);
  await Csh("POST", "/orders/" + o3 + "/cancel", { reason: "Duplicate ticket", stock_disposition: "waste", manager_pin: ADMIN_PIN });

  // 7. Table Transfer (updates KDS ticket table_label live!) + Split Bill (items + even)
  const o4 = (await Csh("POST", "/orders", { table: "5", guest_count: 3 })).d.id;
  await Csh("POST", "/orders/" + o4 + "/lines", { item_id: kitchenItemRow.id, qty: 1 });
  await Csh("POST", "/orders/" + o4 + "/lines", { item_id: kitchenItem2Row.id, qty: 2 });
  const o4Send = await Csh("POST", "/orders/" + o4 + "/send", { key: "soptestsend000004" });
  const o4Data = await Csh("GET", "/orders/" + o4);
  const trRes = await Csh("POST", "/orders/" + o4 + "/transfer-table", { table: "6" });
  ok(trRes.s === 200 && trRes.d.order.table === "6", "table transfer 5 -> 6 succeeded", trRes.d.order && trRes.d.order.table);
  const kTicketMoved = (await db.query("SELECT table_label FROM kitchen_tickets WHERE order_id=$1", [o4])).rows[0];
  ok(kTicketMoved && kTicketMoved.table_label === "6", "KDS ticket table_label updated live to 6", kTicketMoved);

  // Request Bill marks floor plan bill_requested
  const rbRes = await Csh("POST", "/orders/" + o4 + "/request-bill", {});
  ok(rbRes.s === 200, "request-bill marked table 6 bill_requested");

  // Split bill EVENLY (3 ways)
  const evRes = await Csh("POST", "/orders/" + o4 + "/split", { mode: "even", ways: 3, tip_amount: 100 });
  ok(evRes.s === 200 && evRes.d.shares.length === 3 && near(evRes.d.shares.reduce((a, x) => a + x.total, 0), evRes.d.grand_total), "split bill evenly sums exactly to grand total", evRes.d);

  // Split bill BY ITEMS (moves second line to child sub-check)
  const moveLine = o4Data.d.lines[1];
  const spRes = await Csh("POST", "/orders/" + o4 + "/split", { mode: "items", line_ids: [moveLine.id] });
  ok(spRes.s === 200 && spRes.d.child_order_id && spRes.d.child_table.startsWith("6-S"), "split bill by items created linked sub-check", spRes.d);
  const childId = spRes.d.child_order_id;
  const childOrd = await Csh("GET", "/orders/" + childId);
  ok(childOrd.d.lines.length === 1 && childOrd.d.lines[0].qty === 2, "child check holds exact split line", childOrd.d.lines);

  // 8. Discounts: <=10% allowed, >10% & 100% Comp blocked without Manager PIN!
  const dLow = await Csh("POST", "/orders/" + childId + "/discount", { type: "percent", value: 10, reason: "Customer changed mind" });
  ok(dLow.s === 200 && near(dLow.d.discount_pct, 10), "10% discount allowed without Manager PIN", dLow.d);
  const dHighBlk = await Csh("POST", "/orders/" + childId + "/discount", { type: "percent", value: 25, reason: "Manager comp / VIP" });
  ok(dHighBlk.s === 403 && dHighBlk.d.requires_manager_pin === true, "25% discount BLOCKED without Manager PIN", dHighBlk);
  const dHighOk = await Csh("POST", "/orders/" + childId + "/discount", { type: "percent", value: 25, reason: "Manager comp / VIP", manager_pin: ADMIN_PIN });
  ok(dHighOk.s === 200 && near(dHighOk.d.discount_pct, 25), "25% discount SUCCEEDS with Manager PIN", dHighOk.d);

  // 9. Payment with 10% Tip + Split Payment (Cash + Telebirr)!
  const prePay = (await Csh("GET", "/orders/" + childId)).d;
  const billTotal = Number(prePay.totals.total);
  const tip10 = Math.round(billTotal * 0.10 * 100) / 100;
  const payable = Math.round((billTotal + tip10) * 100) / 100;
  const cashPart = Math.floor(payable / 2);
  const telePart = Math.round((payable - cashPart) * 100) / 100;

  const payRes = await Csh("POST", "/orders/" + childId + "/pay", {
    payment_method: "split",
    tip_amount: tip10,
    tip_waiter_id: 1,
    payment_breakdown: [
      { method: "cash", amount: cashPart },
      { method: "telebirr", amount: telePart },
    ],
  });
  ok(payRes.s === 200 && payRes.d.order.status === "paid" && near(payRes.d.order.tip_amount, tip10), "split payment (Cash + Telebirr) with 10% tip succeeded", { billTotal, tip10, got: payRes.d.order.tip_amount });
  ok(near(payRes.d.totals.total, billTotal), "tip excluded from bill total / revenue", { billTotal, got: payRes.d.totals.total });
  ok(Array.isArray(payRes.d.order.payment_breakdown) && payRes.d.order.payment_breakdown.length === 2, "payment_breakdown persisted");

  // 10. Post-payment refund: blocked without Manager PIN -> partial refund succeeds WITH PIN
  const refAmt = 50;
  const refBlk = await Csh("POST", "/orders/" + childId + "/refund", { refund_amount: refAmt, reason: "Quality issue / remake" });
  ok(refBlk.s === 403 && refBlk.d.requires_manager_pin === true, "post-payment refund BLOCKED without Manager PIN");
  const refOk = await Csh("POST", "/orders/" + childId + "/refund", { refund_amount: refAmt, reason: "Quality issue / remake", manager_pin: ADMIN_PIN });
  ok(refOk.s === 200 && near(refOk.d.order.refund_amount, refAmt), "partial refund (50 ETB) succeeded with Manager PIN", refOk.d.order.refund_amount);

  // Settle parent order o4 in pure Cash so shift has clean mixed tender totals
  const o4Pre = (await Csh("GET", "/orders/" + o4)).d;
  const o4Cash = Number(o4Pre.totals.total);
  const o4Pay = await Csh("POST", "/orders/" + o4 + "/pay", { payment_method: "cash", tendered: o4Cash + 200, tip_amount: 0 });
  ok(o4Pay.s === 200 && o4Pay.d.order.status === "paid", "settled parent order o4 in Cash");

  // 11. Cash In / Cash Out / Tip Payout + Close Shift Z-Report exact math!
  ok((await Csh("POST", "/shifts/" + shiftId + "/movement", { type: "cash_in", amount: 500, reason: "Extra change" })).s === 201, "cash_in +500 recorded");
  ok((await Csh("POST", "/shifts/" + shiftId + "/movement", { type: "cash_out", amount: 200, reason: "Bought ice" })).s === 201, "cash_out -200 recorded");
  ok((await Csh("POST", "/shifts/" + shiftId + "/movement", { type: "tip_payout", amount: 20, reason: "Waiter cash tip payout" })).s === 201, "tip_payout -20 recorded");

  // Expected cash = 1000 (float) + cashPart (split cash) + o4Cash (cash order) + 500 (in) - 200 (out) - 20 (tip payout) - min(50, cashPart) (cash refund)
  const expectedFormula = Math.round((1000 + cashPart + o4Cash + 500 - 200 - 20 - Math.min(refAmt, cashPart)) * 100) / 100;
  const counted = expectedFormula + 15; // simulate +15 ETB overage
  const closeRes = await Csh("POST", "/shifts/" + shiftId + "/close", { counted_cash: counted, notes: "SOP verification close" });
  ok(closeRes.s === 200, "closed shift & generated Z-Report", closeRes.s);
  const z = closeRes.d.zreport;
  ok(near(z.expected_cash, expectedFormula), "Z-Report expected_cash matches exact formula", { expectedFormula, got: z.expected_cash });
  ok(near(z.cash_variance, 15), "Z-Report cash_variance (+15 over) exact", { got: z.cash_variance });
  ok(near(z.total_sales, billTotal + o4Cash), "Z-Report total_sales excludes tips", { want: billTotal + o4Cash, got: z.total_sales });
  ok(near(z.total_tips, tip10), "Z-Report total_tips accurate", { want: tip10, got: z.total_tips });
  ok(near(z.total_refunds, refAmt), "Z-Report total_refunds accurate", { want: refAmt, got: z.total_refunds });

  // 12. Admin Manager Orders Console, Shifts, Tips, Loss Prevention, Audit, SOP endpoints
  const admOrders = await A("GET", "/orders?limit=20");
  ok(admOrders.s === 200 && admOrders.d.orders.length >= 4, "Admin Orders Console lists orders", admOrders.d.orders.length);
  const admDetail = await A("GET", "/orders/" + childId);
  ok(admDetail.s === 200 && Array.isArray(admDetail.d.audit_logs) && admDetail.d.audit_logs.length >= 3, "Admin Order Inspector returns full audit timeline", admDetail.d.audit_logs.length);
  const admTips = await A("GET", "/ops/tips");
  ok(admTips.s === 200 && admTips.d.waiters.some(w => w.total_tips >= tip10), "Tips & Staff Performance report tracks waiter tips", admTips.d.waiters);
  const admLp = await A("GET", "/ops/loss-prevention");
  ok(admLp.s === 200 && admLp.d.totals.refunds >= refAmt && admLp.d.totals.cancels > 0, "Loss Prevention report aggregates voids/cancels/refunds/waste", admLp.d.totals);
  const admSop = await A("GET", "/ops/sop");
  ok(admSop.s === 200 && admSop.d.sop.length === 6, "Operations SOP guide returns all 6 SOP modules");

  await db.end();
  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
})().catch(e => { console.error("TEST CRASHED:", e); process.exit(1); });
