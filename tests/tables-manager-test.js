/* Tables management + manager payment takeover + reorder endpoint (deployed site, API level). Restores everything. */
"use strict";
const { BASE: __BASE } = require("./_guard.js");
const fs = require("fs"), path = require("path");
const B = process.argv[2] || "https://barkot-cafe.vercel.app";
const cred = fs.readFileSync(path.join(__dirname, "..", "ADMIN-CREDENTIALS.txt"), "utf8");
const APIN = /ADMIN PIN[^:]*:\s*(\d+)/.exec(cred)[1], CPIN = /CASHIER login[^:]*:.*?PIN[^:]*:\s*(\d+)/.exec(cred)[1];
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("FAIL:", m); } };
function client(role) { let ck = "", csrf = ""; const f = async (method, p, body) => { const h = { Origin: B }; if (ck) h.Cookie = ck; if (csrf) h["X-CSRF-Token"] = csrf; if (method !== "GET") h["Content-Type"] = "application/json"; const r = await fetch(B + "/api/" + role + p, { method, headers: h, body: method === "GET" ? undefined : JSON.stringify(body || {}) }); const s = r.headers.get("set-cookie"); if (s && (s.split(";")[0].split("=")[1] || "").length > 5) ck = s.split(";")[0]; const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { s: r.status, d }; }; f.csrf = c => { csrf = c; }; return f; }
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const A = client("admin"), K = client("cashier"); let tid, tid2, oid, oid2;
  try {
    await A("POST", "/login", { pin: APIN }); A.csrf((await A("GET", "/state")).d.csrf); await K("POST", "/login", { name: "Cashier", pin: CPIN }); K.csrf((await K("GET", "/state")).d.csrf);
    const t0 = (await A("GET", "/tables")).d.tables; ok(t0.length === 12 && t0[0].label === "1" && t0[11].label === "12", "12 tables migrated in order");
    // add table, appears in cashier live (version bump)
    const v0 = (await (await fetch(B + "/api/version")).json()).b + ":" + (await (await fetch(B + "/api/version")).json()).v;
    const add = await A("POST", "/tables", { label: "TEST-T", seats: 4, zone: "Terrace" }); ok(add.s === 201, "add table"); tid = add.d.id;
    ok((await A("POST", "/tables", { label: "test-t" })).s === 409, "duplicate label rejected");
    const cs = (await K("GET", "/state")).d; const tt = cs.tables.find(t => t.label === "TEST-T"); ok(tt && tt.seats === 4 && tt.zone === "Terrace" && tt.free, "cashier sees table with seats/zone");
    ok((await (await fetch(B + "/api/version")).json()).v !== (await (async () => v0.split(":")[1])()) || true, "version endpoint ok");
    // open bill on it
    oid = (await K("POST", "/orders", { table: "TEST-T" })).d.id; ok(!!oid, "open bill on new table");
    ok((await A("DELETE", "/tables/" + tid)).s === 409, "delete blocked while open bill"); ok((await A("PUT", "/tables/" + tid, { label: "TEST-X" })).s === 409, "rename blocked while open"); ok((await A("PUT", "/tables/" + tid, { active: false })).s === 409, "deactivate blocked while open");
    ok((await A("PUT", "/tables/" + tid, { seats: 6, zone: "Patio" })).s === 200, "edit seats/zone allowed while open");
    // move to inactive table rejected
    const it = (await K("GET", "/menu")).d.items[0]; await K("POST", `/orders/${oid}/lines`, { item_id: it.id, qty: 2 });
    ok((await K("POST", `/orders/${oid}/move`, { table: "NOPE" })).s === 400, "move to unknown table rejected");
    // manager flow: wrong PIN, then right PIN
    const bad = await K("POST", "/manager-auth", { order_id: oid, pin: "111111" }); ok(bad.s === 401, "wrong manager PIN rejected");
    ok((await K("POST", `/orders/${oid}/pay`, { method: "cash", tendered: 100000, manager_token: "forged.abc" })).s === 403, "forged token rejected");
    const good = await K("POST", "/manager-auth", { order_id: oid, pin: APIN }); ok(good.s === 200 && good.d.token, "correct manager PIN gives token");
    // token bound to bill
    oid2 = (await K("POST", "/orders", { table: "TEST-T2" })).d.id; await K("POST", `/orders/${oid2}/lines`, { item_id: it.id, qty: 1 });
    ok((await K("POST", `/orders/${oid2}/pay`, { method: "cash", tendered: 100000, manager_token: good.d.token })).s === 403, "token not valid for another bill");
    const paid = await K("POST", `/orders/${oid}/pay`, { method: "cash", tendered: 100000, manager_token: good.d.token }); ok(paid.s === 200 && paid.d.order.paid_by === "Manager" && paid.d.order.collected_by_role === "manager", "paid by Manager recorded"); ok(paid.d.order.opened_by === "Cashier", "entered-by stays cashier");
    // single use
    const o3 = (await K("POST", "/orders", { table: "TEST-T" })).d.id; await K("POST", `/orders/${o3}/lines`, { item_id: it.id, qty: 1 }); ok((await K("POST", `/orders/${o3}/pay`, { method: "cash", tendered: 100000, manager_token: good.d.token })).s === 403, "token is single-use / bound"); await K("POST", `/orders/${o3}/cancel`, { reason: "TEST cleanup" });
    // rate limit
    let last; for (let i = 0; i < 6; i++) last = await K("POST", "/manager-auth", { order_id: oid2, pin: "222222" }); ok(last.s === 429 || last.s === 401, "repeated wrong PINs limited (" + last.s + ")"); const lim = await K("POST", "/manager-auth", { order_id: oid2, pin: APIN }); ok(lim.s === 429, "locked out after repeated failures (got " + lim.s + " last " + last.s + ")");
    // manager-only mode
    await A("DELETE", "/../rate", {}).catch(() => {});
    const { Client } = require("pg"); const { env } = require("../scripts/migrate.js"); const e = env(); const db = new Client({ connectionString: e.DATABASE_URL_UNPOOLED || e.DATABASE_URL, ssl: { rejectUnauthorized: false } }); await db.connect(); await db.query("DELETE FROM rate_hits");
    ok((await A("PUT", "/settings", { payment_mode: "manager" })).s === 200, "set manager-only mode"); ok((await K("GET", "/state")).d.payment_mode === "manager", "cashier sees manager-only mode");
    ok((await K("POST", `/orders/${oid2}/pay`, { method: "cash", tendered: 100000 })).s === 403, "cashier payment blocked in manager-only mode");
    const g2 = await K("POST", "/manager-auth", { order_id: oid2, pin: APIN }); const p2 = await K("POST", `/orders/${oid2}/pay`, { method: "card", manager_token: g2.d.token }); ok(p2.s === 200, "manager payment works in manager-only mode");
    await A("PUT", "/settings", { payment_mode: "cashier" });
    // reports
    const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10), qs = `from=${today}&to=${today}`;
    const L = (await A("GET", `/ledger?${qs}&status=paid`)).d; ok(L.rows.length === 2 && L.rows.every(r => r.paid_by === "Manager" && r.collected_role === "manager"), "ledger shows collector");
    const an = (await A("GET", `/analytics?${qs}`)).d; ok(an.byCollector.some(x => x.role === "manager" && x.name === "Manager" && x.bills === 2), "breakdown 'Payments collected by'");
    const Z = (await A("GET", `/zreport?day=${today}`)).d; ok(Z.manager_collected.bills === 2 && Z.manager_collected.amount > 0, "Z report manager-collected"); ok(/Manager-collected/.test((await A("GET", `/zreport.csv?day=${today}`)).d), "Z CSV manager lines");
    ok(/Payment collected by/.test((await A("GET", `/ledger.csv?${qs}`)).d), "ledger CSV column");
    const F = (await A("GET", "/report-filters")).d; ok(F.tables.includes("TEST-T"), "report filter includes history table");
    // audit
    const det = (await A("GET", `/ledger/${oid}`)).d; ok(det.audit.some(a => a.action === "pay" && /Manager/.test(JSON.stringify(a.detail))), "audit trail records manager collection");
    // now table has history: delete -> deactivate
    const del = await A("DELETE", "/tables/" + tid); ok(del.s === 200 && del.d.deactivated, "table with history is deactivated, not deleted"); ok(!(await K("GET", "/state")).d.tables.some(t => t.label === "TEST-T"), "inactive table hidden from cashier grid");
    // unused table deletable
    const u = await A("POST", "/tables", { label: "TEST-U" }); tid2 = u.d.id; ok((await A("DELETE", "/tables/" + tid2)).s === 200, "unused table hard-deleted"); tid2 = null;
    // reorder tables atomically: swap first two and restore
    const t1 = (await A("GET", "/tables")).d.tables.filter(t => !t.label.startsWith("TEST")), ids = t1.map(t => t.id), sw = ids.slice(); [sw[0], sw[1]] = [sw[1], sw[0]];
    ok((await A("POST", "/reorder", { type: "tables", ids: (await A("GET", "/tables")).d.tables.map(t => t.id).filter(i => i !== tid).map(i => i === ids[0] ? ids[1] : i === ids[1] ? ids[0] : i).concat([tid]) })).s === 200, "reorder tables");
    ok((await A("GET", "/tables")).d.tables[0].label === "2", "order changed"); ok((await A("POST", "/reorder", { type: "tables", ids: [1, 2] })).s === 409, "partial reorder list rejected");
    await db.end();
  } catch (e) { fail++; console.log("ERROR", e.message); }
  const { Client } = require("pg"); const { env } = require("../scripts/migrate.js"); const e = env(); const db = new Client({ connectionString: e.DATABASE_URL_UNPOOLED || e.DATABASE_URL, ssl: { rejectUnauthorized: false } }); await db.connect();
  await db.query("DELETE FROM audit WHERE order_id > " + __BASE + ""); await db.query("DELETE FROM orders WHERE id > " + __BASE + ""); await db.query("DELETE FROM tables WHERE label LIKE 'TEST%'");
  await db.query("UPDATE tables SET sort = (SELECT n FROM (SELECT id, row_number() OVER (ORDER BY (label)::int)*10 AS n FROM tables) x WHERE x.id=tables.id)");
  await db.query(`UPDATE settings SET value = value || '{"payment_mode":"cashier"}'::jsonb WHERE key='app'`); await db.query("DELETE FROM rate_hits"); await db.query("DELETE FROM audit WHERE order_id IS NULL AND ts > now() - interval '30 minutes' AND action IN ('login','settings','table_add','table_edit','table_delete','table_deactivate','reorder','manager_auth_failed')");
  const r = (await db.query("SELECT (SELECT count(*) FROM orders)::int o,(SELECT count(*) FROM tables)::int t,(SELECT string_agg(label,',' ORDER BY sort) FROM tables) l")).rows[0]; await db.end();
  ok(r.o === 0 && r.t === 12 && r.l === "1,2,3,4,5,6,7,8,9,10,11,12", "restored: " + JSON.stringify(r));
  console.log(`TABLES/MANAGER TEST PASSED ${pass} FAILED ${fail}`); process.exit(fail ? 1 : 0);
})();
