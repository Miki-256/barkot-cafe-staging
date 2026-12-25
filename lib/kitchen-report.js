/* Kitchen speed report (admin-only, read-only). Source: kitchen_tickets + kitchen_items. Dates bucket by the ticket's SENT time in Africa/Addis_Ababa.
   Definitions: to-ready = ready_at (or served_at if the ticket skipped Ready) minus sent_at; to-served = served_at - sent_at. Tickets not finished yet are
   "in progress" (elapsed shown) and EXCLUDED from averages. Cancelled tickets and voided items are excluded. Percentile = nearest rank; median = middle (mean of two). */
"use strict";
const C = require("./core.js");
const { q, json, send, bad } = C;
const EAT = "Africa/Addis_Ababa", SLOW_MIN_DEFAULT = 15, dayRe = /^\d{4}-\d{2}-\d{2}$/;
const r1 = x => x == null ? null : Math.round(x * 10) / 10;
const mins = (a, b) => a && b ? Math.max(0, (new Date(b) - new Date(a)) / 60000) : null;
const avg = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
const med = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const p90 = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.ceil(0.9 * s.length) - 1)]; };
const stat = a => ({ n: a.length, avg: r1(avg(a)), median: r1(med(a)), p90: r1(p90(a)), max: r1(a.length ? Math.max(...a) : null) });
const csvCell = v => { v = v == null ? "" : String(v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };

function build(T, I, slow, nowMs) {
  const items = new Map(); I.forEach(i => { (items.get(i.ticket_id) || items.set(i.ticket_id, []).get(i.ticket_id)).push(i); });
  const tk = T.map(t => {
    const toReadyAt = t.ready_at || t.served_at, it = (items.get(t.id) || []).filter(i => !i.voided);
    const o = { id: t.id, order_id: t.order_id, receipt_no: t.receipt_no, table: t.table_label, waiter: t.waiter_name || "", batch: t.batch_no, status: t.status, sent_at: t.sent_at, sent_eat: t.sent_eat, hour: t.hr,
      prep: mins(t.sent_at, t.preparing_at), ready: mins(t.sent_at, toReadyAt), served: mins(t.sent_at, t.served_at), qty: it.reduce((s, i) => s + i.qty, 0), items: it };
    o.in_progress = o.ready == null; o.elapsed = o.in_progress ? Math.max(0, (nowMs - new Date(t.sent_at)) / 60000) : null; o.slow = o.ready != null && o.ready > slow; o.overdue = o.in_progress && o.elapsed > slow;
    return o;
  });
  const done = tk.filter(x => x.ready != null), pick = (a, k) => a.map(x => x[k]).filter(v => v != null);
  const summary = { tickets: tk.length, finished: done.length, served: tk.filter(x => x.served != null).length, in_progress: tk.filter(x => x.in_progress).length, overdue_in_progress: tk.filter(x => x.overdue).length,
    sent_to_preparing: stat(pick(tk, "prep")), preparing_to_ready: stat(tk.map(x => x.prep != null && x.ready != null ? Math.max(0, x.ready - x.prep) : null).filter(v => v != null)), sent_to_ready: stat(pick(tk, "ready")), sent_to_served: stat(pick(tk, "served")),
    slow_count: tk.filter(x => x.slow).length, within_target_pct: done.length ? Math.round(1000 * done.filter(x => !x.slow).length / done.length) / 10 : null, slow_minutes: slow,
    slowest: done.length ? (s => ({ ticket_id: s.id, order_id: s.order_id, table: s.table, minutes: r1(s.ready) }))(done.reduce((a, b) => b.ready > a.ready ? b : a)) : null };
  // per order: first batch sent -> last batch ready/served (same as the bill view)
  const ob = new Map(); tk.forEach(x => (ob.get(x.order_id) || ob.set(x.order_id, []).get(x.order_id)).push(x));
  const orders = [...ob.entries()].map(([id, a]) => { const f = a[0], t0 = Math.min(...a.map(x => +new Date(x.sent_at))), fin = a.every(x => x.ready != null), sv = a.every(x => x.served != null), end = k => Math.max(...a.map(x => (+new Date(x.sent_at) - t0) / 60000 + x[k]));
    return { order_id: id, receipt_no: f.receipt_no, table: f.table, waiter: f.waiter, batches: a.length, items: a.reduce((s, x) => s + x.qty, 0), sent_eat: f.sent_eat, sent_at: new Date(t0).toISOString(),
      ready_min: fin ? r1(end("ready")) : null, served_min: sv ? r1(end("served")) : null, in_progress: !fin, elapsed_min: !fin ? r1((nowMs - t0) / 60000) : null,
      slow: a.some(x => x.slow) || (fin && end("ready") > slow), overdue: a.some(x => x.overdue) }; }).sort((x, y) => new Date(y.sent_at) - new Date(x.sent_at));
  const group = (keyFn, extra) => { const m = new Map(); tk.forEach(x => keyFn(x).forEach(k => { (m.get(k.key) || m.set(k.key, { k, a: [] }).get(k.key)).a.push(x); })); return [...m.values()].map(({ k, a }) => { const d = a.filter(x => x.ready != null); return Object.assign({ name: k.name }, extra ? extra(k) : {}, { tickets: a.length, avg_ready: r1(avg(pick(d, "ready"))), avg_served: r1(avg(pick(a, "served"))), slow: a.filter(x => x.slow).length }); }); };
  const waiters = group(x => [{ key: x.waiter || "(no waiter)", name: x.waiter || "(no waiter)" }]).sort((a, b) => b.tickets - a.tickets);
  const hours = group(x => [{ key: x.hour, name: String(x.hour).padStart(2, "0") + ":00", hour: x.hour }], k => ({ hour: k.hour })).sort((a, b) => a.hour - b.hour);
  const sections = group(x => [...new Set(x.items.map(i => i.section_en || "—"))].map(s => ({ key: s, name: s }))).sort((a, b) => b.tickets - a.tickets);
  // per dish: every dish on a ticket gets that ticket's batch time
  const dm = new Map(); tk.forEach(x => x.items.forEach(i => { const key = i.item_id != null ? "i" + i.item_id : "n" + i.name_en; const d = dm.get(key) || dm.set(key, { name_en: i.name_en, name_am: i.name_am, name_om: i.name_om, section: i.section_en || "—", qty: 0, tk: new Map() }).get(key); d.qty += i.qty; d.tk.set(x.id, x); }));
  const dishes = [...dm.values()].map(d => { const a = [...d.tk.values()], dr = pick(a.filter(x => x.ready != null), "ready"), ds = pick(a, "served"); return { name_en: d.name_en, name_am: d.name_am, name_om: d.name_om, section: d.section, qty: d.qty, tickets: a.length,
    avg_ready: r1(avg(dr)), median_ready: r1(med(dr)), avg_served: r1(avg(ds)), median_served: r1(med(ds)), slowest_ready: r1(dr.length ? Math.max(...dr) : null), slow: a.filter(x => x.slow).length }; }).sort((a, b) => b.qty - a.qty);
  return { summary, orders, dishes, sections, waiters, hours };
}

/* Per-bill kitchen timing (used on cashier + admin bill views). tickets: rows of kitchen_tickets for ONE order. Cancelled batches are ignored.
   total = first sent_at -> last batch served_at ("served"); if any batch is unfinished: elapsed since first sent ("progress", live); no tickets: "none". */
function orderTiming(tickets, nowMs, slow) {
  slow = slow || SLOW_MIN_DEFAULT; const a = tickets.filter(t => t.status !== "cancelled").sort((x, y) => x.batch_no - y.batch_no);
  if (!a.length) return { state: "none", batches: [], total_min: null, slow_minutes: slow, slow: false };
  const batches = a.map(t => { const rd = t.ready_at || t.served_at, ready = mins(t.sent_at, rd), served = mins(t.sent_at, t.served_at); return { batch_no: t.batch_no, status: t.status, sent_at: t.sent_at, ready_min: r1(ready), served_min: r1(served), elapsed_min: ready == null ? r1(Math.max(0, (nowMs - new Date(t.sent_at)) / 60000)) : null, slow: ready != null ? ready > slow : (nowMs - new Date(t.sent_at)) / 60000 > slow }; });
  const first = Math.min(...a.map(t => +new Date(t.sent_at))), all = a.every(t => t.served_at);
  const total = all ? Math.max(0, (Math.max(...a.map(t => +new Date(t.served_at))) - first) / 60000) : Math.max(0, (nowMs - first) / 60000);
  return { state: all ? "served" : "progress", batches, total_min: r1(total), slow_minutes: slow, slow: batches.some(b => b.slow) || (all && total > slow) };
}
async function timingFor(orderIds) { // Map(order_id -> timing); one query
  const m = new Map(); if (!orderIds.length) return m; const now = Date.now();
  const r = (await q("SELECT order_id,batch_no,status,sent_at,preparing_at,ready_at,served_at FROM kitchen_tickets WHERE order_id = ANY($1::int[]) ORDER BY order_id,batch_no", [orderIds])).rows, by = new Map();
  r.forEach(t => (by.get(t.order_id) || by.set(t.order_id, []).get(t.order_id)).push(t)); orderIds.forEach(id => m.set(id, orderTiming(by.get(id) || [], now)));
  return m;
}

async function handle(req, res, what, u) {
  const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10), from = u.get("from") || today, to = u.get("to") || today;
  if (!dayRe.test(from) || !dayRe.test(to) || from > to) throw bad("Dates must be YYYY-MM-DD and 'from' not after 'to'");
  let slow = SLOW_MIN_DEFAULT; if (u.get("slow")) { slow = Number(u.get("slow")); if (!(slow >= 1 && slow <= 240)) throw bad("slow must be 1 to 240 minutes"); }
  const W = `(t.sent_at AT TIME ZONE '${EAT}')::date BETWEEN $1::date AND $2::date`;
  const T = (await q(`SELECT t.id,t.order_id,t.batch_no,t.status,t.table_label,t.waiter_name,t.sent_at,t.preparing_at,t.ready_at,t.served_at,o.receipt_no,
      to_char(t.sent_at AT TIME ZONE '${EAT}','YYYY-MM-DD HH24:MI') AS sent_eat, EXTRACT(HOUR FROM t.sent_at AT TIME ZONE '${EAT}')::int AS hr
    FROM kitchen_tickets t JOIN orders o ON o.id=t.order_id WHERE ${W} AND t.status<>'cancelled' ORDER BY t.sent_at, t.id LIMIT 5000`, [from, to])).rows;
  const cancelled = (await q(`SELECT count(*)::int AS n FROM kitchen_tickets t WHERE ${W} AND t.status='cancelled'`, [from, to])).rows[0].n;
  const ids = T.map(x => x.id), I = ids.length ? (await q(`SELECT ki.ticket_id, ki.item_id, ki.qty, ki.voided, ki.section_en,
      coalesce(nullif(i.name_en,''),ki.name_en) AS name_en, coalesce(nullif(i.name_am,''),ki.name_am) AS name_am, coalesce(nullif(i.name_om,''),ki.name_om) AS name_om
    FROM kitchen_items ki LEFT JOIN items i ON i.id=ki.item_id WHERE ki.ticket_id = ANY($1::int[])`, [ids])).rows : [];
  const R = build(T, I, slow, Date.now()); R.summary.cancelled_excluded = cancelled;
  if (what === "kitchen.csv") {
    const cols = [["order_id", "Order id"], ["receipt_no", "Receipt no"], ["table", "Table"], ["waiter", "Waiter"], ["batches", "Batches"], ["items", "Items"], ["sent_eat", "Sent (EAT)"], ["ready_min", "Minutes to ready (first sent to last batch)"], ["served_min", "Minutes to served (first sent to last batch)"], ["status", "Status"], ["slow", "Slow (> " + slow + " min)"]];
    return send(res, 200, "\ufeff" + [cols.map(c => c[1]).join(",")].concat(R.orders.map(o => cols.map(c => csvCell(c[0] === "status" ? (o.in_progress ? "in progress" : "done") : c[0] === "slow" ? (o.slow ? "yes" : "no") : o[c[0]])).join(","))).join("\n"), { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=barkot-kitchen-speed.csv", "Cache-Control": "no-store" });
  }
  R.orders.forEach(o => { delete o.sent_at; });
  return json(res, 200, Object.assign({ from, to, slow_minutes: slow, note: "Dish times are ticket time: dishes sent together share the batch time. Unfinished tickets are shown as in progress and excluded from averages." }, R));
}
module.exports = { handle, build, orderTiming, timingFor, SLOW_MIN_DEFAULT };
