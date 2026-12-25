/* LOCAL test DB only (never the live DB): applies schema, imports data/menu.parsed.json, sets admin PIN 123456. Usage: LOCAL_DB=postgres://... node tests/print-menu-seed.js */
"use strict";
const fs = require("fs"), path = require("path"), { Client } = require("pg"), { migrate } = require("../scripts/migrate.js");
if (!process.env.LOCAL_DB || /neon|vercel/i.test(process.env.LOCAL_DB)) { console.error("LOCAL_DB must be a local database"); process.exit(2); }
process.env.DATABASE_URL = process.env.LOCAL_DB;
const { hashPin } = require("../lib/core.js");
(async () => {
  const c = new Client({ connectionString: process.env.LOCAL_DB }); await c.connect(); await migrate(c);
  if ((await c.query("SELECT count(*)::int n FROM sections")).rows[0].n) { console.log("already seeded"); return c.end(); }
  const menu = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "menu.parsed.json"), "utf8")), ids = {};
  for (const s of menu.sections) ids[s.slug] = (await c.query("INSERT INTO sections(slug,name_om,name_am,name_en,sort) VALUES ($1,$2,$3,$4,$5) RETURNING id", [s.slug, s.name_om, s.name_am, s.name_en, s.sort])).rows[0].id;
  for (const i of menu.items) await c.query("INSERT INTO items(section_id,name_om,name_am,name_en,description_en,price,photo_default,sort,price_note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)", [ids[i.section], i.name_om, i.name_am, i.name_en, i.description_en || "", i.price, i.photo || "", i.sort, i.price_note || ""]);
  await c.query("INSERT INTO settings(key,value) VALUES ('admin_auth',$1)", [JSON.stringify({ hash: hashPin("123456") })]);
  await c.query("INSERT INTO settings(key,value) VALUES ('app','{}') ON CONFLICT DO NOTHING");
  console.log("seeded", menu.sections.length, "sections", menu.items.length, "items"); await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
