/* Manager reports (admin-only, read-only GET endpoints): transaction ledger, analytics, voids, CSV. All SQL is parameterised;
   sort columns come from a whitelist. Times are computed in Africa/Addis_Ababa (EAT). */
"use strict";
const C = require("./core.js");
const { q, json, send, bad, cleanText } = C;
const EAT = "Africa/Addis_Ababa", METHODS = ["cash", "mobile money", "card", "other"], STATUSES = ["open", "paid", "cancelled"];
const dayRe = /^\d{4}-\d{2}-\d{2}$/;
const TS = "COALESCE(o.paid_at,o.cancelled_at,o.opened_at)"; // the bill's "event time": paid, else cancelled, else opened
const LINES = `LEFT JOIN LATERAL (SELECT min(created_at) AS first_line_at, max(created_at) AS last_line_at,
  coalesce(sum(qty) FILTER (WHERE NOT voided),0)::int AS qty, count(*)::int AS lines_n, (count(*) FILTER (WHERE voided))::int AS void_n,
  coalesce(sum(qty*unit_price) FILTER (WHERE voided),0)::int AS void_amt, coalesce(sum(qty*unit_price) FILTER (WHERE NOT voided),0)::int AS sub_live
  FROM order_lines WHERE order_id=o.id) l ON true`;
const SORTS = { ts: TS, receipt: "o.receipt_no", table: "o.table_label", total: "COALESCE(o.total,l.sub_live)", cashier: "o.opened_by", waiter: "o.waiter_name", method: "o.method", status: "o.status", items: "l.qty", opened: "o.opened_at" };
const eatFmt = c => `to_char(${c} AT TIME ZONE '${EAT}','YYYY-MM-DD HH24:MI:SS')`;

function parseFilters(u) {
  const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  const f = { from: u.get("from") || today, to: u.get("to") || today };
  if (!dayRe.test(f.from) || !dayRe.test(f.to) || f.from > f.to) throw bad("Dates must be YYYY-MM-DD and 'from' not after 'to'");
  const t = (k, n) => { const v = u.get(k); return v ? cleanText(v, k, n, false) : ""; };
  f.cashier = t("cashier", 40); f.waiter = t("waiter", 40); f.table = t("table", 20); f.q = t("q", 60).replace(/^#/, "");
  f.method = u.get("method") || ""; if (f.method && !METHODS.includes(f.method)) throw bad("Unknown payment method");
  f.status = u.get("status") || ""; if (f.status && !STATUSES.includes(f.status)) throw bad("Unknown status");
  f.voids = u.get("voids") === "1";
  return f;
}
function where(f, opt = {}) {
  const p = [f.from, f.to], c = [`(${TS} AT TIME ZONE '${EAT}')::date BETWEEN $1::date AND $2::date`], add = v => { p.push(v); return "$" + p.length; };
  if (f.cashier) { const n = add(f.cashier); c.push(`(o.opened_by=${n} OR o.paid_by=${n})`); }
  if (f.waiter) { if (f.waiter === "__none__") c.push("o.waiter_name=''"); else c.push(`o.waiter_name=${add(f.waiter)}`); }
  if (f.table) c.push(`o.table_label=${add(f.table)}`);
  if (f.method) c.push(`o.method=${add(f.method)}`);
  if (f.status && !opt.noStatus) c.push(`o.status=${add(f.status)}`);
  if (f.voids) c.push("EXISTS (SELECT 1 FROM order_lines x WHERE x.order_id=o.id AND x.voided)");
  if (f.q) { const n = add(f.q); c.push(`(position(lower(${n}) in lower(o.table_label||' '||o.opened_by||' '||o.paid_by||' '||o.waiter_name||' '||coalesce(o.receipt_no::text,'')))>0 OR EXISTS (SELECT 1 FROM order_lines x WHERE x.order_id=o.id AND position(lower(${n}) in lower(x.name_om||' '||x.name_am||' '||x.name_en||' '||x.note))>0))`); }
  return { sql: c.join(" AND "), p };
}
const calc = (sub, s) => { const service = Math.round(sub * Number(s.service_pct) / 100), vat = Math.round((sub + service) * Number(s.vat_pct) / 100); return { service, vat, total: sub + service + vat }; };
function rowOut(r, s) {
  const o = { id: r.id, receipt_no: r.receipt_no, table: r.table_label, status: r.status, waiter: r.waiter_name, opened_by: r.opened_by, paid_by: r.paid_by, collected_role: r.payment_taken_by_role || "cashier", authorized_by: r.payment_authorized_by || "", cancelled_by: r.cancelled_by,
    opened_at: r.opened_at, paid_at: r.paid_at, cancelled_at: r.cancelled_at, first_line_at: r.first_line_at, last_line_at: r.last_line_at,
    items: r.qty, lines: r.lines_n, void_lines: r.void_n, void_amount: r.void_amt, subtotal: r.subtotal != null ? r.subtotal : r.sub_live, discount: r.discount,
    service: r.service, vat: r.vat, service_pct: r.service_pct == null ? null : Number(r.service_pct), vat_pct: r.vat_pct == null ? null : Number(r.vat_pct), total: r.total,
    method: r.method, tendered: r.tendered, change: r.change_given, cancel_reason: r.cancel_reason, provisional: false };
  if (r.status === "open") { const c = calc(r.sub_live, s); Object.assign(o, c, { service_pct: Number(s.service_pct), vat_pct: Number(s.vat_pct), provisional: true }); }
  if (r.status === "cancelled") { o.total = null; o.provisional = true; }
  o.value = o.total != null ? o.total : o.subtotal;
  return o;
}
const SELECT = `SELECT o.*, ${TS} AS ts, l.first_line_at, l.last_line_at, l.qty, l.lines_n, l.void_n, l.void_amt, l.sub_live FROM orders o ${LINES}`;
const csvCell = v => { v = v == null ? "" : String(v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
const sendCsv = (res, name, cols, rows) => send(res, 200, "\ufeff" + [cols.map(c => c[1]).join(",")].concat(rows.map(r => cols.map(c => csvCell(r[c[0]])).join(","))).join("\n"), { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename=${name}`, "Cache-Control": "no-store" });

async function handle(req, res, parts) {
  if (req.method !== "GET" && req.method !== "HEAD") return json(res, 405, { error: "Method not allowed" });
  const u = new URL(req.url, "http://x").searchParams, what = parts[0];
  if (what === "report-filters") {
    const [c, w, t] = await Promise.all([q("SELECT name FROM cashiers ORDER BY name"), q("SELECT name FROM waiters ORDER BY name"), q("SELECT table_label FROM (SELECT label AS table_label, sort FROM tables UNION SELECT DISTINCT table_label, 1000000 FROM orders WHERE table_label NOT IN (SELECT label FROM tables)) x ORDER BY sort, table_label")]);
    const cn = new Set(c.rows.map(x => x.name)); (await q("SELECT DISTINCT opened_by AS n FROM orders UNION SELECT DISTINCT paid_by FROM orders")).rows.forEach(x => { if (x.n) cn.add(x.n); });
    const wn = new Set(w.rows.map(x => x.name)); (await q("SELECT DISTINCT waiter_name AS n FROM orders")).rows.forEach(x => { if (x.n) wn.add(x.n); });
    return json(res, 200, { cashiers: [...cn].sort(), waiters: [...wn].sort(), tables: t.rows.map(x => x.table_label), methods: METHODS, statuses: STATUSES });
  }
  const f = parseFilters(u), s = await C.getSettings();
  if (what === "ledger" && parts[1]) { // one bill in full
    const id = C.asId(parts[1]);
    const r = (await q(SELECT + " WHERE o.id=$1", [id])).rows[0]; if (!r) throw bad("Bill not found", 404);
    const lines = (await q("SELECT id,item_id,name_om,name_am,name_en,section_en,unit_price,qty,note,voided,void_reason,voided_by,voided_at,created_by,created_at FROM order_lines WHERE order_id=$1 ORDER BY id", [id])).rows;
    const au = (await q("SELECT ts,role,actor,action,detail FROM audit WHERE order_id=$1 ORDER BY id", [id])).rows;
    const kt = (await require("./kitchen-report.js").timingFor([id])).get(id);
    return json(res, 200, { kitchen: kt, bill: rowOut(r, s), lines: lines.map(l => Object.assign({}, l, { line_total: l.qty * l.unit_price })), audit: au });
  }
  if (what === "ledger") {
    const W = where(f), page = Math.max(1, parseInt(u.get("page") || "1", 10) || 1), per = Math.min(100, Math.max(5, parseInt(u.get("per") || "25", 10) || 25));
    const sortKey = SORTS[u.get("sort")] ? u.get("sort") : "ts", dir = u.get("dir") === "asc" ? "ASC" : "DESC";
    const cnt = (await q(`SELECT count(*)::int AS n FROM orders o ${LINES} WHERE ${W.sql}`, W.p)).rows[0].n;
    const r = await q(`${SELECT} WHERE ${W.sql} ORDER BY ${SORTS[sortKey]} ${dir} NULLS LAST, o.id DESC LIMIT ${per} OFFSET ${(page - 1) * per}`, W.p);
    const tm = await require("./kitchen-report.js").timingFor(r.rows.map(x => x.id));
    return json(res, 200, { total: cnt, page, per, pages: Math.max(1, Math.ceil(cnt / per)), sort: sortKey, dir: dir.toLowerCase(), rows: r.rows.map(x => Object.assign(rowOut(x, s), { kitchen: tm.get(x.id) })) });
  }
  if (what === "ledger.csv") {
    const W = where(f), r = await q(`${SELECT} WHERE ${W.sql} ORDER BY ${TS} DESC, o.id DESC LIMIT 20000`, W.p);
    const t = await q(`SELECT o.id, ${eatFmt("o.opened_at")} AS opened, ${eatFmt("l.first_line_at")} AS first_line, ${eatFmt("l.last_line_at")} AS last_line, ${eatFmt("o.paid_at")} AS paid, ${eatFmt("o.cancelled_at")} AS cancelled FROM orders o ${LINES} WHERE ${W.sql}`, W.p);
    const tm = new Map(t.rows.map(x => [x.id, x]));
    const rows = r.rows.map(x => { const o = rowOut(x, s), z = tm.get(x.id) || {}; return Object.assign(o, { opened_eat: z.opened, first_line_eat: z.first_line, last_line_eat: z.last_line, paid_eat: z.paid, cancelled_eat: z.cancelled }); });
    return sendCsv(res, "barkot-ledger.csv", [["receipt_no", "Receipt no"], ["id", "Bill id"], ["table", "Table"], ["status", "Status"], ["opened_eat", "Bill opened (EAT)"], ["first_line_eat", "First order line entered (EAT)"], ["last_line_eat", "Last order line entered (EAT)"], ["paid_eat", "Paid (EAT)"], ["cancelled_eat", "Cancelled (EAT)"], ["opened_by", "Entered by cashier"], ["paid_by", "Payment collected by"], ["collected_role", "Collected by role"], ["authorized_by", "Manager authorisation"], ["cancelled_by", "Cancelled by"], ["waiter", "Waiter"], ["items", "Items (qty)"], ["void_lines", "Voided lines"], ["void_amount", "Voided ETB"], ["subtotal", "Subtotal"], ["discount", "Discount"], ["service_pct", "Service %"], ["service", "Service"], ["vat_pct", "VAT %"], ["vat", "VAT"], ["total", "Total"], ["method", "Payment method"], ["tendered", "Tendered"], ["change", "Change"], ["cancel_reason", "Cancel reason"]], rows);
  }
  if (what === "lines.csv") {
    const W = where(f), r = await q(`SELECT o.receipt_no, o.id AS bill_id, o.table_label, o.status, o.waiter_name, o.opened_by, o.paid_by, ${eatFmt("l.created_at")} AS added, l.created_by, l.name_om, l.name_am, l.name_en, l.section_en, l.qty, l.unit_price, (l.qty*l.unit_price) AS line_total, l.note, l.voided, l.void_reason, l.voided_by, ${eatFmt("l.voided_at")} AS voided_at, ${eatFmt("o.paid_at")} AS paid FROM order_lines l JOIN orders o ON o.id=l.order_id WHERE ${W.sql} ORDER BY ${TS} DESC, o.id DESC, l.id LIMIT 50000`, W.p);
    return sendCsv(res, "barkot-line-items.csv", [["receipt_no", "Receipt no"], ["bill_id", "Bill id"], ["table_label", "Table"], ["status", "Bill status"], ["added", "Line added (EAT)"], ["created_by", "Added by"], ["name_om", "Afaan Oromo"], ["name_am", "Amharic"], ["name_en", "English"], ["section_en", "Section"], ["qty", "Qty"], ["unit_price", "Unit price"], ["line_total", "Line total"], ["note", "Note"], ["voided", "Voided"], ["void_reason", "Void reason"], ["voided_by", "Voided by"], ["voided_at", "Voided at (EAT)"], ["waiter_name", "Waiter"], ["opened_by", "Bill entered by"], ["paid_by", "Bill paid by"], ["paid", "Bill paid (EAT)"]], r.rows);
  }
  if (what === "voids") {
    const W = where(f, { noStatus: true });
    const [lines, cancelled, edits] = await Promise.all([
      q(`SELECT o.id AS bill_id, o.receipt_no, o.table_label, o.status, o.waiter_name, l.name_om, l.name_am, l.name_en, l.qty, l.unit_price, (l.qty*l.unit_price)::int AS amount, l.void_reason, l.voided_by, l.voided_at, l.created_by, l.created_at FROM order_lines l JOIN orders o ON o.id=l.order_id WHERE l.voided AND ${W.sql} ORDER BY l.voided_at DESC NULLS LAST LIMIT 500`, W.p),
      q(`SELECT o.id AS bill_id, o.receipt_no, o.table_label, o.waiter_name, o.opened_by, o.opened_at, o.cancelled_at, o.cancelled_by, o.cancel_reason, l.sub_live AS value FROM orders o ${LINES} WHERE o.status='cancelled' AND ${W.sql} ORDER BY ${TS} DESC LIMIT 500`, W.p),
      q(`SELECT a.ts, a.actor, o.id AS bill_id, o.receipt_no, o.table_label, a.detail FROM audit a JOIN orders o ON o.id=a.order_id WHERE a.action='edit_qty' AND (a.detail->>'to')::int < (a.detail->>'from')::int AND ${W.sql} ORDER BY a.ts DESC LIMIT 200`, W.p)]);
    return json(res, 200, { lines: lines.rows, cancelled: cancelled.rows, reductions: edits.rows, note: "Discounts are not used by the cashier screen (always 0)." });
  }

  if (what === "kitchen" || what === "kitchen.csv") return require("./kitchen-report.js").handle(req, res, what, u);
  if (what === "days") { // one row per calendar day (EAT) in the range, zero days included; paid bills by paid_at date
    const a = new Date(f.from + "T00:00:00Z"), b = new Date(f.to + "T00:00:00Z"); if ((b - a) / 864e5 > 400) throw bad("Range too long (max 400 days)");
    const B = where(f, { noStatus: true }); // NB: where() already restricts by event time; we re-query by day below with only the remaining filters
    const p = [f.from, f.to], flt = []; if (f.cashier) { p.push(f.cashier); flt.push(`(o.opened_by=$${p.length} OR o.paid_by=$${p.length})`); } if (f.waiter) { if (f.waiter === "__none__") flt.push("o.waiter_name=''"); else { p.push(f.waiter); flt.push(`o.waiter_name=$${p.length}`); } } if (f.table) { p.push(f.table); flt.push(`o.table_label=$${p.length}`); } if (f.method) { p.push(f.method); flt.push(`o.method=$${p.length}`); }
    const X = flt.length ? " AND " + flt.join(" AND ") : "";
    const [paid, items, voids, canc] = await Promise.all([
      q(`SELECT (o.paid_at AT TIME ZONE '${EAT}')::date AS d, count(*)::int bills, sum(o.total)::int revenue, sum(o.subtotal)::int subtotal, sum(o.service)::int service, sum(o.vat)::int vat, sum(o.discount)::int discount, o.method, min(o.paid_at) first_at, max(o.paid_at) last_at FROM orders o WHERE o.status='paid' AND (o.paid_at AT TIME ZONE '${EAT}')::date BETWEEN $1::date AND $2::date${X} GROUP BY 1, o.method`, p),
      q(`SELECT (o.paid_at AT TIME ZONE '${EAT}')::date AS d, sum(l.qty)::int n FROM order_lines l JOIN orders o ON o.id=l.order_id WHERE NOT l.voided AND o.status='paid' AND (o.paid_at AT TIME ZONE '${EAT}')::date BETWEEN $1::date AND $2::date${X} GROUP BY 1`, p),
      q(`SELECT (l.voided_at AT TIME ZONE '${EAT}')::date AS d, count(*)::int n, sum(l.qty*l.unit_price)::int amount FROM order_lines l JOIN orders o ON o.id=l.order_id WHERE l.voided AND (l.voided_at AT TIME ZONE '${EAT}')::date BETWEEN $1::date AND $2::date${X} GROUP BY 1`, p),
      q(`SELECT (o.cancelled_at AT TIME ZONE '${EAT}')::date AS d, count(*)::int n FROM orders o WHERE o.status='cancelled' AND (o.cancelled_at AT TIME ZONE '${EAT}')::date BETWEEN $1::date AND $2::date${X} GROUP BY 1`, p)]);
    const D = {}; for (let t = a; t <= b; t = new Date(+t + 864e5)) { const k = t.toISOString().slice(0, 10); D[k] = { day: k, dow: t.getUTCDay(), bills: 0, revenue: 0, avg_bill: 0, items: 0, void_lines: 0, void_amount: 0, cancelled: 0, methods: {} }; }
    const dk = d => new Date(d).toISOString ? new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) : d;
    paid.rows.forEach(r => { const x = D[dk(r.d)]; if (!x) return; x.bills += r.bills; x.revenue += r.revenue; x.methods[r.method || "other"] = { bills: r.bills, revenue: r.revenue }; });
    items.rows.forEach(r => { const x = D[dk(r.d)]; if (x) x.items = r.n; }); voids.rows.forEach(r => { const x = D[dk(r.d)]; if (x) { x.void_lines = r.n; x.void_amount = r.amount; } }); canc.rows.forEach(r => { const x = D[dk(r.d)]; if (x) x.cancelled = r.n; });
    const days = Object.values(D); days.forEach(x => { x.avg_bill = x.bills ? Math.round(x.revenue / x.bills) : 0; });
    return json(res, 200, { days, today: new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10) });
  }
  if (what === "zreport" || what === "zreport.csv") { // end-of-day report for ONE business day (EAT calendar date)
    const day = u.get("day") || f.from; if (!dayRe.test(day)) throw bad("day must be YYYY-MM-DD");
    const PD = `o.status='paid' AND (o.paid_at AT TIME ZONE '${EAT}')::date=$1::date`, P = [day];
    const dish = "coalesce(nullif(l.name_en,''),nullif(l.name_om,''),l.name_am)";
    const [tot, meth, sec, top, cash, wait, vd, vr, cn, open, first, coll] = await Promise.all([
      q(`SELECT count(*)::int bills, coalesce(sum(subtotal),0)::int gross, coalesce(sum(discount),0)::int discount, coalesce(sum(service),0)::int service, coalesce(sum(vat),0)::int vat, coalesce(sum(total),0)::int total, min(paid_at) first_at, max(paid_at) last_at, min(receipt_no) first_no, max(receipt_no) last_no FROM orders o WHERE ${PD}`, P),
      q(`SELECT coalesce(method,'other') AS name, count(*)::int bills, sum(total)::int amount, coalesce(sum(tendered),0)::int tendered, coalesce(sum(change_given),0)::int change FROM orders o WHERE ${PD} GROUP BY 1 ORDER BY 3 DESC`, P),
      q(`SELECT coalesce(nullif(l.section_en,''),'(none)') AS name, sum(l.qty)::int qty, sum(l.qty*l.unit_price)::int amount FROM order_lines l JOIN orders o ON o.id=l.order_id WHERE NOT l.voided AND ${PD} GROUP BY 1 ORDER BY 3 DESC`, P),
      q(`SELECT ${dish} AS name, sum(l.qty)::int qty, sum(l.qty*l.unit_price)::int amount FROM order_lines l JOIN orders o ON o.id=l.order_id WHERE NOT l.voided AND ${PD} GROUP BY 1 ORDER BY 2 DESC, 3 DESC LIMIT 15`, P),
      q(`SELECT coalesce(nullif(o.paid_by,''),'(unknown)') AS name, count(*)::int bills, sum(total)::int amount FROM orders o WHERE ${PD} GROUP BY 1 ORDER BY 3 DESC`, P),
      q(`SELECT CASE WHEN waiter_name='' THEN '(no waiter)' ELSE waiter_name END AS name, count(*)::int bills, sum(total)::int amount FROM orders o WHERE ${PD} GROUP BY 1 ORDER BY 3 DESC`, P),
      q(`SELECT count(*)::int n, coalesce(sum(l.qty*l.unit_price),0)::int amount FROM order_lines l WHERE l.voided AND (l.voided_at AT TIME ZONE '${EAT}')::date=$1::date`, P),
      q(`SELECT coalesce(nullif(l.void_reason,''),'(no reason)') AS reason, count(*)::int n, sum(l.qty*l.unit_price)::int amount FROM order_lines l WHERE l.voided AND (l.voided_at AT TIME ZONE '${EAT}')::date=$1::date GROUP BY 1 ORDER BY 3 DESC`, P),
      q(`SELECT count(*)::int n, coalesce(sum(x.v),0)::int amount FROM orders o LEFT JOIN LATERAL (SELECT sum(qty*unit_price) v FROM order_lines WHERE order_id=o.id AND NOT voided) x ON true WHERE o.status='cancelled' AND (o.cancelled_at AT TIME ZONE '${EAT}')::date=$1::date`, P),
      q(`SELECT o.id, o.table_label, o.opened_by, o.waiter_name, o.opened_at, coalesce(x.v,0)::int AS value FROM orders o LEFT JOIN LATERAL (SELECT sum(qty*unit_price) v FROM order_lines WHERE order_id=o.id AND NOT voided) x ON true WHERE o.status='open' ORDER BY o.opened_at`),
      q(`SELECT ${eatFmt("min(paid_at)")} AS f, ${eatFmt("max(paid_at)")} AS l FROM orders o WHERE ${PD}`, P),
      q(`SELECT payment_taken_by_role AS role, count(*)::int bills, coalesce(sum(total),0)::int amount, coalesce(sum(total) FILTER (WHERE method='cash'),0)::int cash FROM orders o WHERE ${PD} GROUP BY 1`, P)]);
    const t = tot.rows[0], st = await C.getSettings();
    const z = { day, cafe: st.cafe_name, phone: st.phone, address: st.address, generated_at: new Date().toISOString(), bills: t.bills, first_bill_at: t.first_at, last_bill_at: t.last_at, first_receipt: t.first_no, last_receipt: t.last_no,
      gross: t.gross, discount: t.discount, net_sales: t.gross - t.discount, service: t.service, vat: t.vat, total_collected: t.total, avg_bill: t.bills ? Math.round(t.total / t.bills) : 0,
      voids: { lines: vd.rows[0].n, amount: vd.rows[0].amount, reasons: vr.rows, cancelled_bills: cn.rows[0].n, cancelled_value: cn.rows[0].amount }, methods: meth.rows,
      expected_cash: (meth.rows.find(m => m.name === "cash") || { amount: 0 }).amount, collectors: coll.rows, manager_collected: (coll.rows.find(x => x.role === "manager") || { bills: 0, amount: 0, cash: 0 }), cash_by_cashier: (coll.rows.find(x => x.role === "cashier") || { cash: 0 }).cash, sections: sec.rows, top: top.rows, cashiers: cash.rows, waiters: wait.rows,
      open_now: open.rows, open_value: open.rows.reduce((a, r) => a + r.value, 0), is_today: day === new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10) };
    if (what === "zreport") return json(res, 200, z);
    const rows = [["Report", "End of day (Z) report"], ["Cafe", z.cafe], ["Business day (EAT)", day], ["First bill (EAT)", first.rows[0].f || ""], ["Last bill (EAT)", first.rows[0].l || ""], ["Bills", z.bills], ["Gross sales", z.gross], ["Discounts", z.discount], ["Net sales", z.net_sales], ["Service charge", z.service], ["VAT", z.vat], ["Total collected", z.total_collected], ["Average bill", z.avg_bill],
      ["Voided lines", z.voids.lines], ["Voided ETB", z.voids.amount], ["Cancelled bills", z.voids.cancelled_bills], ["Cancelled ETB", z.voids.cancelled_value], ["Expected cash in drawer", z.expected_cash], ["  of which cash collected by cashiers", z.cash_by_cashier], ["  of which cash collected by manager", z.manager_collected.cash], ["Manager-collected bills", z.manager_collected.bills], ["Manager-collected ETB", z.manager_collected.amount], ["Open tables now", z.open_now.length], ["Open tables value", z.open_value]]
      .map(r => ({ a: r[0], b: r[1], c: "", d: "" }));
    z.methods.forEach(m => rows.push({ a: "Payment: " + m.name, b: m.amount, c: m.bills + " bills", d: "" })); z.voids.reasons.forEach(m => rows.push({ a: "Void reason: " + m.reason, b: m.amount, c: m.n + " lines", d: "" }));
    z.sections.forEach(m => rows.push({ a: "Section: " + m.name, b: m.amount, c: m.qty + " items", d: "" })); z.top.forEach(m => rows.push({ a: "Dish: " + m.name, b: m.amount, c: m.qty + " sold", d: "" }));
    z.cashiers.forEach(m => rows.push({ a: "Cashier: " + m.name, b: m.amount, c: m.bills + " bills", d: "" })); z.waiters.forEach(m => rows.push({ a: "Waiter: " + m.name, b: m.amount, c: m.bills + " bills", d: "" }));
    return sendCsv(res, `barkot-z-report-${day}.csv`, [["a", "Item"], ["b", "Value"], ["c", "Detail"]], rows);
  }
  if (what === "analytics") {
    const B = where(f, { noStatus: true }), P = B.sql + " AND o.status='paid'", pp = B.p;
    const dish = "coalesce(nullif(l.name_en,''),nullif(l.name_om,''),l.name_am)";
    const qs = {
      paid: q(`SELECT count(*)::int bills, coalesce(sum(o.total),0)::int revenue, coalesce(round(avg(o.total)),0)::int avg_bill, coalesce(sum(o.subtotal),0)::int subtotal, coalesce(sum(o.service),0)::int service, coalesce(sum(o.vat),0)::int vat, coalesce(sum(o.discount),0)::int discount FROM orders o WHERE ${P}`, pp),
      items: q(`SELECT coalesce(sum(l.qty),0)::int AS n FROM order_lines l JOIN orders o ON o.id=l.order_id WHERE NOT l.voided AND ${P}`, pp),
      voids: q(`SELECT count(*)::int AS n, coalesce(sum(l.qty*l.unit_price),0)::int AS amount FROM order_lines l JOIN orders o ON o.id=l.order_id WHERE l.voided AND ${B.sql}`, pp),
      status: q(`SELECT o.status, count(*)::int AS n, coalesce(sum(l.sub_live),0)::int AS value FROM orders o ${LINES} WHERE ${B.sql} AND o.status<>'paid' GROUP BY 1`, pp),
      byCollector: q(`SELECT o.paid_by AS name, o.payment_taken_by_role AS role, count(*)::int bills, sum(o.total)::int revenue, coalesce(sum(o.total) FILTER (WHERE o.method='cash'),0)::int cash FROM orders o WHERE ${P} GROUP BY 1,2 ORDER BY 4 DESC`, pp),
      byCashier: q(`SELECT o.paid_by AS name, count(*)::int bills, sum(o.total)::int revenue FROM orders o WHERE ${P} GROUP BY 1 ORDER BY 3 DESC`, pp),
      byEntered: q(`SELECT CASE WHEN l.created_by='' THEN '(unknown)' ELSE l.created_by END AS name, count(DISTINCT o.id)::int bills, sum(l.qty)::int qty, sum(l.qty*l.unit_price)::int revenue FROM order_lines l JOIN orders o ON o.id=l.order_id WHERE NOT l.voided AND ${P} GROUP BY 1 ORDER BY 4 DESC`, pp),
      byWaiter: q(`SELECT CASE WHEN o.waiter_name='' THEN '(no waiter)' ELSE o.waiter_name END AS name, count(*)::int bills, sum(o.total)::int revenue FROM orders o WHERE ${P} GROUP BY 1 ORDER BY 3 DESC`, pp),
      byTable: q(`SELECT o.table_label AS name, count(*)::int bills, sum(o.total)::int revenue FROM orders o WHERE ${P} GROUP BY 1 ORDER BY 3 DESC`, pp),
      byMethod: q(`SELECT o.method AS name, count(*)::int bills, sum(o.total)::int revenue, coalesce(sum(o.tendered),0)::int tendered, coalesce(sum(o.change_given),0)::int change FROM orders o WHERE ${P} GROUP BY 1 ORDER BY 3 DESC`, pp),
      bySection: q(`SELECT coalesce(nullif(l.section_en,''),'(none)') AS name, sum(l.qty)::int qty, sum(l.qty*l.unit_price)::int revenue FROM order_lines l JOIN orders o ON o.id=l.order_id WHERE NOT l.voided AND ${P} GROUP BY 1 ORDER BY 3 DESC`, pp),
      top: q(`SELECT ${dish} AS name, sum(l.qty)::int qty, sum(l.qty*l.unit_price)::int revenue FROM order_lines l JOIN orders o ON o.id=l.order_id WHERE NOT l.voided AND ${P} GROUP BY 1 ORDER BY 2 DESC, 3 DESC LIMIT 15`, pp),
      bottom: q(`WITH sold AS (SELECT l.item_id, sum(l.qty)::int qty, sum(l.qty*l.unit_price)::int revenue FROM order_lines l JOIN orders o ON o.id=l.order_id WHERE NOT l.voided AND ${P} GROUP BY 1) SELECT coalesce(nullif(i.name_en,''),nullif(i.name_om,''),i.name_am) AS name, coalesce(s.qty,0)::int qty, coalesce(s.revenue,0)::int revenue FROM items i LEFT JOIN sold s ON s.item_id=i.id WHERE i.available ORDER BY 2, 1 LIMIT 15`, pp),
      byHour: q(`SELECT EXTRACT(HOUR FROM o.paid_at AT TIME ZONE '${EAT}')::int AS hour, count(*)::int bills, sum(o.total)::int revenue FROM orders o WHERE ${P} GROUP BY 1 ORDER BY 1`, pp),
      byDay: q(`SELECT to_char((o.paid_at AT TIME ZONE '${EAT}')::date,'YYYY-MM-DD') AS day, count(*)::int bills, sum(o.total)::int revenue FROM orders o WHERE ${P} GROUP BY 1 ORDER BY 1`, pp)
    };
    const R = {}; await Promise.all(Object.keys(qs).map(async k => { R[k] = (await qs[k]).rows; }));
    const st = Object.fromEntries(R.status.map(x => [x.status, x])), hours = Array.from({ length: 24 }, (_, h) => Object.assign({ hour: h, bills: 0, revenue: 0 }, R.byHour.find(x => x.hour === h)));
    return json(res, 200, { filters: f, kpi: Object.assign({}, R.paid[0], { items_sold: R.items[0].n, void_lines: R.voids[0].n, void_amount: R.voids[0].amount, open_bills: (st.open || { n: 0 }).n, open_value: (st.open || { value: 0 }).value, cancelled_bills: (st.cancelled || { n: 0 }).n, cancelled_value: (st.cancelled || { value: 0 }).value }),
      byDay: R.byDay, byHour: hours, byCashier: R.byCashier, byCollector: R.byCollector, byEntered: R.byEntered, byWaiter: R.byWaiter, byTable: R.byTable, byMethod: R.byMethod, bySection: R.bySection, top: R.top, bottom: R.bottom,
      note: "Revenue and breakdowns count PAID bills only. Open and cancelled bills are counted separately. The status filter applies to the ledger." });
  }
  return json(res, 404, { error: "Not found" });
}
module.exports = { handle, NAMES: ["days", "zreport", "zreport.csv", "ledger", "ledger.csv", "lines.csv", "analytics", "voids", "report-filters", "kitchen", "kitchen.csv"] };
