/* Kitchen speed report test (LOCAL database only): seeds tickets with explicit timestamps in 2020 (never overlaps real data), checks exact numbers, auth, bill timing fields, regression endpoints. */
"use strict";
const { Client } = require("pg"); const B = process.argv[2] || "http://localhost:3100", DB = process.env.LOCAL_DB; if (!/localhost|127\.0\.0\.1/.test(DB || "")) { console.error("refusing: LOCAL_DB must be local"); process.exit(2); }
let pass = 0, fail = 0; const ok = (c, m) => { console.log(c ? "ok  " : "FAIL", m); c ? pass++ : fail++; }; const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), m + (JSON.stringify(a) === JSON.stringify(b) ? "" : "  got " + JSON.stringify(a) + " want " + JSON.stringify(b)));
function client(role) { let ck = "", csrf = ""; const f = async (m, p, b) => { const h = { Origin: B }; if (ck) h.Cookie = ck; if (csrf) h["X-CSRF-Token"] = csrf; if (b !== undefined) h["Content-Type"] = "application/json"; const r = await fetch(B + "/api/" + role + p, { method: m, headers: h, body: b === undefined ? undefined : JSON.stringify(b) }); const s = r.headers.get("set-cookie"); if (s && (s.split(";")[0].split("=")[1] || "").length > 5) ck = s.split(";")[0]; const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { s: r.status, d }; }; f.csrf = c => { csrf = c; }; return f; }
(async () => {
  const db = new Client({ connectionString: DB }); await db.connect(); const K = client("cashier"), A = client("admin");
  ok((await A("GET", "/kitchen?from=2020-01-15&to=2020-01-15")).s === 401, "kitchen report requires admin (401)"); ok((await A("GET", "/kitchen.csv")).s === 401, "kitchen csv requires admin (401)");
  await K("POST", "/login", { name: "Cashier", pin: "1234" }); K.csrf((await K("GET", "/state")).d.csrf); await A("POST", "/login", { pin: "123456" }); A.csrf((await A("GET", "/state")).d.csrf);
  ok((await K("GET", "/kitchen?from=2020-01-15&to=2020-01-15")).s !== 200, "cashier cannot read kitchen report");
  const mk = async t => (await K("POST", "/orders", { table: t, waiter_id: 1 })).d.id; const ids = [await mk("RA" + Date.now() % 100), await mk("RB" + Date.now() % 100), await mk("RC" + Date.now() % 100)], [oa, ob, oc] = ids;
  const menu = (await K("GET", "/menu")).d, burger = menu.items.find(i => i.name_en === "Cheese burger"), tea = menu.items.find(i => i.name_en === "Tea"), shiro = menu.items.find(i => i.name_en === "Shiro");
  const Z = (iso, plus) => new Date(Date.parse(iso) + plus * 60000).toISOString();
  const tk = async (o, batch, sent, prep, ready, served, status, waiter, items) => { const id = (await db.query("INSERT INTO kitchen_tickets(order_id,batch_no,status,table_label,waiter_name,sent_by,sent_at,preparing_at,ready_at,served_at) VALUES ($1,$2,$3,'T',$4,'test',$5,$6,$7,$8) RETURNING id", [o, batch, status, waiter, sent, prep == null ? null : Z(sent, prep), ready == null ? null : Z(sent, ready), served == null ? null : Z(sent, served)])).rows[0].id;
    for (const [it, sec, qty, voided] of items) await db.query("INSERT INTO kitchen_items(ticket_id,item_id,name_en,section_en,qty,voided) VALUES ($1,$2,$3,$4,$5,$6)", [id, it.id, it.name_en, sec, qty, !!voided]); return id; };
  const S1 = "2020-01-15T06:00:00Z"; // 09:00 EAT
  await tk(oa, 1, S1, 2, 10, 12, "served", "Sara", [[burger, "Burger", 2], [tea, "Hot drinks", 1], [tea, "Hot drinks", 5, true]]);
  await tk(oa, 2, "2020-01-15T06:20:00Z", 1, 4, 5, "served", "Sara", [[shiro, "Fasting", 1]]);
  await tk(ob, 1, "2020-01-15T07:00:00Z", 3, 20, 25, "served", "Abebe", [[burger, "Burger", 1]]);
  await tk(ob, 2, "2020-01-15T08:00:00Z", null, null, null, "new", "Abebe", [[shiro, "Fasting", 2]]);
  await tk(ob, 3, "2020-01-15T08:30:00Z", null, null, null, "cancelled", "Abebe", [[burger, "Burger", 9]]);
  await tk(oc, 1, "2020-01-14T21:30:00Z", 1, 6, 8, "served", "", [[tea, "Hot drinks", 2]]); // 00:30 EAT on the 15th
  await tk(oc, 2, "2020-01-15T21:00:00Z", 1, 5, 5, "served", "", [[tea, "Hot drinks", 7]]); // 00:00 EAT on the 16th = outside
  const R = await A("GET", "/kitchen?from=2020-01-15&to=2020-01-15"); ok(R.s === 200, "report 200"); const S = R.d.summary;
  eq([S.tickets, S.finished, S.served, S.in_progress, S.cancelled_excluded], [5, 4, 4, 1, 1], "ticket counts (outside-range + cancelled excluded; EAT bucketing keeps 21:30Z in the 15th)");
  eq([S.sent_to_ready.n, S.sent_to_ready.avg, S.sent_to_ready.median, S.sent_to_ready.p90, S.sent_to_ready.max], [4, 10, 8, 20, 20], "sent→ready avg/median/p90/max exact");
  eq([S.sent_to_served.avg, S.sent_to_served.median, S.sent_to_served.p90], [12.5, 10, 25], "sent→served avg/median/p90 exact");
  eq([S.sent_to_preparing.avg, S.preparing_to_ready.avg], [1.8, 8.3], "sent→preparing and preparing→ready averages");
  eq([S.slow_count, S.within_target_pct, S.slow_minutes, S.overdue_in_progress], [1, 75, 15, 1], "slow count / % within target / threshold / overdue");
  eq([S.slowest.minutes, S.slowest.order_id], [20, ob], "slowest ticket");
  const o = Object.fromEntries(R.d.orders.map(x => [x.order_id, x]));
  eq([o[oa].batches, o[oa].items, o[oa].ready_min, o[oa].served_min, o[oa].in_progress, o[oa].slow], [2, 4, 24, 25, false, true], "order A: first sent→last batch ready 24 / served 25, voided qty excluded");
  eq([o[ob].in_progress, o[ob].ready_min, o[ob].served_min, o[ob].overdue], [true, null, null, true], "order B has an unfinished batch = in progress");
  eq([o[oc].ready_min, o[oc].served_min, o[oc].slow, o[oc].sent_eat], [6, 8, false, "2020-01-15 00:30"], "order C (EAT time 00:30)");
  const d = Object.fromEntries(R.d.dishes.map(x => [x.name_en, x]));
  eq([d["Cheese burger"].qty, d["Cheese burger"].tickets, d["Cheese burger"].avg_ready, d["Cheese burger"].median_ready, d["Cheese burger"].avg_served, d["Cheese burger"].slowest_ready, d["Cheese burger"].slow], [3, 2, 15, 15, 18.5, 20, 1], "dish Cheese burger (cancelled 9 excluded)");
  eq([d["Tea"].qty, d["Tea"].tickets, d["Tea"].avg_ready, d["Tea"].avg_served], [3, 2, 8, 10], "dish Tea (voided 5 and out-of-range 7 excluded)");
  eq([d["Shiro"].qty, d["Shiro"].tickets, d["Shiro"].avg_ready, d["Shiro"].avg_served], [3, 2, 4, 5], "dish Shiro (in-progress ticket counted in qty/tickets, not in averages)");
  const sec = Object.fromEntries(R.d.sections.map(x => [x.name, x])), w = Object.fromEntries(R.d.waiters.map(x => [x.name, x])), hr = Object.fromEntries(R.d.hours.map(x => [x.hour, x]));
  eq([sec["Burger"].tickets, sec["Burger"].avg_ready, sec["Hot drinks"].avg_ready, sec["Fasting"].avg_ready], [2, 15, 8, 4], "by section");
  eq([w["Sara"].tickets, w["Sara"].avg_ready, w["Sara"].avg_served, w["Abebe"].tickets, w["Abebe"].avg_ready, w["Abebe"].slow, !!w["(no waiter)"]], [2, 7, 8.5, 2, 20, 1, true], "by waiter");
  eq([hr[9].tickets, hr[9].avg_ready, hr[0].tickets, hr[0].avg_ready, hr[10].avg_ready], [2, 7, 1, 6, 20], "by hour (EAT)");
  eq(((await A("GET", "/kitchen?from=2020-01-15&to=2020-01-15&slow=25")).d.summary.slow_count), 0, "threshold is configurable (slow=25 → 0 slow)"); ok((await A("GET", "/kitchen?slow=0")).s === 400, "bad threshold rejected"); ok((await A("GET", "/kitchen?from=2020-02-01&to=2020-01-01")).s === 400, "bad range rejected");
  const E = await A("GET", "/kitchen?from=1999-01-01&to=1999-01-02"); ok(E.s === 200 && E.d.summary.tickets === 0 && E.d.orders.length === 0, "empty period → 200 with zero tickets");
  const csv = await A("GET", "/kitchen.csv?from=2020-01-15&to=2020-01-15"); ok(csv.s === 200 && /Order id/.test(csv.d) && csv.d.split("\n").length === 4, "csv has header + 3 orders");
  // bill timing on transactions
  const L = (await A("GET", `/ledger/${oa}`)).d; eq([L.kitchen.state, L.kitchen.total_min, L.kitchen.slow, L.kitchen.batches.length, L.kitchen.batches[0].ready_min, L.kitchen.batches[0].served_min, L.kitchen.batches[1].ready_min], ["served", 25, true, 2, 10, 12, 4], "admin bill detail: order to served 25 min (06:00→06:25), per-batch ready/served");
  const Lb = (await A("GET", `/ledger/${ob}`)).d; eq([Lb.kitchen.state, Lb.kitchen.batches.length, Lb.kitchen.total_min > 1000], ["progress", 2, true], "admin bill detail: in progress (live) for unfinished order, cancelled batch ignored");
  const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10), list = (await A("GET", `/ledger?from=${today}&to=${today}&per=100`)).d; const row = list.rows.find(x => x.id === oa); eq([row && row.kitchen.state, row && row.kitchen.total_min], ["served", 25], "admin bills list carries kitchen timing");
  const C0 = (await K("GET", `/orders/${oc}`)).d; eq([C0.kitchen.timing.state, C0.kitchen.timing.batches.length], ["served", 2], "cashier open bill view: timing present (both batches served)");
  const neverSent = await mk("RN" + Date.now() % 100); ids.push(neverSent); const N = (await A("GET", `/ledger/${neverSent}`)).d; eq([N.kitchen.state, N.kitchen.total_min], ["none", null], "never sent → state none (dash)");
  // regression
  const day = today; for (const p of ["/ledger?from=" + day + "&to=" + day, "/analytics?from=" + day + "&to=" + day, "/days?from=" + day + "&to=" + day, "/voids?from=" + day + "&to=" + day, "/report-filters", "/zreport?day=" + day, "/ledger.csv?from=" + day + "&to=" + day, "/settings"]) { const r = await A("GET", p); ok(r.s === 200, "regression 200 " + p.split("?")[0]); }
  ok((await K("GET", "/receipts")).s === 200, "cashier /receipts 200"); ok((await K("GET", `/orders/${oa}`)).d.kitchen.timing.state === "served", "cashier bill view carries timing");
  for (const id of ids) await K("POST", `/orders/${id}/cancel`, { reason: "test" }).catch(() => {});
  await db.query("DELETE FROM orders WHERE id = ANY($1::int[])", [ids]); const left = (await db.query("SELECT count(*)::int n FROM kitchen_tickets WHERE order_id = ANY($1::int[])", [ids])).rows[0].n; ok(left === 0, "test rows cleaned (cascade)");
  await db.end(); console.log(`kitchen report test: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
