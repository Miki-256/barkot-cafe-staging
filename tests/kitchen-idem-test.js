/* Idempotent send test (local DB only): same key twice = one ticket; different key with nothing new = 409; bad key rejected. */
"use strict";
const B = process.argv[2] || "http://localhost:3100"; let pass = 0, fail = 0; const ok = (c, m) => { console.log(c ? "ok  " : "FAIL", m); c ? pass++ : fail++; };
let ck = "", csrf = ""; const f = async (m, p, b) => { const h = { Origin: B }; if (ck) h.Cookie = ck; if (csrf) h["X-CSRF-Token"] = csrf; if (b !== undefined) h["Content-Type"] = "application/json"; const r = await fetch(B + "/api/cashier" + p, { method: m, headers: h, body: b === undefined ? undefined : JSON.stringify(b) }); const s = r.headers.get("set-cookie"); if (s && (s.split(";")[0].split("=")[1] || "").length > 5) ck = s.split(";")[0]; let d; try { d = await r.json(); } catch {} return { s: r.status, d }; };
(async () => {
  await f("POST", "/login", { name: "Cashier", pin: "1234" }); csrf = (await f("GET", "/state")).d.csrf; const menu = (await f("GET", "/menu")).d, it = menu.items.find(i => i.name_en === "Cheese burger");
  const o = (await f("POST", "/orders", { table: "I" + Date.now() % 1000, waiter_id: 1 })).d.id; await f("POST", `/orders/${o}/lines`, { item_id: it.id, qty: 2 });
  ok((await f("POST", `/orders/${o}/send`, { key: "short" })).s === 400, "invalid key rejected");
  const K1 = "idemkey1234567890abcdef12345678", a = await f("POST", `/orders/${o}/send`, { key: K1 }); ok(a.s === 200 && !a.d.sent.duplicate, "first send ok");
  const b = await f("POST", `/orders/${o}/send`, { key: K1 }); ok(b.s === 200 && b.d.sent.duplicate === true && b.d.sent.ticket_id === a.d.sent.ticket_id, "retry with same key returns same ticket (200, duplicate)");
  const par = await Promise.all([1, 2, 3].map(() => f("POST", `/orders/${o}/send`, { key: K1 }))); ok(par.every(r => r.s === 200 && r.d.sent.ticket_id === a.d.sent.ticket_id), "3 parallel retries -> same ticket");
  ok((await f("POST", `/orders/${o}/send`, { key: "otherkey1234567890abcdef1234567" })).s === 409, "new key with nothing new -> 409");
  ok((await f("POST", `/orders/${o}/send`, {})).s === 409, "keyless legacy call still protected (409)");
  const od = (await f("GET", `/orders/${o}`)).d; ok(od.kitchen.tickets.length === 1, "exactly 1 ticket exists: " + od.kitchen.tickets.length);
  await f("POST", `/orders/${o}/lines`, { item_id: it.id, qty: 1 }); const c = await f("POST", `/orders/${o}/send`, { key: "idemkey2234567890abcdef12345678" }); ok(c.s === 200 && c.d.sent.batch_no === 2, "add-on with new key = batch 2");
  await f("POST", `/orders/${o}/cancel`, { reason: "test" }); console.log(`idempotency test: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
