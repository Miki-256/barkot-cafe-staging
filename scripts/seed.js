/* Imports data/menu.parsed.json and creates the initial admin PIN + default cashier. Idempotent: refuses to reseed a non-empty menu.
   Writes generated PINs to ADMIN-CREDENTIALS.txt (never deployed). Usage: node scripts/seed.js [--reset-pins] */
"use strict";
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const { Client } = require("pg");
const { env, migrate } = require("./migrate.js");
const { hashPin } = require("../lib/core.js");
const rnd = n => String(crypto.randomInt(0, 10 ** n)).padStart(n, "0");
(async () => {
  const e = env(), c = new Client({ connectionString: e.DATABASE_URL_UNPOOLED || e.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await c.connect(); await migrate(c);
  const menu = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "menu.parsed.json"), "utf8"));
  await c.query("BEGIN");
  const has = (await c.query("SELECT count(*)::int n FROM sections")).rows[0].n;
  if (!has) {
    const ids = {};
    for (const s of menu.sections) ids[s.slug] = (await c.query("INSERT INTO sections(slug,name_om,name_am,name_en,sort) VALUES ($1,$2,$3,$4,$5) RETURNING id", [s.slug, s.name_om, s.name_am, s.name_en, s.sort])).rows[0].id;
    for (const i of menu.items) await c.query("INSERT INTO items(section_id,name_om,name_am,name_en,description_en,price,photo_default,sort,price_note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)", [ids[i.section], i.name_om, i.name_am, i.name_en, i.description_en, i.price, i.photo, i.sort, i.price_note || ""]);
    console.log("menu imported:", menu.sections.length, "sections,", menu.items.length, "items");
  } else console.log("menu already present; skipped");
  if (!(await c.query("SELECT 1 FROM waiters LIMIT 1")).rowCount) for (const n of ["Waiter 1", "Waiter 2", "Waiter 3", "Waiter 4"]) await c.query("INSERT INTO waiters(name) VALUES ($1)", [n]);
  const reset = process.argv.includes("--reset-pins");
  const haveAdmin = (await c.query("SELECT 1 FROM settings WHERE key='admin_auth'")).rowCount, haveCash = (await c.query("SELECT 1 FROM cashiers WHERE lower(name)='cashier'")).rowCount;
  const out = [];
  if (!haveAdmin || reset) { const pin = rnd(6); await c.query("INSERT INTO settings(key,value) VALUES ('admin_auth',$1) ON CONFLICT (key) DO UPDATE SET value=$1", [JSON.stringify({ hash: hashPin(pin) })]); out.push("ADMIN PIN (6 digits): " + pin); }
  if (!haveCash || reset) { const pin = rnd(4); await c.query("INSERT INTO cashiers(name,pin_hash) VALUES ('Cashier',$1) ON CONFLICT (lower(name)) DO UPDATE SET pin_hash=$1, active=true", [hashPin(pin)]); out.push("CASHIER login: name=Cashier  PIN (4 digits): " + pin); }
  await c.query("INSERT INTO settings(key,value) VALUES ('app',$1) ON CONFLICT (key) DO NOTHING", [JSON.stringify({})]);
  await c.query("COMMIT");
  if (out.length) { fs.writeFileSync(path.join(__dirname, "..", "ADMIN-CREDENTIALS.txt"), "BARKOT CAFE credentials (keep private; change in /admin/)\n" + out.join("\n") + "\n", { mode: 0o600 }); console.log("credentials written to ADMIN-CREDENTIALS.txt"); }
  await c.end();
})().catch(e => { console.error("SEED FAILED:", e.message); process.exit(1); });
