#!/usr/bin/env node
/**
 * Idempotently applies verified, unique 600x600 dish photos stored in
 * public/images/dishes/<id>-<slug>.jpg to the items table.
 *
 * Safe to run on local barkot_test AND on live Neon PostgreSQL:
 *   DATABASE_URL="postgres://..." node scripts/apply-dish-photos.js
 *   node scripts/apply-dish-photos.js --dry-run
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { Client } = require("pg");

const DISH_PHOTOS = [
  {
    "id": 1,
    "file": "dishes/1-barkot-special-burger.jpg",
    "ai": true,
    "slug": "barkot-special-burger"
  },
  {
    "id": 2,
    "file": "dishes/2-special-burger.jpg",
    "ai": true,
    "slug": "special-burger"
  },
  {
    "id": 3,
    "file": "dishes/3-cheese-burger.jpg",
    "ai": true,
    "slug": "cheese-burger"
  },
  {
    "id": 4,
    "file": "dishes/4-beef-burger.jpg",
    "ai": true,
    "slug": "beef-burger"
  },
  {
    "id": 5,
    "file": "dishes/5-meat-roll.jpg",
    "ai": true,
    "slug": "meat-roll"
  },
  {
    "id": 6,
    "file": "dishes/6-tuna-roll.jpg",
    "ai": true,
    "slug": "tuna-roll"
  },
  {
    "id": 7,
    "file": "dishes/7-vegetable-roll.jpg",
    "ai": true,
    "slug": "vegetable-roll"
  },
  {
    "id": 8,
    "file": "dishes/8-club-sandwich.jpg",
    "ai": true,
    "slug": "club-sandwich"
  },
  {
    "id": 9,
    "file": "dishes/9-tuna-sandwich.jpg",
    "ai": true,
    "slug": "tuna-sandwich"
  },
  {
    "id": 10,
    "file": "dishes/10-vegetable-sandwich.jpg",
    "ai": true,
    "slug": "vegetable-sandwich"
  },
  {
    "id": 11,
    "file": "dishes/11-chips.jpg",
    "ai": true,
    "slug": "chips"
  },
  {
    "id": 12,
    "file": "dishes/12-special-pizza.jpg",
    "ai": true,
    "slug": "special-pizza"
  },
  {
    "id": 13,
    "file": "dishes/13-tuna-cheese-pizza.jpg",
    "ai": true,
    "slug": "tuna-cheese-pizza"
  },
  {
    "id": 14,
    "file": "dishes/14-beef-pizza.jpg",
    "ai": true,
    "slug": "beef-pizza"
  },
  {
    "id": 15,
    "file": "dishes/15-margherita-pizza.jpg",
    "ai": true,
    "slug": "margherita-pizza"
  },
  {
    "id": 16,
    "file": "dishes/16-vegetable-cheese-pizza.jpg",
    "ai": true,
    "slug": "vegetable-cheese-pizza"
  },
  {
    "id": 17,
    "file": "dishes/17-vegetable-tuna-pizza.jpg",
    "ai": true,
    "slug": "vegetable-tuna-pizza"
  },
  {
    "id": 18,
    "file": "dishes/18-vegetable-pizza.jpg",
    "ai": true,
    "slug": "vegetable-pizza"
  },
  {
    "id": 19,
    "file": "dishes/19-bombolino.jpg",
    "ai": true,
    "slug": "bombolino"
  },
  {
    "id": 20,
    "file": "dishes/20-doughnut.jpg",
    "ai": true,
    "slug": "doughnut"
  },
  {
    "id": 21,
    "file": "dishes/21-dry-cake.jpg",
    "ai": true,
    "slug": "dry-cake"
  },
  {
    "id": 22,
    "file": "dishes/22-cream-cake-tart.jpg",
    "ai": true,
    "slug": "cream-cake-tart"
  },
  {
    "id": 23,
    "file": "dishes/23-chocolate-cake.jpg",
    "ai": true,
    "slug": "chocolate-cake"
  },
  {
    "id": 24,
    "file": "dishes/24-caramel-cake.jpg",
    "ai": true,
    "slug": "caramel-cake"
  },
  {
    "id": 25,
    "file": "dishes/25-strawberry-cake.jpg",
    "ai": true,
    "slug": "strawberry-cake"
  },
  {
    "id": 26,
    "file": "dishes/26-baklava.jpg",
    "ai": true,
    "slug": "baklava"
  },
  {
    "id": 27,
    "file": "dishes/27-torta-1kg.jpg",
    "ai": true,
    "slug": "torta-1kg"
  },
  {
    "id": 28,
    "file": "dishes/28-torta-1-5kg.jpg",
    "ai": true,
    "slug": "torta-1-5kg"
  },
  {
    "id": 29,
    "file": "dishes/29-torta-2kg.jpg",
    "ai": true,
    "slug": "torta-2kg"
  },
  {
    "id": 30,
    "file": "dishes/30-nigus-malt.jpg",
    "ai": true,
    "slug": "nigus-malt"
  },
  {
    "id": 31,
    "file": "dishes/31-soft-drinks.jpg",
    "ai": true,
    "slug": "soft-drinks"
  },
  {
    "id": 32,
    "file": "dishes/32-water-1l.jpg",
    "ai": true,
    "slug": "water-1l"
  },
  {
    "id": 33,
    "file": "dishes/33-water-half-l.jpg",
    "ai": true,
    "slug": "water-half-l"
  },
  {
    "id": 34,
    "file": "dishes/34-extra-cheese.jpg",
    "ai": true,
    "slug": "extra-cheese"
  },
  {
    "id": 35,
    "file": "dishes/35-takeaway-burger-pizza.jpg",
    "ai": true,
    "slug": "takeaway-burger-pizza"
  },
  {
    "id": 36,
    "file": "dishes/36-mayonnaise.jpg",
    "ai": true,
    "slug": "mayonnaise"
  },
  {
    "id": 37,
    "file": "dishes/37-takeaway-hot-cup.jpg",
    "ai": true,
    "slug": "takeaway-hot-cup"
  },
  {
    "id": 38,
    "file": "dishes/38-honey.jpg",
    "ai": true,
    "slug": "honey"
  },
  {
    "id": 39,
    "file": "dishes/39-takeaway-juice-cup.jpg",
    "ai": true,
    "slug": "takeaway-juice-cup"
  },
  {
    "id": 40,
    "file": "dishes/40-bread-dabo.jpg",
    "ai": true,
    "slug": "bread-dabo"
  },
  {
    "id": 41,
    "file": "dishes/41-enjera.jpg",
    "ai": true,
    "slug": "enjera"
  },
  {
    "id": 42,
    "file": "dishes/42-special-shake-juice.jpg",
    "ai": false,
    "slug": "special-shake-juice"
  },
  {
    "id": 43,
    "file": "dishes/43-smoothie-shake-juice.jpg",
    "ai": false,
    "slug": "smoothie-shake-juice"
  },
  {
    "id": 44,
    "file": "dishes/44-mixed-shake-juice.jpg",
    "ai": true,
    "slug": "mixed-shake-juice"
  },
  {
    "id": 45,
    "file": "dishes/45-sweet-shake-juice.jpg",
    "ai": false,
    "slug": "sweet-shake-juice"
  },
  {
    "id": 46,
    "file": "dishes/46-chocolate-shake-juice.jpg",
    "ai": true,
    "slug": "chocolate-shake-juice"
  },
  {
    "id": 47,
    "file": "dishes/47-strawberry-shake-juice.jpg",
    "ai": true,
    "slug": "strawberry-shake-juice"
  },
  {
    "id": 48,
    "file": "dishes/48-spris-juice.jpg",
    "ai": true,
    "slug": "spris-juice"
  },
  {
    "id": 49,
    "file": "dishes/49-mango-juice.jpg",
    "ai": true,
    "slug": "mango-juice"
  },
  {
    "id": 50,
    "file": "dishes/50-papaya-juice.jpg",
    "ai": true,
    "slug": "papaya-juice"
  },
  {
    "id": 51,
    "file": "dishes/51-avocado-juice.jpg",
    "ai": true,
    "slug": "avocado-juice"
  },
  {
    "id": 52,
    "file": "dishes/52-special-fetira.jpg",
    "ai": true,
    "slug": "special-fetira"
  },
  {
    "id": 53,
    "file": "dishes/53-egg-souse.jpg",
    "ai": false,
    "slug": "egg-souse"
  },
  {
    "id": 54,
    "file": "dishes/54-special-chechebsa.jpg",
    "ai": false,
    "slug": "special-chechebsa"
  },
  {
    "id": 55,
    "file": "dishes/55-egg-firfir.jpg",
    "ai": true,
    "slug": "egg-firfir"
  },
  {
    "id": 56,
    "file": "dishes/56-chechebsa-with-butter.jpg",
    "ai": true,
    "slug": "chechebsa-with-butter"
  },
  {
    "id": 57,
    "file": "dishes/57-fetira-honey.jpg",
    "ai": false,
    "slug": "fetira-honey"
  },
  {
    "id": 58,
    "file": "dishes/58-chechebsa.jpg",
    "ai": true,
    "slug": "chechebsa"
  },
  {
    "id": 59,
    "file": "dishes/59-injera-firfir.jpg",
    "ai": true,
    "slug": "injera-firfir"
  },
  {
    "id": 60,
    "file": "dishes/60-egg-sandwich.jpg",
    "ai": true,
    "slug": "egg-sandwich"
  },
  {
    "id": 61,
    "file": "dishes/61-egg-with-avocado.jpg",
    "ai": true,
    "slug": "egg-with-avocado"
  },
  {
    "id": 62,
    "file": "dishes/62-tibs.jpg",
    "ai": false,
    "slug": "tibs"
  },
  {
    "id": 63,
    "file": "dishes/63-quanta-firfir.jpg",
    "ai": true,
    "slug": "quanta-firfir"
  },
  {
    "id": 64,
    "file": "dishes/64-siga-firfir.jpg",
    "ai": true,
    "slug": "siga-firfir"
  },
  {
    "id": 65,
    "file": "dishes/65-pasta-by-meat.jpg",
    "ai": true,
    "slug": "pasta-by-meat"
  },
  {
    "id": 66,
    "file": "dishes/66-egg-by-meat.jpg",
    "ai": true,
    "slug": "egg-by-meat"
  },
  {
    "id": 67,
    "file": "dishes/67-tegabino.jpg",
    "ai": false,
    "slug": "tegabino"
  },
  {
    "id": 68,
    "file": "dishes/68-shiro.jpg",
    "ai": true,
    "slug": "shiro"
  },
  {
    "id": 69,
    "file": "dishes/69-pasta-by-sauce.jpg",
    "ai": true,
    "slug": "pasta-by-sauce"
  },
  {
    "id": 70,
    "file": "dishes/70-pasta-by-vegetable.jpg",
    "ai": true,
    "slug": "pasta-by-vegetable"
  },
  {
    "id": 71,
    "file": "dishes/71-pasta-by-vegetable-egg.jpg",
    "ai": false,
    "slug": "pasta-by-vegetable-egg"
  },
  {
    "id": 72,
    "file": "dishes/72-double-macchiato.jpg",
    "ai": true,
    "slug": "double-macchiato"
  },
  {
    "id": 73,
    "file": "dishes/73-macchiato.jpg",
    "ai": false,
    "slug": "macchiato"
  },
  {
    "id": 74,
    "file": "dishes/74-special-tea.jpg",
    "ai": true,
    "slug": "special-tea"
  },
  {
    "id": 75,
    "file": "dishes/75-cappuccino.jpg",
    "ai": true,
    "slug": "cappuccino"
  },
  {
    "id": 76,
    "file": "dishes/76-fruits-tea.jpg",
    "ai": true,
    "slug": "fruits-tea"
  },
  {
    "id": 77,
    "file": "dishes/77-nut-lewz.jpg",
    "ai": true,
    "slug": "nut-lewz"
  },
  {
    "id": 78,
    "file": "dishes/78-milk.jpg",
    "ai": true,
    "slug": "milk"
  },
  {
    "id": 79,
    "file": "dishes/79-milk-by-nut.jpg",
    "ai": true,
    "slug": "milk-by-nut"
  },
  {
    "id": 80,
    "file": "dishes/80-kesher-by-nut.jpg",
    "ai": true,
    "slug": "kesher-by-nut"
  },
  {
    "id": 81,
    "file": "dishes/81-spris-hot-drink.jpg",
    "ai": true,
    "slug": "spris-hot-drink"
  },
  {
    "id": 82,
    "file": "dishes/82-coffee-buna.jpg",
    "ai": true,
    "slug": "coffee-buna"
  },
  {
    "id": 83,
    "file": "dishes/83-thyme-tea.jpg",
    "ai": true,
    "slug": "thyme-tea"
  },
  {
    "id": 84,
    "file": "dishes/84-kesher-tea.jpg",
    "ai": true,
    "slug": "kesher-tea"
  },
  {
    "id": 85,
    "file": "dishes/85-lemon-tea.jpg",
    "ai": true,
    "slug": "lemon-tea"
  },
  {
    "id": 86,
    "file": "dishes/86-black-tea.jpg",
    "ai": false,
    "slug": "black-tea"
  }
];

// Normalized name fallbacks (for databases where IDs may differ or extra matching rows exist)
const NAME_MAP = {
  "barkot special burger": "dishes/1-barkot-special-burger.jpg",
  "special burger": "dishes/2-special-burger.jpg",
  "cheese burger": "dishes/3-cheese-burger.jpg",
  "biff burger": "dishes/4-beef-burger.jpg",
  "beef burger": "dishes/4-beef-burger.jpg",
  "meet roll": "dishes/5-meat-roll.jpg",
  "meat roll": "dishes/5-meat-roll.jpg",
  "tuna roll": "dishes/6-tuna-roll.jpg",
  "vegetables roll": "dishes/7-vegetable-roll.jpg",
  "vegetable roll": "dishes/7-vegetable-roll.jpg",
  "club sandwich": "dishes/8-club-sandwich.jpg",
  "tuna sandwich": "dishes/9-tuna-sandwich.jpg",
  "vegetable sandwich": "dishes/10-vegetable-sandwich.jpg",
  "chips": "dishes/11-chips.jpg",
  "special pizza": "dishes/12-special-pizza.jpg",
  "tuna by cheese pizza": "dishes/13-tuna-cheese-pizza.jpg",
  "biff pizza": "dishes/14-beef-pizza.jpg",
  "margarita pizza": "dishes/15-margherita-pizza.jpg",
  "vegetable by cheese pizza": "dishes/16-vegetable-cheese-pizza.jpg",
  "vegetable by tuna pizza": "dishes/17-vegetable-tuna-pizza.jpg",
  "vegetable pizza": "dishes/18-vegetable-pizza.jpg",
  "dry cake": "dishes/21-dry-cake.jpg",
  "tart": "dishes/22-cream-cake-tart.jpg",
  "chekolet": "dishes/23-chocolate-cake.jpg",
  "caramel": "dishes/24-caramel-cake.jpg",
  "strawberry": "dishes/25-strawberry-cake.jpg",
  "baklava": "dishes/26-baklava.jpg",
  "torta 1kg": "dishes/27-torta-1kg.jpg",
  "torta11/2kg": "dishes/28-torta-1-5kg.jpg",
  "torta 2kg": "dishes/29-torta-2kg.jpg",
  "nigus": "dishes/30-nigus-malt.jpg",
  "soft drinks": "dishes/31-soft-drinks.jpg",
  "water1l": "dishes/32-water-1l.jpg",
  "water1/2l": "dishes/33-water-half-l.jpg",
  "cheese": "dishes/34-extra-cheese.jpg",
  "takeaway container - burger/pizza": "dishes/35-takeaway-burger-pizza.jpg",
  "mayonnaise": "dishes/36-mayonnaise.jpg",
  "takeaway container - hot thing": "dishes/37-takeaway-hot-cup.jpg",
  "honey": "dishes/38-honey.jpg",
  "takeaway container - juice": "dishes/39-takeaway-juice-cup.jpg",
  "bread": "dishes/40-bread-dabo.jpg",
  "enjera": "dishes/41-enjera.jpg",
  "special shake juice": "dishes/42-special-shake-juice.jpg",
  "smuzi shake juice": "dishes/43-smoothie-shake-juice.jpg",
  "mixed shake juice": "dishes/44-mixed-shake-juice.jpg",
  "sweet shake juice": "dishes/45-sweet-shake-juice.jpg",
  "chocolate shake juice": "dishes/46-chocolate-shake-juice.jpg",
  "strawberry shake juice": "dishes/47-strawberry-shake-juice.jpg",
  "sprees juice": "dishes/48-spris-juice.jpg",
  "mango juice": "dishes/49-mango-juice.jpg",
  "papaya juice": "dishes/50-papaya-juice.jpg",
  "avocado juice": "dishes/51-avocado-juice.jpg",
  "specialfetira": "dishes/52-special-fetira.jpg",
  "egg souse": "dishes/53-egg-souse.jpg",
  "specialchechebsa": "dishes/54-special-chechebsa.jpg",
  "egg firer": "dishes/55-egg-firfir.jpg",
  "chechebsa with butter": "dishes/56-chechebsa-with-butter.jpg",
  "fetira": "dishes/57-fetira-honey.jpg",
  "chechebsa": "dishes/58-chechebsa.jpg",
  "firfer": "dishes/59-injera-firfir.jpg",
  "egg sandwich": "dishes/60-egg-sandwich.jpg",
  "egg with avocado": "dishes/61-egg-with-avocado.jpg",
  "tibes": "dishes/62-tibs.jpg",
  "kuantafirfer": "dishes/63-quanta-firfir.jpg",
  "sigafirfer": "dishes/64-siga-firfir.jpg",
  "pasta by meat": "dishes/65-pasta-by-meat.jpg",
  "egg by meat": "dishes/66-egg-by-meat.jpg",
  "tegabino": "dishes/67-tegabino.jpg",
  "shiro": "dishes/68-shiro.jpg",
  "pasta by sauce": "dishes/69-pasta-by-sauce.jpg",
  "pasta by vegetable": "dishes/70-pasta-by-vegetable.jpg",
  "pasta by vegetable with egg": "dishes/71-pasta-by-vegetable-egg.jpg",
  "doublemacchiato": "dishes/72-double-macchiato.jpg",
  "macchiato": "dishes/73-macchiato.jpg",
  "special tea": "dishes/74-special-tea.jpg",
  "capuchino": "dishes/75-cappuccino.jpg",
  "fruits tea": "dishes/76-fruits-tea.jpg",
  "nut": "dishes/77-nut-lewz.jpg",
  "milk": "dishes/78-milk.jpg",
  "milk by nut": "dishes/79-milk-by-nut.jpg",
  "sprees": "dishes/81-spris-hot-drink.jpg",
  "coffee": "dishes/82-coffee-buna.jpg",
  "thyme tea": "dishes/83-thyme-tea.jpg",
  "kesher tea": "dishes/84-kesher-tea.jpg",
  "lemon tea": "dishes/85-lemon-tea.jpg",
  "tea": "dishes/86-black-tea.jpg"
};

const norm = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const dbUrl = process.env.DATABASE_URL || "postgres://postgres@127.0.0.1:5439/barkot_test";
  const imgRoot = path.join(__dirname, "..", "public", "images");
  const byId = new Map(DISH_PHOTOS.map((d) => [d.id, d]));
  const byFile = new Map(DISH_PHOTOS.map((d) => [d.file, d]));

  // Verify every referenced file exists on disk
  let missingFiles = 0;
  for (const d of DISH_PHOTOS) {
    if (!fs.existsSync(path.join(imgRoot, d.file))) {
      console.error("MISSING FILE:", path.join(imgRoot, d.file));
      missingFiles++;
    }
  }
  if (missingFiles > 0) {
    throw new Error(`Aborting: ${missingFiles} dish photo files missing under public/images/`);
  }

  const client = new Client({ connectionString: dbUrl });
  await client.connect();
  try {
    const { rows } = await client.query(
      "SELECT id, name_en, name_am, photo_default, upload, photo_removed, photo_ai FROM items ORDER BY id"
    );
    let updated = 0, unchanged = 0, skipped = 0;
    await client.query("BEGIN");
    for (const row of rows) {
      let match = byId.get(Number(row.id));
      if (!match) {
        const mapped = NAME_MAP[norm(row.name_en)];
        if (mapped) match = byFile.get(mapped);
      }
      if (!match) {
        console.log(`SKIP id=${row.id} (${row.name_en}) — no mapped photo`);
        skipped++;
        continue;
      }
      const alreadySet =
        row.photo_default === match.file &&
        row.upload === "" &&
        row.photo_removed === false &&
        Boolean(row.photo_ai) === Boolean(match.ai);
      if (alreadySet) {
        unchanged++;
        continue;
      }
      if (!dryRun) {
        await client.query(
          "UPDATE items SET photo_default=$2, upload='', photo_removed=false, photo_ai=$3 WHERE id=$1",
          [row.id, match.file, Boolean(match.ai)]
        );
      }
      updated++;
    }
    if (dryRun) {
      await client.query("ROLLBACK");
      console.log(`[DRY RUN] total=${rows.length} would_update=${updated} unchanged=${unchanged} skipped=${skipped}`);
    } else {
      await client.query("COMMIT");
      console.log(`[APPLIED] total=${rows.length} updated=${updated} unchanged=${unchanged} skipped=${skipped}`);
    }
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
