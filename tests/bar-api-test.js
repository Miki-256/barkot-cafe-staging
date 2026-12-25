/* Bar screen + per-dish station routing test. LOCAL test DB only (tests/local-server.js), never the live DB.
   PINs: admin 111111, kitchen 2222, bar 3333, cashier Test/4444 (local seed). */
"use strict";
const B = process.argv[2] || "http://localhost:3199"; let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("FAIL:", m); } };
function client(role) { let ck = "", csrf = ""; const f = async (method, p, body) => { const h = { Origin: B }; if (ck) h.Cookie = ck; if (csrf) h["X-CSRF-Token"] = csrf; if (body !== undefined) h["Content-Type"] = "application/json"; const r = await fetch(B + "/api/" + role + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }); const s = r.headers.get("set-cookie"); if (s && (s.split(";")[0].split("=")[1] || "").length > 5) ck = s.split(";")[0]; const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { s: r.status, d }; }; f.csrf = c => { csrf = c; }; f.cookie = () => ck; return f; }
(async () => {
  const K = client("cashier"), A = client("admin"), Ki = client("kitchen"), Ba = client("bar");
  ok((await Ba("POST", "/login", { pin: "2222" })).s === 401, "kitchen PIN does not open bar");
  ok((await Ba("GET", "/tickets")).s === 401, "bar needs login");
  ok((await Ba("POST", "/login", { pin: "3333" })).s === 200, "bar login"); Ba.csrf((await Ba("GET", "/state")).d.csrf);
  ok((await Ki("POST", "/login", { pin: "2222" })).s === 200, "kitchen login"); Ki.csrf((await Ki("GET", "/state")).d.csrf);
  ok((await K("POST", "/login", { name: "Test", pin: "4444" })).s === 200, "cashier login"); K.csrf((await K("GET", "/state")).d.csrf);
  ok((await A("POST", "/login", { pin: "111111" })).s === 200, "admin login"); A.csrf((await A("GET", "/state")).d.csrf);
  ok((await fetch(B + "/api/bar/tickets", { headers: { Cookie: Ki.cookie() } })).status === 401, "kitchen cookie cannot read bar");
  ok((await fetch(B + "/api/kitchen/tickets", { headers: { Cookie: Ba.cookie() } })).status === 401, "bar cookie cannot read kitchen");
  const menu = (await A("GET", "/menu")).d; ok(menu.items.every(i => i.station === "kitchen" || i.station === "bar"), "every item has a station");
  const food = menu.items.find(i => i.station === "kitchen"), drink = menu.items.find(i => i.station === "bar"), drink2 = menu.items.filter(i => i.station === "bar")[1];
  const o = (await K("POST", "/orders", { table: (await A("GET", "/menu")).d && "1", waiter_id: 1 })); ok(o.s === 201 || o.s === 200, "open bill " + o.s + JSON.stringify(o.d)); const oid = o.d.id;
  await K("POST", `/orders/${oid}/lines`, { item_id: food.id, qty: 2, note: "no onion" }); await K("POST", `/orders/${oid}/lines`, { item_id: drink.id, qty: 1 });
  let od = (await K("GET", `/orders/${oid}`)).d; ok(od.kitchen.unsent === 3, "unsent counts both stations: " + od.kitchen.unsent);
  const s1 = await K("POST", `/orders/${oid}/send`, { key: "testkey0001" }); ok(s1.s === 200 && s1.d.sent.stations.kitchen && s1.d.sent.stations.bar, "mixed send split into kitchen+bar tickets");
  const dupe = await K("POST", `/orders/${oid}/send`, { key: "testkey0001" }); ok(dupe.s === 200 && dupe.d.sent.duplicate, "idempotent retry");
  let kt = (await Ki("GET", "/tickets")).d.tickets, bt = (await Ba("GET", "/tickets")).d.tickets;
  ok(kt.length === 1 && kt[0].items.length === 1 && kt[0].items[0].qty === 2 && kt[0].station === "kitchen", "kitchen sees only food");
  ok(bt.length === 1 && bt[0].items.length === 1 && bt[0].items[0].name_en === drink.name_en && !bt[0].addon, "bar sees only drink, as a new order");
  // cross-station status updates refused
  ok((await Ba("POST", `/tickets/${kt[0].id}/status`, { status: "preparing" })).s === 404, "bar cannot touch kitchen ticket");
  ok((await Ki("POST", `/tickets/${bt[0].id}/status`, { status: "served" })).s === 404, "kitchen cannot touch bar ticket");
  ok((await Ba("POST", `/tickets/${bt[0].id}/status`, { status: "ready" })).s === 200, "bar supports 'ready' stage (v9 commercial)");
  // no mid-service toggling: line added BEFORE the switch keeps bar; open ticket keeps bar
  await K("POST", `/orders/${oid}/lines`, { item_id: drink2.id, qty: 1 });
  ok((await A("PUT", "/items/" + drink2.id, { station: "kitchen" })).s === 200, "admin switch drink2 -> kitchen");
  ok((await A("PUT", "/items/" + drink.id, { station: "kitchen" })).s === 200, "admin switch drink -> kitchen");
  ok((await A("PUT", "/items/" + drink.id, { station: "grill" })).s === 400, "bad station rejected");
  bt = (await Ba("GET", "/tickets")).d.tickets; ok(bt.length === 1 && bt[0].items[0].name_en === drink.name_en, "open bar ticket unchanged after toggle");
  await K("POST", `/orders/${oid}/send`, {}); bt = (await Ba("GET", "/tickets")).d.tickets; kt = (await Ki("GET", "/tickets")).d.tickets;
  ok(bt.length === 2 && bt[1].addon && bt[1].station_batch === 2 && bt[1].items[0].name_en === drink2.name_en, "line added before switch still goes to bar (add-on #1)");
  ok(kt.length === 1, "kitchen got nothing new");
  // after switch, a NEW line of drink goes to kitchen
  await K("POST", `/orders/${oid}/lines`, { item_id: drink.id, qty: 1, note: "new" }); await K("POST", `/orders/${oid}/send`, {});
  kt = (await Ki("GET", "/tickets")).d.tickets; ok(kt.length === 2 && kt[1].items[0].name_en === drink.name_en && kt[1].station_batch === 2, "new order after switch goes to kitchen");
  // bar flow: Accept -> Served
  ok((await Ba("POST", `/tickets/${bt[0].id}/status`, { status: "preparing" })).s === 200, "bar accept");
  ok((await Ba("POST", `/tickets/${bt[0].id}/status`, { status: "served" })).s === 200, "bar served");
  bt = (await Ba("GET", "/tickets")).d.tickets; ok(bt.find(t => t.id === bt[0].id).status === "served", "served status stored");
  // kitchen flow unchanged
  for (const st of ["preparing", "ready", "served"]) ok((await Ki("POST", `/tickets/${kt[0].id}/status`, { status: st })).s === 200, "kitchen " + st);
  // bar SSE snapshot only bar tickets
  const ctl = new AbortController(); const r = await fetch(B + "/api/stream?role=bar", { headers: { Cookie: Ba.cookie() }, signal: ctl.signal }); const rd = r.body.getReader(); let txt = ""; const t0 = Date.now();
  while (!/event: snapshot\n.*\n\n/.test(txt) && Date.now() - t0 < 5000) txt += new TextDecoder().decode((await rd.read()).value);
  ctl.abort(); const snap = JSON.parse(/event: snapshot\ndata: (.*)\n/.exec(txt)[1]); ok(snap.tickets.length && snap.tickets.every(t => t.station === "bar"), "bar SSE: bar tickets only");
  ok((await A("POST", "/bar-pin", { pin: "12" })).s === 400, "bar pin validation");
  console.log(`bar API: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
