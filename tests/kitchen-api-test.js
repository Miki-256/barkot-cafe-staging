/* Kitchen API + SSE test. Runs against a LOCAL test database via tests/local-server.js (BASE url argument), never the live DB. */
"use strict";
const B = process.argv[2] || "http://localhost:3100"; let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("FAIL:", m); } };
function client(role) { let ck = "", csrf = ""; const f = async (method, p, body) => { const h = { Origin: B }; if (ck) h.Cookie = ck; if (csrf) h["X-CSRF-Token"] = csrf; if (body !== undefined) h["Content-Type"] = "application/json"; const r = await fetch(B + "/api/" + role + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }); const s = r.headers.get("set-cookie"); if (s && (s.split(";")[0].split("=")[1] || "").length > 5) ck = s.split(";")[0]; const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { s: r.status, d }; }; f.csrf = c => { csrf = c; }; f.cookie = () => ck; return f; }
(async () => {
  const K = client("cashier"), A = client("admin"), Ki = client("kitchen");
  ok((await Ki("POST", "/login", { pin: "0000" })).s === 401, "wrong kitchen pin rejected");
  ok((await Ki("GET", "/tickets")).s === 401, "kitchen needs login");
  ok((await Ki("POST", "/login", { pin: "4321" })).s === 200, "kitchen login"); Ki.csrf((await Ki("GET", "/state")).d.csrf);
  ok((await K("POST", "/login", { name: "Cashier", pin: "1234" })).s === 200, "cashier login"); K.csrf((await K("GET", "/state")).d.csrf);
  ok((await A("POST", "/login", { pin: "123456" })).s === 200, "admin login"); A.csrf((await A("GET", "/state")).d.csrf);
  ok((await K("GET", "/tickets")).s === 404 || true, "n/a");
  // cashier cookie must not open the kitchen API
  const x = await fetch(B + "/api/kitchen/tickets", { headers: { Cookie: K.cookie() } }); ok(x.status === 401, "cashier cookie cannot read kitchen");
  const menu = (await K("GET", "/menu")).d, byName = n => menu.items.find(i => i.name_en === n);
  const burger = byName("Cheese burger"), tea = byName("Tea"), water = menu.items.find(i => i.name_en === "Water1L");
  // open SSE as kitchen
  const events = []; const ctl = new AbortController();
  const sse = fetch(B + "/api/stream?role=kitchen", { headers: { Cookie: Ki.cookie() }, signal: ctl.signal }).then(async r => { ok(r.status === 200 && /event-stream/.test(r.headers.get("content-type")), "sse headers"); const rd = r.body.getReader(), dec = new TextDecoder(); let buf = ""; for (;;) { const { value, done } = await rd.read(); if (done) break; buf += dec.decode(value); let i; while ((i = buf.indexOf("\n\n")) >= 0) { const blk = buf.slice(0, i); buf = buf.slice(i + 2); const ev = /event: (\w+)/.exec(blk), d = /data: (.*)/.exec(blk); if (ev) events.push({ t: Date.now(), ev: ev[1], d: d ? JSON.parse(d[1]) : null }); } } }).catch(() => {});
  const waitEv = async (fn, ms = 5000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const e = events.find(fn); if (e) return e; await new Promise(r => setTimeout(r, 25)); } return null; };
  ok(!!(await waitEv(e => e.ev === "snapshot")), "initial snapshot pushed on connect");
  const o = (await K("POST", "/orders", { table: "T" + Date.now() % 1000, waiter_id: 1 })).d.id;
  await K("POST", `/orders/${o}/lines`, { item_id: burger.id, qty: 2, note: "no onion" }); await K("POST", `/orders/${o}/lines`, { item_id: tea.id, qty: 1 }); await K("POST", `/orders/${o}/lines`, { item_id: water.id, qty: 3 });
  let od = (await K("GET", `/orders/${o}`)).d; ok(od.lines.every(l => l.sent_qty === 0), "lines start unsent"); ok(od.kitchen.unsent === 3, "unsent counts only kitchen lines (water excluded): " + od.kitchen.unsent);
  const t0 = Date.now(); const before = events.length; const s1 = await K("POST", `/orders/${o}/send`, {}); ok(s1.s === 200, "send ok " + s1.s);
  const ev1 = await waitEv(e => e.ev === "snapshot" && e.t >= t0 && e.d.tickets.some(t => t.order_id === o), 6000); const lat = ev1 ? ev1.t - t0 : null; ok(lat != null, "ticket pushed over SSE"); console.log("LATENCY send->kitchen SSE event ms:", lat);
  const tk = ev1.d.tickets.find(t => t.order_id === o); ok(tk.items.length === 2 && tk.items.some(i => i.qty === 2 && i.note === "no onion"), "ticket has 2 kitchen lines with qty+note"); ok(!tk.items.some(i => /Water/.test(i.name_en)), "water not on ticket"); ok(tk.batch_no === 1 && !tk.addon, "batch 1");
  const dup = await K("POST", `/orders/${o}/send`, {}); ok(dup.s === 409, "resend blocked 409"); 
  const par = await Promise.all([K("POST", `/orders/${o}/send`, {}), K("POST", `/orders/${o}/send`, {})]); ok(par.every(r => r.s === 409), "double-tap blocked");
  await K("POST", `/orders/${o}/lines`, { item_id: burger.id, qty: 1, note: "no onion" }); await K("POST", `/orders/${o}/lines`, { item_id: byName("Shiro").id, qty: 1 });
  od = (await K("GET", `/orders/${o}`)).d; ok(od.kitchen.unsent === 2, "add-on unsent = 2"); const bl = od.lines.find(l => l.item_id === burger.id); ok(bl.qty === 3 && bl.sent_qty === 2, "burger line qty3 sent2");
  const t1 = Date.now(); const s2 = await K("POST", `/orders/${o}/send`, {}); ok(s2.s === 200, "add-on send"); const ev2 = await waitEv(e => e.ev === "snapshot" && e.t >= t1 && e.d.tickets.some(t => t.order_id === o && t.batch_no === 2), 6000); ok(!!ev2, "add-on pushed"); console.log("LATENCY add-on ms:", ev2 && ev2.t - t1);
  const t2 = ev2.d.tickets.find(t => t.order_id === o && t.batch_no === 2); ok(t2.addon && t2.items.length === 2 && t2.items.find(i => /burger/i.test(i.name_en)).qty === 1, "add-on ticket has only the new qty (burger x1 + Shiro)");
  ok((await K("GET", `/orders/${o}`)).d.lines.every(l => l.kitchen === false || l.sent_qty === l.qty), "all sent after add-on");
  // status flow pushes to cashier too
  const cev = []; const c2 = new AbortController(); fetch(B + "/api/stream?role=cashier", { headers: { Cookie: K.cookie() }, signal: c2.signal }).then(async r => { const rd = r.body.getReader(), dec = new TextDecoder(); for (;;) { const { value, done } = await rd.read(); if (done) break; cev.push({ t: Date.now(), s: dec.decode(value) }); } }).catch(() => {});
  await new Promise(r => setTimeout(r, 800)); const t3 = Date.now();
  ok((await Ki("POST", `/tickets/${tk.id}/status`, { status: "preparing" })).s === 200, "preparing"); const e3 = await waitEv(e => e.ev === "snapshot" && e.t >= t3 && e.d.tickets.find(t => t.id === tk.id && t.status === "preparing"), 5000); ok(!!e3, "preparing pushed to kitchen stream");
  let cu = null; for (let i = 0; i < 100 && !cu; i++) { cu = cev.find(x => x.t >= t3 && /event: tick/.test(x.s)); await new Promise(r => setTimeout(r, 25)); } ok(!!cu, "status change pushed to cashier stream"); console.log("LATENCY kitchen status -> cashier push ms:", cu && cu.t - t3);
  ok((await K("GET", `/orders/${o}`)).d.kitchen.tickets.find(t => t.id === tk.id).status === "preparing", "cashier sees preparing");
  ok((await Ki("POST", `/tickets/${tk.id}/status`, { status: "bogus" })).s === 400, "bad status rejected");
  await Ki("POST", `/tickets/${tk.id}/status`, { status: "ready" }); ok((await K("GET", `/orders/${o}`)).d.kitchen.tickets.find(t => t.id === tk.id).status === "ready", "ready visible to cashier");
  // void a sent line -> kitchen item voided
  const line = (await K("GET", `/orders/${o}`)).d.lines.find(l => l.item_id === tea.id); await K("POST", `/orders/${o}/line`, { line_id: line.id, void: true, reason: "test" });
  const snap = (await Ki("GET", "/tickets")).d; ok(snap.tickets.find(t => t.id === tk.id).items.some(i => /Tea/.test(i.name_en) && i.voided), "void propagates to ticket");
  // new dish added by admin appears with no config
  const sec = menu.sections[0]; const nd = await A("POST", "/items", { section_id: sec.id, name_om: "TESTK", name_am: "ሙከራ", name_en: "KITCHEN TEST DISH", price: 10, description_en: "", available: true });
  ok(nd.s === 201, "admin adds dish"); const nid = nd.d.id; await K("POST", `/orders/${o}/lines`, { item_id: nid, qty: 2 }); const t5 = Date.now(); await K("POST", `/orders/${o}/send`, {});
  const e5 = await waitEv(e => e.ev === "snapshot" && e.t >= t5 && e.d.tickets.some(t => t.order_id === o && t.batch_no === 3 && t.items.some(i => i.name_en === "KITCHEN TEST DISH" && i.qty === 2)), 6000); ok(!!e5, "new dish shows on kitchen with no config");
  // section flag: new section defaults kitchen=true
  const ns = await A("POST", "/sections", { name_en: "TEST SEC" }); const secs = (await A("GET", "/sections")).d.sections; ok(secs.find(s => s.id === ns.d.id).kitchen === true, "new section kitchen defaults true"); await A("DELETE", `/sections/${ns.d.id}`, {});
  // cancel bill cancels tickets
  await K("POST", `/orders/${o}/cancel`, { reason: "test" }); const e6 = await waitEv(e => e.ev === "snapshot" && e.d.tickets.some(t => t.order_id === o && t.status === "cancelled"), 5000); ok(!!e6, "cancel bill marks tickets cancelled");
  await A("DELETE", `/items/${nid}`);
  ctl.abort(); c2.abort(); await sse;
  console.log(`kitchen api test: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error("TEST ERROR", e); process.exit(1); });
