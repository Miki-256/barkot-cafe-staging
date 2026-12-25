/* Seeds realistic commercial demo inventory, recipes & waiter PINs into a LOCAL Postgres DB ONLY. */
"use strict";
const { Client } = require("pg");
const C = require("../lib/core.js");
const DB = process.env.LOCAL_DB;
if (!DB || !/127\.0\.0\.1|localhost/.test(DB)) { console.error("REFUSING: LOCAL_DB must be local"); process.exit(2); }

(async () => {
  const db = new Client({ connectionString: DB });
  await db.connect();

  await db.query("UPDATE waiters SET name=$1, zone=$2, can_take_payment=true, pin_hash=$3, active=true WHERE id=1", ["Abebe", "Main Hall", C.hashPin("5555")]);
  await db.query("UPDATE waiters SET name=$1, zone=$2, can_take_payment=false, pin_hash=$3, active=true WHERE id=2", ["Tigist", "Terrace", C.hashPin("6666")]);

  const supUp = async (name, phone, notes) => {
    const ex = await db.query("SELECT id FROM suppliers WHERE lower(name)=lower($1)", [name]);
    if (ex.rowCount) { await db.query("UPDATE suppliers SET phone=$2, notes=$3, active=true WHERE id=$1", [ex.rows[0].id, phone, notes]); return ex.rows[0].id; }
    return (await db.query("INSERT INTO suppliers(name,phone,notes) VALUES ($1,$2,$3) RETURNING id", [name, phone, notes])).rows[0].id;
  };
  const sRoast = await supUp("Yirgacheffe Roasters", "0911223344", "Daily roasted Ethiopian Arabica");
  const sButcher = await supUp("Bole Fresh Meats & Dairy", "0911556677", "Beef patties, cheese, milk");
  const sBev = await supUp("Addis Beverages Dist.", "0911889900", "Bottled water & soft drinks");

  const ingUp = async (name, cat, base, pur, conv, stock, min, cost, supId, sellable = false) => {
    const ex = await db.query("SELECT id FROM ingredients WHERE lower(name)=lower($1)", [name]);
    if (ex.rowCount) {
      await db.query(
        "UPDATE ingredients SET category=$2, base_unit=$3, purchase_unit=$4, purchase_to_base=$5, current_stock=$6, min_stock=$7, avg_unit_cost=$8, supplier_id=$9, is_sellable_unit=$10, active=true WHERE id=$1",
        [ex.rows[0].id, cat, base, pur, conv, stock, min, cost, supId, sellable]
      );
      return ex.rows[0].id;
    }
    const id = (await db.query(
      "INSERT INTO ingredients(name,category,base_unit,purchase_unit,purchase_to_base,current_stock,min_stock,avg_unit_cost,supplier_id,is_sellable_unit) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id",
      [name, cat, base, pur, conv, stock, min, cost, supId, sellable]
    )).rows[0].id;
    await db.query(
      "INSERT INTO inventory_movements(ingredient_id,type,qty_delta,unit_cost,balance_after,ref_type,ref_id,reason,actor_role,actor_name) VALUES ($1,'manual_adjustment',$2,$3,$4,'opening_stock',$5,'Opening stock balance','admin','Seed')",
      [id, stock, cost, stock, id]
    );
    return id;
  };
  const iBeans = await ingUp("Ethiopian Espresso Beans", "Coffee", "g", "kg", 1000, 3200, 800, 0.95, sRoast);
  const iMilk = await ingUp("Whole Fresh Milk", "Dairy", "ml", "L", 1000, 6500, 3000, 0.085, sButcher);
  const iBeef = await ingUp("Prime Beef Patty", "Protein", "g", "kg", 1000, 4800, 1500, 0.72, sButcher);
  const iBun = await ingUp("Brioche Burger Bun", "Bakery", "pcs", "pack", 12, 34, 10, 28, sButcher);
  const iCheese = await ingUp("Cheddar Cheese Slice", "Dairy", "pcs", "pack", 24, 48, 12, 24, sButcher);
  const iWater1L = await ingUp("Bottled Water 1L", "Beverages", "pcs", "pack", 12, 4, 10, 26, sBev, true);
  const iWater05 = await ingUp("Bottled Water 0.5L", "Beverages", "pcs", "pack", 12, 22, 8, 18, sBev, true);
  const iMango = await ingUp("Fresh Mango Pulp", "Produce", "g", "kg", 1000, 900, 1500, 0.22, sBev);
  const iFlour = await ingUp("Pizza Dough Flour", "Bakery", "g", "kg", 1000, 8500, 2000, 0.11, sButcher);

  const setRec = async (itemId, lines, auto86 = true, low = 5) => {
    const check = await db.query("SELECT id FROM items WHERE id=$1", [itemId]);
    if (!check.rowCount) return;
    await db.query("UPDATE items SET track_mode='recipe', stock_ingredient_id=NULL, auto_86=$2, low_stock_threshold=$3 WHERE id=$1", [itemId, auto86, low]);
    await db.query("DELETE FROM dish_recipes WHERE item_id=$1", [itemId]);
    for (const [ingId, qty, wf] of lines) {
      await db.query("INSERT INTO dish_recipes(item_id,ingredient_id,qty_per_serving,waste_factor) VALUES ($1,$2,$3,$4)", [itemId, ingId, qty, wf]);
    }
  };
  await setRec(1, [[iBeef, 180, 0.05], [iBun, 1, 0], [iCheese, 2, 0]], true, 5);
  await setRec(2, [[iBeef, 150, 0.05], [iBun, 1, 0], [iCheese, 1, 0]], true, 5);
  await setRec(3, [[iBeef, 130, 0.05], [iBun, 1, 0], [iCheese, 1, 0]], true, 5);
  await setRec(12, [[iFlour, 260, 0.04], [iCheese, 3, 0]], true, 4);
  await setRec(49, [[iMango, 220, 0.10]], true, 5);
  await setRec(48, [[iMango, 120, 0.08]], true, 5);

  await db.query("UPDATE items SET track_mode='unit', stock_ingredient_id=$2, auto_86=true, low_stock_threshold=5 WHERE id=$1", [32, iWater1L]);
  await db.query("UPDATE items SET track_mode='unit', stock_ingredient_id=$2, auto_86=true, low_stock_threshold=6 WHERE id=$1", [33, iWater05]);

  const coffeeItems = (await db.query("SELECT id, name_en FROM items WHERE lower(name_en) LIKE '%espresso%' OR lower(name_en) LIKE '%macchiato%' OR lower(name_en) LIKE '%cappuccino%' OR lower(name_en) LIKE '%latte%'")).rows;
  for (const ci of coffeeItems) {
    const low = ci.name_en.toLowerCase();
    const milk = low.includes("espresso") ? 0 : (low.includes("macchiato") ? 60 : 180);
    const lines = [[iBeans, 18, 0.05]];
    if (milk > 0) lines.push([iMilk, milk, 0.04]);
    await setRec(ci.id, lines, true, 8);
  }

  console.log("Seeded local commercial demo data OK! Coffee items:", coffeeItems.length);
  await db.end();
})();
