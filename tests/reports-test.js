/* Reports test against deployed site with TEMP bills; cleans all orders afterwards (site has 0 real bills). */
"use strict";
const { BASE: __BASE } = require("./_guard.js");
const fs = require("fs"), path = require("path");
const B = process.argv[2] || "https://barkot-cafe.vercel.app";
const cred = fs.readFileSync(path.join(__dirname, "..", "ADMIN-CREDENTIALS.txt"), "utf8");
const APIN = /ADMIN PIN[^:]*:\s*(\d+)/.exec(cred)[1], CPIN = /CASHIER login[^:]*:.*?PIN[^:]*:\s*(\d+)/.exec(cred)[1];
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("FAIL:", m); } };
function client(role) { let ck = "", csrf = ""; const f = async (method, p, body) => { const h = { Origin: B }; if (ck) h.Cookie = ck; if (csrf) h["X-CSRF-Token"] = csrf; if (body !== undefined) h["Content-Type"] = "application/json"; const r = await fetch(B + "/api/" + role + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }); const s = r.headers.get("set-cookie"); if (s && (s.split(";")[0].split("=")[1] || "").length > 5) ck = s.split(";")[0]; const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } if (r.status >= 400 && !f.soft) throw new Error(method + " " + p + " " + r.status + " " + t.slice(0, 120)); return { s: r.status, d }; }; f.csrf = c => { csrf = c; }; return f; }
(async () => {
  const A = client("admin"), K = client("cashier");
  try {
    const anon = client("admin"); global.DBG = async () => 0; anon.soft = true; ok((await anon("GET", "/ledger")).s === 401, "ledger requires admin"); ok((await anon("GET", "/zreport")).s === 401, "zreport requires admin"); ok((await anon("GET", "/days")).s === 401, "days requires admin");
    await A("POST", "/login", { pin: APIN }); A.csrf((await A("GET", "/state")).d.csrf); await K("POST", "/login", { name: "Cashier", pin: CPIN }); K.csrf((await K("GET", "/state")).d.csrf);
    const menu = (await K("GET", "/menu")).d.items.filter(i => i.price > 0).slice(0, 3), wt = (await K("GET", "/state")).d.waiters[0];
    const mk = async (table, lines, pay, waiter) => { const o = (await K("POST", "/orders", { table, waiter_id: waiter || null })).d.id; let d; for (const [it, q, note] of lines) d = (await K("POST", `/orders/${o}/lines`, { item_id: it.id, qty: q, note })).d; if (pay) await K("POST", `/orders/${o}/pay`, { method: pay, tendered: pay === "cash" ? 100000 : undefined }); return { o, d }; };
    const [a, b, c] = menu;
    const b1 = await mk("T-A", [[a, 2, "no ice"], [b, 1]], "cash", wt.id), b2 = await mk("T-B", [[c, 3]], "card"), b3 = await mk("T-A", [[a, 1]], "mobile money");
    // void a line on b1's twin
    const b4 = await mk("T-C", [[a, 1], [b, 2]], null); const d4 = (await K("GET", `/orders/${b4.o}`)).d; await K("POST", `/orders/${b4.o}/line`, { line_id: d4.lines[0].id, void: true, reason: "TEST mistake" }); await K("POST", `/orders/${b4.o}/pay`, { method: "cash", tendered: 100000 });
    const b5 = await mk("T-D", [[c, 1]], null); await K("POST", `/orders/${b5.o}/cancel`, { reason: "TEST guest left" });
    const b6 = await mk("T-E", [[b, 1]], null); // stays open
    const exp = a.price * 2 + b.price + c.price * 3 + a.price + b.price * 2, today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
    const qs = `from=${today}&to=${today}`;
    const an = (await A("GET", `/analytics?${qs}`)).d; ok(an.kpi.bills === 4 && an.kpi.revenue === exp, `KPI revenue ${an.kpi.revenue} == ${exp}, bills ${an.kpi.bills}`);
    ok(an.kpi.void_lines === 1 && an.kpi.cancelled_bills === 1 && an.kpi.open_bills === 1, "void/cancel/open counts " + JSON.stringify(an.kpi)); ok(an.byMethod.length === 3, "3 payment methods"); ok(an.byHour.length === 24 && an.byDay.length === 1, "hour/day buckets");
    const L = (await A("GET", `/ledger?${qs}&per=5&page=1&sort=total&dir=desc`)).d; ok(L.total === 6 && L.rows.length === 5 && L.pages === 2, "ledger total 6, paged 5 + 2 pages"); ok(L.rows[0].total >= (L.rows[1].total || 0) || L.rows[0].total == null, "sorted by total desc");
    ok((await A("GET", `/ledger?${qs}&status=cancelled`)).d.total === 1, "status filter cancelled"); ok((await A("GET", `/ledger?${qs}&status=open`)).d.total === 1, "status filter open"); ok((await A("GET", `/ledger?${qs}&method=card`)).d.total === 1, "method filter"); ok((await A("GET", `/ledger?${qs}&table=T-A`)).d.total === 2, "table filter"); ok((await A("GET", `/ledger?${qs}&waiter=${encodeURIComponent(wt.name)}`)).d.total === 1, "waiter filter"); ok((await A("GET", `/ledger?${qs}&q=no+ice`)).d.total === 1, "text search in notes"); ok((await A("GET", `/ledger?${qs}&voids=1`)).d.total === 1, "voids-only filter"); ok((await A("GET", `/ledger?${qs}&cashier=Cashier`)).d.total === 6, "cashier filter");
    const det = (await A("GET", `/ledger/${b1.o}`)).d; ok(det.lines.length === 2 && det.lines[0].created_by === "Cashier" && det.lines[0].created_at && det.bill.receipt_no, "detail has lines with who/when + receipt");
    const det4 = (await A("GET", `/ledger/${b4.o}`)).d; ok(det4.lines.some(l => l.voided && l.void_reason === "TEST mistake" && l.voided_by === "Cashier"), "void reason + who in detail");
    const csv = (await A("GET", `/ledger.csv?${qs}`)).d, lc = (await A("GET", `/lines.csv?${qs}`)).d; ok(typeof csv === "string" && csv.split("\n").length === 7 && /Receipt no/.test(csv), "ledger CSV rows"); ok(/TEST mistake/.test(lc) && /no ice/.test(lc), "line CSV includes void + note");
    const V = (await A("GET", `/voids?${qs}`)).d; ok(V.lines.length === 1 && V.cancelled.length === 1 && V.cancelled[0].cancel_reason === "TEST guest left", "voids report");
    const Dy = (await A("GET", `/days?from=${today}&to=${today}`)).d; ok(Dy.days.length === 1 && Dy.days[0].revenue === exp && Dy.days[0].bills === 4 && Object.keys(Dy.days[0].methods).length === 3, "daily view"); 
    const Z = (await A("GET", `/zreport?day=${today}`)).d; const cash = b1.d.totals.total + (await K("GET", `/orders/${b4.o}`)).d.totals.total;
    ok(Z.bills === 4 && Z.total_collected === exp && Z.expected_cash === cash && Z.open_now.length === 1 && Z.voids.lines === 1 && Z.voids.cancelled_bills === 1 && Z.sections.length >= 1 && Z.top.length >= 1, "Z report numbers (expected cash " + Z.expected_cash + "/" + cash + ")");
    ok(/Expected cash/.test((await A("GET", `/zreport.csv?day=${today}`)).d), "Z CSV");
    const bad = client("admin"); bad.soft = true; await bad("POST", "/login", { pin: APIN }); ok((await bad("GET", `/ledger?from=2026-13-99&to=x`)).s === 400, "bad dates rejected");
    ok((await A("GET", `/ledger?${qs}&q=${encodeURIComponent("'; drop table orders;--")}`)).d.total === 0, "SQL-injection string harmless");
    await K("POST", `/orders/${b6.o}/cancel`, { reason: "TEST cleanup" });
  } catch (e) { fail++; console.log("ERROR", e.message); }
  const { Client } = require("pg"); const { env } = require("../scripts/migrate.js"); const e = env(); const c = new Client({ connectionString: e.DATABASE_URL_UNPOOLED || e.DATABASE_URL, ssl: { rejectUnauthorized: false } }); await c.connect();
  await c.query("DELETE FROM audit WHERE order_id > " + __BASE + ""); await c.query("DELETE FROM orders WHERE id > " + __BASE + ""); await c.query("DELETE FROM audit WHERE order_id IS NULL AND ts > now() - interval '20 minutes' AND action='login'"); await c.query("DELETE FROM rate_hits");
  const n = (await c.query("SELECT count(*)::int n FROM orders")).rows[0].n; await c.end(); ok(n === 0, "cleaned: 0 bills");
  console.log(`REPORTS TEST PASSED ${pass} FAILED ${fail}`); process.exit(fail ? 1 : 0);
})();
