/* Applies scripts/schema.sql (idempotent). Uses DATABASE_URL_UNPOOLED / DATABASE_URL from env or .env.local. */
"use strict";
const fs = require("fs"), path = require("path");
const { Client } = require("pg");
function env() {
  const e = Object.assign({}, process.env), f = path.join(__dirname, "..", ".env.local");
  if (fs.existsSync(f)) fs.readFileSync(f, "utf8").split("\n").forEach(l => { const m = l.match(/^([A-Z0-9_]+)="?(.*?)"?$/); if (m && !(m[1] in e)) e[m[1]] = m[2]; });
  return e;
}
async function migrate(c) { await c.query(fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8")); }
module.exports = { env, migrate };
if (require.main === module) (async () => {
  const e = env(), c = new Client({ connectionString: e.DATABASE_URL_UNPOOLED || e.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await c.connect(); await migrate(c); console.log("schema applied"); await c.end();
})().catch(e => { console.error("MIGRATE FAILED:", e.message); process.exit(1); });
