/* BARKOT CAFE - kitchen & bar display: tickets derive from order lines, atomic stock deduction on send, waiter ready notifications. */
"use strict";
const C = require("./core.js");
const INV = require("./inventory.js");
const { q, pool, json, bad, readJSON, asId } = C;
const STATUSES = ["new", "preparing", "ready", "served"];

/* Every line routes to ONE station (kitchen or bar). Snapshot taken when added wins. */
const LINES_SQL = `SELECT l.*, coalesce(l.station, it.station, 'kitchen') AS station, true AS kitchen
  FROM order_lines l LEFT JOIN items it ON it.id=l.item_id WHERE l.order_id=$1 ORDER BY l.id`;
const KITCHEN_LINES_SQL = LINES_SQL;
const STATIONS = ["kitchen", "bar"];
/* Commercial unified flow: both Kitchen and Bar support new -> preparing -> ready -> served. */
const FLOW = { kitchen: STATUSES, bar: STATUSES };

/* Push NEW/unsent quantities of an open bill to kitchen/bar tickets (atomic stock deduction inside same transaction!). */
async function sendOrder(orderId, who, key, actorRole) {
  const role = actorRole === "waiter" ? "waiter" : "cashier";
  const c = await pool.connect();
  let result;
  let deductedCount = 0;
  try {
    await c.query("BEGIN");
    const o = (await c.query("SELECT * FROM orders WHERE id=$1 FOR UPDATE", [orderId])).rows[0];
    if (!o) throw bad("Order not found", 404);
    if (key) {
      const d = (await c.query("SELECT id,batch_no,(SELECT count(*)::int FROM kitchen_items WHERE ticket_id=kitchen_tickets.id) AS n FROM kitchen_tickets WHERE order_id=$1 AND send_key IN ($2, $2 || '-bar') ORDER BY id LIMIT 1", [orderId, key])).rows[0];
      if (d) { await c.query("ROLLBACK"); return { ticket_id: d.id, batch_no: d.batch_no, items: d.n, duplicate: true }; }
    }
    if (o.status !== "open") throw bad("This bill is already " + o.status, 409);
    const lines = (await c.query(KITCHEN_LINES_SQL, [orderId])).rows.filter(l => !l.voided);
    const todo = lines.filter(l => l.qty > l.sent_qty);
    if (!todo.length) throw bad(lines.length ? "Everything is already sent" : "Nothing on this bill to send", 409);

    /* Atomic row-locked inventory deduction (sorted IDs, zero overselling, HTTP 409 on shortage). */
    const invRes = await INV.deductForLines(c, orderId, todo, role, who);
    deductedCount = invRes.movements.length;

    let batch = (await c.query("SELECT coalesce(max(batch_no),0) AS n FROM kitchen_tickets WHERE order_id=$1", [orderId])).rows[0].n;
    let first = null;
    const out = {};
    for (const st of STATIONS) {
      const mine = todo.filter(l => l.station === st);
      if (!mine.length) continue;
      batch++;
      const t = (await c.query(
        "INSERT INTO kitchen_tickets(order_id,batch_no,table_label,waiter_id,waiter_name,sent_by,send_key,station) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
        [orderId, batch, o.table_label, o.waiter_id || null, o.waiter_name || "", who, key ? (st === "kitchen" ? key : key + "-bar") : null, st]
      )).rows[0];
      if (!first) first = t;
      out[st] = { ticket_id: t.id, batch_no: batch, items: mine.length };
      for (const l of mine) {
        await c.query(
          "INSERT INTO kitchen_items(ticket_id,line_id,item_id,name_om,name_am,name_en,section_en,qty,note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
          [t.id, l.id, l.item_id, l.name_om, l.name_am, l.name_en, l.section_en, l.qty - l.sent_qty, l.note]
        );
        await c.query("UPDATE order_lines SET sent_qty=qty, station=$2 WHERE id=$1", [l.id, st]);
      }
    }
    await c.query(
      "INSERT INTO order_audit_logs(order_id,action,actor_role,actor_name,details) VALUES ($1,'sent_to_kds',$2,$3,$4)",
      [orderId, role, who, JSON.stringify({ batch, stations: Object.keys(out), lines: todo.length })]
    );
    await C.audit(c, role, who, "send_kitchen", orderId, {
      batch, stations: Object.keys(out), lines: todo.length,
      qty: todo.reduce((a, l) => a + (l.qty - l.sent_qty), 0),
      inventory_deductions: deductedCount,
    });
    await c.query("COMMIT");
    result = { ticket_id: first.id, batch_no: batch, items: todo.length, stations: out, inventory_deductions: deductedCount };
  } catch (e) { try { await c.query("ROLLBACK"); } catch {} throw e; } finally { c.release(); }

  /* Bump versions after commit so live screens and customer auto-86 menu reflect immediately */
  await C.bumpVersion("kitchen_v");
  if (deductedCount > 0) await C.bumpVersion("menu_v");
  return result;
}

/* Keep kitchen consistent when a sent line is voided / reduced */
async function lineVoided(lineId) { await q("UPDATE kitchen_items SET voided=true WHERE line_id=$1", [lineId]); }
async function lineQtyChanged(lineId, newQty) { await q("UPDATE order_lines SET sent_qty=LEAST(sent_qty,$2) WHERE id=$1", [lineId, newQty]); }
async function orderCancelled(orderId) { await q("UPDATE kitchen_tickets SET status='cancelled', updated_at=now() WHERE order_id=$1 AND status IN ('new','preparing','ready')", [orderId]); }

async function snapshot(station) {
  station = station === "bar" ? "bar" : "kitchen";
  const t = (await q(`SELECT id,order_id,batch_no,station,status,table_label,waiter_id,waiter_name,sent_by,sent_at,updated_at,preparing_at,ready_at,served_at,waiter_ack_at,picked_up_at,
      (status='ready' AND waiter_ack_at IS NULL AND ready_at < now() - interval '3 minutes') AS overdue_ready,
      (SELECT count(*)::int FROM kitchen_tickets p WHERE p.order_id=kt.order_id AND p.station=kt.station AND p.batch_no<kt.batch_no) AS prior
    FROM kitchen_tickets kt WHERE station=$1 AND (status IN ('new','preparing','ready') OR updated_at > now() - interval '20 minutes') ORDER BY sent_at, id LIMIT 200`, [station])).rows;
  const ids = t.map(x => x.id);
  const items = ids.length ? (await q(`SELECT ki.ticket_id, ki.id, ki.qty, ki.note, ki.voided, ki.section_en,
      coalesce(nullif(i.name_en,''),ki.name_en) AS name_en, coalesce(nullif(i.name_am,''),ki.name_am) AS name_am, coalesce(nullif(i.name_om,''),ki.name_om) AS name_om
    FROM kitchen_items ki LEFT JOIN items i ON i.id=ki.item_id WHERE ki.ticket_id = ANY($1::int[]) ORDER BY ki.id`, [ids])).rows : [];
  const by = new Map();
  items.forEach(i => {
    (by.get(i.ticket_id) || by.set(i.ticket_id, []).get(i.ticket_id)).push({
      id: i.id, qty: i.qty, note: i.note, voided: i.voided, section: i.section_en,
      name_en: i.name_en, name_am: i.name_am, name_om: i.name_om,
    });
  });
  return { now: new Date().toISOString(), tickets: t.map(x => Object.assign({}, x, { addon: x.prior > 0, station_batch: x.prior + 1, items: by.get(x.id) || [] })) };
}

/* Overdue unacknowledged ready tickets (>3 minutes) for manager/cashier escalation */
async function overdueReadyTickets() {
  const rows = (await q(`SELECT id,order_id,batch_no,station,table_label,waiter_id,waiter_name,ready_at,
      round(extract(epoch FROM (now() - ready_at)) / 60.0, 1)::float AS waiting_min
    FROM kitchen_tickets
    WHERE status='ready' AND waiter_ack_at IS NULL AND ready_at IS NOT NULL AND ready_at < now() - interval '3 minutes'
    ORDER BY ready_at ASC LIMIT 50`)).rows;
  return rows;
}

/* Waiter tickets snapshot (ready alerts + active tickets) */
async function waiterSnapshot(waiterId, showAll) {
  const params = [];
  let filter = "kt.status IN ('new','preparing','ready')";
  if (!showAll && waiterId) {
    params.push(waiterId);
    filter += " AND (kt.waiter_id=$1 OR kt.waiter_id IS NULL)";
  }
  const t = (await q(`SELECT kt.id,kt.order_id,kt.batch_no,kt.station,kt.status,kt.table_label,kt.waiter_id,kt.waiter_name,
      kt.sent_at,kt.preparing_at,kt.ready_at,kt.served_at,kt.waiter_ack_at,kt.picked_up_at,kt.updated_at,
      (kt.status='ready' AND kt.waiter_ack_at IS NULL AND kt.ready_at < now() - interval '3 minutes') AS overdue_ready
    FROM kitchen_tickets kt
    WHERE ${filter}
    ORDER BY CASE kt.status WHEN 'ready' THEN 0 WHEN 'preparing' THEN 1 ELSE 2 END, coalesce(kt.ready_at, kt.sent_at) ASC
    LIMIT 100`, params)).rows;
  const ids = t.map(x => x.id);
  const items = ids.length ? (await q(`SELECT ki.ticket_id, ki.id, ki.qty, ki.note, ki.voided,
      coalesce(nullif(i.name_en,''),ki.name_en) AS name_en, coalesce(nullif(i.name_am,''),ki.name_am) AS name_am, coalesce(nullif(i.name_om,''),ki.name_om) AS name_om
    FROM kitchen_items ki LEFT JOIN items i ON i.id=ki.item_id WHERE ki.ticket_id = ANY($1::int[]) ORDER BY ki.id`, [ids])).rows : [];
  const by = new Map();
  items.forEach(i => {
    (by.get(i.ticket_id) || by.set(i.ticket_id, []).get(i.ticket_id)).push({
      id: i.id, qty: i.qty, note: i.note, voided: i.voided, name_en: i.name_en, name_am: i.name_am, name_om: i.name_om,
    });
  });
  const tickets = t.map(x => Object.assign({}, x, { items: by.get(x.id) || [] }));
  return {
    now: new Date().toISOString(),
    tickets,
    ready_alerts: tickets.filter(x => x.status === "ready"),
    unack_count: tickets.filter(x => x.status === "ready" && !x.waiter_ack_at).length,
  };
}

async function ackTicket(ticketId, waiter) {
  const r = await q(
    "UPDATE kitchen_tickets SET waiter_ack_at=coalesce(waiter_ack_at,now()), updated_at=now() WHERE id=$1 AND status='ready' RETURNING id,order_id,batch_no,station,table_label,waiter_id,waiter_ack_at",
    [ticketId]
  );
  if (!r.rowCount) throw bad("Ready ticket not found", 404);
  await C.audit(null, "waiter", waiter.name, "waiter_ack", r.rows[0].order_id, { ticket_id: ticketId, station: r.rows[0].station, batch: r.rows[0].batch_no });
  await C.bumpVersion("waiter_v");
  return r.rows[0];
}

async function pickupTicket(ticketId, waiter) {
  const r = await q(
    "UPDATE kitchen_tickets SET status='served', waiter_ack_at=coalesce(waiter_ack_at,now()), picked_up_at=coalesce(picked_up_at,now()), served_at=coalesce(served_at,now()), updated_at=now() WHERE id=$1 AND status IN ('ready','preparing') RETURNING id,order_id,batch_no,station,table_label,waiter_id,picked_up_at,served_at",
    [ticketId]
  );
  if (!r.rowCount) throw bad("Ticket is not ready for pickup", 404);
  await C.audit(null, "waiter", waiter.name, "waiter_pickup", r.rows[0].order_id, { ticket_id: ticketId, station: r.rows[0].station, batch: r.rows[0].batch_no });
  await C.bumpVersion("waiter_v");
  await C.bumpVersion("kitchen_v");
  return r.rows[0];
}

/* Kitchen & Bar role API */
async function kitchenApi(req, res, parts, sess) {
  const m = req.method, role = sess.role === "bar" ? "bar" : "kitchen", A = (a, oid, d) => C.audit(null, role, role, a, oid, d);
  if (parts[0] === "state") {
    const s = await C.getSettings();
    return json(res, 200, { csrf: sess.csrf, cafe_name: s.cafe_name, logo: s.logo_upload ? "/uploads/" + s.logo_upload : "/brand/logo-512.png", default_theme: s.default_theme });
  }
  if (parts[0] === "tickets" && !parts[1] && m === "GET") {
    return json(res, 200, Object.assign(await snapshot(role), { v: await C.kitchenVersion() }));
  }
  if (parts[0] === "tickets" && parts[1] && parts[2] === "status" && m === "POST") {
    const id = asId(parts[1]), b = await readJSON(req), st = String(b.status || "");
    if (!FLOW[role].includes(st)) throw bad("Status must be one of " + FLOW[role].join(", "));
    const col = {
      preparing: ", preparing_at=coalesce(preparing_at,now())",
      ready: ", ready_at=coalesce(ready_at,now())",
      served: ", served_at=coalesce(served_at,now())",
    }[st] || "";
    const r = await q(
      `UPDATE kitchen_tickets SET status=$2, updated_at=now()${col} WHERE id=$1 AND station=$3 AND status<>'cancelled' RETURNING id,order_id,batch_no,station,table_label,waiter_id,waiter_name,ready_at`,
      [id, st, role]
    );
    if (!r.rowCount) throw bad("Ticket not found or cancelled", 404);
    const tk = r.rows[0];
    await A(role + "_status", tk.order_id, { batch: tk.batch_no, status: st, waiter_id: tk.waiter_id });
    if (st === "ready") {
      const payload = {
        event: "ticket_ready",
        station: role,
        ticket_id: tk.id,
        order_id: tk.order_id,
        batch_no: tk.batch_no,
        table_label: tk.table_label,
        waiter_id: tk.waiter_id,
        waiter_name: tk.waiter_name,
        ready_at: tk.ready_at,
      };
      await C.bumpVersion("waiter_v", payload);
      return json(res, 200, { ok: true, notified: true, ticket: tk });
    }
    return json(res, 200, { ok: true });
  }
  return json(res, 404, { error: "Not found" });
}

module.exports = {
  LINES_SQL, FLOW, sendOrder, snapshot, kitchenApi,
  lineVoided, lineQtyChanged, orderCancelled, STATUSES,
  overdueReadyTickets, waiterSnapshot, ackTicket, pickupTicket,
};
