/* BARKOT CAFE - Commercial Restaurant Operations SOP Engine (v10)
   Odoo POS Restaurant / Toast / Square-grade workflows:
   - Idempotent v10 schema bootstrap (ensureOperationsSchema)
   - Strict pre-prep vs post-prep cancellation, void, waste/restock & Manager PIN authorization
   - Discounts (>10% Manager PIN), 100% comps, post-payment partial/full refunds
   - Tips (0%, 5%, 10%, 15%, custom) + Multi-tender Split Payments (Cash, Telebirr, CBE Birr, Card)
   - Table transfers (updates KDS live), bill split (by items or evenly), floor status lifecycle
   - Cashier shift control, cash drawer movements & blind-count Z-Report reconciliation
   - Immutable order_audit_logs + Manager Orders Console + Tips & Loss-Prevention Reports + SOP Guide */
"use strict";
const C = require("./core.js");
const INV = require("./inventory.js");
const { q, pool, bad, cleanText, cleanInt, cleanDecimal, asId } = C;

const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const r0 = n => Math.round(Number(n) || 0);
const num = n => Number(n || 0);
const EAT = "Africa/Addis_Ababa";

const REASON_CODES = [
  "Customer changed mind",
  "Wrong item entered",
  "Kitchen out of stock / 86",
  "Duplicate ticket",
  "Long wait / service issue",
  "Quality issue / remake",
  "Manager comp / VIP",
  "Other (specify)",
];

const QUICK_MODIFIERS = [
  "No onion",
  "Extra spicy",
  "Less sugar",
  "No ice",
  "Well done",
  "Medium rare",
  "Allergy",
  "Takeaway box",
];

const PAYMENT_METHODS = ["cash", "telebirr", "cbe_birr", "card", "split", "mobile money", "other"];
const SINGLE_PAYMENT_METHODS = ["cash", "telebirr", "cbe_birr", "card", "mobile money", "other"];

const METHOD_LABELS = {
  cash: "Cash",
  telebirr: "Telebirr",
  cbe_birr: "CBE Birr",
  card: "Card / POS",
  split: "Split Payment",
  "mobile money": "Mobile Money",
  mobile_money: "Mobile Money",
  other: "Other",
};

const normalizeMethod = m => {
  const s = String(m || "").trim().toLowerCase();
  if (s === "mobile_money") return "mobile money";
  if (s === "cbebirr" || s === "cbe birr") return "cbe_birr";
  return s;
};

/* ---------- Idempotent v10 DDL (safe on every boot & serverless cold start) ---------- */
const V10_STATEMENTS = [
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS guest_count integer NOT NULL DEFAULT 1",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_type text NOT NULL DEFAULT 'fixed'",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_pct numeric(5,2) NOT NULL DEFAULT 0",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_amount numeric(12,2) NOT NULL DEFAULT 0",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_approved_by text NOT NULL DEFAULT ''",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS service_charge numeric(12,2) NOT NULL DEFAULT 0",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS tax_amount numeric(12,2) NOT NULL DEFAULT 0",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS tip_amount numeric(12,2) NOT NULL DEFAULT 0",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS tip_waiter_id integer",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS tip_waiter_name text NOT NULL DEFAULT ''",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT ''",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_breakdown jsonb",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS shift_id integer",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS canceled_by text NOT NULL DEFAULT ''",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS canceled_at timestamptz",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS stock_disposition text NOT NULL DEFAULT 'none'",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_amount numeric(12,2) NOT NULL DEFAULT 0",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_reason text NOT NULL DEFAULT ''",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS refunded_by text NOT NULL DEFAULT ''",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS refunded_at timestamptz",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_disposition text NOT NULL DEFAULT 'none'",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS course_status text NOT NULL DEFAULT 'fired'",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS table_status_note text NOT NULL DEFAULT ''",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS parent_order_id integer",
  "ALTER TABLE orders ADD COLUMN IF NOT EXISTS split_label text NOT NULL DEFAULT ''",
  "CREATE INDEX IF NOT EXISTS orders_shift_idx ON orders(shift_id)",
  "CREATE INDEX IF NOT EXISTS orders_parent_idx ON orders(parent_order_id)",
  "ALTER TABLE order_lines ADD COLUMN IF NOT EXISTS stock_disposition text NOT NULL DEFAULT 'none'",
  "ALTER TABLE order_lines ADD COLUMN IF NOT EXISTS comped boolean NOT NULL DEFAULT false",
  "ALTER TABLE order_lines ADD COLUMN IF NOT EXISTS comp_reason text NOT NULL DEFAULT ''",
  "ALTER TABLE order_lines ADD COLUMN IF NOT EXISTS approved_by text NOT NULL DEFAULT ''",
  "ALTER TABLE order_lines ADD COLUMN IF NOT EXISTS modifiers jsonb NOT NULL DEFAULT '[]'::jsonb",
  "ALTER TABLE tables ADD COLUMN IF NOT EXISTS floor_status text NOT NULL DEFAULT 'available'",
  "ALTER TABLE tables ADD COLUMN IF NOT EXISTS guest_count integer NOT NULL DEFAULT 0",
  "ALTER TABLE tables ADD COLUMN IF NOT EXISTS status_note text NOT NULL DEFAULT ''",
  "ALTER TABLE tables ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now()",
  `CREATE TABLE IF NOT EXISTS pos_shifts (
    id serial PRIMARY KEY,
    cashier_id integer,
    cashier_name text NOT NULL DEFAULT '',
    opened_at timestamptz NOT NULL DEFAULT now(),
    closed_at timestamptz,
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
    opening_cash numeric(12,2) NOT NULL DEFAULT 0,
    expected_cash numeric(12,2) NOT NULL DEFAULT 0,
    counted_cash numeric(12,2),
    cash_variance numeric(12,2),
    total_sales numeric(12,2) NOT NULL DEFAULT 0,
    total_tips numeric(12,2) NOT NULL DEFAULT 0,
    total_discounts numeric(12,2) NOT NULL DEFAULT 0,
    total_voids numeric(12,2) NOT NULL DEFAULT 0,
    total_refunds numeric(12,2) NOT NULL DEFAULT 0,
    total_waste_est numeric(12,2) NOT NULL DEFAULT 0,
    payment_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
    tips_by_waiter jsonb NOT NULL DEFAULT '[]'::jsonb,
    bills_count integer NOT NULL DEFAULT 0,
    notes text NOT NULL DEFAULT '',
    closed_by text NOT NULL DEFAULT ''
  )`,
  "CREATE INDEX IF NOT EXISTS pos_shifts_status_idx ON pos_shifts(status, opened_at DESC)",
  `CREATE TABLE IF NOT EXISTS cash_movements (
    id serial PRIMARY KEY,
    shift_id integer NOT NULL REFERENCES pos_shifts(id) ON DELETE CASCADE,
    type text NOT NULL CHECK (type IN ('cash_in','cash_out','tip_payout')),
    amount numeric(12,2) NOT NULL CHECK (amount > 0),
    reason text NOT NULL DEFAULT '',
    actor_name text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  "CREATE INDEX IF NOT EXISTS cash_movements_shift_idx ON cash_movements(shift_id, created_at DESC)",
  `CREATE TABLE IF NOT EXISTS order_audit_logs (
    id bigserial PRIMARY KEY,
    order_id integer,
    action text NOT NULL CHECK (action IN (
      'created','sent_to_kds','item_voided','order_canceled','manager_override',
      'discount_applied','comp_applied','tip_added','table_transferred','bill_split',
      'paid','refunded','shift_opened','shift_closed','cash_movement','bill_requested','table_cleaned'
    )),
    actor_role text NOT NULL DEFAULT '',
    actor_name text NOT NULL DEFAULT '',
    approved_by text NOT NULL DEFAULT '',
    reason text NOT NULL DEFAULT '',
    amount_delta numeric(12,2) NOT NULL DEFAULT 0,
    details jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  "CREATE INDEX IF NOT EXISTS order_audit_logs_order_idx ON order_audit_logs(order_id, created_at DESC)",
  "CREATE INDEX IF NOT EXISTS order_audit_logs_action_idx ON order_audit_logs(action, created_at DESC)",
  "CREATE INDEX IF NOT EXISTS order_audit_logs_created_idx ON order_audit_logs(created_at DESC)",
];

let schemaReadyPromise = null;
async function ensureOperationsSchema(db) {
  if (db) {
    for (const stmt of V10_STATEMENTS) await db.query(stmt);
    return true;
  }
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      const c = await pool.connect();
      try {
        for (const stmt of V10_STATEMENTS) await c.query(stmt);
        return true;
      } finally {
        c.release();
      }
    })().catch(e => { schemaReadyPromise = null; throw e; });
  }
  return schemaReadyPromise;
}

/* ---------- Audit logger (immutable order_audit_logs) ---------- */
async function logOp(c, entry) {
  const db = c || pool;
  await db.query(
    `INSERT INTO order_audit_logs (order_id, action, actor_role, actor_name, approved_by, reason, amount_delta, details)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      entry.order_id || null,
      entry.action,
      String(entry.actor_role || ""),
      String(entry.actor_name || ""),
      String(entry.approved_by || ""),
      String(entry.reason || ""),
      r2(entry.amount_delta || 0),
      JSON.stringify(entry.details || {}),
    ]
  );
}

/* ---------- Manager/Admin PIN verification (rate-limited, scrypt) ---------- */
async function verifyManagerAuthorization(actorRole, actorName, managerPin, orderId, actionLabel) {
  if (actorRole === "admin") return { ok: true, approved_by: actorName || "Admin", via: "admin_session" };
  const pin = String(managerPin || "").trim();
  if (!pin) {
    throw bad(actionLabel + " requires a Manager/Admin PIN.", 403, { requires_manager_pin: true });
  }
  const key = actorRole + ":" + String(actorName || "").toLowerCase();
  const bucket = "mgr_fail";
  const wait = await C.loginWait(bucket, key);
  if (wait) throw bad(`Too many failed Manager PIN attempts. Try again in ${Math.ceil(wait / 60)} min.`, 429);
  const a = (await q("SELECT value FROM settings WHERE key='admin_auth'")).rows[0];
  const ok = /^\d{4,6}$/.test(pin) && !!a && a.value && C.verifyPin(pin, a.value.hash);
  if (!ok) {
    await C.addHit(bucket, key);
    await C.audit(null, actorRole, actorName, "manager_auth_failed", orderId || null, { action: actionLabel });
    await new Promise(r => setTimeout(r, 350));
    throw bad("Invalid Manager/Admin PIN", 403, { requires_manager_pin: true });
  }
  await q("DELETE FROM rate_hits WHERE bucket=$1 AND key=$2", [bucket, key]);
  return { ok: true, approved_by: "Manager (PIN)", via: "manager_pin" };
}

/* ---------- Pre-prep vs Post-prep detection ---------- */
async function getOrderPrepState(c, orderId) {
  const rows = (await (c || pool).query(
    "SELECT id, batch_no, station, status FROM kitchen_tickets WHERE order_id=$1 AND status <> 'cancelled' ORDER BY id",
    [orderId]
  )).rows;
  const started = rows.filter(t => t.status === "preparing" || t.status === "ready" || t.status === "served");
  return {
    tickets: rows,
    pre_prep: started.length === 0,
    started_statuses: [...new Set(started.map(t => t.status))],
  };
}

async function getLinePrepState(c, lineId) {
  const rows = (await (c || pool).query(
    `SELECT ki.ticket_id, ki.qty, kt.status, kt.station
     FROM kitchen_items ki JOIN kitchen_tickets kt ON kt.id=ki.ticket_id
     WHERE ki.line_id=$1 AND NOT ki.voided AND kt.status <> 'cancelled'
     ORDER BY kt.id`,
    [lineId]
  )).rows;
  const started = rows.filter(t => t.status === "preparing" || t.status === "ready" || t.status === "served");
  return {
    rows,
    pre_prep: started.length === 0,
    started_statuses: [...new Set(started.map(t => t.status))],
  };
}

/* ---------- Financial calculator (keeps tips excluded from revenue/COGS/tax) ---------- */
function calcTotals(lines, settings, order) {
  const o = order || {};
  const activeLines = (lines || []).filter(l => !l.voided);
  const grossSubtotal = activeLines.reduce((a, l) => a + num(l.unit_price) * num(l.qty), 0);
  const compAmount = activeLines.filter(l => l.comped).reduce((a, l) => a + num(l.unit_price) * num(l.qty), 0);
  const subtotal = Math.max(0, grossSubtotal - compAmount);

  const dType = o.discount_type || "fixed";
  const dPct = num(o.discount_pct);
  const dAmtRaw = num(o.discount_amount != null && num(o.discount_amount) > 0 ? o.discount_amount : o.discount);
  let discount = 0;
  if (dType === "comp") discount = subtotal;
  else if (dType === "percent") discount = Math.min(subtotal, r0(subtotal * dPct / 100));
  else discount = Math.min(subtotal, r0(dAmtRaw));

  const taxableBase = Math.max(0, subtotal - discount);
  const servicePct = num(settings.service_pct);
  const vatPct = num(settings.vat_pct);
  const service = r0(taxableBase * servicePct / 100);
  const vat = r0((taxableBase + service) * vatPct / 100);
  const total = taxableBase + service + vat;
  const tipAmount = r2(o.tip_amount || 0);
  const grandTotalWithTip = r2(total + tipAmount);

  return {
    gross_subtotal: grossSubtotal,
    comp_amount: compAmount,
    subtotal,
    discount,
    discount_amount: discount,
    discount_type: dType,
    discount_pct: dPct,
    taxable_base: taxableBase,
    service,
    service_charge: service,
    vat,
    tax_amount: vat,
    service_pct: servicePct,
    vat_pct: vatPct,
    total,
    tip_amount: tipAmount,
    grand_total_with_tip: grandTotalWithTip,
  };
}

/* ---------- Restock / waste helper for explicit disposition ---------- */
async function adjustStockForLine(c, line, qty, mode, reason, actorRole, actorName, refType) {
  if (!line || !line.item_id || !(qty > 0) || mode === "none") return { returned: [], wasted: [] };
  const { reqMap } = await INV.computeRequirements(c, [
    { item_id: line.item_id, send_qty: qty, name_en: line.name_en, name_om: line.name_om },
  ]);
  const ids = [...reqMap.keys()].sort((a, b) => a - b);
  if (!ids.length) return { returned: [], wasted: [] };
  const locked = (await c.query(
    "SELECT id, base_unit, current_stock, avg_unit_cost FROM ingredients WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE",
    [ids]
  )).rows;
  const byId = new Map(locked.map(r => [r.id, r]));
  const returned = [], wasted = [];
  for (const id of ids) {
    const ing = byId.get(id);
    if (!ing) continue;
    const reqQty = Math.round(Number(reqMap.get(id).qty) * 10000) / 10000;
    if (mode === "restock" || mode === "restocked") {
      const next = Math.round((Number(ing.current_stock) + reqQty) * 10000) / 10000;
      await c.query("UPDATE ingredients SET current_stock=$2, updated_at=now() WHERE id=$1", [id, next]);
      await c.query(
        `INSERT INTO inventory_movements(ingredient_id,type,qty_delta,unit_cost,balance_after,ref_type,ref_id,reason,actor_role,actor_name)
         VALUES ($1,'void_return',$2,$3,$4,$5,$6,$7,$8,$9)`,
        [id, reqQty, num(ing.avg_unit_cost), next, refType || "order_line", line.id, reason, actorRole, actorName]
      );
      returned.push({ ingredient_id: id, qty_delta: reqQty, balance_after: next });
    } else {
      const bal = Math.round(Number(ing.current_stock) * 10000) / 10000;
      const estCost = r2(reqQty * num(ing.avg_unit_cost));
      await c.query(
        `INSERT INTO inventory_movements(ingredient_id,type,qty_delta,unit_cost,balance_after,ref_type,ref_id,reason,actor_role,actor_name)
         VALUES ($1,'waste',0,$2,$3,$4,$5,$6,$7,$8)`,
        [id, num(ing.avg_unit_cost), bal, refType || "order_void_waste", line.id, `Waste (~${reqQty} ${ing.base_unit}, est. ${estCost} ETB): ${reason}`, actorRole, actorName]
      );
      wasted.push({ ingredient_id: id, wasted_qty: reqQty, est_cost: estCost });
    }
  }
  return { returned, wasted };
}

/* ---------- 1. Cancel entire order (strict pre-prep vs post-prep Manager PIN) ---------- */
async function cancelOrder(orderId, opts) {
  const reason = cleanText(opts.reason, "Reason", 180, true);
  const actorRole = opts.actorRole || "cashier";
  const actorName = opts.actorName || "";
  const prepCheck = await getOrderPrepState(null, orderId);

  let approvedBy = "";
  let disposition = "none";
  if (prepCheck.pre_prep) {
    disposition = "restocked"; // will fall back to 'none' if no ingredients were deducted
    if (actorRole === "admin") approvedBy = actorName || "Admin";
  } else {
    const auth = await verifyManagerAuthorization(
      actorRole, actorName, opts.manager_pin, orderId,
      `Post-prep cancellation (status: ${prepCheck.started_statuses.join(", ")})`
    );
    approvedBy = auth.approved_by;
    const rawDisp = String(opts.stock_disposition || "").trim().toLowerCase();
    if (rawDisp !== "waste" && rawDisp !== "restock" && rawDisp !== "restocked") {
      throw bad("Post-prep cancellation requires stock_disposition: 'waste' or 'restock'", 400);
    }
    disposition = rawDisp === "waste" ? "waste" : "restocked";
  }

  let invSummary = { returned: [], wasted: [] };
  let canceledOrder = null;

  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const o = (await c.query("SELECT * FROM orders WHERE id=$1 FOR UPDATE", [orderId])).rows[0];
    if (!o) throw bad("Order not found", 404);
    if (o.status !== "open") throw bad("This bill is already " + o.status, 409);

    const lines = (await c.query("SELECT * FROM order_lines WHERE order_id=$1 ORDER BY id FOR UPDATE", [orderId])).rows;
    const activeLines = lines.filter(l => !l.voided);
    const totalVal = calcTotals(lines, await C.getSettings(c), o).total;

    let touchedStock = false;
    for (const l of activeLines) {
      if (num(l.sent_qty) > 0 && l.item_id) {
        const lineDisp = disposition === "waste" ? "waste" : "restock";
        const sr = await adjustStockForLine(
          c, l, num(l.sent_qty), lineDisp,
          `Order #${orderId} cancelled: ${reason}`,
          actorRole, actorName,
          lineDisp === "waste" ? "order_cancel_waste" : "order_cancel_return"
        );
        if (sr.returned.length || sr.wasted.length) touchedStock = true;
        invSummary.returned.push(...sr.returned);
        invSummary.wasted.push(...sr.wasted);
      }
      await c.query(
        "UPDATE order_lines SET voided=true, void_reason=$2, voided_by=$3, voided_at=now(), stock_disposition=$4, approved_by=$5 WHERE id=$1",
        [l.id, reason, actorName, num(l.sent_qty) > 0 ? disposition : "none", approvedBy]
      );
      await c.query("UPDATE kitchen_items SET voided=true WHERE line_id=$1", [l.id]);
    }

    const finalDisp = touchedStock ? disposition : (prepCheck.pre_prep ? "none" : disposition);
    await c.query(
      `UPDATE orders SET status='cancelled', cancel_reason=$2::text, cancelled_at=now(), cancelled_by=$3::text,
       canceled_at=now(), canceled_by=$3::text, stock_disposition=$4::text WHERE id=$1`,
      [orderId, reason, actorName, finalDisp]
    );
    await c.query(
      "UPDATE kitchen_tickets SET status='cancelled', updated_at=now() WHERE order_id=$1 AND status IN ('new','preparing','ready')",
      [orderId]
    );
    // Free table floor status if no other open order remains on it
    const other = await c.query("SELECT 1 FROM orders WHERE table_label=$1 AND status='open' AND id<>$2", [o.table_label, orderId]);
    if (!other.rowCount) {
      await c.query(
        "UPDATE tables SET floor_status='available', guest_count=0, status_note='', updated_at=now() WHERE label=$1",
        [o.table_label]
      );
    }

    if (!prepCheck.pre_prep) {
      await logOp(c, {
        order_id: orderId, action: "manager_override", actor_role: actorRole, actor_name: actorName,
        approved_by: approvedBy, reason, amount_delta: -totalVal,
        details: { override_for: "post_prep_cancel", started_statuses: prepCheck.started_statuses, stock_disposition: finalDisp },
      });
    }
    await logOp(c, {
      order_id: orderId, action: "order_canceled", actor_role: actorRole, actor_name: actorName,
      approved_by: approvedBy, reason, amount_delta: -totalVal,
      details: { table: o.table_label, pre_prep: prepCheck.pre_prep, stock_disposition: finalDisp, inventory: invSummary },
    });
    await C.audit(c, actorRole, actorName, "cancel_bill", orderId, {
      reason, total: totalVal, pre_prep: prepCheck.pre_prep, approved_by: approvedBy, stock_disposition: finalDisp,
    });
    canceledOrder = { id: orderId, table: o.table_label, status: "cancelled", stock_disposition: finalDisp, pre_prep: prepCheck.pre_prep, approved_by: approvedBy };
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }

  await C.bumpVersion("kitchen_v");
  await C.bumpVersion("bills_v");
  if (invSummary.returned.length) await C.bumpVersion("menu_v");
  return { ok: true, order: canceledOrder, inventory: invSummary };
}

/* ---------- 2. Void single item (strict pre-prep vs post-prep Manager PIN) ---------- */
async function voidLine(orderId, lineId, opts) {
  const reason = cleanText(opts.reason, "Reason", 180, true);
  const actorRole = opts.actorRole || "cashier";
  const actorName = opts.actorName || "";

  const prepCheck = await getLinePrepState(null, lineId);
  let approvedBy = "";
  let disposition = "none";
  if (prepCheck.pre_prep) {
    if (actorRole === "admin") approvedBy = actorName || "Admin";
    disposition = "restocked";
  } else {
    const auth = await verifyManagerAuthorization(
      actorRole, actorName, opts.manager_pin, orderId,
      `Post-prep item void (status: ${prepCheck.started_statuses.join(", ")})`
    );
    approvedBy = auth.approved_by;
    const rawDisp = String(opts.stock_disposition || "waste").trim().toLowerCase();
    if (rawDisp !== "waste" && rawDisp !== "restock" && rawDisp !== "restocked") {
      throw bad("stock_disposition must be 'waste' or 'restock'", 400);
    }
    disposition = rawDisp === "waste" ? "waste" : "restocked";
  }

  let invResult = { returned: [], wasted: [] };
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const lockedLine = (await c.query("SELECT * FROM order_lines WHERE id=$1 AND order_id=$2 FOR UPDATE", [lineId, orderId])).rows[0];
    if (!lockedLine || lockedLine.voided) throw bad("Line not found or already voided", 404);
    const amount = num(lockedLine.qty) * num(lockedLine.unit_price);

    let finalDisp = "none";
    if (num(lockedLine.sent_qty) > 0 && lockedLine.item_id) {
      const mode = disposition === "waste" ? "waste" : "restock";
      invResult = await adjustStockForLine(
        c, lockedLine, num(lockedLine.sent_qty), mode,
        `Void item (${prepCheck.pre_prep ? "pre-prep" : "post-prep"}): ${reason}`,
        actorRole, actorName,
        mode === "waste" ? "order_void_waste" : "order_line"
      );
      finalDisp = (invResult.returned.length || invResult.wasted.length) ? disposition : "none";
    }

    await c.query(
      "UPDATE order_lines SET voided=true, void_reason=$2, voided_by=$3, voided_at=now(), stock_disposition=$4, approved_by=$5 WHERE id=$1",
      [lineId, reason, actorName, finalDisp, approvedBy]
    );
    await c.query("UPDATE kitchen_items SET voided=true WHERE line_id=$1", [lineId]);

    if (!prepCheck.pre_prep) {
      await logOp(c, {
        order_id: orderId, action: "manager_override", actor_role: actorRole, actor_name: actorName,
        approved_by: approvedBy, reason, amount_delta: -amount,
        details: { override_for: "post_prep_void_item", line_id: lineId, item: lockedLine.name_en || lockedLine.name_om, stock_disposition: finalDisp },
      });
    }
    await logOp(c, {
      order_id: orderId, action: "item_voided", actor_role: actorRole, actor_name: actorName,
      approved_by: approvedBy, reason, amount_delta: -amount,
      details: { line_id: lineId, item: lockedLine.name_en || lockedLine.name_om, qty: lockedLine.qty, pre_prep: prepCheck.pre_prep, stock_disposition: finalDisp, inventory: invResult },
    });
    await C.audit(c, actorRole, actorName, "void_line", orderId, {
      item: lockedLine.name_en || lockedLine.name_om, qty: lockedLine.qty, amount, reason,
      pre_prep: prepCheck.pre_prep, approved_by: approvedBy, stock_disposition: finalDisp, inventory: invResult,
    });
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }

  await C.bumpVersion("kitchen_v");
  await C.bumpVersion("bills_v");
  if (invResult.returned.length) await C.bumpVersion("menu_v");
  return { action: disposition, pre_prep: prepCheck.pre_prep, approved_by: approvedBy, returned: invResult.returned, wasted: invResult.wasted };
}

/* ---------- 3. Discounts & 100% Comps (>10% or Comp requires Manager PIN) ---------- */
async function applyDiscount(orderId, opts) {
  const actorRole = opts.actorRole || "cashier";
  const actorName = opts.actorName || "";
  const reason = cleanText(opts.reason, "Reason", 180, true);
  const type = String(opts.type || "fixed").trim().toLowerCase();
  if (!["fixed", "percent", "comp"].includes(type)) throw bad("Discount type must be fixed, percent, or comp");

  const c = await pool.connect();
  let result, released = false;
  try {
    await c.query("BEGIN");
    const o = (await c.query("SELECT * FROM orders WHERE id=$1 FOR UPDATE", [orderId])).rows[0];
    if (!o) throw bad("Order not found", 404);
    if (o.status !== "open") throw bad("Cannot discount a " + o.status + " order", 409);
    const lines = (await c.query("SELECT * FROM order_lines WHERE order_id=$1", [orderId])).rows;
    const activeSub = lines.filter(l => !l.voided && !l.comped).reduce((a, l) => a + num(l.unit_price) * num(l.qty), 0);

    let dPct = 0, dAmt = 0;
    if (type === "comp") {
      dPct = 100; dAmt = activeSub;
    } else if (type === "percent") {
      dPct = cleanDecimal(opts.value != null ? opts.value : opts.percent, "Discount %", 0, 100, true);
      dAmt = r0(activeSub * dPct / 100);
    } else {
      dAmt = Math.min(activeSub, cleanDecimal(opts.value != null ? opts.value : opts.amount, "Discount amount", 0, 10000000, true));
      dPct = activeSub > 0 ? r2((dAmt / activeSub) * 100) : 0;
    }

    const requiresMgr = type === "comp" || dPct > 10 || (activeSub > 0 && (dAmt / activeSub) * 100 > 10);
    let approvedBy = "";
    if (requiresMgr) {
      await c.query("COMMIT"); // release lock before potentially slow scrypt/rate-limit check
      c.release(); released = true;
      const auth = await verifyManagerAuthorization(
        actorRole, actorName, opts.manager_pin, orderId,
        type === "comp" ? "100% Comp" : `Discount > 10% (${r2(dPct)}%)`
      );
      approvedBy = auth.approved_by;
      // re-open transaction
      const c2 = await pool.connect();
      try {
        await c2.query("BEGIN");
        const o2 = (await c2.query("SELECT * FROM orders WHERE id=$1 FOR UPDATE", [orderId])).rows[0];
        if (!o2 || o2.status !== "open") throw bad("Order is no longer open", 409);
        const l2 = (await c2.query("SELECT * FROM order_lines WHERE order_id=$1", [orderId])).rows;
        const sub2 = l2.filter(l => !l.voided && !l.comped).reduce((a, l) => a + num(l.unit_price) * num(l.qty), 0);
        const finalAmt = type === "comp" ? sub2 : (type === "percent" ? r0(sub2 * dPct / 100) : Math.min(sub2, r0(dAmt)));
        await c2.query(
          "UPDATE orders SET discount=$2::int, discount_amount=$2::numeric, discount_type=$3, discount_pct=$4::numeric, discount_reason=$5, discount_approved_by=$6 WHERE id=$1",
          [orderId, finalAmt, type, r2(dPct), reason, approvedBy]
        );
        await logOp(c2, {
          order_id: orderId, action: "manager_override", actor_role: actorRole, actor_name: actorName,
          approved_by: approvedBy, reason, amount_delta: -finalAmt,
          details: { override_for: type === "comp" ? "comp" : "discount_over_10", discount_pct: r2(dPct), amount: finalAmt },
        });
        await logOp(c2, {
          order_id: orderId, action: type === "comp" ? "comp_applied" : "discount_applied",
          actor_role: actorRole, actor_name: actorName, approved_by: approvedBy, reason, amount_delta: -finalAmt,
          details: { type, discount_pct: r2(dPct), amount: finalAmt },
        });
        await C.audit(c2, actorRole, actorName, type === "comp" ? "comp_applied" : "discount_applied", orderId, { type, pct: r2(dPct), amount: finalAmt, reason, approved_by: approvedBy });
        await c2.query("COMMIT");
        result = { ok: true, discount_type: type, discount_pct: r2(dPct), discount_amount: finalAmt, approved_by: approvedBy };
      } catch (e) { await c2.query("ROLLBACK").catch(() => {}); throw e; } finally { c2.release(); }
      await C.bumpVersion("bills_v");
      return result;
    }

    await c.query(
      "UPDATE orders SET discount=$2::int, discount_amount=$2::numeric, discount_type=$3, discount_pct=$4::numeric, discount_reason=$5, discount_approved_by=$6 WHERE id=$1",
      [orderId, r0(dAmt), type, r2(dPct), reason, actorRole === "admin" ? (actorName || "Admin") : ""]
    );
    await logOp(c, {
      order_id: orderId, action: "discount_applied", actor_role: actorRole, actor_name: actorName,
      approved_by: actorRole === "admin" ? (actorName || "Admin") : "", reason, amount_delta: -r0(dAmt),
      details: { type, discount_pct: r2(dPct), amount: r0(dAmt) },
    });
    await C.audit(c, actorRole, actorName, "discount_applied", orderId, { type, pct: r2(dPct), amount: r0(dAmt), reason });
    await c.query("COMMIT");
    c.release(); released = true;
    result = { ok: true, discount_type: type, discount_pct: r2(dPct), discount_amount: r0(dAmt), approved_by: "" };
    await C.bumpVersion("bills_v");
    return result;
  } catch (e) {
    if (!released) { try { await c.query("ROLLBACK"); } catch {} try { c.release(); released = true; } catch {} }
    throw e;
  }
}

/* ---------- 4. Comp a single item (always requires Manager PIN) ---------- */
async function compLine(orderId, lineId, opts) {
  const actorRole = opts.actorRole || "cashier";
  const actorName = opts.actorName || "";
  const reason = cleanText(opts.reason, "Reason", 180, true);
  const auth = await verifyManagerAuthorization(actorRole, actorName, opts.manager_pin, orderId, "Item comp");
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const l = (await c.query("SELECT * FROM order_lines WHERE id=$1 AND order_id=$2 FOR UPDATE", [lineId, orderId])).rows[0];
    if (!l || l.voided) throw bad("Line not found", 404);
    const amt = num(l.qty) * num(l.unit_price);
    await c.query("UPDATE order_lines SET comped=true, comp_reason=$2, approved_by=$3 WHERE id=$1", [lineId, reason, auth.approved_by]);
    await logOp(c, {
      order_id: orderId, action: "comp_applied", actor_role: actorRole, actor_name: actorName,
      approved_by: auth.approved_by, reason, amount_delta: -amt,
      details: { line_id: lineId, item: l.name_en || l.name_om, qty: l.qty, amount: amt },
    });
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
  await C.bumpVersion("bills_v");
  return { ok: true, approved_by: auth.approved_by };
}

/* ---------- 5. Post-payment refund (full or partial, requires Manager PIN) ---------- */
async function refundOrder(orderId, opts) {
  const actorRole = opts.actorRole || "cashier";
  const actorName = opts.actorName || "";
  const reason = cleanText(opts.reason, "Reason", 180, true);
  const restock = opts.restock === true;
  const auth = await verifyManagerAuthorization(actorRole, actorName, opts.manager_pin, orderId, "Post-payment refund");

  let invSummary = { returned: [], wasted: [] };
  const c = await pool.connect();
  let resObj;
  try {
    await c.query("BEGIN");
    const o = (await c.query("SELECT * FROM orders WHERE id=$1 FOR UPDATE", [orderId])).rows[0];
    if (!o) throw bad("Order not found", 404);
    if (o.status !== "paid") throw bad("Only paid orders can be refunded", 409);
    const paidTotal = r2(num(o.total) + num(o.tip_amount));
    const alreadyRefunded = r2(num(o.refund_amount));
    const remaining = r2(paidTotal - alreadyRefunded);
    if (remaining <= 0) throw bad("This order is already fully refunded", 409);

    const amount = opts.refund_amount == null || opts.refund_amount === ""
      ? remaining
      : r2(cleanDecimal(opts.refund_amount, "Refund amount", 0.01, remaining, false));

    if (restock) {
      const lines = (await c.query("SELECT * FROM order_lines WHERE order_id=$1 AND NOT voided", [orderId])).rows;
      for (const l of lines) {
        if (num(l.sent_qty) > 0 && l.item_id) {
          const sr = await adjustStockForLine(c, l, num(l.sent_qty), "restock", `Refund restock #${orderId}: ${reason}`, actorRole, actorName, "order_refund_return");
          invSummary.returned.push(...sr.returned);
        }
      }
    }

    const newTotalRefund = r2(alreadyRefunded + amount);
    await c.query(
      "UPDATE orders SET refund_amount=$2, refund_reason=$3, refunded_by=$4, refunded_at=now(), refund_disposition=$5 WHERE id=$1",
      [orderId, newTotalRefund, reason, auth.approved_by || actorName, restock ? "restocked" : "none"]
    );
    await logOp(c, {
      order_id: orderId, action: "refunded", actor_role: actorRole, actor_name: actorName,
      approved_by: auth.approved_by, reason, amount_delta: -amount,
      details: { receipt_no: o.receipt_no, refund_amount: amount, cumulative_refund: newTotalRefund, paid_total: paidTotal, restock, method: o.payment_method || o.method },
    });
    await C.audit(c, actorRole, actorName, "refund_order", orderId, { amount, reason, approved_by: auth.approved_by, restock });

    // Refresh open shift summary if this order belongs to a shift
    if (o.shift_id) {
      const sh = (await c.query("SELECT * FROM pos_shifts WHERE id=$1", [o.shift_id])).rows[0];
      if (sh && sh.status === "open") {
        const sum = await computeShiftSummary(c, sh);
        await c.query(
          "UPDATE pos_shifts SET expected_cash=$2, total_refunds=$3 WHERE id=$1",
          [sh.id, sum.expected_cash, sum.total_refunds]
        );
      }
    }
    resObj = { ok: true, refund_amount: amount, total_refunded: newTotalRefund, approved_by: auth.approved_by, restocked: invSummary.returned.length > 0 };
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }

  await C.bumpVersion("bills_v");
  if (invSummary.returned.length) await C.bumpVersion("menu_v");
  return resObj;
}

/* ---------- 6. Transfer Table (updates KDS table number live!) ---------- */
async function transferTable(orderId, targetTable, actorRole, actorName) {
  const toLabel = cleanText(targetTable, "Target table", 20, true);
  const c = await pool.connect();
  let fromLabel = "";
  try {
    await c.query("BEGIN");
    const o = (await c.query("SELECT * FROM orders WHERE id=$1 FOR UPDATE", [orderId])).rows[0];
    if (!o) throw bad("Order not found", 404);
    if (o.status !== "open") throw bad("Only open orders can be transferred", 409);
    fromLabel = o.table_label;
    if (fromLabel === toLabel) throw bad("Order is already on table " + toLabel, 400);

    const tRow = (await c.query("SELECT label, active FROM tables WHERE label=$1", [toLabel])).rows[0];
    if (!tRow || !tRow.active) throw bad("Choose an active destination table", 400);

    const occ = (await c.query("SELECT id FROM orders WHERE table_label=$1 AND status='open'", [toLabel])).rows[0];
    if (occ) throw bad("Table " + toLabel + " already has an open bill", 409);

    await c.query("UPDATE orders SET table_label=$2 WHERE id=$1", [orderId, toLabel]);
    await c.query("UPDATE kitchen_tickets SET table_label=$2, updated_at=now() WHERE order_id=$1 AND status IN ('new','preparing','ready')", [orderId, toLabel]);
    await c.query("UPDATE tables SET floor_status='available', guest_count=0, status_note='', updated_at=now() WHERE label=$1", [fromLabel]);
    await c.query("UPDATE tables SET floor_status='occupied', guest_count=$2, updated_at=now() WHERE label=$1", [toLabel, Math.max(1, num(o.guest_count))]);

    await logOp(c, {
      order_id: orderId, action: "table_transferred", actor_role: actorRole, actor_name: actorName,
      details: { from_table: fromLabel, to_table: toLabel },
    });
    await C.audit(c, actorRole, actorName, "move_table", orderId, { from: fromLabel, to: toLabel });
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }

  await C.bumpVersion("kitchen_v");
  await C.bumpVersion("bills_v");
  return { ok: true, from_table: fromLabel, to_table: toLabel };
}

/* ---------- 7. Split Bill (by selected items OR evenly by N guests) ---------- */
async function splitBill(orderId, opts) {
  const mode = String(opts.mode || "items").toLowerCase();
  const actorRole = opts.actorRole || "cashier";
  const actorName = opts.actorName || "";

  if (mode === "even") {
    const ways = cleanInt(opts.ways, "Number of guests", 2, 20);
    const o = (await q("SELECT * FROM orders WHERE id=$1", [orderId])).rows[0];
    if (!o) throw bad("Order not found", 404);
    const lines = (await q("SELECT * FROM order_lines WHERE order_id=$1 ORDER BY id", [orderId])).rows;
    const S = await C.getSettings();
    const T = calcTotals(lines, S, o);
    const tipAmt = r2(opts.tip_amount != null ? opts.tip_amount : T.tip_amount);
    const grand = r2(T.total + tipAmt);
    const baseShare = Math.floor((T.total / ways) * 100) / 100;
    const tipShare = Math.floor((tipAmt / ways) * 100) / 100;
    const shares = [];
    for (let i = 1; i <= ways; i++) {
      const billPart = i === 1 ? r2(T.total - baseShare * (ways - 1)) : baseShare;
      const tipPart = i === 1 ? r2(tipAmt - tipShare * (ways - 1)) : tipShare;
      shares.push({ seat: i, bill: billPart, tip: tipPart, total: r2(billPart + tipPart) });
    }
    return { mode: "even", ways, bill_total: T.total, tip_total: tipAmt, grand_total: grand, shares };
  }

  // mode === 'items'
  const rawItems = Array.isArray(opts.items) ? opts.items
    : Array.isArray(opts.line_ids) ? opts.line_ids.map(id => ({ line_id: id })) : [];
  if (!rawItems.length) throw bad("Select at least one item to split onto a new check");

  const c = await pool.connect();
  let childId = null, childLabel = "";
  try {
    await c.query("BEGIN");
    const parent = (await c.query("SELECT * FROM orders WHERE id=$1 FOR UPDATE", [orderId])).rows[0];
    if (!parent) throw bad("Order not found", 404);
    if (parent.status !== "open") throw bad("Only open orders can be split", 409);

    const lines = (await c.query("SELECT * FROM order_lines WHERE order_id=$1 AND NOT voided ORDER BY id FOR UPDATE", [orderId])).rows;
    const lineMap = new Map(lines.map(l => [l.id, l]));

    // Pick next available split label for this table
    const existingSplits = (await c.query(
      "SELECT count(*)::int AS n FROM orders WHERE parent_order_id=$1 OR (table_label LIKE $2 AND status='open')",
      [orderId, parent.table_label + "-S%"]
    )).rows[0].n;
    let suffix = existingSplits + 2;
    const rootTable = parent.table_label.replace(/-S\d+$/, "");
    childLabel = `${rootTable}-S${suffix}`;
    while ((await c.query("SELECT 1 FROM orders WHERE table_label=$1 AND status='open'", [childLabel])).rowCount) {
      suffix++;
      childLabel = `${rootTable}-S${suffix}`;
    }

    const totalActiveQty = lines.reduce((a, l) => a + num(l.qty), 0);
    let movingQty = 0;
    const plan = [];
    for (const sel of rawItems) {
      const lid = asId(sel.line_id);
      const ln = lineMap.get(lid);
      if (!ln) throw bad("Selected item not found on this bill", 404);
      const moveQ = sel.qty == null ? num(ln.qty) : cleanInt(sel.qty, "Split quantity", 1, num(ln.qty));
      plan.push({ ln, moveQ });
      movingQty += moveQ;
    }
    if (movingQty >= totalActiveQty) throw bad("Leave at least one item on the original check", 400);

    const child = (await c.query(
      `INSERT INTO orders(table_label,waiter_id,waiter_name,opened_by,cashier_id,guest_count,parent_order_id,split_label)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [childLabel, parent.waiter_id, parent.waiter_name, actorName || parent.opened_by, parent.cashier_id, 1, orderId, "S" + suffix]
    )).rows[0];
    childId = child.id;

    let movedValue = 0;
    for (const { ln, moveQ } of plan) {
      movedValue += moveQ * num(ln.unit_price);
      if (moveQ === num(ln.qty)) {
        await c.query("UPDATE order_lines SET order_id=$2 WHERE id=$1", [ln.id, childId]);
      } else {
        const remQ = num(ln.qty) - moveQ;
        const remSent = Math.min(num(ln.sent_qty), remQ);
        const moveSent = Math.max(0, num(ln.sent_qty) - remSent);
        await c.query("UPDATE order_lines SET qty=$2, sent_qty=$3 WHERE id=$1", [ln.id, remQ, remSent]);
        await c.query(
          `INSERT INTO order_lines(order_id,item_id,name_om,name_am,name_en,section_id,section_en,unit_price,qty,sent_qty,note,created_by,station,modifiers)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [childId, ln.item_id, ln.name_om, ln.name_am, ln.name_en, ln.section_id, ln.section_en, ln.unit_price, moveQ, moveSent, ln.note, ln.created_by, ln.station, JSON.stringify(ln.modifiers || [])]
        );
      }
    }

    await logOp(c, {
      order_id: orderId, action: "bill_split", actor_role: actorRole, actor_name: actorName,
      amount_delta: -movedValue, details: { child_order_id: childId, child_table: childLabel, moved_items: plan.length, moved_value: movedValue },
    });
    await logOp(c, {
      order_id: childId, action: "created", actor_role: actorRole, actor_name: actorName,
      amount_delta: movedValue, details: { split_from_order_id: orderId, table: childLabel },
    });
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }

  await C.bumpVersion("bills_v");
  return { ok: true, mode: "items", parent_order_id: orderId, child_order_id: childId, child_table: childLabel };
}

/* ---------- 8. Table Floor Status (Request Bill / Mark Clean / Guest Count) ---------- */
async function setTableFloorStatus(tableLabel, status, actorRole, actorName, note, guestCount) {
  const allowed = ["available", "occupied", "bill_requested", "cleaning"];
  if (!allowed.includes(status)) throw bad("Invalid floor status");
  const label = cleanText(tableLabel, "Table", 20, true);
  const t = (await q("SELECT id, label FROM tables WHERE label=$1", [label])).rows[0];
  if (!t) throw bad("Table not found", 404);
  const cleanNote = cleanText(note || "", "Note", 120, false);
  const gc = guestCount != null ? cleanInt(guestCount, "Guest count", 0, 99) : null;
  await q(
    "UPDATE tables SET floor_status=$2, status_note=$3, guest_count=COALESCE($4, guest_count), updated_at=now() WHERE label=$1",
    [label, status, cleanNote, gc]
  );
  if (status === "bill_requested" || status === "available") {
    const openOrd = (await q("SELECT id FROM orders WHERE table_label=$1 AND status='open'", [label])).rows[0];
    await logOp(null, {
      order_id: openOrd ? openOrd.id : null,
      action: status === "bill_requested" ? "bill_requested" : "table_cleaned",
      actor_role: actorRole, actor_name: actorName,
      details: { table: label, note: cleanNote },
    });
  }
  await C.bumpVersion("bills_v");
  return { ok: true, table: label, floor_status: status };
}

/* ---------- 9. Cashier Shifts & Z-Report Reconciliation ---------- */
async function getOpenShift(c) {
  const r = await (c || pool).query("SELECT * FROM pos_shifts WHERE status='open' ORDER BY opened_at DESC LIMIT 1");
  return r.rows[0] || null;
}

async function computeShiftSummary(c, shiftRow) {
  const db = c || pool;
  const sid = shiftRow.id;
  const openingCash = r2(shiftRow.opening_cash);

  const orders = (await db.query(
    `SELECT id, status, subtotal, discount, discount_amount, service, vat, total, tip_amount,
            tip_waiter_id, tip_waiter_name, waiter_id, waiter_name, method, payment_method,
            payment_breakdown, refund_amount, refund_reason
     FROM orders
     WHERE shift_id=$1 AND status='paid'`,
    [sid]
  )).rows;

  const paymentSummary = { cash: 0, telebirr: 0, cbe_birr: 0, card: 0, mobile_money: 0, other: 0 };
  const waiterTipsMap = new Map();
  let totalSales = 0, totalTips = 0, totalDiscounts = 0, totalRefunds = 0;
  let cashSalesAndTips = 0, cashRefunds = 0;

  for (const o of orders) {
    const sale = r2(o.total);
    const tip = r2(o.tip_amount);
    const disc = r2(num(o.discount_amount) > 0 ? o.discount_amount : o.discount);
    const ref = r2(o.refund_amount);
    totalSales = r2(totalSales + sale);
    totalTips = r2(totalTips + tip);
    totalDiscounts = r2(totalDiscounts + disc);
    totalRefunds = r2(totalRefunds + ref);

    const effMethod = normalizeMethod(o.payment_method || o.method || "cash");
    const addPay = (m, amt) => {
      const nm = normalizeMethod(m);
      const key = nm === "mobile money" ? "mobile_money" : (nm in paymentSummary ? nm : "other");
      paymentSummary[key] = r2(paymentSummary[key] + r2(amt));
      if (nm === "cash") cashSalesAndTips = r2(cashSalesAndTips + r2(amt));
    };

    if (effMethod === "split" && Array.isArray(o.payment_breakdown) && o.payment_breakdown.length) {
      let cashPart = 0;
      for (const p of o.payment_breakdown) {
        addPay(p.method, p.amount);
        if (normalizeMethod(p.method) === "cash") cashPart = r2(cashPart + r2(p.amount));
      }
      if (ref > 0) cashRefunds = r2(cashRefunds + Math.min(ref, cashPart));
    } else {
      addPay(effMethod, r2(sale + tip));
      if (ref > 0 && effMethod === "cash") cashRefunds = r2(cashRefunds + ref);
    }

    if (tip > 0) {
      const wid = o.tip_waiter_id || o.waiter_id || 0;
      const wname = o.tip_waiter_name || o.waiter_name || "Unassigned";
      const key = wid + ":" + wname;
      const cur = waiterTipsMap.get(key) || { waiter_id: wid || null, waiter_name: wname, tips: 0, orders: 0 };
      cur.tips = r2(cur.tips + tip);
      cur.orders += 1;
      waiterTipsMap.set(key, cur);
    }
  }

  // Cash movements during shift
  const moves = (await db.query("SELECT * FROM cash_movements WHERE shift_id=$1 ORDER BY created_at ASC", [sid])).rows;
  let cashIn = 0, cashOut = 0, tipPayout = 0;
  for (const mv of moves) {
    if (mv.type === "cash_in") cashIn = r2(cashIn + num(mv.amount));
    else if (mv.type === "cash_out") cashOut = r2(cashOut + num(mv.amount));
    else if (mv.type === "tip_payout") tipPayout = r2(tipPayout + num(mv.amount));
  }

  // Voids & waste during shift window
  const endBound = shiftRow.closed_at || new Date();
  const voidsRes = (await db.query(
    `SELECT coalesce(sum(unit_price * qty), 0)::numeric(12,2) AS amt, count(*)::int AS n
     FROM order_lines WHERE voided AND voided_at >= $1 AND voided_at <= $2`,
    [shiftRow.opened_at, endBound]
  )).rows[0];
  const wasteRes = (await db.query(
    `SELECT reason FROM inventory_movements WHERE type='waste' AND created_at >= $1 AND created_at <= $2`,
    [shiftRow.opened_at, endBound]
  )).rows;
  let wasteEst = 0;
  for (const w of wasteRes) {
    const m = /est\.\s*([\d.]+)\s*ETB/i.exec(w.reason || "");
    if (m) wasteEst = r2(wasteEst + Number(m[1]));
  }

  const expectedCash = r2(openingCash + cashSalesAndTips + cashIn - cashOut - tipPayout - cashRefunds);
  return {
    shift_id: sid,
    status: shiftRow.status,
    cashier_name: shiftRow.cashier_name,
    opened_at: shiftRow.opened_at,
    closed_at: shiftRow.closed_at,
    opening_cash: openingCash,
    cash_collected: cashSalesAndTips,
    cash_in: cashIn,
    cash_out: cashOut,
    tip_payout: tipPayout,
    cash_refunds: cashRefunds,
    expected_cash: expectedCash,
    counted_cash: shiftRow.counted_cash == null ? null : r2(shiftRow.counted_cash),
    cash_variance: shiftRow.cash_variance == null ? null : r2(shiftRow.cash_variance),
    total_sales: totalSales,
    total_tips: totalTips,
    total_discounts: totalDiscounts,
    total_voids: r2(voidsRes.amt),
    voids_count: voidsRes.n,
    total_refunds: totalRefunds,
    total_waste_est: wasteEst,
    payment_summary: paymentSummary,
    tips_by_waiter: [...waiterTipsMap.values()].sort((a, b) => b.tips - a.tips),
    bills_count: orders.length,
    movements: moves,
  };
}

async function openShift({ cashier_id, cashier_name, opening_cash }) {
  const existing = await getOpenShift();
  if (existing) return existing;
  const floatAmt = r2(cleanDecimal(opening_cash == null ? 0 : opening_cash, "Opening cash float", 0, 10000000, true));
  const r = await q(
    "INSERT INTO pos_shifts(cashier_id, cashier_name, opening_cash, expected_cash, status) VALUES ($1,$2,$3,$3,'open') RETURNING *",
    [cashier_id || null, String(cashier_name || "Cashier"), floatAmt]
  );
  const sh = r.rows[0];
  await logOp(null, {
    action: "shift_opened", actor_role: "cashier", actor_name: cashier_name || "Cashier",
    amount_delta: floatAmt, details: { shift_id: sh.id, opening_cash: floatAmt },
  });
  await C.bumpVersion("bills_v");
  return sh;
}

async function addCashMovement(shiftId, { type, amount, reason, actor_name, actor_role }) {
  if (!["cash_in", "cash_out", "tip_payout"].includes(type)) throw bad("Movement type must be cash_in, cash_out, or tip_payout");
  const amt = r2(cleanDecimal(amount, "Amount", 0.01, 10000000, false));
  const cleanReason = cleanText(reason, "Reason", 160, true);
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const sh = (await c.query("SELECT * FROM pos_shifts WHERE id=$1 FOR UPDATE", [shiftId])).rows[0];
    if (!sh) throw bad("Shift not found", 404);
    if (sh.status !== "open") throw bad("Cannot add cash movement to a closed shift", 409);
    const mv = (await c.query(
      "INSERT INTO cash_movements(shift_id, type, amount, reason, actor_name) VALUES ($1,$2,$3,$4,$5) RETURNING *",
      [shiftId, type, amt, cleanReason, String(actor_name || "")]
    )).rows[0];
    const sum = await computeShiftSummary(c, sh);
    await c.query("UPDATE pos_shifts SET expected_cash=$2 WHERE id=$1", [shiftId, sum.expected_cash]);
    await logOp(c, {
      action: "cash_movement", actor_role: actor_role || "cashier", actor_name: actor_name || "",
      reason: cleanReason, amount_delta: type === "cash_in" ? amt : -amt,
      details: { shift_id: shiftId, movement_id: mv.id, type, amount: amt },
    });
    await c.query("COMMIT");
    await C.bumpVersion("bills_v");
    return { movement: mv, summary: sum };
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
}

async function closeShift(shiftId, { counted_cash, notes, closed_by, actor_role }) {
  const counted = r2(cleanDecimal(counted_cash, "Counted cash", 0, 100000000, true));
  const cleanNotes = cleanText(notes || "", "Notes", 400, false);
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const sh = (await c.query("SELECT * FROM pos_shifts WHERE id=$1 FOR UPDATE", [shiftId])).rows[0];
    if (!sh) throw bad("Shift not found", 404);
    if (sh.status !== "open") throw bad("Shift is already closed", 409);
    const sum = await computeShiftSummary(c, Object.assign({}, sh, { closed_at: new Date() }));
    const variance = r2(counted - sum.expected_cash);
    const upd = (await c.query(
      `UPDATE pos_shifts SET status='closed', closed_at=now(), expected_cash=$2, counted_cash=$3, cash_variance=$4,
       total_sales=$5, total_tips=$6, total_discounts=$7, total_voids=$8, total_refunds=$9, total_waste_est=$10,
       payment_summary=$11, tips_by_waiter=$12, bills_count=$13, notes=$14, closed_by=$15
       WHERE id=$1 RETURNING *`,
      [
        shiftId, sum.expected_cash, counted, variance,
        sum.total_sales, sum.total_tips, sum.total_discounts, sum.total_voids, sum.total_refunds, sum.total_waste_est,
        JSON.stringify(sum.payment_summary), JSON.stringify(sum.tips_by_waiter), sum.bills_count, cleanNotes, String(closed_by || ""),
      ]
    )).rows[0];
    await logOp(c, {
      action: "shift_closed", actor_role: actor_role || "cashier", actor_name: closed_by || "",
      reason: cleanNotes, amount_delta: variance,
      details: { shift_id: shiftId, expected_cash: sum.expected_cash, counted_cash: counted, cash_variance: variance, total_sales: sum.total_sales, total_tips: sum.total_tips },
    });
    await c.query("COMMIT");
    await C.bumpVersion("bills_v");
    return { shift: upd, zreport: Object.assign({}, sum, { status: "closed", closed_at: upd.closed_at, counted_cash: counted, cash_variance: variance, closed_by: upd.closed_by, notes: upd.notes }) };
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
}

/* ---------- 10. Manager Orders Console, Tips & Loss Prevention Reports ---------- */
async function listOrders(params) {
  const conds = [], vals = [];
  const add = v => { vals.push(v); return "$" + vals.length; };
  const status = String(params.get("status") || "").trim().toLowerCase();
  if (status === "refunded") conds.push("o.refund_amount > 0");
  else if (["open", "paid", "cancelled"].includes(status)) conds.push(`o.status=${add(status)}`);
  else if (["preparing", "ready"].includes(status)) {
    conds.push(`o.status='open' AND EXISTS (SELECT 1 FROM kitchen_tickets kt WHERE kt.order_id=o.id AND kt.status=${add(status)})`);
  }
  const table = cleanText(params.get("table") || "", "table", 20, false);
  if (table) conds.push(`o.table_label=${add(table)}`);
  const waiter = cleanText(params.get("waiter") || "", "waiter", 40, false);
  if (waiter) conds.push(`lower(o.waiter_name)=lower(${add(waiter)})`);
  const method = normalizeMethod(params.get("method") || "");
  if (method) conds.push(`(lower(o.payment_method)=${add(method)} OR lower(o.method)=${add(method)})`);
  const from = params.get("from") || "", to = params.get("to") || "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(from)) conds.push(`(COALESCE(o.paid_at,o.cancelled_at,o.opened_at) AT TIME ZONE '${EAT}')::date >= ${add(from)}::date`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(to)) conds.push(`(COALESCE(o.paid_at,o.cancelled_at,o.opened_at) AT TIME ZONE '${EAT}')::date <= ${add(to)}::date`);
  const search = cleanText(params.get("q") || "", "q", 60, false).replace(/^#/, "");
  if (search) {
    const p = add(search);
    conds.push(`(o.id::text=${p} OR coalesce(o.receipt_no::text,'')=${p} OR position(lower(${p}) in lower(o.table_label||' '||o.waiter_name||' '||o.opened_by||' '||o.paid_by||' '||o.cancel_reason))>0)`);
  }
  const where = conds.length ? "WHERE " + conds.join(" AND ") : "";
  const limit = Math.min(200, Math.max(1, Number(params.get("limit") || 100)));
  const rows = (await q(
    `SELECT o.*,
      (SELECT coalesce(sum(qty * unit_price) FILTER (WHERE NOT voided AND NOT comped), 0)::int FROM order_lines WHERE order_id=o.id) AS live_sub,
      (SELECT coalesce(sum(qty) FILTER (WHERE NOT voided), 0)::int FROM order_lines WHERE order_id=o.id) AS item_count,
      (SELECT count(*)::int FROM order_lines WHERE order_id=o.id AND voided) AS void_count,
      (SELECT array_agg(DISTINCT status) FROM kitchen_tickets WHERE order_id=o.id AND status <> 'cancelled') AS kds_statuses
     FROM orders o ${where}
     ORDER BY COALESCE(o.paid_at, o.cancelled_at, o.opened_at) DESC, o.id DESC
     LIMIT ${limit}`,
    vals
  )).rows;
  return rows.map(r => ({
    id: r.id, receipt_no: r.receipt_no, table: r.table_label, status: r.status,
    guest_count: num(r.guest_count) || 1,
    waiter_id: r.waiter_id, waiter_name: r.waiter_name, opened_by: r.opened_by, paid_by: r.paid_by,
    opened_at: r.opened_at, paid_at: r.paid_at, cancelled_at: r.cancelled_at || r.canceled_at,
    cancelled_by: r.cancelled_by || r.canceled_by, cancel_reason: r.cancel_reason,
    stock_disposition: r.stock_disposition || "none",
    subtotal: r.subtotal != null ? num(r.subtotal) : num(r.live_sub),
    discount_amount: r2(num(r.discount_amount) > 0 ? r.discount_amount : r.discount),
    discount_type: r.discount_type || "fixed",
    discount_reason: r.discount_reason || "",
    service: num(r.service), vat: num(r.vat),
    total: r.total != null ? num(r.total) : num(r.live_sub),
    tip_amount: r2(r.tip_amount),
    refund_amount: r2(r.refund_amount),
    refund_reason: r.refund_reason || "",
    payment_method: r.payment_method || r.method || "",
    payment_breakdown: r.payment_breakdown || null,
    item_count: r.item_count,
    void_count: r.void_count,
    kds_statuses: r.kds_statuses || [],
    shift_id: r.shift_id,
    parent_order_id: r.parent_order_id,
  }));
}

async function getOrderAuditTimeline(orderId) {
  return (await q(
    "SELECT id, order_id, action, actor_role, actor_name, approved_by, reason, amount_delta, details, created_at FROM order_audit_logs WHERE order_id=$1 ORDER BY created_at ASC, id ASC",
    [orderId]
  )).rows.map(r => Object.assign({}, r, { amount_delta: r2(r.amount_delta) }));
}

async function tipsAndStaffReport(from, to) {
  const params = [], conds = ["o.status IN ('paid','open','cancelled')"];
  const add = v => { params.push(v); return "$" + params.length; };
  if (/^\d{4}-\d{2}-\d{2}$/.test(from || "")) conds.push(`(COALESCE(o.paid_at,o.cancelled_at,o.opened_at) AT TIME ZONE '${EAT}')::date >= ${add(from)}::date`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(to || "")) conds.push(`(COALESCE(o.paid_at,o.cancelled_at,o.opened_at) AT TIME ZONE '${EAT}')::date <= ${add(to)}::date`);
  const rows = (await q(
    `SELECT coalesce(nullif(o.waiter_name,''), 'Unassigned') AS waiter_name,
      max(o.waiter_id) AS waiter_id,
      count(*) FILTER (WHERE o.status='paid')::int AS orders_served,
      coalesce(sum(o.total) FILTER (WHERE o.status='paid'), 0)::numeric(12,2) AS total_sales,
      coalesce(sum(o.tip_amount) FILTER (WHERE o.status='paid'), 0)::numeric(12,2) AS total_tips,
      coalesce(sum(o.discount_amount) FILTER (WHERE o.status='paid'), 0)::numeric(12,2) AS total_discounts,
      count(*) FILTER (WHERE o.status='cancelled')::int AS cancels_count,
      coalesce(sum((SELECT count(*)::int FROM order_lines ol WHERE ol.order_id=o.id AND ol.voided)), 0)::int AS voids_count
     FROM orders o
     WHERE ${conds.join(" AND ")}
     GROUP BY coalesce(nullif(o.waiter_name,''), 'Unassigned')
     ORDER BY total_tips DESC, total_sales DESC`,
    params
  )).rows;
  return rows.map(r => ({
    waiter_id: r.waiter_id,
    waiter_name: r.waiter_name,
    orders_served: r.orders_served,
    total_sales: r2(r.total_sales),
    total_tips: r2(r.total_tips),
    total_discounts: r2(r.total_discounts),
    avg_check: r.orders_served > 0 ? r2(num(r.total_sales) / r.orders_served) : 0,
    voids_count: r.voids_count,
    cancels_count: r.cancels_count,
  }));
}

async function lossPreventionReport(from, to) {
  const lpParams = [], lpConds = ["action IN ('item_voided','order_canceled','manager_override','discount_applied','comp_applied','refunded')"];
  const wParams = [], wConds = ["im.type='waste'"];
  const addL = v => { lpParams.push(v); return "$" + lpParams.length; };
  const addW = v => { wParams.push(v); return "$" + wParams.length; };
  if (/^\d{4}-\d{2}-\d{2}$/.test(from || "")) {
    lpConds.push(`(created_at AT TIME ZONE '${EAT}')::date >= ${addL(from)}::date`);
    wConds.push(`(im.created_at AT TIME ZONE '${EAT}')::date >= ${addW(from)}::date`);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(to || "")) {
    lpConds.push(`(created_at AT TIME ZONE '${EAT}')::date <= ${addL(to)}::date`);
    wConds.push(`(im.created_at AT TIME ZONE '${EAT}')::date <= ${addW(to)}::date`);
  }
  const [events, waste] = await Promise.all([
    q(`SELECT id, order_id, action, actor_role, actor_name, approved_by, reason, amount_delta, details, created_at
       FROM order_audit_logs WHERE ${lpConds.join(" AND ")} ORDER BY created_at DESC LIMIT 300`, lpParams),
    q(`SELECT im.id, im.ingredient_id, i.name AS ingredient_name, i.base_unit, im.qty_delta, im.unit_cost, im.reason, im.actor_role, im.actor_name, im.ref_type, im.ref_id, im.created_at
       FROM inventory_movements im JOIN ingredients i ON i.id=im.ingredient_id
       WHERE ${wConds.join(" AND ")} ORDER BY im.created_at DESC LIMIT 200`, wParams),
  ]);
  const totals = { voids: 0, cancels: 0, discounts: 0, comps: 0, refunds: 0, waste_est: 0 };
  events.rows.forEach(ev => {
    const abs = Math.abs(num(ev.amount_delta));
    if (ev.action === "item_voided") totals.voids = r2(totals.voids + abs);
    if (ev.action === "order_canceled") totals.cancels = r2(totals.cancels + abs);
    if (ev.action === "discount_applied") totals.discounts = r2(totals.discounts + abs);
    if (ev.action === "comp_applied") totals.comps = r2(totals.comps + abs);
    if (ev.action === "refunded") totals.refunds = r2(totals.refunds + abs);
  });
  waste.rows.forEach(w => {
    const m = /est\.\s*([\d.]+)\s*ETB/i.exec(w.reason || "");
    if (m) totals.waste_est = r2(totals.waste_est + Number(m[1]));
  });
  return {
    totals,
    events: events.rows.map(r => Object.assign({}, r, { amount_delta: r2(r.amount_delta) })),
    waste_movements: waste.rows,
  };
}

/* ---------- 11. Built-in A-to-Z Barkot Cafe Operations SOP Guide ---------- */
const SOP_GUIDE = [
  {
    id: "shift-open",
    code: "SOP-01",
    title: "Shift Opening & Cash Float Control",
    owner: "Cashier / Shift Lead",
    steps: [
      "Verify Kitchen & Bar KDS screens are online with green Live SSE indicator and sound alerts enabled.",
      "Count the physical cash drawer float together with the incoming cashier before opening the POS shift.",
      "Open the Shift in Cashier POS (/cashier/) by entering the exact Opening Cash Float (ETB).",
      "Confirm 86'd / low-stock dishes in Admin → Inventory so waiters do not promise out-of-stock items.",
    ],
  },
  {
    id: "floor-service",
    code: "SOP-02",
    title: "Floor Service, Ordering & Item Modifiers",
    owner: "Waiter / Host",
    steps: [
      "Greet guests promptly, open the table on /waiter/, and record the exact Guest Count.",
      "Use quick modifier chips (No onion, Extra spicy, Less sugar, Allergy, Takeaway box) or custom kitchen notes on every item that requires special prep.",
      "Read back the order before tapping Send to Kitchen/Bar — sending fires tickets to the right stations and deducts inventory atomically.",
      "Watch live floor plan badges: Available (green), Occupied / In Kitchen (amber), Ready to Serve (copper), Bill Requested (gold), Needs Cleaning (slate).",
    ],
  },
  {
    id: "kds-flow",
    code: "SOP-03",
    title: "Kitchen & Bar KDS Ticket Flow & SLA",
    owner: "Kitchen & Bar Team",
    steps: [
      "Accept new tickets within 60 seconds by tapping Accept & Start (transitions status to Preparing).",
      "Target prep SLA: Bar drinks under 5 minutes; hot Kitchen items under 15 minutes. Highlighted modifier notes must be double-checked before plating.",
      "Tap Mark Ready the moment the order is plated — Waiter devices chime instantly with a live banner alert.",
      "Unacknowledged ready tickets older than 3 minutes escalate automatically on the Cashier and Manager dashboards.",
    ],
  },
  {
    id: "transfer-split-tip",
    code: "SOP-04",
    title: "Table Transfer, Split Bill & Tipping SOP",
    owner: "Waiter / Cashier",
    steps: [
      "Table Transfer: move an open order only to an Available table. The Kitchen/Bar KDS updates the table number live and logs the move to the audit trail.",
      "Split Bill: split either by selected items (creates a linked sub-check like 5-S2) or evenly by N guests with automatic remainder handling on Seat 1.",
      "Request Bill: tap Request Bill before presenting the check so the floor plan turns gold and cashiers know the table is closing.",
      "Tips & Multi-Tender: offer tip presets (No Tip, 5%, 10%, 15%, or Custom ETB). Tips are excluded from food revenue/COGS/tax and tracked per waiter. Use Split Payment for Cash + Telebirr / CBE Birr / Card.",
    ],
  },
  {
    id: "cancel-void-matrix",
    code: "SOP-05",
    title: "Cancellation, Void, Comp & Refund Authorization Matrix",
    owner: "Cashier / Manager",
    steps: [
      "Pre-Prep Cancellation / Item Void (ticket not yet started — New or Unsent): Waiter or Cashier may cancel with a mandatory Reason Code. Deducted ingredients are automatically restocked (void_return).",
      "Post-Prep Cancellation / Item Void (Preparing, Ready, or Served): BLOCKED without Manager/Admin PIN. Requires Reason Code + explicit Stock Disposition (Waste = log cost, do NOT return stock; Restock = unopened/untouched only).",
      "Discounts up to 10%: Cashier may apply with mandatory reason. Discounts > 10% and 100% Comps: strictly require Manager/Admin PIN.",
      "Post-Payment Refunds (full or partial): strictly require Manager/Admin PIN, reason, optional restock flag, and automatic shift cash adjustment.",
    ],
  },
  {
    id: "shift-close",
    code: "SOP-06",
    title: "Shift Closing, Blind Cash Count & Z-Report Reconciliation",
    owner: "Cashier / Manager",
    steps: [
      "Settle or explicitly hand over all open checks and mark paid tables Clean once bussed.",
      "Record any petty cash payouts (Cash Out), float additions (Cash In), or cash Tip Payouts with mandatory reasons.",
      "Perform a Blind Cash Count inside Cashier POS → Close Shift & Z-Report without looking at the expected total.",
      "Review Over / Short variance, payment breakdown (Cash, Telebirr, CBE Birr, Card), Tips by Waiter, Voids/Discounts/Refunds/Waste totals, and print/archive the Z-Report.",
    ],
  },
];

module.exports = {
  REASON_CODES, QUICK_MODIFIERS, PAYMENT_METHODS, SINGLE_PAYMENT_METHODS, METHOD_LABELS,
  SOP_GUIDE, normalizeMethod,
  ensureOperationsSchema, logOp, verifyManagerAuthorization,
  getOrderPrepState, getLinePrepState, calcTotals,
  cancelOrder, voidLine, applyDiscount, compLine, refundOrder,
  transferTable, splitBill, setTableFloorStatus,
  getOpenShift, computeShiftSummary, openShift, addCashMovement, closeShift,
  listOrders, getOrderAuditTimeline, tipsAndStaffReport, lossPreventionReport,
};
