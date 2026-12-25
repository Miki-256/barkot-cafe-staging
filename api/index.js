/* BARKOT CAFE - one serverless function: public menu API, cashier API, waiter API, admin API. Static pages live in public/. */
"use strict";
const QRCode = require("qrcode");
const C = require("../lib/core.js");
const K = require("../lib/kitchen.js");
const INV = require("../lib/inventory.js");
const OPS = require("../lib/operations.js");
const IDEM = require("../lib/idempotency.js");
const { q, pool, json, send, bad, readJSON, cleanText, cleanInt, cleanPct, asId, log } = C;

const METHODS = ["cash", "telebirr", "cbe_birr", "card", "split", "mobile money", "other"];
const r0 = Math.round;
function calc(lines, s) {
  const subtotal = lines.filter(l => !l.voided).reduce((a, l) => a + l.unit_price * l.qty, 0);
  const service = r0(subtotal * Number(s.service_pct) / 100);
  const vat = r0((subtotal + service) * Number(s.vat_pct) / 100);
  return { subtotal, service, vat, total: subtotal + service + vat, service_pct: Number(s.service_pct), vat_pct: Number(s.vat_pct) };
}
const photoUrl = i => i.upload ? "/uploads/" + i.upload : (!i.photo_removed && i.photo_default ? "/images/" + i.photo_default : "");
const itemOut = (i, includeInv) => {
  const base = {
    id: i.id, section_id: i.section_id, name_om: i.name_om, name_am: i.name_am, name_en: i.name_en,
    description_en: i.description_en, price: i.price, photo: photoUrl(i),
    has_upload: !!i.upload, has_default: !!i.photo_default, photo_ai: !!i.photo_ai,
    available: i.effective_available !== undefined ? i.effective_available : Boolean(i.available),
    manual_available: i.manual_available !== undefined ? i.manual_available : Boolean(i.available),
    sort: i.sort, price_note: i.price_note, station: i.station || "kitchen",
    track_mode: i.track_mode || "none",
    available_portions: i.available_portions !== undefined ? i.available_portions : null,
    auto_86: i.auto_86 !== false,
    auto_86d: Boolean(i.auto_86d),
    low_stock: Boolean(i.low_stock),
    low_stock_threshold: i.low_stock_threshold != null ? i.low_stock_threshold : 5,
    stock_ingredient_id: i.stock_ingredient_id || null,
  };
  if (includeInv) {
    base.unit_cogs = i.unit_cogs !== undefined ? i.unit_cogs : null;
    base.gross_margin_pct = i.gross_margin_pct !== undefined ? i.gross_margin_pct : null;
  }
  return base;
};
const logoUrl = s => s.logo_upload ? "/uploads/" + s.logo_upload : "/brand/logo-512.png";
const publicSettings = s => ({ cafe_name: s.cafe_name, address: s.address, phone: s.phone, default_lang: s.default_lang, default_theme: s.default_theme === "dark" ? "dark" : "light", currency: s.currency, logo: logoUrl(s) });

async function menuData(forPublic, includeInv) {
  const s = await C.getSettings();
  const [sec, it] = await Promise.all([
    q("SELECT id,slug,name_om,name_am,name_en,sort,visible FROM sections ORDER BY sort,id"),
    q("SELECT * FROM items ORDER BY sort,id"),
  ]);
  let items = await INV.enrichItems(it.rows);
  if (forPublic && s.hide_unavailable) items = items.filter(i => i.effective_available);
  const sections = forPublic ? sec.rows.filter(x => x.visible) : sec.rows;
  return {
    settings: publicSettings(s),
    sections,
    items: items.filter(i => sections.some(x => x.id === i.section_id)).map(i => itemOut(i, !!includeInv)),
  };
}

/* ---------- shared order & receipt helpers ---------- */
async function loadOrder(id, c) {
  const db = c || pool;
  const o = (await db.query("SELECT * FROM orders WHERE id=$1", [id])).rows[0];
  if (!o) throw bad("Order not found", 404);
  const lines = (await db.query("SELECT * FROM order_lines WHERE order_id=$1 ORDER BY id", [id])).rows;
  const s = await C.getSettings(c);
  const discAmt = Number(o.discount_amount || o.discount || 0);
  const tipAmt = Number(o.tip_amount || 0);
  const t = o.status === "paid"
    ? {
        subtotal: Number(o.subtotal || 0),
        discount: discAmt,
        discount_amount: discAmt,
        discount_type: o.discount_type || "fixed",
        discount_pct: Number(o.discount_pct || 0),
        service: Number(o.service || 0),
        service_charge: Number(o.service_charge || o.service || 0),
        vat: Number(o.vat || 0),
        tax_amount: Number(o.tax_amount || o.vat || 0),
        total: Number(o.total || 0),
        tip_amount: tipAmt,
        grand_total_with_tip: Math.round((Number(o.total || 0) + tipAmt) * 100) / 100,
        service_pct: Number(o.service_pct || 0),
        vat_pct: Number(o.vat_pct || 0),
      }
    : OPS.calcTotals(lines, s, o);
  return { order: o, lines, totals: t, cafe: { name: s.cafe_name, address: s.address, phone: s.phone, footer: s.bill_footer, currency: s.currency, logo: logoUrl(s) } };
}
const orderOutBase = d => ({
  order: {
    id: d.order.id, table: d.order.table_label, status: d.order.status,
    guest_count: Number(d.order.guest_count || 1),
    waiter_id: d.order.waiter_id, waiter_name: d.order.waiter_name,
    opened_by: d.order.opened_by, opened_at: d.order.opened_at,
    receipt_no: d.order.receipt_no,
    method: d.order.method,
    payment_method: d.order.payment_method || d.order.method || "",
    payment_breakdown: d.order.payment_breakdown || null,
    tendered: d.order.tendered, change_given: d.order.change_given,
    paid_at: d.order.paid_at, paid_by: d.order.paid_by,
    collected_by_role: d.order.payment_taken_by_role || "cashier",
    discount_type: d.order.discount_type || "fixed",
    discount_pct: Number(d.order.discount_pct || 0),
    discount_amount: Number(d.order.discount_amount || d.order.discount || 0),
    discount_reason: d.order.discount_reason || "",
    discount_approved_by: d.order.discount_approved_by || "",
    tip_amount: Number(d.order.tip_amount || 0),
    tip_waiter_id: d.order.tip_waiter_id || null,
    tip_waiter_name: d.order.tip_waiter_name || "",
    shift_id: d.order.shift_id || null,
    cancel_reason: d.order.cancel_reason || "",
    cancelled_by: d.order.cancelled_by || d.order.canceled_by || "",
    cancelled_at: d.order.cancelled_at || d.order.canceled_at || null,
    stock_disposition: d.order.stock_disposition || "none",
    refund_amount: Number(d.order.refund_amount || 0),
    refund_reason: d.order.refund_reason || "",
    refunded_by: d.order.refunded_by || "",
    refunded_at: d.order.refunded_at || null,
    parent_order_id: d.order.parent_order_id || null,
    split_label: d.order.split_label || "",
  },
  lines: d.lines.map(l => ({
    sent_qty: l.sent_qty, id: l.id, item_id: l.item_id,
    name_om: l.name_om, name_am: l.name_am, name_en: l.name_en,
    unit_price: l.unit_price, qty: l.qty, note: l.note,
    modifiers: Array.isArray(l.modifiers) ? l.modifiers : [],
    voided: l.voided, void_reason: l.void_reason, voided_by: l.voided_by || "",
    stock_disposition: l.stock_disposition || "none",
    comped: Boolean(l.comped), comp_reason: l.comp_reason || "",
    approved_by: l.approved_by || "",
    line_total: l.unit_price * l.qty,
  })),
  totals: d.totals,
  cafe: d.cafe,
});

async function orderOutK(d) {
  const o = orderOutBase(d);
  const [kl, tickets, prepState] = await Promise.all([
    q(K.LINES_SQL, [d.order.id]).then(r => r.rows),
    q("SELECT id,batch_no,station,status,waiter_id,waiter_name,sent_at,updated_at,preparing_at,ready_at,served_at,waiter_ack_at,picked_up_at,(status='ready' AND waiter_ack_at IS NULL AND ready_at < now() - interval '3 minutes') AS overdue_ready FROM kitchen_tickets WHERE order_id=$1 ORDER BY batch_no", [d.order.id]).then(r => r.rows),
    OPS.getOrderPrepState(null, d.order.id),
  ]);
  const km = new Map(kl.map(x => [x.id, x.station]));
  o.lines.forEach(l => { l.station = km.get(l.id) || "kitchen"; l.kitchen = true; });
  o.kitchen = {
    tickets,
    unsent: o.lines.filter(l => !l.voided && l.kitchen && l.qty > l.sent_qty).reduce((a, l) => a + l.qty - l.sent_qty, 0),
  };
  o.kitchen.timing = require("../lib/kitchen-report.js").orderTiming(o.kitchen.tickets, Date.now());
  o.prep_state = { pre_prep: prepState.pre_prep, started_statuses: prepState.started_statuses };
  return o;
}

function buildReceiptText(d) {
  const o = d.order, t = d.totals, cur = d.cafe.currency || "ETB";
  const lines = [
    d.cafe.name,
    d.cafe.address || null,
    d.cafe.phone ? "Tel: " + d.cafe.phone : null,
    "--------------------------------",
    `Bill #${o.id}${o.receipt_no ? "  Receipt #" + o.receipt_no : ""}`,
    `Table: ${o.table_label}${Number(o.guest_count) > 1 ? "  Guests: " + o.guest_count : ""}${o.waiter_name ? "  Waiter: " + o.waiter_name : ""}`,
    o.paid_at ? "Paid: " + new Date(o.paid_at).toLocaleString("en-GB", { timeZone: C.TZ }) : "Status: " + o.status.toUpperCase(),
    "--------------------------------",
  ].filter(Boolean);
  for (const l of d.lines.filter(x => !x.voided)) {
    const tag = l.comped ? " [COMP]" : "";
    lines.push(`${l.qty}x ${l.name_en || l.name_om}${tag}  ${l.comped ? 0 : l.unit_price * l.qty} ${cur}`);
    if (l.note) lines.push("   Note: " + l.note);
  }
  lines.push("--------------------------------");
  lines.push(`Subtotal: ${t.subtotal} ${cur}`);
  if (Number(t.discount_amount || t.discount || 0) > 0) {
    lines.push(`Discount${o.discount_reason ? " (" + o.discount_reason + ")" : ""}: -${t.discount_amount || t.discount} ${cur}`);
  }
  if (t.service > 0) lines.push(`Service (${t.service_pct}%): ${t.service} ${cur}`);
  if (t.vat > 0) lines.push(`VAT (${t.vat_pct}%): ${t.vat} ${cur}`);
  lines.push(`BILL TOTAL: ${t.total} ${cur}`);
  if (Number(t.tip_amount || o.tip_amount || 0) > 0) {
    const tip = Number(t.tip_amount || o.tip_amount || 0);
    lines.push(`Tip${o.tip_waiter_name ? " (" + o.tip_waiter_name + ")" : ""}: ${tip} ${cur}`);
    lines.push(`TOTAL PAID: ${Math.round((t.total + tip) * 100) / 100} ${cur}`);
  }
  if (o.status === "paid") {
    const pm = o.payment_method || o.method;
    if (pm === "split" && Array.isArray(o.payment_breakdown)) {
      lines.push("Paid via: Split Payment");
      for (const p of o.payment_breakdown) lines.push(`  - ${OPS.METHOD_LABELS[p.method] || p.method}: ${p.amount} ${cur}`);
    } else {
      lines.push(`Paid via: ${OPS.METHOD_LABELS[pm] || pm}${o.paid_by ? " (" + o.paid_by + ")" : ""}`);
    }
    if (o.tendered != null) lines.push(`Tendered: ${o.tendered} ${cur}  Change: ${o.change_given || 0} ${cur}`);
  }
  if (Number(o.refund_amount || 0) > 0) {
    lines.push(`REFUNDED: -${o.refund_amount} ${cur}${o.refund_reason ? " (" + o.refund_reason + ")" : ""}`);
  }
  if (d.cafe.footer) lines.push("", d.cafe.footer);
  return lines.join("\n");
}

async function addOrderLine(orderId, cur, b, actorRole, actorName) {
  const itemId = asId(b.item_id);
  const qty = cleanInt(b.qty == null ? 1 : b.qty, "Quantity", 1, 99);
  const mods = Array.isArray(b.modifiers) ? b.modifiers.map(x => cleanText(String(x || ""), "Modifier", 40, false)).filter(Boolean).slice(0, 8) : [];
  const rawNote = cleanText(b.note, "Note", 120, false);
  const note = cleanText([mods.join(", "), rawNote].filter(Boolean).join(mods.length && rawNote ? " — " : ""), "Note", 180, false);
  const it = (await q("SELECT i.*, s.name_en AS sec_en FROM items i JOIN sections s ON s.id=i.section_id WHERE i.id=$1", [itemId])).rows[0];
  if (!it) throw bad("Dish not found", 404);
  const existingUnsent = cur.lines.filter(l => !l.voided && l.item_id === itemId).reduce((a, l) => a + Math.max(0, l.qty - l.sent_qty), 0);
  await INV.checkLineAvailability(itemId, existingUnsent + qty);
  const ex = cur.lines.find(l => !l.voided && l.item_id === itemId && l.note === note);
  if (ex) {
    const nq = ex.qty + qty;
    if (nq > 99) throw bad("Quantity too high");
    await q("UPDATE order_lines SET qty=$2 WHERE id=$1", [ex.id, nq]);
    await C.audit(null, actorRole, actorName, "add_qty", orderId, { item: it.name_en || it.name_om, qty, new_qty: nq });
  } else {
    await q(
      "INSERT INTO order_lines(order_id,item_id,name_om,name_am,name_en,section_id,section_en,unit_price,qty,note,created_by,station,modifiers) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
      [orderId, itemId, it.name_om, it.name_am, it.name_en, it.section_id, it.sec_en, it.price, qty, note, actorName, it.station || "kitchen", JSON.stringify(mods)]
    );
    await C.audit(null, actorRole, actorName, "add_line", orderId, { item: it.name_en || it.name_om, qty, price: it.price, note });
  }
}

async function voidOrRemoveUnsent(orderId, cur, b, actorRole, actorName) {
  const lid = asId(b.line_id);
  const l = cur.lines.find(x => x.id === lid);
  if (!l || l.voided) throw bad("Line not found", 404);
  if (Number(l.sent_qty || 0) === 0 && !String(b.reason || "").trim()) {
    const del = await q("DELETE FROM order_lines WHERE id=$1 AND order_id=$2 AND sent_qty=0 RETURNING id", [lid, orderId]);
    if (!del.rowCount) throw bad("Line was already sent to Kitchen/Bar. Use Void with a reason.", 409);
    await C.audit(null, actorRole, actorName, "remove_unsent_line", orderId, { item: l.name_en || l.name_om, qty: l.qty });
    return { action: "removed_unsent" };
  }
  return await OPS.voidLine(orderId, lid, {
    reason: b.reason,
    manager_pin: b.manager_pin,
    stock_disposition: b.stock_disposition,
    actorRole,
    actorName,
  });
}

async function editOrVoidLine(orderId, cur, b, actorRole, actorName) {
  const lid = asId(b.line_id);
  const l = cur.lines.find(x => x.id === lid);
  if (!l || l.voided) throw bad("Line not found", 404);
  const sentQty = Number(l.sent_qty || 0);

  // Unsent draft line removal (never fired to Kitchen/Bar -> NO reason or Manager PIN required!)
  if (sentQty === 0 && ((b.void === true && !String(b.reason || "").trim()) || ("qty" in b && Number(b.qty) === 0))) {
    const del = await q("DELETE FROM order_lines WHERE id=$1 AND order_id=$2 AND sent_qty=0 RETURNING id", [lid, orderId]);
    if (!del.rowCount) throw bad("Line was already sent to Kitchen/Bar. Use Void with a reason.", 409);
    await C.audit(null, actorRole, actorName, "remove_unsent_line", orderId, { item: l.name_en || l.name_om, qty: l.qty });
    return { action: "removed_unsent" };
  }

  if (b.void === true) {
    return await OPS.voidLine(orderId, lid, {
      reason: b.reason,
      actorRole,
      actorName,
      manager_pin: b.manager_pin,
      stock_disposition: b.stock_disposition,
    });
  }
  if ("qty" in b) {
    const nq = cleanInt(b.qty, "Quantity", 1, 99);
    if (nq !== l.qty) {
      const cutsIntoSent = nq < sentQty;
      const reason = cleanText(b.reason, "Reason", 120, cutsIntoSent);
      if (cutsIntoSent) {
        const prep = await OPS.getLinePrepState(null, lid);
        if (!prep.pre_prep) {
          await OPS.verifyManagerAuthorization(actorRole, actorName, b.manager_pin, orderId, "Reduce quantity on post-prep item");
        }
      }
      if (nq > l.qty && l.item_id) {
        const otherUnsent = cur.lines.filter(x => !x.voided && x.id !== lid && x.item_id === l.item_id).reduce((a, x) => a + Math.max(0, x.qty - x.sent_qty), 0);
        await INV.checkLineAvailability(l.item_id, otherUnsent + Math.max(0, nq - sentQty));
      }
      await q("UPDATE order_lines SET qty=$2 WHERE id=$1", [lid, nq]);
      await K.lineQtyChanged(lid, nq);
      await C.audit(null, actorRole, actorName, "edit_qty", orderId, { item: l.name_en || l.name_om, from: l.qty, to: nq, sent_qty: sentQty, reason });
    }
  }
  if ("note" in b) {
    const note = cleanText(b.note, "Note", 180, false);
    await q("UPDATE order_lines SET note=$2 WHERE id=$1", [lid, note]);
    await C.audit(null, actorRole, actorName, "edit_note", orderId, { item: l.name_en || l.name_om, note });
  }
  return { action: "edit" };
}

async function payOrder(orderId, methodRaw, tenderedInput, actorRole, actorName, paidByLabel, takenByRole, authBy, extra = {}) {
  const method = OPS.normalizeMethod(methodRaw);
  if (!METHODS.includes(method)) throw bad("Choose a valid payment method");
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(7001)");
    const d = await loadOrder(orderId, c);
    if (d.order.status !== "open") throw bad("This bill is already " + d.order.status, 409);
    const active = d.lines.filter(l => !l.voided);
    if (!active.length) throw bad("There are no items on this bill");
    const settings = await C.getSettings(c);
    const t = OPS.calcTotals(d.lines, settings, d.order);

    // Tip calculation (excluded from revenue/COGS/tax; tracked per waiter)
    let tipAmount = 0;
    if (extra.tip_amount != null && extra.tip_amount !== "") {
      tipAmount = Math.round(C.cleanDecimal(extra.tip_amount, "Tip amount", 0, 10000000, true) * 100) / 100;
    } else if (extra.tip_pct != null && extra.tip_pct !== "") {
      const tp = C.cleanDecimal(extra.tip_pct, "Tip %", 0, 100, true);
      tipAmount = Math.round((t.total * tp / 100) * 100) / 100;
    }
    let tipWaiterId = d.order.waiter_id || null;
    let tipWaiterName = d.order.waiter_name || "";
    if (extra.tip_waiter_id != null && extra.tip_waiter_id !== "") {
      tipWaiterId = asId(extra.tip_waiter_id);
      const wr = (await c.query("SELECT id, name FROM waiters WHERE id=$1", [tipWaiterId])).rows[0];
      if (wr) tipWaiterName = wr.name;
    }
    const payable = Math.round((t.total + tipAmount) * 100) / 100;

    // Multi-tender split payment validation
    let breakdown = null;
    let tendered = null, change = null;
    if (method === "split") {
      const parts = Array.isArray(extra.payment_breakdown) ? extra.payment_breakdown : [];
      if (parts.length < 2) throw bad("Split payment requires at least 2 payment methods");
      let sum = 0;
      breakdown = parts.map(p => {
        const pm = OPS.normalizeMethod(p.method);
        if (!OPS.SINGLE_PAYMENT_METHODS.includes(pm)) throw bad("Invalid split payment method: " + p.method);
        const amt = Math.round(C.cleanDecimal(p.amount, "Split amount", 0.01, 100000000, false) * 100) / 100;
        sum = Math.round((sum + amt) * 100) / 100;
        return { method: pm, amount: amt };
      });
      if (Math.abs(sum - payable) > 0.05) {
        throw bad(`Split payments (${sum}) must equal total payable including tip (${payable})`);
      }
    } else if (method === "cash") {
      tendered = tenderedInput == null || tenderedInput === "" ? Math.round(payable) : C.cleanDecimal(tenderedInput, "Amount tendered", 0, 100000000, true);
      if (tendered + 0.01 < payable) throw bad("Amount tendered is less than the total due (" + payable + ")");
      change = Math.round((tendered - payable) * 100) / 100;
    }

    // Attach currently open shift (if any)
    const openSh = await OPS.getOpenShift(c);
    const shiftId = openSh ? openSh.id : null;

    const rn = (await c.query("SELECT coalesce(max(receipt_no),0)+1 AS n FROM orders")).rows[0].n;
    await c.query(
      `UPDATE orders SET status='paid', receipt_no=$2, subtotal=$3, discount=$4::int, discount_amount=$4::numeric,
        service_pct=$5::numeric, vat_pct=$6::numeric, service=$7::int, service_charge=$7::numeric, vat=$8::int, tax_amount=$8::numeric, total=$9::int,
        tip_amount=$10::numeric, tip_waiter_id=$11, tip_waiter_name=$12,
        method=$13::text, payment_method=$13::text, payment_breakdown=$14,
        tendered=$15, change_given=$16, paid_at=now(), paid_by=$17,
        payment_taken_by_role=$18, payment_authorized_by=$19, shift_id=$20
       WHERE id=$1`,
      [
        orderId, rn, t.subtotal, t.discount,
        t.service_pct, t.vat_pct, t.service, t.vat, t.total,
        tipAmount, tipWaiterId, tipWaiterName,
        method, breakdown ? JSON.stringify(breakdown) : null,
        tendered != null ? Math.round(tendered) : null, change != null ? Math.round(change) : null,
        paidByLabel, takenByRole, authBy || "", shiftId,
      ]
    );
    // Mark table as needing cleaning (unless caller explicitly wants immediate clean)
    const nextFloor = extra.mark_clean === true ? "available" : "cleaning";
    await c.query(
      "UPDATE tables SET floor_status=$2, guest_count=CASE WHEN $2='available' THEN 0 ELSE guest_count END, updated_at=now() WHERE label=$1",
      [d.order.table_label, nextFloor]
    );

    await OPS.logOp(c, {
      order_id: orderId, action: "paid", actor_role: actorRole, actor_name: actorName,
      approved_by: authBy || "", amount_delta: t.total,
      details: { receipt_no: rn, method, total: t.total, tip_amount: tipAmount, payment_breakdown: breakdown, shift_id: shiftId },
    });
    if (tipAmount > 0) {
      await OPS.logOp(c, {
        order_id: orderId, action: "tip_added", actor_role: actorRole, actor_name: actorName,
        amount_delta: tipAmount, details: { waiter_id: tipWaiterId, waiter_name: tipWaiterName, method },
      });
    }
    if (openSh) {
      const sum = await OPS.computeShiftSummary(c, openSh);
      await c.query("UPDATE pos_shifts SET expected_cash=$2, total_sales=$3, total_tips=$4, bills_count=$5 WHERE id=$1",
        [openSh.id, sum.expected_cash, sum.total_sales, sum.total_tips, sum.bills_count]);
    }
    await C.audit(c, actorRole, actorName, "pay", orderId, { receipt_no: rn, total: t.total, tip: tipAmount, method, tendered, change, collected_by: paidByLabel, role: takenByRole, entered_by: d.order.opened_by });
    await c.query("COMMIT");
    return rn;
  } catch (e) { try { await c.query("ROLLBACK"); } catch {} throw e; } finally { c.release(); }
}

async function buildTablesState(S) {
  const [openRes, TRes, readyRes] = await Promise.all([
    q(`SELECT o.id,o.table_label,o.waiter_id,o.waiter_name,o.opened_at,o.guest_count,o.discount_amount,o.discount,o.discount_type,o.discount_pct,o.parent_order_id,o.split_label,
       (SELECT coalesce(sum(unit_price*qty) FILTER (WHERE NOT voided AND NOT comped),0) FROM order_lines WHERE order_id=o.id)::int AS sub,
       (SELECT count(*) FROM order_lines WHERE order_id=o.id AND NOT voided)::int AS n
       FROM orders o WHERE status='open'`),
    q("SELECT label,seats,zone,active,floor_status,guest_count,status_note FROM tables ORDER BY sort,id"),
    q(`SELECT order_id,
       count(*) FILTER (WHERE status='new')::int AS new_count,
       count(*) FILTER (WHERE status='preparing')::int AS prep_count,
       count(*) FILTER (WHERE status='ready')::int AS ready_count,
       count(*) FILTER (WHERE status='ready' AND waiter_ack_at IS NULL)::int AS unack_ready_count
       FROM kitchen_tickets WHERE status IN ('new','preparing','ready') GROUP BY order_id`),
  ]);
  const readyMap = new Map(readyRes.rows.map(r => [r.order_id, r]));
  const byT = new Map(openRes.rows.map(o => [o.table_label, o]));
  const T = TRes.rows, known = new Set(T.map(x => x.label));
  openRes.rows.forEach(o => { if (!known.has(o.table_label)) T.push({ label: o.table_label, seats: null, zone: o.parent_order_id ? "Split" : "", active: false, floor_status: "occupied", guest_count: o.guest_count || 1, status_note: "" }); });
  return T.filter(t => t.active || byT.has(t.label)).map(t => {
    const o = byT.get(t.label);
    const dbStatus = t.floor_status || "available";
    const base = { label: t.label, seats: t.seats, zone: t.zone, inactive: !t.active, status_note: t.status_note || "" };
    if (!o) {
      return Object.assign(base, {
        free: true, ready_count: 0, unack_ready_count: 0, kds_new_count: 0, kds_prep_count: 0,
        floor_status: dbStatus === "cleaning" ? "cleaning" : "available",
        guest_count: 0,
      });
    }
    const disc = o.discount_type === "comp" ? o.sub : (o.discount_type === "percent" ? r0(o.sub * Number(o.discount_pct || 0) / 100) : Math.min(o.sub, r0(Number(o.discount_amount || o.discount || 0))));
    const baseTax = Math.max(0, o.sub - disc);
    const svc = r0(baseTax * S.service_pct / 100);
    const total = baseTax + svc + r0((baseTax + svc) * S.vat_pct / 100);
    const rm = readyMap.get(o.id) || { new_count: 0, prep_count: 0, ready_count: 0, unack_ready_count: 0 };
    let liveStatus = "occupied";
    if (dbStatus === "bill_requested") liveStatus = "bill_requested";
    else if (rm.ready_count > 0) liveStatus = "ready";
    else if (rm.prep_count > 0 || rm.new_count > 0) liveStatus = "in_kitchen";
    return Object.assign(base, {
      free: false, order_id: o.id, total, items: o.n,
      waiter_id: o.waiter_id, waiter: o.waiter_name, opened_at: o.opened_at,
      guest_count: Number(o.guest_count || 1),
      discount_amount: disc,
      floor_status: liveStatus,
      kds_new_count: rm.new_count, kds_prep_count: rm.prep_count,
      ready_count: rm.ready_count, unack_ready_count: rm.unack_ready_count,
      parent_order_id: o.parent_order_id || null,
      split_label: o.split_label || "",
      is_split: !!o.parent_order_id,
    });
  });
}

/* Manager takeover: admin PIN authorises ONE payment */
const mgrSig = p => C.crypto.createHmac("sha256", C.SECRET).update("barkot-mgr|" + p).digest("hex");
function mgrToken(orderId, cashier) { const p = Buffer.from(JSON.stringify({ o: orderId, c: cashier, n: C.crypto.randomBytes(12).toString("hex"), exp: Date.now() + 120000 })).toString("base64url"); return p + "." + mgrSig(p); }
async function useMgrToken(t, orderId, cashier) {
  const m = /^([A-Za-z0-9_-]{20,300})\.([a-f0-9]{64})$/.exec(String(t || "")); if (!m || mgrSig(m[1]) !== m[2]) throw bad("Manager authorisation is invalid. Ask the manager to enter the PIN again.", 403);
  let p; try { p = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8")); } catch { throw bad("Manager authorisation is invalid", 403); }
  if (!(p.exp > Date.now()) || p.o !== orderId || p.c !== cashier) throw bad("Manager authorisation expired or for another bill. Enter the PIN again.", 403);
  const r = await q("INSERT INTO revoked_sessions(hash,exp) VALUES ($1, now() + interval '10 minutes') ON CONFLICT DO NOTHING RETURNING hash", [C.tokenHash(t)]);
  if (!r.rowCount) throw bad("This manager authorisation was already used", 403);
}


/* ---------- shared shift endpoints helper ---------- */
async function handleShiftRoutes(req, res, parts, sess) {
  const m = req.method, who = sess.name || sess.role;
  // parts starts right after "shifts"
  if (!parts[0] && m === "GET") {
    const open = await OPS.getOpenShift();
    const current = open ? await OPS.computeShiftSummary(null, open) : null;
    const recent = (await q("SELECT * FROM pos_shifts ORDER BY opened_at DESC LIMIT 30")).rows;
    return json(res, 200, { open_shift: current, shifts: recent });
  }
  if (parts[0] === "current" && m === "GET") {
    const open = await OPS.getOpenShift();
    return json(res, 200, { open_shift: open ? await OPS.computeShiftSummary(null, open) : null });
  }
  if (parts[0] === "open" && m === "POST") {
    const b = await readJSON(req);
    const sh = await OPS.openShift({ cashier_id: sess.id || null, cashier_name: who, opening_cash: b.opening_cash });
    return json(res, 201, { shift: sh, summary: await OPS.computeShiftSummary(null, sh) });
  }
  if (parts[0]) {
    const sid = asId(parts[0]), sub = parts[1];
    if (sub === "zreport" && m === "GET") {
      const sh = (await q("SELECT * FROM pos_shifts WHERE id=$1", [sid])).rows[0];
      if (!sh) throw bad("Shift not found", 404);
      const sum = await OPS.computeShiftSummary(null, sh);
      return json(res, 200, { shift: sh, zreport: Object.assign({}, sum, { notes: sh.notes, closed_by: sh.closed_by }) });
    }
    if (sub === "movement" && m === "POST") {
      const b = await readJSON(req);
      return json(res, 201, await OPS.addCashMovement(sid, { type: b.type, amount: b.amount, reason: b.reason, actor_name: who, actor_role: sess.role }));
    }
    if (sub === "close" && m === "POST") {
      const b = await readJSON(req);
      return json(res, 200, await OPS.closeShift(sid, { counted_cash: b.counted_cash, notes: b.notes, closed_by: who, actor_role: sess.role }));
    }
  }
  return json(res, 404, { error: "Not found" });
}

/* ---------- cashier ---------- */
async function cashierApi(req, res, parts, sess) {
  const m = req.method, S = await C.getSettings(), who = sess.name;
  const A = (a, oid, d) => C.audit(null, "cashier", who, a, oid, d);
  if (parts[0] === "shifts") return await handleShiftRoutes(req, res, parts.slice(1), sess);
  if (parts[0] === "sop" && m === "GET") return json(res, 200, { sop: OPS.SOP_GUIDE, reason_codes: OPS.REASON_CODES, quick_modifiers: OPS.QUICK_MODIFIERS });
  if (parts[0] === "tables" && parts[1] && parts[2] === "status" && m === "POST") { const b = await readJSON(req); return json(res, 200, await OPS.setTableFloorStatus(decodeURIComponent(parts[1]), String(b.status || ""), "cashier", who, b.note, b.guest_count)); }
  if (parts[0] === "shift" && m === "GET") {
    const r = (await q("SELECT count(*)::int bills, coalesce(sum(total),0)::int total, coalesce(sum(total) FILTER (WHERE method='cash'),0)::int cash, min(paid_at) first_at FROM orders WHERE status='paid' AND paid_by=$1 AND (paid_at AT TIME ZONE 'Africa/Addis_Ababa')::date=(now() AT TIME ZONE 'Africa/Addis_Ababa')::date", [who])).rows[0];
    const o = (await q("SELECT count(*)::int n FROM orders WHERE status='open'")).rows[0].n, v = (await q("SELECT count(*)::int n FROM order_lines WHERE voided AND voided_by=$1 AND (voided_at AT TIME ZONE 'Africa/Addis_Ababa')::date=(now() AT TIME ZONE 'Africa/Addis_Ababa')::date", [who])).rows[0].n;
    return json(res, 200, Object.assign(r, { open_tables: o, voids: v, avg: r.bills ? Math.round(r.total / r.bills) : 0 }));
  }
  if (parts[0] === "state") {
    const [tables, waiters, overdueReady] = await Promise.all([
      buildTablesState(S),
      q("SELECT id,name,zone,can_take_payment FROM waiters WHERE active ORDER BY id").then(r => r.rows),
      K.overdueReadyTickets(),
    ]);
    const openSh = await OPS.getOpenShift();
    const openShiftSum = openSh ? await OPS.computeShiftSummary(null, openSh) : null;
    return json(res, 200, { me: { name: who }, csrf: sess.csrf, settings: publicSettings(S), service_pct: S.service_pct, vat_pct: S.vat_pct, payment_mode: S.payment_mode === "manager" ? "manager" : "cashier", tables, waiters, methods: METHODS, method_labels: OPS.METHOD_LABELS, reason_codes: OPS.REASON_CODES, quick_modifiers: OPS.QUICK_MODIFIERS, open_shift: openShiftSum, overdue_ready: overdueReady });
  }
  if (parts[0] === "menu" && m === "GET") {
    const d = await menuData(false, false);
    d.unavailable = d.items.filter(i => !i.available).map(i => i.id);
    d.items = d.items.filter(i => i.available);
    return json(res, 200, d);
  }
  if (parts[0] === "manager-auth" && m === "POST") {
    const b = await readJSON(req), oid = asId(b.order_id), pin = String(b.pin || ""), key = "cashier:" + who.toLowerCase(), bucket = "mgr_fail";
    const wait = await C.loginWait(bucket, key); if (wait) return json(res, 429, { error: `Too many attempts. Try again in ${Math.ceil(wait / 60)} min.` }, { "Retry-After": String(wait) });
    const a = (await q("SELECT value FROM settings WHERE key='admin_auth'")).rows[0], ok = /^\d{4,6}$/.test(pin) && !!a && C.verifyPin(pin, a.value.hash);
    if (!ok) { await C.addHit(bucket, key); await A("manager_auth_failed", oid, {}); await new Promise(r => setTimeout(r, 400)); return json(res, 401, { error: "Wrong manager PIN" }); }
    await q("DELETE FROM rate_hits WHERE bucket=$1 AND key=$2", [bucket, key]); await A("manager_auth_ok", oid, {});
    return json(res, 200, { token: mgrToken(oid, who) });
  }
  if (parts[0] === "receipts" && m === "GET") {
    const r = await q("SELECT id,receipt_no,table_label,total,method,paid_at,paid_by,payment_taken_by_role FROM orders WHERE status='paid' ORDER BY paid_at DESC LIMIT 30");
    const tm = await require("../lib/kitchen-report.js").timingFor(r.rows.map(x => x.id));
    return json(res, 200, { receipts: r.rows.map(x => Object.assign({}, x, { kitchen: tm.get(x.id) })) });
  }
  if (parts[0] === "orders" && !parts[1] && m === "POST") {
    const b = await readJSON(req);
    const table = cleanText(b.table, "Table", 20, true);
    let wid = null, wname = "";
    if (b.waiter_id != null && b.waiter_id !== "") { wid = asId(b.waiter_id); const w = await q("SELECT name FROM waiters WHERE id=$1 AND active", [wid]); if (!w.rowCount) throw bad("Waiter not found"); wname = w.rows[0].name; }
    try {
      const gc = b.guest_count != null ? cleanInt(b.guest_count, "Guest count", 1, 99) : 1;
      const r = await q("INSERT INTO orders(table_label,waiter_id,waiter_name,opened_by,cashier_id,guest_count) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id", [table, wid, wname, who, sess.id, gc]);
      await q("UPDATE tables SET floor_status='occupied', guest_count=$2, updated_at=now() WHERE label=$1", [table, gc]);
      await OPS.logOp(null, { order_id: r.rows[0].id, action: "created", actor_role: "cashier", actor_name: who, details: { table, waiter: wname, guest_count: gc } });
      await A("open_table", r.rows[0].id, { table, waiter: wname, guest_count: gc });
      return json(res, 201, { id: r.rows[0].id });
    } catch (e) {
      if (e.code === "23505") { const ex = await q("SELECT id FROM orders WHERE table_label=$1 AND status='open'", [table]); return json(res, 409, { error: "Table already open", id: ex.rows[0] && ex.rows[0].id }); }
      throw e;
    }
  }
  if (parts[0] === "orders" && parts[1]) {
    const id = asId(parts[1]), act = parts[2];
    if (!act && m === "GET") return json(res, 200, await orderOutK(await loadOrder(id)));
    if (act === "receipt" && m === "GET") { const d = await loadOrder(id); return json(res, 200, Object.assign(orderOutBase(d), { receipt_text: buildReceiptText(d) })); }
    const cur = await loadOrder(id);
    if (m !== "POST") return json(res, 405, { error: "Method not allowed" });
    if (act === "refund" && m === "POST") {
      const b = await readJSON(req);
      const r = await OPS.refundOrder(id, { reason: b.reason, refund_amount: b.refund_amount, restock: b.restock === true, manager_pin: b.manager_pin, actorRole: "cashier", actorName: who });
      return json(res, 200, Object.assign(r, await orderOutK(await loadOrder(id))));
    }
    if (cur.order.status !== "open") throw bad("This bill is already " + cur.order.status, 409);
    const b = await readJSON(req);
    if (act === "lines") { await addOrderLine(id, cur, b, "cashier", who); return json(res, 200, await orderOutK(await loadOrder(id))); }
    if (act === "send") {
      const key = b && b.key != null ? String(b.key) : "";
      if (key && !/^[A-Za-z0-9_-]{8,64}$/.test(key)) throw bad("Invalid send key");
      const r = await K.sendOrder(id, who, key || null, "cashier");
      return json(res, 200, Object.assign({ sent: r }, await orderOutK(await loadOrder(id))));
    }
    if (act === "line") {
      const invResult = await editOrVoidLine(id, cur, b, "cashier", who);
      return json(res, 200, Object.assign({ inventory: invResult }, await orderOutK(await loadOrder(id))));
    }
    if (act === "void-item") {
      const lid = asId(b.line_id);
      const invResult = await OPS.voidLine(id, lid, { reason: b.reason, manager_pin: b.manager_pin, stock_disposition: b.stock_disposition, actorRole: "cashier", actorName: who });
      return json(res, 200, Object.assign({ inventory: invResult }, await orderOutK(await loadOrder(id))));
    }
    if (act === "comp-item") {
      const r = await OPS.compLine(id, asId(b.line_id), { reason: b.reason, manager_pin: b.manager_pin, actorRole: "cashier", actorName: who });
      return json(res, 200, Object.assign(r, await orderOutK(await loadOrder(id))));
    }
    if (act === "discount") {
      const r = await OPS.applyDiscount(id, { type: b.type, value: b.value, percent: b.percent, amount: b.amount, reason: b.reason, manager_pin: b.manager_pin, actorRole: "cashier", actorName: who });
      return json(res, 200, Object.assign(r, await orderOutK(await loadOrder(id))));
    }
    if (act === "split") {
      return json(res, 200, await OPS.splitBill(id, { mode: b.mode, ways: b.ways, tip_amount: b.tip_amount, items: b.items, line_ids: b.line_ids, actorRole: "cashier", actorName: who }));
    }
    if (act === "request-bill") {
      await OPS.setTableFloorStatus(cur.order.table_label, "bill_requested", "cashier", who, b.note || "");
      return json(res, 200, Object.assign({ ok: true, floor_status: "bill_requested" }, await orderOutK(await loadOrder(id))));
    }
    if (act === "guests") {
      const gc = cleanInt(b.guest_count, "Guest count", 1, 99);
      await q("UPDATE orders SET guest_count=$2 WHERE id=$1", [id, gc]);
      await q("UPDATE tables SET guest_count=$2, updated_at=now() WHERE label=$1", [cur.order.table_label, gc]);
      return json(res, 200, await orderOutK(await loadOrder(id)));
    }
    if (act === "waiter") {
      let wid = null, wname = "";
      if (b.waiter_id != null && b.waiter_id !== "") { wid = asId(b.waiter_id); const w = await q("SELECT name FROM waiters WHERE id=$1 AND active", [wid]); if (!w.rowCount) throw bad("Waiter not found"); wname = w.rows[0].name; }
      await q("UPDATE orders SET waiter_id=$2, waiter_name=$3 WHERE id=$1", [id, wid, wname]);
      await A("set_waiter", id, { waiter: wname });
      return json(res, 200, await orderOutK(await loadOrder(id)));
    }
    if (act === "move" || act === "transfer-table") {
      await OPS.transferTable(id, b.table || b.target_table || b.to_table, "cashier", who);
      return json(res, 200, await orderOutK(await loadOrder(id)));
    }
    if (act === "cancel") {
      const r = await OPS.cancelOrder(id, { reason: b.reason, manager_pin: b.manager_pin, stock_disposition: b.stock_disposition, actorRole: "cashier", actorName: who });
      return json(res, 200, r);
    }
    if (act === "pay") {
      const method = String(b.payment_method || b.method || "");
      const byMgr = !!b.manager_token;
      if (byMgr) await useMgrToken(b.manager_token, id, who);
      else if (S.payment_mode === "manager") throw bad("Payment must be taken by the manager. Tap 'Manager takes payment'.", 403);
      await payOrder(id, method, b.tendered, "cashier", who, byMgr ? "Manager" : who, byMgr ? "manager" : "cashier", byMgr ? "Admin PIN" : "", {
        tip_amount: b.tip_amount, tip_pct: b.tip_pct, tip_waiter_id: b.tip_waiter_id,
        payment_breakdown: b.payment_breakdown, mark_clean: b.mark_clean,
      });
      return json(res, 200, await orderOutK(await loadOrder(id)));
    }
  }
  return json(res, 404, { error: "Not found" });
}

/* ---------- waiter ---------- */
async function waiterApi(req, res, parts, sess) {
  const m = req.method, S = await C.getSettings(), who = sess.name;
  const wRow = (await q("SELECT id,name,zone,can_take_payment,active FROM waiters WHERE id=$1", [sess.id])).rows[0];
  if (!wRow || !wRow.active) return json(res, 401, { error: "Waiter account inactive" });
  const A = (a, oid, d) => C.audit(null, "waiter", who, a, oid, d);

  if (parts[0] === "me" && m === "GET") {
    return json(res, 200, {
      id: wRow.id, name: wRow.name, zone: wRow.zone || "",
      can_take_payment: Boolean(wRow.can_take_payment), csrf: sess.csrf,
      settings: publicSettings(S),
    });
  }
  if (parts[0] === "state" && m === "GET") {
    const [tables, tkSnap, overdueReady] = await Promise.all([
      buildTablesState(S),
      K.waiterSnapshot(wRow.id, false),
      K.overdueReadyTickets(),
    ]);
    return json(res, 200, {
      me: { id: wRow.id, name: wRow.name, zone: wRow.zone || "", can_take_payment: Boolean(wRow.can_take_payment) },
      csrf: sess.csrf, settings: publicSettings(S),
      service_pct: S.service_pct, vat_pct: S.vat_pct, methods: METHODS, method_labels: OPS.METHOD_LABELS, reason_codes: OPS.REASON_CODES, quick_modifiers: OPS.QUICK_MODIFIERS,
      tables, tickets: tkSnap.tickets, ready_alerts: tkSnap.ready_alerts, unack_count: tkSnap.unack_count,
      overdue_ready: overdueReady,
    });
  }
  if (parts[0] === "menu" && m === "GET") {
    const d = await menuData(false, false);
    d.unavailable = d.items.filter(i => !i.available).map(i => i.id);
    return json(res, 200, d);
  }
  if (parts[0] === "sop" && m === "GET") return json(res, 200, { sop: OPS.SOP_GUIDE, reason_codes: OPS.REASON_CODES, quick_modifiers: OPS.QUICK_MODIFIERS });
  if (parts[0] === "tables" && parts[1] && parts[2] === "status" && m === "POST") { const b = await readJSON(req); return json(res, 200, await OPS.setTableFloorStatus(decodeURIComponent(parts[1]), String(b.status || ""), "waiter", who, b.note, b.guest_count)); }
  if (parts[0] === "tickets" && !parts[1] && m === "GET") {
    const showAll = new URL(req.url, "http://x").searchParams.get("all") === "1";
    return json(res, 200, Object.assign(await K.waiterSnapshot(wRow.id, showAll), { v: await C.kitchenVersion() }));
  }
  if (parts[0] === "tickets" && parts[1] && m === "POST") {
    const tid = asId(parts[1]), act = parts[2];
    if (act === "ack") {
      const tk = await K.ackTicket(tid, wRow);
      return json(res, 200, { ok: true, ticket: tk });
    }
    if (act === "pickup") {
      const tk = await K.pickupTicket(tid, wRow);
      return json(res, 200, { ok: true, ticket: tk });
    }
  }
  if (parts[0] === "orders" && !parts[1] && m === "POST") {
    const b = await readJSON(req);
    const table = cleanText(b.table, "Table", 20, true);
    try {
      const gc = b.guest_count != null ? cleanInt(b.guest_count, "Guest count", 1, 99) : 1;
      const r = await q(
        "INSERT INTO orders(table_label,waiter_id,waiter_name,opened_by,guest_count) VALUES ($1,$2,$3,$4,$5) RETURNING id",
        [table, wRow.id, wRow.name, wRow.name, gc]
      );
      await q("UPDATE tables SET floor_status='occupied', guest_count=$2, updated_at=now() WHERE label=$1", [table, gc]);
      await OPS.logOp(null, { order_id: r.rows[0].id, action: "created", actor_role: "waiter", actor_name: wRow.name, details: { table, waiter: wRow.name, guest_count: gc } });
      await A("waiter_open_table", r.rows[0].id, { table, waiter: wRow.name, guest_count: gc });
      return json(res, 201, { id: r.rows[0].id });
    } catch (e) {
      if (e.code === "23505") {
        const ex = await q("SELECT id FROM orders WHERE table_label=$1 AND status='open'", [table]);
        return json(res, 409, { error: "Table already open", id: ex.rows[0] && ex.rows[0].id });
      }
      throw e;
    }
  }
  if (parts[0] === "orders" && parts[1]) {
    const id = asId(parts[1]), act = parts[2];
    if (!act && m === "GET") return json(res, 200, await orderOutK(await loadOrder(id)));
    if (act === "receipt" && m === "GET") {
      const d = await loadOrder(id);
      return json(res, 200, Object.assign(orderOutBase(d), { receipt_text: buildReceiptText(d) }));
    }
    const cur = await loadOrder(id);
    if (m !== "POST") return json(res, 405, { error: "Method not allowed" });
    if (cur.order.status !== "open") throw bad("This bill is already " + cur.order.status, 409);
    const b = await readJSON(req);
    if (act === "lines") {
      await addOrderLine(id, cur, b, "waiter", who);
      return json(res, 200, await orderOutK(await loadOrder(id)));
    }
    if (act === "line") {
      const invResult = await editOrVoidLine(id, cur, b, "waiter", who);
      return json(res, 200, Object.assign({ inventory: invResult }, await orderOutK(await loadOrder(id))));
    }
    if (act === "send") {
      const key = b && b.key != null ? String(b.key) : "";
      if (key && !/^[A-Za-z0-9_-]{8,64}$/.test(key)) throw bad("Invalid send key");
      /* Assign waiter ownership on order if unassigned */
      if (!cur.order.waiter_id) {
        await q("UPDATE orders SET waiter_id=$2, waiter_name=$3 WHERE id=$1", [id, wRow.id, wRow.name]);
      }
      const r = await K.sendOrder(id, who, key || null, "waiter");
      return json(res, 200, Object.assign({ sent: r }, await orderOutK(await loadOrder(id))));
    }
    if (act === "void-item") {
      const invResult = await voidOrRemoveUnsent(id, cur, b, "waiter", who);
      return json(res, 200, Object.assign({ inventory: invResult }, await orderOutK(await loadOrder(id))));
    }
    if (act === "cancel") {
      return json(res, 200, await OPS.cancelOrder(id, { reason: b.reason, manager_pin: b.manager_pin, stock_disposition: b.stock_disposition, actorRole: "waiter", actorName: who }));
    }
    if (act === "transfer-table" || act === "move") {
      await OPS.transferTable(id, b.table || b.target_table || b.to_table, "waiter", who);
      return json(res, 200, await orderOutK(await loadOrder(id)));
    }
    if (act === "split") {
      return json(res, 200, await OPS.splitBill(id, { mode: b.mode, ways: b.ways, tip_amount: b.tip_amount, items: b.items, line_ids: b.line_ids, actorRole: "waiter", actorName: who }));
    }
    if (act === "request-bill") {
      await OPS.setTableFloorStatus(cur.order.table_label, "bill_requested", "waiter", who, b.note || "");
      return json(res, 200, Object.assign({ ok: true, floor_status: "bill_requested" }, await orderOutK(await loadOrder(id))));
    }
    if (act === "guests") {
      const gc = cleanInt(b.guest_count, "Guest count", 1, 99);
      await q("UPDATE orders SET guest_count=$2 WHERE id=$1", [id, gc]);
      await q("UPDATE tables SET guest_count=$2, updated_at=now() WHERE label=$1", [cur.order.table_label, gc]);
      return json(res, 200, await orderOutK(await loadOrder(id)));
    }
    if (act === "pay") {
      if (!wRow.can_take_payment) throw bad("This waiter account is not permitted to take payments", 403);
      const method = String(b.payment_method || b.method || "");
      const rn = await payOrder(id, method, b.tendered, "waiter", who, wRow.name, "waiter", "Waiter table payment", {
        tip_amount: b.tip_amount, tip_pct: b.tip_pct, tip_waiter_id: b.tip_waiter_id || wRow.id,
        payment_breakdown: b.payment_breakdown, mark_clean: b.mark_clean,
      });
      const paid = await loadOrder(id);
      return json(res, 200, Object.assign({ receipt_no: rn, receipt_text: buildReceiptText(paid) }, await orderOutK(paid)));
    }
  }
  return json(res, 404, { error: "Not found" });
}

/* ---------- admin ---------- */
async function cleanItem(b, cur) {
  const o = {};
  for (const k of ["name_om", "name_am", "name_en"]) if (k in b || !cur) o[k] = cleanText(b[k], k === "name_om" ? "Afaan Oromo name" : k === "name_am" ? "Amharic name" : "English name", 80, false); else o[k] = cur[k];
  if (!o.name_om && !o.name_am && !o.name_en) throw bad("Enter the dish name in at least one language");
  o.description_en = "description_en" in b || !cur ? cleanText(b.description_en, "Ingredients", 300, false) : cur.description_en;
  o.price = "price" in b || !cur ? cleanInt(b.price, "Price", 0, 1000000) : cur.price;
  if (o.price <= 0) throw bad("Price must be more than 0");
  if ("section_id" in b || !cur) { o.section_id = asId(b.section_id); if (!(await q("SELECT 1 FROM sections WHERE id=$1", [o.section_id])).rowCount) throw bad("Choose a valid section"); } else o.section_id = cur.section_id;
  if ("available" in b) { if (typeof b.available !== "boolean") throw bad("available must be true/false"); o.available = b.available; } else o.available = cur ? cur.available : true;
  if ("station" in b) { if (!["kitchen", "bar"].includes(b.station)) throw bad("Station must be kitchen or bar"); o.station = b.station; } else o.station = cur ? (cur.station || "kitchen") : "kitchen";
  if ("track_mode" in b) { if (!INV.TRACK_MODES.includes(b.track_mode)) throw bad("track_mode must be none, unit, or recipe"); o.track_mode = b.track_mode; } else o.track_mode = cur ? (cur.track_mode || "none") : "none";
  if ("stock_ingredient_id" in b) { o.stock_ingredient_id = b.stock_ingredient_id ? asId(b.stock_ingredient_id) : null; } else o.stock_ingredient_id = cur ? cur.stock_ingredient_id : null;
  if ("auto_86" in b) { o.auto_86 = b.auto_86 === true; } else o.auto_86 = cur ? cur.auto_86 !== false : true;
  if ("low_stock_threshold" in b) { o.low_stock_threshold = cleanInt(b.low_stock_threshold, "Low stock threshold", 0, 1000); } else o.low_stock_threshold = cur && cur.low_stock_threshold != null ? cur.low_stock_threshold : 5;
  o.sort = "sort" in b ? cleanInt(b.sort, "Sort order", 0, 100000) : cur ? cur.sort : ((await q("SELECT coalesce(max(sort),0)+10 AS n FROM items")).rows[0].n);
  return o;
}
async function dropUpload(name) { if (name) await q("DELETE FROM uploads WHERE name=$1 AND NOT EXISTS (SELECT 1 FROM items WHERE upload=$1)", [name]); }
const dayRe = /^\d{4}-\d{2}-\d{2}$/;
async function report(from, to) {
  const W = "o.status='paid' AND (o.paid_at AT TIME ZONE 'Africa/Addis_Ababa')::date BETWEEN $1::date AND $2::date";
  const P = [from, to], g = async (sql) => (await q(sql, P)).rows;
  const [tot, byDay, byMethod, byCashier, byWaiter, byTable, top, bySection, voids] = await Promise.all([
    g(`SELECT count(*)::int bills, coalesce(sum(total),0)::int revenue, coalesce(round(avg(total)),0)::int avg_bill FROM orders o WHERE ${W}`),
    g(`SELECT to_char((paid_at AT TIME ZONE 'Africa/Addis_Ababa')::date,'YYYY-MM-DD') AS "day", count(*)::int bills, sum(total)::int revenue FROM orders o WHERE ${W} GROUP BY 1 ORDER BY 1`),
    g(`SELECT method AS "method", count(*)::int bills, sum(total)::int revenue FROM orders o WHERE ${W} GROUP BY 1 ORDER BY 3 DESC`),
    g(`SELECT paid_by AS "cashier", count(*)::int bills, sum(total)::int revenue FROM orders o WHERE ${W} GROUP BY 1 ORDER BY 3 DESC`),
    g(`SELECT CASE WHEN waiter_name='' THEN '(no waiter)' ELSE waiter_name END AS "waiter", count(*)::int bills, sum(total)::int revenue FROM orders o WHERE ${W} GROUP BY 1 ORDER BY 3 DESC`),
    g(`SELECT table_label AS "table", count(*)::int bills, sum(total)::int revenue FROM orders o WHERE ${W} GROUP BY 1 ORDER BY 3 DESC`),
    g(`SELECT coalesce(nullif(l.name_en,''),l.name_om) AS "dish", sum(l.qty)::int qty, sum(l.qty*l.unit_price)::int revenue FROM order_lines l JOIN orders o ON o.id=l.order_id WHERE NOT l.voided AND ${W} GROUP BY 1 ORDER BY 2 DESC LIMIT 20`),
    g(`SELECT l.section_en AS "section", sum(l.qty)::int qty, sum(l.qty*l.unit_price)::int revenue FROM order_lines l JOIN orders o ON o.id=l.order_id WHERE NOT l.voided AND ${W} GROUP BY 1 ORDER BY 3 DESC`),
    g(`SELECT count(*)::int lines, coalesce(sum(l.qty*l.unit_price),0)::int amount FROM order_lines l JOIN orders o ON o.id=l.order_id WHERE l.voided AND ${W}`),
  ]);
  return { from, to, totals: tot[0], byDay, byMethod, byCashier, byWaiter, byTable, top, bySection, voids: voids[0] };
}
const csvCell = v => { v = v == null ? "" : String(v); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };

async function adminApi(req, res, parts, sess) {
  const m = req.method;
  /* Inventory routes handled by lib/inventory.js */
  if (parts[0] === "inventory") return INV.inventoryAdminApi(req, res, parts.slice(1), sess);
  if (parts[0] === "overdue-ready" && m === "GET") return json(res, 200, { tickets: await K.overdueReadyTickets() });
  if (parts[0] === "shifts") return await handleShiftRoutes(req, res, parts.slice(1), sess);
  if (parts[0] === "ops") {
    const sub = parts[1], sp = new URL(req.url, "http://x").searchParams;
    if (sub === "sop" && m === "GET") return json(res, 200, { sop: OPS.SOP_GUIDE, reason_codes: OPS.REASON_CODES, quick_modifiers: OPS.QUICK_MODIFIERS, method_labels: OPS.METHOD_LABELS });
    if (sub === "tips" && m === "GET") return json(res, 200, { waiters: await OPS.tipsAndStaffReport(sp.get("from"), sp.get("to")) });
    if (sub === "loss-prevention" && m === "GET") return json(res, 200, await OPS.lossPreventionReport(sp.get("from"), sp.get("to")));
    if (sub === "audit" && m === "GET") {
      const limit = Math.min(300, Math.max(1, Number(sp.get("limit") || 200)));
      const rows = (await q("SELECT id,order_id,action,actor_role,actor_name,approved_by,reason,amount_delta,details,created_at FROM order_audit_logs ORDER BY id DESC LIMIT $1", [limit])).rows;
      return json(res, 200, { logs: rows });
    }
    return json(res, 404, { error: "Not found" });
  }
  if (parts[0] === "orders") {
    const oid = parts[1] ? asId(parts[1]) : null, act = parts[2];
    if (!oid && m === "GET") {
      const sp = new URL(req.url, "http://x").searchParams;
      return json(res, 200, { orders: await OPS.listOrders(sp), reason_codes: OPS.REASON_CODES, method_labels: OPS.METHOD_LABELS });
    }
    if (oid && !act && m === "GET") {
      const d = await loadOrder(oid);
      const out = await orderOutK(d);
      out.receipt_text = buildReceiptText(d);
      out.audit_logs = await OPS.getOrderAuditTimeline(oid);
      return json(res, 200, out);
    }
    if (oid && m === "POST") {
      const b = await readJSON(req);
      if (act === "cancel") return json(res, 200, await OPS.cancelOrder(oid, { reason: b.reason, stock_disposition: b.stock_disposition || "waste", actorRole: "admin", actorName: "Admin" }));
      if (act === "void-item") return json(res, 200, await OPS.voidLine(oid, asId(b.line_id), { reason: b.reason, stock_disposition: b.stock_disposition || "waste", actorRole: "admin", actorName: "Admin" }));
      if (act === "discount") return json(res, 200, await OPS.applyDiscount(oid, { type: b.type, value: b.value, percent: b.percent, amount: b.amount, reason: b.reason, actorRole: "admin", actorName: "Admin" }));
      if (act === "comp-item") return json(res, 200, await OPS.compLine(oid, asId(b.line_id), { reason: b.reason, actorRole: "admin", actorName: "Admin" }));
      if (act === "refund") return json(res, 200, await OPS.refundOrder(oid, { reason: b.reason, refund_amount: b.refund_amount, restock: b.restock === true, actorRole: "admin", actorName: "Admin" }));
      if (act === "transfer-table" || act === "move") return json(res, 200, await OPS.transferTable(oid, b.table || b.target_table || b.to_table, "admin", "Admin"));
      if (act === "split") return json(res, 200, await OPS.splitBill(oid, { mode: b.mode, ways: b.ways, tip_amount: b.tip_amount, items: b.items, line_ids: b.line_ids, actorRole: "admin", actorName: "Admin" }));
    }
    return json(res, 404, { error: "Not found" });
  }

  const id1 = parts[1] ? asId(parts[1]) : null;
  const A = (a, oid, d) => C.audit(null, "admin", "admin", a, oid, d);
  if (parts[0] === "state") return json(res, 200, { csrf: sess.csrf });
  if (parts[0] === "settings") {
    if (m === "GET") return json(res, 200, await C.getSettings());
    if (m === "PUT") {
      const b = await readJSON(req), s = await C.getSettings();
      if ("default_lang" in b) { if (!["am", "en", "om"].includes(b.default_lang)) throw bad("Default language must be am, en or om"); s.default_lang = b.default_lang; }
      if ("default_theme" in b) { if (!["light", "dark"].includes(b.default_theme)) throw bad("Default theme must be light or dark"); s.default_theme = b.default_theme; }
      for (const [k, max] of [["cafe_name", 60], ["address", 120], ["phone", 40], ["bill_footer", 120]]) if (k in b) s[k] = cleanText(b[k], k, max, k === "cafe_name");
      if ("service_pct" in b) s.service_pct = cleanPct(b.service_pct, "Service charge %");
      if ("vat_pct" in b) s.vat_pct = cleanPct(b.vat_pct, "VAT %");
      if ("hide_unavailable" in b) s.hide_unavailable = b.hide_unavailable === true;
      if ("base_url" in b) { const u = cleanText(b.base_url, "Menu URL", 200, false).replace(/\/+$/, ""); if (u && !/^https?:\/\/[^\s"'<>]+$/.test(u)) throw bad("Menu URL must start with https://"); s.base_url = u; }
      if ("payment_mode" in b) { if (!["cashier", "manager"].includes(b.payment_mode)) throw bad("Payment mode must be cashier or manager"); s.payment_mode = b.payment_mode; }
      await C.putSettings(s); await A("settings", null, Object.keys(b));
      return json(res, 200, s);
    }
  }
  if (parts[0] === "pin" && m === "POST") {
    const b = await readJSON(req); const pin = String(b.pin || ""); if (!/^\d{6}$/.test(pin)) throw bad("Admin PIN must be exactly 6 digits");
    await q("INSERT INTO settings(key,value) VALUES ('admin_auth',$1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()", [JSON.stringify({ hash: C.hashPin(pin) })]); await A("admin_pin_changed");
    return json(res, 200, { ok: true });
  }
  if (parts[0] === "kitchen-pin" && m === "POST") {
    const b = await readJSON(req); const pin = String(b.pin || ""); if (!/^\d{4,6}$/.test(pin)) throw bad("Kitchen PIN must be 4 to 6 digits");
    await q("INSERT INTO settings(key,value) VALUES ('kitchen_auth',$1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()", [JSON.stringify({ hash: C.hashPin(pin) })]); await A("kitchen_pin_changed");
    return json(res, 200, { ok: true });
  }
  if (parts[0] === "bar-pin" && m === "POST") {
    const b = await readJSON(req); const pin = String(b.pin || ""); if (!/^\d{4,6}$/.test(pin)) throw bad("Bar PIN must be 4 to 6 digits");
    await q("INSERT INTO settings(key,value) VALUES ('bar_auth',$1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()", [JSON.stringify({ hash: C.hashPin(pin) })]); await A("bar_pin_changed");
    return json(res, 200, { ok: true });
  }
  if (parts[0] === "logo") {
    const s = await C.getSettings();
    if (m === "POST") { const name = await C.storeUpload(req, "logo"); const old = s.logo_upload; s.logo_upload = name; await C.putSettings(s); if (old) await q("DELETE FROM uploads WHERE name=$1", [old]); await A("logo_upload"); return json(res, 200, { logo: logoUrl(s) }); }
    if (m === "DELETE") { const old = s.logo_upload; s.logo_upload = ""; await C.putSettings(s); if (old) await q("DELETE FROM uploads WHERE name=$1", [old]); await A("logo_reset"); return json(res, 200, { logo: logoUrl(s) }); }
  }
  if (parts[0] === "menu" && m === "GET") { const d = await menuData(false, true); return json(res, 200, d); }
  if (parts[0] === "print-menu") {
    const PM = require("../lib/printmenu.js");
    if (m === "GET") { const [st, d] = await Promise.all([PM.load(), menuData(false, false)]); const s = await C.getSettings(); return json(res, 200, { content: st.content, updated_at: st.updated_at, defaults: PM.DEFAULTS, live: { logo: d.settings.logo, custom_logo: !!s.logo_upload, hide_unavailable: !!s.hide_unavailable, sections: d.sections, items: d.items } }); }
    if (m === "PUT") { const b = await readJSON(req); const c = await PM.save(b.content, "admin"); await A("print_menu_saved"); return json(res, 200, { content: c }); }
    if (m === "DELETE") { await PM.reset(); await A("print_menu_reset"); return json(res, 200, { ok: true }); }
  }
  if (parts[0] === "reorder" && m === "POST") {
    const b = await readJSON(req); if (!["sections", "items", "tables"].includes(b.type) || !Array.isArray(b.ids) || b.ids.length < 1 || b.ids.length > 500) throw bad("type must be sections or items, ids a list");
    const ids = b.ids.map(asId); if (new Set(ids).size !== ids.length) throw bad("Duplicate ids");
    const cl = await C.pool.connect();
    try {
      await cl.query("BEGIN"); let cur;
      if (b.type === "sections" || b.type === "tables") cur = (await cl.query(`SELECT id FROM ${b.type} FOR UPDATE`)).rows.map(x => x.id);
      else { const sid = asId(b.section_id); cur = (await cl.query("SELECT id FROM items WHERE section_id=$1 FOR UPDATE", [sid])).rows.map(x => x.id); }
      if (cur.length !== ids.length || !ids.every(i => cur.includes(i))) throw bad("The list changed meanwhile - reload and try again", 409);
      await cl.query(`UPDATE ${b.type} t SET sort=v.n FROM (SELECT unnest($1::int[]) AS id, generate_series(1,$2)*10 AS n) v WHERE t.id=v.id`, [ids, ids.length]);
      await cl.query("COMMIT");
    } catch (e) { await cl.query("ROLLBACK").catch(() => {}); throw e; } finally { cl.release(); }
    await A("reorder", null, { type: b.type, n: ids.length }); return json(res, 200, { ok: true });
  }
  if (parts[0] === "tables") {
    if (m === "GET") { const r = await q("SELECT t.*, (SELECT id FROM orders o WHERE o.table_label=t.label AND o.status='open') AS open_order, (SELECT count(*)::int FROM orders o WHERE o.table_label=t.label) AS history FROM tables t ORDER BY sort,id"); return json(res, 200, { tables: r.rows }); }
    const b = await readJSON(req);
    const seats = () => (b.seats === "" || b.seats == null) ? null : cleanInt(b.seats, "Seats", 1, 500);
    if (m === "POST" && !id1) { const label = cleanText(b.label, "Table label", 20, true); if ((await q("SELECT 1 FROM tables WHERE lower(label)=lower($1)", [label])).rowCount) throw bad("A table with that label exists", 409); const r = await q("INSERT INTO tables(label,seats,zone,sort) VALUES ($1,$2,$3,(SELECT coalesce(max(sort),0)+10 FROM tables)) RETURNING id", [label, seats(), cleanText(b.zone, "Zone", 40, false)]); await A("table_add", null, { label }); return json(res, 201, { id: r.rows[0].id }); }
    const cur = id1 && (await q("SELECT * FROM tables WHERE id=$1", [id1])).rows[0]; if (!cur) throw bad("Table not found", 404);
    const open = (await q("SELECT id FROM orders WHERE table_label=$1 AND status='open'", [cur.label])).rowCount > 0;
    if (m === "PUT") {
      const label = "label" in b ? cleanText(b.label, "Table label", 20, true) : cur.label;
      if (label !== cur.label) { if (open) throw bad("Table " + cur.label + " has an open bill. Close or move it before renaming.", 409); if ((await q("SELECT 1 FROM tables WHERE lower(label)=lower($1) AND id<>$2", [label, id1])).rowCount) throw bad("A table with that label exists", 409); }
      const active = "active" in b ? b.active === true : cur.active; if (!active && open) throw bad("Table " + cur.label + " has an open bill. Close it before deactivating.", 409);
      await q("UPDATE tables SET label=$2, seats=$3, zone=$4, active=$5 WHERE id=$1", [id1, label, "seats" in b ? seats() : cur.seats, "zone" in b ? cleanText(b.zone, "Zone", 40, false) : cur.zone, active]); await A("table_edit", null, { id: id1, label, from: cur.label }); return json(res, 200, { ok: true });
    }
    if (m === "DELETE") {
      if (open) throw bad("Table " + cur.label + " has an open bill. Close it first.", 409);
      if ((await q("SELECT 1 FROM orders WHERE table_label=$1 LIMIT 1", [cur.label])).rowCount) { await q("UPDATE tables SET active=false WHERE id=$1", [id1]); await A("table_deactivate", null, { label: cur.label }); return json(res, 200, { ok: true, deactivated: true }); }
      await q("DELETE FROM tables WHERE id=$1", [id1]); await A("table_delete", null, { label: cur.label }); return json(res, 200, { ok: true });
    }
  }
  if (parts[0] === "sections") {
    if (m === "GET") return json(res, 200, { sections: (await q("SELECT * FROM sections ORDER BY sort,id")).rows });
    const b = await readJSON(req);
    const f = () => ({ name_om: cleanText(b.name_om, "Afaan Oromo name", 80, false), name_am: cleanText(b.name_am, "Amharic name", 80, false), name_en: cleanText(b.name_en, "English name", 80, false) });
    if (m === "POST" && !id1) { const n = f(); if (!n.name_om && !n.name_am && !n.name_en) throw bad("Enter a section name"); const sort = "sort" in b ? cleanInt(b.sort, "Sort", 0, 100000) : (await q("SELECT coalesce(max(sort),0)+10 n FROM sections")).rows[0].n; const r = await q("INSERT INTO sections(slug,name_om,name_am,name_en,sort,kitchen) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id", ["s" + Date.now().toString(36), n.name_om, n.name_am, n.name_en, sort, !("kitchen" in b) || b.kitchen === true]); await A("section_add", null, { id: r.rows[0].id }); return json(res, 201, { id: r.rows[0].id }); }
    if (m === "PUT" && id1) { const cur = (await q("SELECT * FROM sections WHERE id=$1", [id1])).rows[0]; if (!cur) throw bad("Not found", 404); const n = Object.assign({}, cur, ...["name_om", "name_am", "name_en"].filter(k => k in b).map(k => ({ [k]: f()[k] }))); if (!n.name_om && !n.name_am && !n.name_en) throw bad("Enter a section name"); const sort = "sort" in b ? cleanInt(b.sort, "Sort", 0, 100000) : cur.sort; const vis = "visible" in b ? b.visible === true : cur.visible, kit = "kitchen" in b ? b.kitchen === true : cur.kitchen; await q("UPDATE sections SET name_om=$2,name_am=$3,name_en=$4,sort=$5,visible=$6,kitchen=$7 WHERE id=$1", [id1, n.name_om, n.name_am, n.name_en, sort, vis, kit]); await A("section_edit", null, { id: id1 }); return json(res, 200, { ok: true }); }
    if (m === "DELETE" && id1) { const cnt = (await q("SELECT count(*)::int n FROM items WHERE section_id=$1", [id1])).rows[0].n; if (cnt) { if (!b.move_to) throw bad("This section has " + cnt + " dish(es). Choose another section to move them to first.", 409); const to = asId(b.move_to); if (to === id1 || !(await q("SELECT 1 FROM sections WHERE id=$1", [to])).rowCount) throw bad("Choose a different, valid section to move the dishes to"); await q("UPDATE items SET section_id=$2 WHERE section_id=$1", [id1, to]); await A("section_dishes_moved", null, { from: id1, to, count: cnt }); } await q("DELETE FROM sections WHERE id=$1", [id1]); await A("section_delete", null, { id: id1 }); return json(res, 200, { ok: true }); }
  }
  if (parts[0] === "items") {
    if (!id1 && m === "POST") {
      const o = await cleanItem(await readJSON(req));
      const r = await q(
        "INSERT INTO items(section_id,name_om,name_am,name_en,description_en,price,available,sort,station,track_mode,stock_ingredient_id,auto_86,low_stock_threshold) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id",
        [o.section_id, o.name_om, o.name_am, o.name_en, o.description_en, o.price, o.available, o.sort, o.station, o.track_mode, o.track_mode === "unit" ? o.stock_ingredient_id : null, o.auto_86, o.low_stock_threshold]
      );
      await A("item_add", null, { id: r.rows[0].id, name: o.name_en || o.name_om, price: o.price });
      return json(res, 201, { id: r.rows[0].id });
    }
    if (id1) {
      const cur = (await q("SELECT * FROM items WHERE id=$1", [id1])).rows[0]; if (!cur) throw bad("Dish not found", 404);
      const act = parts[2];
      if (!act && m === "PUT") {
        const o = await cleanItem(await readJSON(req), cur);
        await q(
          "UPDATE items SET section_id=$2,name_om=$3,name_am=$4,name_en=$5,description_en=$6,price=$7,available=$8,sort=$9,station=$10,track_mode=$11,stock_ingredient_id=$12,auto_86=$13,low_stock_threshold=$14, price_note=CASE WHEN $7<>price THEN '' ELSE price_note END WHERE id=$1",
          [id1, o.section_id, o.name_om, o.name_am, o.name_en, o.description_en, o.price, o.available, o.sort, o.station, o.track_mode, o.track_mode === "unit" ? o.stock_ingredient_id : null, o.auto_86, o.low_stock_threshold]
        );
        await A("item_edit", null, { id: id1, name: o.name_en || o.name_om, price: o.price, from_price: cur.price, available: o.available, station: o.station, from_station: cur.station });
        return json(res, 200, { ok: true });
      }
      if (!act && m === "DELETE") { await q("DELETE FROM items WHERE id=$1", [id1]); await dropUpload(cur.upload); await A("item_delete", null, { id: id1, name: cur.name_en || cur.name_om }); return json(res, 200, { ok: true }); }
      if (act === "photo" && m === "POST") { const name = await C.storeUpload(req, "d"); await q("UPDATE items SET upload=$2, photo_removed=false, photo_ai=$3 WHERE id=$1", [id1, name, new URL(req.url, "http://x").searchParams.get("ai") === "1"]); await dropUpload(cur.upload); await A("photo_replace", null, { id: id1 }); return json(res, 200, { photo: "/uploads/" + name }); }
      if (act === "photo" && m === "DELETE") { await q("UPDATE items SET upload='', photo_removed=true, photo_ai=false WHERE id=$1", [id1]); await dropUpload(cur.upload); await A("photo_remove", null, { id: id1 }); return json(res, 200, { ok: true }); }
      if (act === "photo-restore" && m === "POST") { await q("UPDATE items SET upload='', photo_removed=false, photo_ai=false WHERE id=$1", [id1]); await dropUpload(cur.upload); await A("photo_restore", null, { id: id1 }); return json(res, 200, { ok: true }); }
    }
  }
  if (parts[0] === "cashiers") {
    if (m === "GET") return json(res, 200, { cashiers: (await q("SELECT id,name,active FROM cashiers ORDER BY id")).rows });
    const b = await readJSON(req);
    if (m === "POST" && !id1) { const name = cleanText(b.name, "Name", 40, true), pin = String(b.pin || ""); if (!/^\d{4,6}$/.test(pin)) throw bad("PIN must be 4 to 6 digits"); try { const r = await q("INSERT INTO cashiers(name,pin_hash) VALUES ($1,$2) RETURNING id", [name, C.hashPin(pin)]); await A("cashier_add", null, { name }); return json(res, 201, { id: r.rows[0].id }); } catch (e) { if (e.code === "23505") throw bad("A cashier with that name already exists", 409); throw e; } }
    if (m === "PUT" && id1) { if ("pin" in b) { const pin = String(b.pin || ""); if (!/^\d{4,6}$/.test(pin)) throw bad("PIN must be 4 to 6 digits"); await q("UPDATE cashiers SET pin_hash=$2 WHERE id=$1", [id1, C.hashPin(pin)]); await A("cashier_pin_reset", null, { id: id1 }); } if ("active" in b) { await q("UPDATE cashiers SET active=$2 WHERE id=$1", [id1, b.active === true]); await A("cashier_active", null, { id: id1, active: b.active === true }); } if ("name" in b) { await q("UPDATE cashiers SET name=$2 WHERE id=$1", [id1, cleanText(b.name, "Name", 40, true)]); } return json(res, 200, { ok: true }); }
  }
  if (parts[0] === "waiters") {
    if (m === "GET") {
      const r = await q("SELECT id,name,active,zone,can_take_payment,(pin_hash IS NOT NULL AND pin_hash <> '') AS has_pin FROM waiters ORDER BY id");
      return json(res, 200, { waiters: r.rows });
    }
    const b = await readJSON(req);
    if (m === "POST" && !id1) {
      const name = cleanText(b.name, "Name", 40, true);
      const zone = cleanText(b.zone, "Zone", 40, false);
      const canPay = "can_take_payment" in b ? b.can_take_payment === true : true;
      let pinHash = null;
      if (b.pin != null && b.pin !== "") {
        const pin = String(b.pin);
        if (!/^\d{4,6}$/.test(pin)) throw bad("Waiter PIN must be 4 to 6 digits");
        pinHash = C.hashPin(pin);
      }
      const r = await q(
        "INSERT INTO waiters(name,zone,can_take_payment,pin_hash,updated_at) VALUES ($1,$2,$3,$4,now()) RETURNING id,name,active,zone,can_take_payment,(pin_hash IS NOT NULL AND pin_hash <> '') AS has_pin",
        [name, zone, canPay, pinHash]
      );
      await A("waiter_add", null, { id: r.rows[0].id, name, zone, can_take_payment: canPay, has_pin: !!pinHash });
      return json(res, 201, { id: r.rows[0].id, waiter: r.rows[0] });
    }
    if (m === "PUT" && id1) {
      const cur = (await q("SELECT id FROM waiters WHERE id=$1", [id1])).rows[0];
      if (!cur) throw bad("Waiter not found", 404);
      if ("name" in b) await q("UPDATE waiters SET name=$2, updated_at=now() WHERE id=$1", [id1, cleanText(b.name, "Name", 40, true)]);
      if ("zone" in b) await q("UPDATE waiters SET zone=$2, updated_at=now() WHERE id=$1", [id1, cleanText(b.zone, "Zone", 40, false)]);
      if ("can_take_payment" in b) await q("UPDATE waiters SET can_take_payment=$2, updated_at=now() WHERE id=$1", [id1, b.can_take_payment === true]);
      if ("active" in b) await q("UPDATE waiters SET active=$2, updated_at=now() WHERE id=$1", [id1, b.active === true]);
      if ("pin" in b && b.pin !== "" && b.pin != null) {
        const pin = String(b.pin);
        if (!/^\d{4,6}$/.test(pin)) throw bad("Waiter PIN must be 4 to 6 digits");
        await q("UPDATE waiters SET pin_hash=$2, updated_at=now() WHERE id=$1", [id1, C.hashPin(pin)]);
        await A("waiter_pin_reset", null, { id: id1 });
      }
      await A("waiter_edit", null, { id: id1 });
      return json(res, 200, { ok: true });
    }
  }
  if (parts[0] === "report" && m === "GET") {
    const u = new URL(req.url, "http://x"), today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
    const from = u.searchParams.get("from") || today, to = u.searchParams.get("to") || today;
    if (!dayRe.test(from) || !dayRe.test(to) || from > to) throw bad("Dates must be YYYY-MM-DD and 'from' not after 'to'");
    return json(res, 200, await report(from, to));
  }
  if (parts[0] === "bills.csv" && m === "GET") {
    const u = new URL(req.url, "http://x"), from = u.searchParams.get("from") || "2000-01-01", to = u.searchParams.get("to") || "2999-12-31";
    if (!dayRe.test(from) || !dayRe.test(to)) throw bad("Bad date");
    const r = await q("SELECT receipt_no,to_char(paid_at AT TIME ZONE 'Africa/Addis_Ababa','YYYY-MM-DD HH24:MI') paid,table_label,waiter_name,paid_by,method,subtotal,service,vat,total,tendered,change_given FROM orders WHERE status='paid' AND (paid_at AT TIME ZONE 'Africa/Addis_Ababa')::date BETWEEN $1::date AND $2::date ORDER BY receipt_no", [from, to]);
    const cols = ["receipt_no", "paid", "table_label", "waiter_name", "paid_by", "method", "subtotal", "service", "vat", "total", "tendered", "change_given"];
    return send(res, 200, [cols.join(",")].concat(r.rows.map(x => cols.map(c => csvCell(x[c])).join(","))).join("\n"), { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=barkot-bills.csv", "Cache-Control": "no-store" });
  }
  if (require("../lib/reports.js").NAMES.includes(parts[0])) return require("../lib/reports.js").handle(req, res, parts);
  if (parts[0] === "audit" && m === "GET") return json(res, 200, { audit: (await q("SELECT id,ts,role,actor,action,order_id,detail FROM audit ORDER BY id DESC LIMIT 200")).rows });
  if (parts[0] === "qr.png" && m === "GET") {
    const u = new URL(req.url, "http://x"), t = u.searchParams.get("table"), s = await C.getSettings();
    const base = s.base_url || "https://" + req.headers.host;
    if (t != null && !/^[A-Za-z0-9 _-]{1,20}$/.test(t)) throw bad("Bad table label");
    const png = await QRCode.toBuffer(base + "/" + (t ? "?table=" + encodeURIComponent(t) : ""), { errorCorrectionLevel: "M", margin: 2, scale: 10, type: "png" });
    return send(res, 200, png, { "Content-Type": "image/png", "Cache-Control": "no-store" });
  }
  if (parts[0] === "qr-design-image") {
    const QD = require("../lib/qrdesign.js");
    if (m === "GET") { const im = await QD.image(); if (!im) return json(res, 404, { error: "No custom design" }); return send(res, 200, im.image, { "Content-Type": im.mime, "Cache-Control": "private, no-store", "Content-Disposition": "inline" }); }
    if (m === "PUT") { const r = await QD.saveImage(req, "admin"); await A("qr_design_image", null, { bytes: r.bytes, mime: r.mime }); return json(res, 200, r); }
    return json(res, 405, { error: "Method not allowed" });
  }
  if (parts[0] === "qr-design") {
    const QD = require("../lib/qrdesign.js");
    if (m === "GET") return json(res, 200, Object.assign(await QD.load(), { defaults: QD.DEFAULTS, max_bytes: QD.MAX_IMAGE }));
    if (m === "PUT") { const b = await readJSON(req); const c = await QD.saveSettings(b.settings, "admin"); await A("qr_design_settings"); return json(res, 200, { settings: c }); }
    if (m === "DELETE") { await QD.reset(); await A("qr_design_reset"); return json(res, 200, { ok: true }); }
    return json(res, 405, { error: "Method not allowed" });
  }
  if (parts[0] === "qr.svg" && m === "GET") {
    const u = new URL(req.url, "http://x"), t = u.searchParams.get("table"), s = await C.getSettings();
    const base = s.base_url || "https://" + req.headers.host;
    if (t != null && !/^[A-Za-z0-9 _-]{1,20}$/.test(t)) throw bad("Bad table label");
    const svg = await QRCode.toString(base + "/" + (t ? "?table=" + encodeURIComponent(t) : ""), { errorCorrectionLevel: "M", margin: 0, type: "svg", color: { dark: "#a94510", light: "#0000" } });
    return send(res, 200, Buffer.from(svg), { "Content-Type": "image/svg+xml", "Cache-Control": "no-store" });
  }
  return json(res, 404, { error: "Not found" });
}

/* ---------- login + routing ---------- */
async function login(req, res, role) {
  if (!C.SECRET) throw bad("Server is not configured", 500);
  if (!C.sameOrigin(req)) throw bad("Bad origin", 403);
  const ip = C.clientIp(req), b = await readJSON(req), pin = String(b.pin == null ? "" : b.pin);
  const bucket = role + "_fail";
  const name = (role === "cashier" || role === "waiter")
    ? (b.waiter_id != null ? "wid:" + String(b.waiter_id) : cleanText(b.name, "Name", 40, false))
    : role;
  const key = ip + "|" + name.toLowerCase();
  const wait = await C.loginWait(bucket, key);
  if (wait) return json(res, 429, { error: `Too many attempts. Try again in ${Math.ceil(wait / 60)} min.` }, { "Retry-After": String(wait) });
  let ok = false, id = 0, nm = "Admin";
  if (role === "admin") {
    const a = (await q("SELECT value FROM settings WHERE key='admin_auth'")).rows[0];
    ok = /^\d{4,6}$/.test(pin) && !!a && C.verifyPin(pin, a.value.hash);
  } else if (role === "kitchen") {
    const a = (await q("SELECT value FROM settings WHERE key='kitchen_auth'")).rows[0];
    ok = /^\d{4,6}$/.test(pin) && !!a && C.verifyPin(pin, a.value.hash); nm = "Kitchen";
  } else if (role === "bar") {
    const a = (await q("SELECT value FROM settings WHERE key='bar_auth'")).rows[0];
    ok = /^\d{4,6}$/.test(pin) && !!a && C.verifyPin(pin, a.value.hash); nm = "Bar";
  } else if (role === "waiter") {
    let w = null;
    if (b.waiter_id != null && b.waiter_id !== "") {
      const wid = asId(b.waiter_id);
      w = (await q("SELECT id,name,pin_hash,active FROM waiters WHERE id=$1", [wid])).rows[0];
    } else {
      const nmIn = cleanText(b.name, "Name", 40, false);
      w = (await q("SELECT id,name,pin_hash,active FROM waiters WHERE lower(name)=lower($1)", [nmIn])).rows[0];
    }
    const good = C.verifyPin(pin, w && w.pin_hash ? w.pin_hash : C.DUMMY_HASH);
    ok = !!w && w.active && !!w.pin_hash && good && /^\d{4,6}$/.test(pin);
    if (ok) { id = w.id; nm = w.name; }
  } else {
    const c = (await q("SELECT id,name,pin_hash,active FROM cashiers WHERE lower(name)=lower($1)", [name])).rows[0];
    const good = C.verifyPin(pin, c ? c.pin_hash : C.DUMMY_HASH);
    ok = !!c && c.active && good && /^\d{4,6}$/.test(pin);
    if (ok) { id = c.id; nm = c.name; }
  }
  if (!ok) {
    await C.addHit(bucket, key); log(role, "login FAILED");
    await new Promise(r => setTimeout(r, 400));
    return json(res, 401, { error: (role === "cashier" || role === "waiter") ? "Wrong name or PIN" : "Wrong PIN" });
  }
  await q("DELETE FROM rate_hits WHERE bucket=$1 AND key=$2", [bucket, key]);
  const token = C.makeToken(role, id, nm);
  await C.audit(null, role, nm, "login", null, {});
  return json(res, 200, { ok: true, id, name: nm }, { "Set-Cookie": C.sessionCookie(req, role, token, C.SESSION_TTL[role] / 1000) });
}

async function handle(req, res) {
  const url = new URL(req.url, "http://x"), p = url.pathname;
  try {
    const parts = p.split("/").filter(Boolean);
    if (p === "/healthz") { await q("SELECT 1"); return json(res, 200, { ok: true }); }
    if (parts[0] === "uploads" && parts[1]) {
      const m = /^(logo|d)-[a-f0-9]{24}\.(jpg|png|webp)$/.exec(parts[1]);
      const r = m && await q("SELECT content_type,data FROM uploads WHERE name=$1", [parts[1]]);
      if (!r || !r.rowCount) return send(res, 404, "Not found", { "Content-Type": "text/plain" });
      return send(res, 200, r.rows[0].data, { "Content-Type": r.rows[0].content_type, "Cache-Control": "public, max-age=31536000, immutable" });
    }
    if (parts[0] !== "api") return send(res, 404, "Not found", { "Content-Type": "text/plain" });
    await OPS.ensureOperationsSchema();
    await IDEM.ensureIdempotencySchema();
    /* Public menu with ETag & edge cache headers to eliminate aggressive polling CPU burn */
    if (parts[1] === "menu" && (req.method === "GET" || req.method === "HEAD")) {
      const data = await menuData(true, false);
      const body = JSON.stringify(data);
      const etag = 'W/"' + C.crypto.createHash("sha1").update(body).digest("hex").slice(0, 16) + '"';
      const headers = {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=10, s-maxage=30, stale-while-revalidate=120",
        ETag: etag,
      };
      if (req.headers["if-none-match"] === etag) return send(res, 304, "", headers);
      return send(res, 200, body, headers);
    }
    if (parts[1] === "version" && (req.method === "GET" || req.method === "HEAD")) {
      return json(res, 200, await C.getVersions(), { "Cache-Control": "no-store, max-age=0" });
    }
    const role = parts[1];
    // Unified REST aliases for /api/orders/... and /api/shifts/... (uses any authenticated staff session + CSRF)
    if (role === "orders" || role === "shifts") {
      const anySess = (await C.getSession(req, "admin")) || (await C.getSession(req, "cashier")) || (await C.getSession(req, "waiter"));
      if (!anySess) return json(res, 401, { error: "Not logged in" });
      C.requireCsrf(req, anySess);
      const rest2 = parts.slice(2);
      if (role === "shifts") {
        if (req.method === "GET" || req.method === "HEAD") return await handleShiftRoutes(req, res, rest2, anySess);
        const idemKey = IDEM.readKey(req);
        if (idemKey) {
          const hit = await IDEM.lookup(idemKey, req.method, p);
          if (hit) return IDEM.sendCached(res, hit);
        }
        const d2 = IDEM.captureResponse(res);
        try {
          await handleShiftRoutes(req, res, rest2, anySess);
          if (d2.status() != null && d2.status() < 400) await C.bumpVersion("bills_v");
          if (idemKey && d2.status() >= 200 && d2.status() < 300) await IDEM.store(idemKey, req.method, p, d2.status(), d2.body());
        }
        catch (e) { d2.restore(); throw e; }
        return d2.flush();
      }
      // /api/orders/:id/...
      if (!rest2[0] && req.method === "GET") {
        if (anySess.role !== "admin") return json(res, 403, { error: "Admin access required" });
        return json(res, 200, { orders: await OPS.listOrders(url.searchParams) });
      }
      if (rest2[0]) {
        const oid = asId(rest2[0]), act = rest2[1];
        if (!act && req.method === "GET") {
          const d = await loadOrder(oid), out = await orderOutK(d);
          out.audit_logs = await OPS.getOrderAuditTimeline(oid);
          return json(res, 200, out);
        }
        if (req.method === "POST") {
          const idemKey = IDEM.readKey(req);
          if (idemKey) {
            const hit = await IDEM.lookup(idemKey, req.method, p);
            if (hit) return IDEM.sendCached(res, hit);
          }
          const d2 = IDEM.captureResponse(res);
          try {
            const b = await readJSON(req);
            const aRole = anySess.role, aName = anySess.name || aRole;
            if (act === "cancel") json(res, 200, await OPS.cancelOrder(oid, { reason: b.reason, manager_pin: b.manager_pin, stock_disposition: b.stock_disposition, actorRole: aRole, actorName: aName }));
            else if (act === "void-item") json(res, 200, await OPS.voidLine(oid, asId(b.line_id), { reason: b.reason, manager_pin: b.manager_pin, stock_disposition: b.stock_disposition, actorRole: aRole, actorName: aName }));
            else if (act === "discount") json(res, 200, await OPS.applyDiscount(oid, { type: b.type, value: b.value, percent: b.percent, amount: b.amount, reason: b.reason, manager_pin: b.manager_pin, actorRole: aRole, actorName: aName }));
            else if (act === "comp-item") json(res, 200, await OPS.compLine(oid, asId(b.line_id), { reason: b.reason, manager_pin: b.manager_pin, actorRole: aRole, actorName: aName }));
            else if (act === "refund") json(res, 200, await OPS.refundOrder(oid, { reason: b.reason, refund_amount: b.refund_amount, restock: b.restock === true, manager_pin: b.manager_pin, actorRole: aRole, actorName: aName }));
            else if (act === "transfer-table" || act === "move") json(res, 200, await OPS.transferTable(oid, b.table || b.target_table || b.to_table, aRole, aName));
            else if (act === "split") json(res, 200, await OPS.splitBill(oid, { mode: b.mode, ways: b.ways, tip_amount: b.tip_amount, items: b.items, line_ids: b.line_ids, actorRole: aRole, actorName: aName }));
            else if (act === "request-bill") {
              const ord = (await q("SELECT table_label FROM orders WHERE id=$1", [oid])).rows[0];
              if (!ord) throw bad("Order not found", 404);
              json(res, 200, await OPS.setTableFloorStatus(ord.table_label, "bill_requested", aRole, aName, b.note || ""));
            } else if (act === "pay") {
              if (aRole === "waiter") {
                const wr = (await q("SELECT can_take_payment FROM waiters WHERE id=$1", [anySess.id])).rows[0];
                if (!wr || !wr.can_take_payment) throw bad("This waiter account is not permitted to take payments", 403);
              }
              const method = String(b.payment_method || b.method || "");
              const rn = await payOrder(oid, method, b.tendered, aRole, aName, aName, aRole, aRole === "admin" ? "Admin" : "", {
                tip_amount: b.tip_amount, tip_pct: b.tip_pct, tip_waiter_id: b.tip_waiter_id,
                payment_breakdown: b.payment_breakdown, mark_clean: b.mark_clean,
              });
              const paid = await loadOrder(oid);
              json(res, 200, Object.assign({ receipt_no: rn, receipt_text: buildReceiptText(paid) }, await orderOutK(paid)));
            } else json(res, 404, { error: "Not found" });
            if (d2.status() != null && d2.status() < 400) await C.bumpVersion("bills_v");
            if (idemKey && d2.status() >= 200 && d2.status() < 300) await IDEM.store(idemKey, req.method, p, d2.status(), d2.body());
          } catch (e) { d2.restore(); throw e; }
          return d2.flush();
        }
      }
      return json(res, 404, { error: "Not found" });
    }
    if (role !== "admin" && role !== "cashier" && role !== "kitchen" && role !== "bar" && role !== "waiter") return json(res, 404, { error: "Not found" });
    const rest = parts.slice(2);
    if (role === "cashier" && rest[0] === "names" && req.method === "GET") {
      const r = await q("SELECT name FROM cashiers WHERE active ORDER BY lower(name)");
      return json(res, 200, { names: r.rows.map(x => x.name) }, { "Cache-Control": "no-store" });
    }
    if (role === "waiter" && rest[0] === "names" && req.method === "GET") {
      const r = await q("SELECT id,name,zone FROM waiters WHERE active AND pin_hash IS NOT NULL AND pin_hash <> '' ORDER BY lower(name)");
      return json(res, 200, { waiters: r.rows, names: r.rows.map(x => x.name) }, { "Cache-Control": "no-store" });
    }
    if (rest[0] === "login" && req.method === "POST") return await login(req, res, role);
    const sess = await C.getSession(req, role);
    if (!sess) return json(res, 401, { error: "Not logged in" });
    if (rest[0] === "logout" && req.method === "POST") {
      C.requireCsrf(req, sess); await C.revoke(sess);
      return json(res, 200, { ok: true }, { "Set-Cookie": C.sessionCookie(req, role, "", 0) });
    }
    C.requireCsrf(req, sess);
    const apiFor = role === "admin" ? adminApi
      : (role === "kitchen" || role === "bar") ? K.kitchenApi
      : role === "waiter" ? waiterApi
      : cashierApi;
    if (req.method === "GET" || req.method === "HEAD") return await apiFor(req, res, rest, sess);
    const idemKey = IDEM.readKey(req);
    if (idemKey) {
      const hit = await IDEM.lookup(idemKey, req.method, p);
      if (hit) return IDEM.sendCached(res, hit);
    }
    const d = IDEM.captureResponse(res);
    try {
      await apiFor(req, res, rest, sess);
      if (d.status() != null && d.status() < 400) {
        const key = role === "admin" ? "menu_v"
          : (role === "kitchen" || role === "bar") ? "kitchen_v"
          : role === "waiter" ? "bills_v"
          : "bills_v";
        await C.bumpVersion(key);
      }
      if (idemKey && d.status() >= 200 && d.status() < 300) {
        await IDEM.store(idemKey, req.method, p, d.status(), d.body());
      }
    } catch (e) { d.restore(); throw e; }
    return d.flush();
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) log("ERROR", req.method, p, e.stack);
    if (!res.headersSent) {
      const payload = Object.assign({ error: status === 500 ? "Server error" : e.message }, e.details && typeof e.details === "object" ? e.details : {});
      return json(res, status, payload);
    }
    res.end();
  }
}
module.exports = handle;
