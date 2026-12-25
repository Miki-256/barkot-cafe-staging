/* BARKOT CAFE - commercial ingredient, recipe/BOM, packaged unit stock & append-only inventory ledger engine. */
"use strict";
const C = require("./core.js");
const { q, pool, json, send, bad, readJSON, cleanText, cleanInt, cleanDecimal, asId } = C;

const BASE_UNITS = ["g", "ml", "pcs"];
const TRACK_MODES = ["none", "unit", "recipe"];
const ADJUST_TYPES = ["waste", "spoilage", "manual_adjustment"];
const LEDGER_TYPES = ["purchase", "order_deduction", "waste", "spoilage", "manual_adjustment", "stock_count", "void_return"];
const EPS = 1e-9;

const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const r4 = n => Math.round((Number(n) || 0) * 10000) / 10000;
const r6 = n => Math.round((Number(n) || 0) * 1e6) / 1e6;
const csvCell = v => { v = v == null ? "" : String(v); if (/^[=+\-@]/.test(v)) v = "'" + v; return /["\n,]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
const dayRe = /^\d{4}-\d{2}-\d{2}$/;

/* ---- Core computation helpers ---- */
function computeDishMetrics(item, recipeRows, ingMap) {
  const mode = TRACK_MODES.includes(item.track_mode) ? item.track_mode : "none";
  const auto86 = item.auto_86 !== false;
  const lowThresh = Number.isInteger(item.low_stock_threshold) ? item.low_stock_threshold : 5;
  let available_portions = null;
  let unit_cogs = null;
  let gross_margin_pct = null;
  let gross_profit = null;
  let limiting_ingredient = null;
  let recipe_missing = false;

  if (mode === "unit") {
    const ing = ingMap.get(item.stock_ingredient_id);
    if (!ing) {
      recipe_missing = true;
    } else {
      const stk = Number(ing.current_stock);
      available_portions = Math.max(0, Math.floor(stk + EPS));
      unit_cogs = r6(Number(ing.avg_unit_cost));
      limiting_ingredient = { id: ing.id, name: ing.name, base_unit: ing.base_unit, current_stock: r4(stk) };
    }
  } else if (mode === "recipe") {
    if (!recipeRows || !recipeRows.length) {
      recipe_missing = true;
    } else {
      let minPortions = Infinity;
      let totalCost = 0;
      for (const line of recipeRows) {
        const ing = ingMap.get(line.ingredient_id);
        if (!ing) { recipe_missing = true; continue; }
        const effQty = Number(line.qty_per_serving) * (1 + Number(line.waste_factor || 0));
        const stk = Number(ing.current_stock);
        const portions = effQty > 0 ? Math.max(0, Math.floor((stk + EPS) / effQty)) : 0;
        if (portions < minPortions) {
          minPortions = portions;
          limiting_ingredient = { id: ing.id, name: ing.name, base_unit: ing.base_unit, current_stock: r4(stk), needed_per_serving: r4(effQty) };
        }
        totalCost += effQty * Number(ing.avg_unit_cost);
      }
      if (Number.isFinite(minPortions)) available_portions = minPortions;
      unit_cogs = r6(totalCost);
    }
  }

  if (unit_cogs !== null && item.price > 0) {
    gross_profit = r2(Number(item.price) - unit_cogs);
    gross_margin_pct = r2(((Number(item.price) - unit_cogs) / Number(item.price)) * 100);
  }

  const auto_86d = Boolean(item.available) && auto86 && available_portions !== null && available_portions <= 0;
  const effective_available = Boolean(item.available) && !auto_86d;
  const low_stock = available_portions !== null && available_portions > 0 && available_portions <= lowThresh;

  return {
    track_mode: mode,
    stock_ingredient_id: item.stock_ingredient_id || null,
    auto_86: auto86,
    low_stock_threshold: lowThresh,
    available_portions,
    effective_available,
    auto_86d,
    low_stock,
    recipe_missing,
    unit_cogs: unit_cogs !== null ? r2(unit_cogs) : null,
    unit_cogs_exact: unit_cogs,
    gross_profit,
    gross_margin_pct,
    limiting_ingredient,
  };
}

/* Load inventory metrics for a list of items (or all items). */
async function loadInventoryContext(client) {
  const db = client || pool;
  const [ingsRes, recRes] = await Promise.all([
    db.query("SELECT * FROM ingredients ORDER BY id"),
    db.query("SELECT * FROM dish_recipes ORDER BY item_id, id"),
  ]);
  const ingMap = new Map();
  for (const row of ingsRes.rows) {
    ingMap.set(row.id, Object.assign({}, row, {
      purchase_to_base: Number(row.purchase_to_base),
      current_stock: Number(row.current_stock),
      min_stock: Number(row.min_stock),
      avg_unit_cost: Number(row.avg_unit_cost),
    }));
  }
  const recMap = new Map();
  for (const row of recRes.rows) {
    const parsed = Object.assign({}, row, {
      qty_per_serving: Number(row.qty_per_serving),
      waste_factor: Number(row.waste_factor),
    });
    const list = recMap.get(row.item_id) || [];
    list.push(parsed);
    recMap.set(row.item_id, list);
  }
  return { ingMap, recMap };
}

async function enrichItems(items, client) {
  if (!items.length) return items;
  const { ingMap, recMap } = await loadInventoryContext(client);
  return items.map(it => {
    const m = computeDishMetrics(it, recMap.get(it.id) || [], ingMap);
    return Object.assign({}, it, m, {
      available: m.effective_available,
      manual_available: Boolean(it.available),
    });
  });
}

/* Check whether adding `qty` of a dish (plus any already-unsent qty on this order) can be fulfilled. */
async function checkLineAvailability(itemId, desiredUnsentQty, client) {
  const db = client || pool;
  const it = (await db.query("SELECT * FROM items WHERE id=$1", [itemId])).rows[0];
  if (!it) throw bad("Dish not found", 404);
  if (!it.available) throw bad("This dish is marked unavailable", 409);
  const { ingMap, recMap } = await loadInventoryContext(db);
  const m = computeDishMetrics(it, recMap.get(it.id) || [], ingMap);
  if (m.auto_86 && m.available_portions !== null) {
    if (m.available_portions <= 0) {
      throw bad(`${it.name_en || it.name_om} is sold out (0 left)`, 409, { code: "out_of_stock", item_id: itemId, available_portions: 0 });
    }
    if (desiredUnsentQty > m.available_portions) {
      throw bad(`Only ${m.available_portions} portion(s) of ${it.name_en || it.name_om} available in stock`, 409, { code: "insufficient_stock", item_id: itemId, available_portions: m.available_portions, requested: desiredUnsentQty });
    }
  }
  return m;
}

/* Compute base-unit requirements for a set of { item_id, qty, name_en, name_om } lines. */
async function computeRequirements(db, lines) {
  const itemIds = [...new Set(lines.map(l => l.item_id).filter(Boolean))];
  if (!itemIds.length) return { reqMap: new Map(), itemMap: new Map(), recMap: new Map() };
  const [itemsRes, recRes] = await Promise.all([
    db.query("SELECT id, name_en, name_om, track_mode, stock_ingredient_id, auto_86 FROM items WHERE id = ANY($1::int[])", [itemIds]),
    db.query("SELECT * FROM dish_recipes WHERE item_id = ANY($1::int[]) ORDER BY item_id, id", [itemIds]),
  ]);
  const itemMap = new Map(itemsRes.rows.map(i => [i.id, i]));
  const recMap = new Map();
  for (const r of recRes.rows) {
    const arr = recMap.get(r.item_id) || [];
    arr.push(r);
    recMap.set(r.item_id, arr);
  }
  const reqMap = new Map();
  const addReq = (ingId, qty, dishName) => {
    if (!ingId || !(qty > 0)) return;
    const cur = reqMap.get(ingId) || { qty: 0, dishes: new Set() };
    cur.qty += qty;
    if (dishName) cur.dishes.add(dishName);
    reqMap.set(ingId, cur);
  };
  for (const l of lines) {
    const it = itemMap.get(l.item_id);
    if (!it) continue;
    const sendQty = Number(l.send_qty != null ? l.send_qty : l.qty);
    if (!(sendQty > 0)) continue;
    const dishName = it.name_en || it.name_om || l.name_en || l.name_om || ("Item #" + it.id);
    if (it.track_mode === "unit" && it.stock_ingredient_id) {
      addReq(it.stock_ingredient_id, sendQty, dishName);
    } else if (it.track_mode === "recipe") {
      const rec = recMap.get(it.id) || [];
      for (const r of rec) {
        const eff = Number(r.qty_per_serving) * (1 + Number(r.waste_factor || 0));
        addReq(r.ingredient_id, sendQty * eff, dishName);
      }
    }
  }
  return { reqMap, itemMap, recMap };
}

/* Atomic row-locked deduction inside caller's BEGIN/COMMIT transaction.
   Locks ingredient rows in ascending id order to prevent deadlocks.
   Throws HTTP 409 with structured shortages if ANY ingredient would go negative (zero overselling). */
async function deductForLines(c, orderId, todoLines, actorRole, actorName) {
  const payload = todoLines.map(l => ({ item_id: l.item_id, send_qty: l.qty - l.sent_qty, name_en: l.name_en, name_om: l.name_om }));
  const { reqMap } = await computeRequirements(c, payload);
  if (!reqMap.size) return { movements: [], touchedIds: [] };

  const ids = [...reqMap.keys()].sort((a, b) => a - b);
  const locked = (await c.query("SELECT id, name, base_unit, current_stock, avg_unit_cost FROM ingredients WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE", [ids])).rows;
  const byId = new Map(locked.map(r => [r.id, r]));

  const shortages = [];
  for (const id of ids) {
    const ing = byId.get(id);
    const req = reqMap.get(id);
    if (!ing) {
      shortages.push({ ingredient_id: id, name: "Ingredient #" + id, base_unit: "", needed: r4(req.qty), available: 0, shortage: r4(req.qty), dishes: [...req.dishes] });
      continue;
    }
    const avail = Number(ing.current_stock);
    if (avail + EPS < req.qty) {
      shortages.push({
        ingredient_id: ing.id,
        name: ing.name,
        base_unit: ing.base_unit,
        needed: r4(req.qty),
        available: r4(avail),
        shortage: r4(req.qty - avail),
        dishes: [...req.dishes],
      });
    }
  }
  if (shortages.length) {
    const desc = shortages.map(s => `${s.name} (need ${s.needed} ${s.base_unit}, have ${s.available} ${s.base_unit} for ${s.dishes.join("/")})`).join("; ");
    throw bad("Insufficient stock: " + desc, 409, { code: "insufficient_stock", shortages });
  }

  const movements = [];
  for (const id of ids) {
    const ing = byId.get(id);
    const need = r4(reqMap.get(id).qty);
    const prev = Number(ing.current_stock);
    const next = r4(Math.max(0, prev - need));
    await c.query("UPDATE ingredients SET current_stock=$2, updated_at=now() WHERE id=$1", [id, next]);
    const reason = "Sent order #" + orderId + " (" + [...reqMap.get(id).dishes].join(", ") + ")";
    const mv = (await c.query(
      "INSERT INTO inventory_movements(ingredient_id,type,qty_delta,unit_cost,balance_after,ref_type,ref_id,reason,actor_role,actor_name) VALUES ($1,'order_deduction',$2,$3,$4,'order',$5,$6,$7,$8) RETURNING id",
      [id, -need, Number(ing.avg_unit_cost), next, orderId, reason, actorRole || "cashier", actorName || ""]
    )).rows[0];
    movements.push({ id: mv.id, ingredient_id: id, qty_delta: -need, balance_after: next });
  }
  return { movements, touchedIds: ids };
}

/* Handle inventory reversal or waste note when a sent line is voided.
   - If ticket is still 'new' (not yet started prep): restores stock with 'void_return'.
   - If ticket is 'preparing' / 'ready' / 'served': logs 'waste' audit row (qty_delta=0, since already deducted; does not restore). */
async function handleLineVoid(c, line, reason, actorRole, actorName) {
  if (!line || !(line.sent_qty > 0) || !line.item_id) return { action: "none" };
  // Inspect ticket statuses containing this line
  const trows = (await c.query(
    "SELECT ki.ticket_id, ki.qty, kt.status FROM kitchen_items ki JOIN kitchen_tickets kt ON kt.id=ki.ticket_id WHERE ki.line_id=$1 AND NOT ki.voided ORDER BY kt.id",
    [line.id]
  )).rows;
  if (!trows.length) return { action: "none" };

  let returnQty = 0, wasteQty = 0;
  for (const t of trows) {
    if (t.status === "new") returnQty += Number(t.qty);
    else if (t.status === "preparing" || t.status === "ready" || t.status === "served") wasteQty += Number(t.qty);
  }
  const results = { returned: [], wasted: [] };

  if (returnQty > 0) {
    const { reqMap } = await computeRequirements(c, [{ item_id: line.item_id, send_qty: returnQty, name_en: line.name_en, name_om: line.name_om }]);
    const ids = [...reqMap.keys()].sort((a, b) => a - b);
    if (ids.length) {
      const locked = (await c.query("SELECT id, current_stock, avg_unit_cost FROM ingredients WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE", [ids])).rows;
      const byId = new Map(locked.map(r => [r.id, r]));
      for (const id of ids) {
        const ing = byId.get(id); if (!ing) continue;
        const delta = r4(reqMap.get(id).qty);
        const next = r4(Number(ing.current_stock) + delta);
        await c.query("UPDATE ingredients SET current_stock=$2, updated_at=now() WHERE id=$1", [id, next]);
        await c.query(
          "INSERT INTO inventory_movements(ingredient_id,type,qty_delta,unit_cost,balance_after,ref_type,ref_id,reason,actor_role,actor_name) VALUES ($1,'void_return',$2,$3,$4,'order_line',$5,$6,$7,$8)",
          [id, delta, Number(ing.avg_unit_cost), next, line.id, "Void before prep: " + reason, actorRole, actorName]
        );
        results.returned.push({ ingredient_id: id, qty_delta: delta, balance_after: next });
      }
    }
  }

  if (wasteQty > 0) {
    const { reqMap } = await computeRequirements(c, [{ item_id: line.item_id, send_qty: wasteQty, name_en: line.name_en, name_om: line.name_om }]);
    const ids = [...reqMap.keys()].sort((a, b) => a - b);
    if (ids.length) {
      const locked = (await c.query("SELECT id, base_unit, current_stock, avg_unit_cost FROM ingredients WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE", [ids])).rows;
      const byId = new Map(locked.map(r => [r.id, r]));
      for (const id of ids) {
        const ing = byId.get(id); if (!ing) continue;
        const wastedQty = r4(reqMap.get(id).qty);
        const bal = r4(Number(ing.current_stock));
        const estCost = r2(wastedQty * Number(ing.avg_unit_cost));
        await c.query(
          "INSERT INTO inventory_movements(ingredient_id,type,qty_delta,unit_cost,balance_after,ref_type,ref_id,reason,actor_role,actor_name) VALUES ($1,'waste',0,$2,$3,'order_void_waste',$4,$5,$6,$7)",
          [id, Number(ing.avg_unit_cost), bal, line.id, `Void after prep (~ ${wastedQty} ${ing.base_unit}, est. ${estCost} ETB): ${reason}`, actorRole, actorName]
        );
        results.wasted.push({ ingredient_id: id, wasted_qty: wastedQty, est_cost: estCost });
      }
    }
  }

  return results;
}

/* ---- Admin Inventory API ---- */
async function inventoryAdminApi(req, res, parts, sess) {
  const m = req.method;
  const sub = parts[0] || "";
  const id1 = sub !== "reports" && parts[1] ? asId(parts[1]) : null;
  const who = sess.name || "admin";
  const A = (a, d) => C.audit(null, "admin", who, a, null, d);

  /* Overview & alerts */
  if (sub === "overview" && m === "GET") {
    const [ingsRes, itemsRes, wasteRes] = await Promise.all([
      q("SELECT i.*, s.name AS supplier_name FROM ingredients i LEFT JOIN suppliers s ON s.id=i.supplier_id WHERE i.active ORDER BY i.name"),
      q("SELECT i.*, sec.name_en AS section_en FROM items i JOIN sections sec ON sec.id=i.section_id ORDER BY i.sort, i.id"),
      q("SELECT count(*)::int AS events, coalesce(sum(CASE WHEN qty_delta < 0 THEN abs(qty_delta) * unit_cost ELSE 0 END),0)::numeric AS cost FROM inventory_movements WHERE type IN ('waste','spoilage') AND created_at > now() - interval '30 days'"),
    ]);
    const { ingMap, recMap } = await loadInventoryContext();
    const lowIngredients = ingsRes.rows.filter(i => Number(i.current_stock) <= Number(i.min_stock)).map(i => ({
      id: i.id, name: i.name, base_unit: i.base_unit, current_stock: r4(i.current_stock), min_stock: r4(i.min_stock),
    }));
    const stockValue = r2(ingsRes.rows.reduce((a, i) => a + Math.max(0, Number(i.current_stock)) * Number(i.avg_unit_cost), 0));
    const dishes = itemsRes.rows.map(it => Object.assign({ id: it.id, name_en: it.name_en, name_am: it.name_am, price: it.price, section_en: it.section_en }, computeDishMetrics(it, recMap.get(it.id) || [], ingMap)));
    const tracked = dishes.filter(d => d.track_mode !== "none");
    return json(res, 200, {
      ingredients_count: ingsRes.rows.length,
      stock_value: stockValue,
      low_ingredients: lowIngredients,
      tracked_dishes_count: tracked.length,
      auto_86d_dishes: tracked.filter(d => d.auto_86d).map(d => ({ id: d.id, name_en: d.name_en, limiting_ingredient: d.limiting_ingredient })),
      low_stock_dishes: tracked.filter(d => d.low_stock).map(d => ({ id: d.id, name_en: d.name_en, available_portions: d.available_portions })),
      waste_30d: { events: wasteRes.rows[0].events, cost: r2(wasteRes.rows[0].cost) },
    });
  }

  /* Suppliers CRUD */
  if (sub === "suppliers") {
    if (m === "GET") {
      const r = await q("SELECT s.*, (SELECT count(*)::int FROM ingredients i WHERE i.supplier_id=s.id AND i.active) AS ingredient_count FROM suppliers s ORDER BY lower(s.name)");
      return json(res, 200, { suppliers: r.rows });
    }
    if (m === "POST" && !id1) {
      const b = await readJSON(req);
      const name = cleanText(b.name, "Supplier name", 80, true);
      const phone = cleanText(b.phone, "Phone", 40, false);
      const notes = cleanText(b.notes, "Notes", 240, false);
      try {
        const r = await q("INSERT INTO suppliers(name,phone,notes) VALUES ($1,$2,$3) RETURNING *", [name, phone, notes]);
        await A("supplier_add", { id: r.rows[0].id, name });
        return json(res, 201, { supplier: r.rows[0], id: r.rows[0].id });
      } catch (e) { if (e.code === "23505") throw bad("A supplier with that name already exists", 409); throw e; }
    }
    if (m === "PUT" && id1) {
      const cur = (await q("SELECT * FROM suppliers WHERE id=$1", [id1])).rows[0];
      if (!cur) throw bad("Supplier not found", 404);
      const b = await readJSON(req);
      const name = "name" in b ? cleanText(b.name, "Supplier name", 80, true) : cur.name;
      const phone = "phone" in b ? cleanText(b.phone, "Phone", 40, false) : cur.phone;
      const notes = "notes" in b ? cleanText(b.notes, "Notes", 240, false) : cur.notes;
      const active = "active" in b ? b.active === true : cur.active;
      try {
        const r = await q("UPDATE suppliers SET name=$2,phone=$3,notes=$4,active=$5,updated_at=now() WHERE id=$1 RETURNING *", [id1, name, phone, notes, active]);
        await A("supplier_edit", { id: id1, name });
        return json(res, 200, { supplier: r.rows[0], ok: true });
      } catch (e) { if (e.code === "23505") throw bad("A supplier with that name already exists", 409); throw e; }
    }
    if (m === "DELETE" && id1) {
      const r = await q("UPDATE suppliers SET active=false, updated_at=now() WHERE id=$1 RETURNING id", [id1]);
      if (!r.rowCount) throw bad("Supplier not found", 404);
      await A("supplier_deactivate", { id: id1 });
      return json(res, 200, { ok: true });
    }
  }

  /* Ingredients CRUD */
  if (sub === "ingredients") {
    if (m === "GET") {
      const r = await q("SELECT i.*, s.name AS supplier_name, (SELECT count(*)::int FROM dish_recipes dr WHERE dr.ingredient_id=i.id) AS recipe_count FROM ingredients i LEFT JOIN suppliers s ON s.id=i.supplier_id ORDER BY lower(i.name)");
      return json(res, 200, {
        ingredients: r.rows.map(i => Object.assign({}, i, {
          purchase_to_base: Number(i.purchase_to_base),
          current_stock: r4(i.current_stock),
          min_stock: r4(i.min_stock),
          avg_unit_cost: r6(i.avg_unit_cost),
          stock_value: r2(Math.max(0, Number(i.current_stock)) * Number(i.avg_unit_cost)),
          is_low: Number(i.current_stock) <= Number(i.min_stock),
        })),
      });
    }
    if (m === "POST" && !id1) {
      const b = await readJSON(req);
      const name = cleanText(b.name, "Ingredient name", 80, true);
      const name_am = cleanText(b.name_am, "Amharic name", 80, false);
      const name_om = cleanText(b.name_om, "Afaan Oromo name", 80, false);
      const category = cleanText(b.category, "Category", 40, false);
      const base_unit = String(b.base_unit || "").trim();
      if (!BASE_UNITS.includes(base_unit)) throw bad("base_unit must be g, ml, or pcs");
      const purchase_unit = cleanText(b.purchase_unit, "Purchase unit", 30, false) || base_unit;
      const purchase_to_base = b.purchase_to_base == null ? 1 : cleanDecimal(b.purchase_to_base, "Conversion factor", 0, 1000000, false);
      const current_stock = b.current_stock == null ? 0 : cleanDecimal(b.current_stock, "Opening stock", 0, 10000000, true);
      const min_stock = b.min_stock == null ? 0 : cleanDecimal(b.min_stock, "Min stock", 0, 10000000, true);
      const avg_unit_cost = b.avg_unit_cost == null ? 0 : cleanDecimal(b.avg_unit_cost, "Unit cost", 0, 1000000, true);
      const supplier_id = b.supplier_id ? asId(b.supplier_id) : null;
      const notes = cleanText(b.notes, "Notes", 240, false);
      const is_sellable_unit = b.is_sellable_unit === true;

      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        const r = (await c.query(
          "INSERT INTO ingredients(name,name_am,name_om,category,base_unit,purchase_unit,purchase_to_base,current_stock,min_stock,avg_unit_cost,supplier_id,notes,is_sellable_unit) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *",
          [name, name_am, name_om, category, base_unit, purchase_unit, r4(purchase_to_base), r4(current_stock), r4(min_stock), r6(avg_unit_cost), supplier_id, notes, is_sellable_unit]
        )).rows[0];
        if (current_stock > 0) {
          await c.query(
            "INSERT INTO inventory_movements(ingredient_id,type,qty_delta,unit_cost,balance_after,ref_type,ref_id,reason,actor_role,actor_name) VALUES ($1,'manual_adjustment',$2,$3,$4,'opening_stock',$5,'Opening stock balance','admin',$6)",
            [r.id, r4(current_stock), r6(avg_unit_cost), r4(current_stock), r.id, who]
          );
        }
        await C.audit(c, "admin", who, "ingredient_add", null, { id: r.id, name, base_unit, current_stock });
        await c.query("COMMIT");
        return json(res, 201, {
          id: r.id,
          ingredient: Object.assign({}, r, {
            purchase_to_base: Number(r.purchase_to_base),
            current_stock: r4(r.current_stock),
            min_stock: r4(r.min_stock),
            avg_unit_cost: r6(r.avg_unit_cost),
          }),
        });
      } catch (e) {
        await c.query("ROLLBACK").catch(() => {});
        if (e.code === "23505") throw bad("An ingredient with that name already exists", 409);
        throw e;
      } finally { c.release(); }
    }
    if (m === "PUT" && id1) {
      const cur = (await q("SELECT * FROM ingredients WHERE id=$1", [id1])).rows[0];
      if (!cur) throw bad("Ingredient not found", 404);
      const b = await readJSON(req);
      const name = "name" in b ? cleanText(b.name, "Ingredient name", 80, true) : cur.name;
      const name_am = "name_am" in b ? cleanText(b.name_am, "Amharic name", 80, false) : cur.name_am;
      const name_om = "name_om" in b ? cleanText(b.name_om, "Afaan Oromo name", 80, false) : cur.name_om;
      const category = "category" in b ? cleanText(b.category, "Category", 40, false) : cur.category;
      const base_unit = "base_unit" in b ? String(b.base_unit || "").trim() : cur.base_unit;
      if (!BASE_UNITS.includes(base_unit)) throw bad("base_unit must be g, ml, or pcs");
      const purchase_unit = "purchase_unit" in b ? cleanText(b.purchase_unit, "Purchase unit", 30, false) : cur.purchase_unit;
      const purchase_to_base = "purchase_to_base" in b ? cleanDecimal(b.purchase_to_base, "Conversion factor", 0, 1000000, false) : Number(cur.purchase_to_base);
      const min_stock = "min_stock" in b ? cleanDecimal(b.min_stock, "Min stock", 0, 10000000, true) : Number(cur.min_stock);
      const avg_unit_cost = "avg_unit_cost" in b ? cleanDecimal(b.avg_unit_cost, "Unit cost", 0, 1000000, true) : Number(cur.avg_unit_cost);
      const supplier_id = "supplier_id" in b ? (b.supplier_id ? asId(b.supplier_id) : null) : cur.supplier_id;
      const notes = "notes" in b ? cleanText(b.notes, "Notes", 240, false) : cur.notes;
      const is_sellable_unit = "is_sellable_unit" in b ? b.is_sellable_unit === true : cur.is_sellable_unit;
      const active = "active" in b ? b.active === true : cur.active;
      try {
        const r = (await q(
          "UPDATE ingredients SET name=$2,name_am=$3,name_om=$4,category=$5,base_unit=$6,purchase_unit=$7,purchase_to_base=$8,min_stock=$9,avg_unit_cost=$10,supplier_id=$11,notes=$12,is_sellable_unit=$13,active=$14,updated_at=now() WHERE id=$1 RETURNING *",
          [id1, name, name_am, name_om, category, base_unit, purchase_unit, r4(purchase_to_base), r4(min_stock), r6(avg_unit_cost), supplier_id, notes, is_sellable_unit, active]
        )).rows[0];
        await A("ingredient_edit", { id: id1, name });
        return json(res, 200, {
          ok: true,
          ingredient: Object.assign({}, r, {
            purchase_to_base: Number(r.purchase_to_base),
            current_stock: r4(r.current_stock),
            min_stock: r4(r.min_stock),
            avg_unit_cost: r6(r.avg_unit_cost),
          }),
        });
      } catch (e) { if (e.code === "23505") throw bad("An ingredient with that name already exists", 409); throw e; }
    }
    if (m === "DELETE" && id1) {
      const r = await q("UPDATE ingredients SET active=false, updated_at=now() WHERE id=$1 RETURNING id", [id1]);
      if (!r.rowCount) throw bad("Ingredient not found", 404);
      await A("ingredient_deactivate", { id: id1 });
      return json(res, 200, { ok: true });
    }
  }

  /* Dishes with inventory, recipes, COGS & margins */
  if (sub === "dishes") {
    if (!id1 && m === "GET") {
      const itemsRes = await q("SELECT i.*, s.name_en AS section_en FROM items i JOIN sections s ON s.id=i.section_id ORDER BY s.sort, i.sort, i.id");
      const { ingMap, recMap } = await loadInventoryContext();
      const dishes = itemsRes.rows.map(it => {
        const rec = (recMap.get(it.id) || []).map(r => {
          const ing = ingMap.get(r.ingredient_id);
          const eff = r.qty_per_serving * (1 + r.waste_factor);
          return {
            ingredient_id: r.ingredient_id,
            name: ing ? ing.name : "",
            base_unit: ing ? ing.base_unit : "",
            qty_per_serving: r.qty_per_serving,
            waste_factor: r.waste_factor,
            effective_qty: r4(eff),
            avg_unit_cost: ing ? r6(ing.avg_unit_cost) : 0,
            line_cost: ing ? r2(eff * ing.avg_unit_cost) : 0,
            current_stock: ing ? r4(ing.current_stock) : 0,
            notes: r.notes || "",
          };
        });
        return Object.assign({
          id: it.id, section_id: it.section_id, section_en: it.section_en,
          name_en: it.name_en, name_am: it.name_am, name_om: it.name_om,
          price: it.price, station: it.station || "kitchen", manual_available: Boolean(it.available),
          recipe: rec,
        }, computeDishMetrics(it, recMap.get(it.id) || [], ingMap));
      });
      return json(res, 200, { dishes });
    }
    if (id1 && parts[2] === "recipe") {
      const cur = (await q("SELECT * FROM items WHERE id=$1", [id1])).rows[0];
      if (!cur) throw bad("Dish not found", 404);
      if (m === "GET") {
        const { ingMap, recMap } = await loadInventoryContext();
        const rec = (recMap.get(id1) || []).map(r => {
          const ing = ingMap.get(r.ingredient_id);
          const eff = r.qty_per_serving * (1 + r.waste_factor);
          return {
            ingredient_id: r.ingredient_id,
            name: ing ? ing.name : "",
            base_unit: ing ? ing.base_unit : "",
            qty_per_serving: r.qty_per_serving,
            waste_factor: r.waste_factor,
            effective_qty: r4(eff),
            avg_unit_cost: ing ? r6(ing.avg_unit_cost) : 0,
            line_cost: ing ? r2(eff * ing.avg_unit_cost) : 0,
            current_stock: ing ? r4(ing.current_stock) : 0,
            notes: r.notes || "",
          };
        });
        return json(res, 200, Object.assign({ id: cur.id, name_en: cur.name_en, price: cur.price, manual_available: Boolean(cur.available), recipe: rec }, computeDishMetrics(cur, recMap.get(id1) || [], ingMap)));
      }
      if (m === "PUT") {
        const b = await readJSON(req);
        const mode = "track_mode" in b ? String(b.track_mode || "") : cur.track_mode;
        if (!TRACK_MODES.includes(mode)) throw bad("track_mode must be none, unit, or recipe");
        const auto86 = "auto_86" in b ? b.auto_86 === true : cur.auto_86;
        const lowThresh = "low_stock_threshold" in b ? cleanInt(b.low_stock_threshold, "Low stock threshold", 0, 1000) : cur.low_stock_threshold;
        const stockIngId = "stock_ingredient_id" in b ? (b.stock_ingredient_id ? asId(b.stock_ingredient_id) : null) : cur.stock_ingredient_id;
        if (mode === "unit" && !stockIngId) throw bad("stock_ingredient_id is required when track_mode is 'unit'");
        if (stockIngId && !(await q("SELECT 1 FROM ingredients WHERE id=$1", [stockIngId])).rowCount) throw bad("Stock ingredient not found", 404);

        const c = await pool.connect();
        try {
          await c.query("BEGIN");
          await c.query("UPDATE items SET track_mode=$2, stock_ingredient_id=$3, auto_86=$4, low_stock_threshold=$5 WHERE id=$1", [id1, mode, mode === "unit" ? stockIngId : null, auto86, lowThresh]);
          if (Array.isArray(b.recipe)) {
            const seen = new Set();
            const parsed = [];
            for (const row of b.recipe) {
              const ingId = asId(row.ingredient_id);
              if (seen.has(ingId)) throw bad("Duplicate ingredient in recipe");
              seen.add(ingId);
              const qty = cleanDecimal(row.qty_per_serving, "Quantity per serving", 0, 100000, false);
              const wf = row.waste_factor == null ? 0 : cleanDecimal(row.waste_factor, "Waste factor", 0, 5, true);
              const notes = cleanText(row.notes, "Recipe note", 120, false);
              if (!(await c.query("SELECT 1 FROM ingredients WHERE id=$1", [ingId])).rowCount) throw bad("Ingredient #" + ingId + " not found", 404);
              parsed.push({ ingId, qty: r4(qty), wf: r4(wf), notes });
            }
            await c.query("DELETE FROM dish_recipes WHERE item_id=$1", [id1]);
            for (const p of parsed) {
              await c.query("INSERT INTO dish_recipes(item_id,ingredient_id,qty_per_serving,waste_factor,notes) VALUES ($1,$2,$3,$4,$5)", [id1, p.ingId, p.qty, p.wf, p.notes]);
            }
          }
          await C.audit(c, "admin", who, "dish_recipe_set", null, { item_id: id1, track_mode: mode, auto_86: auto86 });
          await c.query("COMMIT");
        } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }

        const updated = (await q("SELECT * FROM items WHERE id=$1", [id1])).rows[0];
        const { ingMap, recMap } = await loadInventoryContext();
        return json(res, 200, Object.assign({ ok: true, id: updated.id, name_en: updated.name_en, price: updated.price, manual_available: Boolean(updated.available) }, computeDishMetrics(updated, recMap.get(id1) || [], ingMap)));
      }
    }
  }

  /* Receive purchases (updates stock + weighted moving-average cost + ledger) */
  if (sub === "purchases") {
    if (m === "GET") {
      const pRes = await q("SELECT p.*, s.name AS supplier_name FROM purchases p LEFT JOIN suppliers s ON s.id=p.supplier_id ORDER BY p.id DESC LIMIT 100");
      const ids = pRes.rows.map(x => x.id);
      const lRes = ids.length ? (await q("SELECT pl.*, i.name AS ingredient_name, i.base_unit, i.purchase_unit FROM purchase_lines pl JOIN ingredients i ON i.id=pl.ingredient_id WHERE pl.purchase_id = ANY($1::int[]) ORDER BY pl.id", [ids])).rows : [];
      const byP = new Map();
      for (const l of lRes) {
        const arr = byP.get(l.purchase_id) || [];
        arr.push(Object.assign({}, l, { purchase_qty: Number(l.purchase_qty), base_qty: Number(l.base_qty), unit_cost: r6(l.unit_cost), line_total: r2(l.line_total) }));
        byP.set(l.purchase_id, arr);
      }
      return json(res, 200, { purchases: pRes.rows.map(p => Object.assign({}, p, { total_cost: r2(p.total_cost), lines: byP.get(p.id) || [] })) });
    }
    if (m === "POST") {
      const b = await readJSON(req);
      const supplierId = b.supplier_id ? asId(b.supplier_id) : null;
      const invoiceRef = cleanText(b.invoice_ref, "Invoice reference", 80, false);
      const notes = cleanText(b.notes, "Notes", 240, false);
      if (!Array.isArray(b.lines) || !b.lines.length) throw bad("Add at least one purchase line");

      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        const ingIds = [...new Set(b.lines.map(l => asId(l.ingredient_id)))].sort((a, b) => a - b);
        const locked = (await c.query("SELECT * FROM ingredients WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE", [ingIds])).rows;
        const ingMap = new Map(locked.map(r => [r.id, r]));
        if (locked.length !== ingIds.length) throw bad("One or more ingredients not found", 404);

        let grandTotal = 0;
        const lineData = [];
        for (const l of b.lines) {
          const ingId = asId(l.ingredient_id);
          const ing = ingMap.get(ingId);
          const purchaseQty = cleanDecimal(l.purchase_qty, "Purchase qty", 0, 1000000, false);
          const conv = l.purchase_to_base != null ? cleanDecimal(l.purchase_to_base, "Conversion factor", 0, 1000000, false) : Number(ing.purchase_to_base || 1);
          const baseQty = r4(purchaseQty * conv);
          let lineTotal;
          if (l.line_total != null) lineTotal = cleanDecimal(l.line_total, "Line total", 0, 100000000, true);
          else if (l.unit_cost != null) lineTotal = cleanDecimal(l.unit_cost, "Unit cost", 0, 10000000, true) * baseQty;
          else throw bad("Provide line_total or unit_cost for each purchase line");
          lineTotal = r2(lineTotal);
          const unitCost = baseQty > 0 ? r6(lineTotal / baseQty) : 0;
          grandTotal += lineTotal;
          lineData.push({ ingId, purchaseQty: r4(purchaseQty), baseQty, unitCost, lineTotal });
        }

        const pRow = (await c.query(
          "INSERT INTO purchases(supplier_id,invoice_ref,notes,total_cost,actor_role,actor_name) VALUES ($1,$2,$3,$4,'admin',$5) RETURNING *",
          [supplierId, invoiceRef, notes, r2(grandTotal), who]
        )).rows[0];

        // Track cumulative updates if same ingredient appears twice in one purchase
        const state = new Map(locked.map(r => [r.id, { stock: Number(r.current_stock), avg: Number(r.avg_unit_cost) }]));
        for (const l of lineData) {
          const st = state.get(l.ingId);
          const prevStock = st.stock;
          const prevAvg = st.avg;
          const nextStock = r4(prevStock + l.baseQty);
          const nextAvg = nextStock > 0 ? r6((prevStock > 0 ? prevStock * prevAvg + l.lineTotal : l.lineTotal) / (prevStock > 0 ? nextStock : l.baseQty)) : prevAvg;
          st.stock = nextStock;
          st.avg = nextAvg;
          await c.query("UPDATE ingredients SET current_stock=$2, avg_unit_cost=$3, updated_at=now() WHERE id=$1", [l.ingId, nextStock, nextAvg]);
          await c.query(
            "INSERT INTO purchase_lines(purchase_id,ingredient_id,purchase_qty,base_qty,unit_cost,line_total) VALUES ($1,$2,$3,$4,$5,$6)",
            [pRow.id, l.ingId, l.purchaseQty, l.baseQty, l.unitCost, l.lineTotal]
          );
          await c.query(
            "INSERT INTO inventory_movements(ingredient_id,type,qty_delta,unit_cost,balance_after,ref_type,ref_id,reason,actor_role,actor_name) VALUES ($1,'purchase',$2,$3,$4,'purchase',$5,$6,'admin',$7)",
            [l.ingId, l.baseQty, l.unitCost, nextStock, pRow.id, invoiceRef ? "Purchase " + invoiceRef : "Purchase #" + pRow.id, who]
          );
        }

        await C.audit(c, "admin", who, "purchase_receive", null, { purchase_id: pRow.id, total_cost: r2(grandTotal), lines: lineData.length });
        await c.query("COMMIT");
        return json(res, 201, { id: pRow.id, purchase: Object.assign({}, pRow, { total_cost: r2(pRow.total_cost) }), lines: lineData });
      } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
    }
  }

  /* Waste, spoilage, manual adjustment */
  if (sub === "adjust" && m === "POST") {
    const b = await readJSON(req);
    const ingId = asId(b.ingredient_id);
    const type = String(b.type || "");
    if (!ADJUST_TYPES.includes(type)) throw bad("type must be one of " + ADJUST_TYPES.join(", "));
    const rawDelta = cleanDecimal(b.qty_delta, "Quantity change", -10000000, 10000000, true);
    if (rawDelta === 0) throw bad("Quantity change cannot be 0");
    if ((type === "waste" || type === "spoilage") && rawDelta > 0) throw bad(type + " qty_delta must be negative");
    const reason = cleanText(b.reason, "Reason", 240, true);

    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const ing = (await c.query("SELECT * FROM ingredients WHERE id=$1 FOR UPDATE", [ingId])).rows[0];
      if (!ing) throw bad("Ingredient not found", 404);
      const next = r4(Number(ing.current_stock) + rawDelta);
      if (next < -EPS) throw bad(`Adjustment would make ${ing.name} negative (current: ${r4(ing.current_stock)} ${ing.base_unit})`, 409);
      const finalBal = next < 0 ? 0 : next;
      await c.query("UPDATE ingredients SET current_stock=$2, updated_at=now() WHERE id=$1", [ingId, finalBal]);
      const mv = (await c.query(
        "INSERT INTO inventory_movements(ingredient_id,type,qty_delta,unit_cost,balance_after,ref_type,ref_id,reason,actor_role,actor_name) VALUES ($1,$2,$3,$4,$5,$2,$1,$6,'admin',$7) RETURNING *",
        [ingId, type, r4(rawDelta), Number(ing.avg_unit_cost), finalBal, reason, who]
      )).rows[0];
      await C.audit(c, "admin", who, "inventory_" + type, null, { ingredient_id: ingId, name: ing.name, qty_delta: r4(rawDelta), balance_after: finalBal, reason });
      await c.query("COMMIT");
      return json(res, 200, { ok: true, balance_after: finalBal, movement: mv });
    } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
  }

  /* Physical stock counts */
  if (sub === "stock-counts") {
    if (m === "GET") {
      const r = await q("SELECT sc.*, i.name AS ingredient_name, i.base_unit FROM stock_counts sc JOIN ingredients i ON i.id=sc.ingredient_id ORDER BY sc.id DESC LIMIT 100");
      return json(res, 200, {
        counts: r.rows.map(c => Object.assign({}, c, {
          expected_stock: r4(c.expected_stock), counted_stock: r4(c.counted_stock), variance: r4(c.variance),
        })),
      });
    }
    if (m === "POST") {
      const b = await readJSON(req);
      const ingId = asId(b.ingredient_id);
      const counted = r4(cleanDecimal(b.counted_stock, "Counted stock", 0, 10000000, true));
      const reason = cleanText(b.reason, "Reason", 240, false) || "Physical stock count";
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        const ing = (await c.query("SELECT * FROM ingredients WHERE id=$1 FOR UPDATE", [ingId])).rows[0];
        if (!ing) throw bad("Ingredient not found", 404);
        const expected = r4(Number(ing.current_stock));
        const variance = r4(counted - expected);
        await c.query("UPDATE ingredients SET current_stock=$2, updated_at=now() WHERE id=$1", [ingId, counted]);
        const sc = (await c.query(
          "INSERT INTO stock_counts(ingredient_id,expected_stock,counted_stock,variance,reason,actor_role,actor_name) VALUES ($1,$2,$3,$4,$5,'admin',$6) RETURNING *",
          [ingId, expected, counted, variance, reason, who]
        )).rows[0];
        await c.query(
          "INSERT INTO inventory_movements(ingredient_id,type,qty_delta,unit_cost,balance_after,ref_type,ref_id,reason,actor_role,actor_name) VALUES ($1,'stock_count',$2,$3,$4,'stock_count',$5,$6,'admin',$7)",
          [ingId, variance, Number(ing.avg_unit_cost), counted, sc.id, reason, who]
        );
        await C.audit(c, "admin", who, "stock_count", null, { ingredient_id: ingId, name: ing.name, expected, counted, variance });
        await c.query("COMMIT");
        return json(res, 201, {
          ok: true,
          count: Object.assign({}, sc, { expected_stock: expected, counted_stock: counted, variance }),
        });
      } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
    }
  }

  /* Append-only ledger & CSV export */
  if ((sub === "ledger" || sub === "ledger.csv") && m === "GET") {
    const u = new URL(req.url, "http://x");
    const conds = [], params = [];
    const ingFilter = u.searchParams.get("ingredient_id");
    if (ingFilter) { params.push(asId(ingFilter)); conds.push("m.ingredient_id=$" + params.length); }
    const typeFilter = u.searchParams.get("type");
    if (typeFilter) {
      if (!LEDGER_TYPES.includes(typeFilter)) throw bad("Invalid ledger type");
      params.push(typeFilter); conds.push("m.type=$" + params.length);
    }
    const from = u.searchParams.get("from"), to = u.searchParams.get("to");
    if (from) { if (!dayRe.test(from)) throw bad("Bad from date"); params.push(from); conds.push("(m.created_at AT TIME ZONE 'Africa/Addis_Ababa')::date >= $" + params.length + "::date"); }
    if (to) { if (!dayRe.test(to)) throw bad("Bad to date"); params.push(to); conds.push("(m.created_at AT TIME ZONE 'Africa/Addis_Ababa')::date <= $" + params.length + "::date"); }
    const limit = Math.min(2000, Math.max(1, Number(u.searchParams.get("limit") || 200) || 200));
    params.push(limit);
    const W = conds.length ? "WHERE " + conds.join(" AND ") : "";
    const rows = (await q(
      `SELECT m.*, i.name AS ingredient_name, i.base_unit, to_char(m.created_at AT TIME ZONE 'Africa/Addis_Ababa','YYYY-MM-DD HH24:MI') AS at_eat
       FROM inventory_movements m JOIN ingredients i ON i.id=m.ingredient_id ${W} ORDER BY m.id DESC LIMIT $${params.length}`,
      params
    )).rows.map(r => Object.assign({}, r, {
      qty_delta: r4(r.qty_delta), unit_cost: r6(r.unit_cost), balance_after: r4(r.balance_after),
    }));
    if (sub === "ledger.csv") {
      const cols = ["id", "at_eat", "ingredient_name", "type", "qty_delta", "base_unit", "unit_cost", "balance_after", "ref_type", "ref_id", "reason", "actor_role", "actor_name"];
      const csv = "\ufeff" + [cols.join(",")].concat(rows.map(r => cols.map(c => csvCell(r[c])).join(","))).join("\n");
      return send(res, 200, csv, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=barkot-inventory-ledger.csv", "Cache-Control": "no-store" });
    }
    return json(res, 200, { movements: rows });
  }

  /* COGS, gross margin & stock valuation report */
  if (sub === "reports" && parts[1] === "cogs" && m === "GET") {
    const [itemsRes, ingsRes] = await Promise.all([
      q("SELECT i.*, s.name_en AS section_en FROM items i JOIN sections s ON s.id=i.section_id ORDER BY s.sort, i.sort, i.id"),
      q("SELECT i.*, sup.name AS supplier_name FROM ingredients i LEFT JOIN suppliers sup ON sup.id=i.supplier_id WHERE i.active ORDER BY i.category, i.name"),
    ]);
    const { ingMap, recMap } = await loadInventoryContext();
    const dishes = itemsRes.rows.map(it => Object.assign({
      id: it.id, name_en: it.name_en, section_en: it.section_en, price: it.price, manual_available: Boolean(it.available),
    }, computeDishMetrics(it, recMap.get(it.id) || [], ingMap)));
    const byCategory = {};
    let totalValuation = 0;
    for (const i of ingsRes.rows) {
      const cat = i.category || "Uncategorized";
      const val = Math.max(0, Number(i.current_stock)) * Number(i.avg_unit_cost);
      totalValuation += val;
      byCategory[cat] = r2((byCategory[cat] || 0) + val);
    }
    const priced = dishes.filter(d => d.gross_margin_pct !== null);
    const avgMargin = priced.length ? r2(priced.reduce((a, d) => a + d.gross_margin_pct, 0) / priced.length) : null;
    return json(res, 200, {
      total_stock_value: r2(totalValuation),
      valuation_by_category: byCategory,
      avg_gross_margin_pct: avgMargin,
      dishes,
    });
  }

  return json(res, 404, { error: "Not found" });
}

module.exports = {
  BASE_UNITS, TRACK_MODES, ADJUST_TYPES, LEDGER_TYPES,
  computeDishMetrics, loadInventoryContext, enrichItems, checkLineAvailability,
  computeRequirements, deductForLines, handleLineVoid, inventoryAdminApi,
};
