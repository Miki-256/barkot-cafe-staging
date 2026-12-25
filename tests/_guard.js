/* SAFETY GUARD for tests that touch the live DB.
   Refuses to run if the orders table already holds ANY bill (i.e. real cafe data), so a test can never
   delete or mix with real orders. Exports BASE = orders id sequence value at start; test cleanup may
   only delete orders with id > BASE (bills the test itself created). */
"use strict";
const { spawnSync } = require("child_process"), path = require("path");
const code = `
const { Client } = require("pg"); const { env } = require(${JSON.stringify(path.join(__dirname, "..", "scripts", "migrate.js"))}); const e = env();
const c = new Client({ connectionString: e.DATABASE_URL_UNPOOLED || e.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => { await c.connect();
  const n = (await c.query("SELECT count(*)::int n FROM orders")).rows[0].n;
  const s = (await c.query("SELECT last_value::bigint v, is_called FROM orders_id_seq")).rows[0];
  await c.end(); console.log(JSON.stringify({ n, base: s.is_called ? Number(s.v) : 0 })); })().catch(x => { console.log(JSON.stringify({ err: x.message })); });`;
const r = spawnSync(process.execPath, ["-e", code], { cwd: path.join(__dirname, ".."), encoding: "utf8", timeout: 30000 });
let o; try { o = JSON.parse((r.stdout || "").trim().split("\n").pop()); } catch (x) { o = { err: "guard failed to read the database" }; }
if (o.err || o.n > 0) {
  console.error("\nABORTED BY SAFETY GUARD: " + (o.err ? o.err : "the live database has " + o.n + " bill(s). Tests never run against a database that holds orders.") + "\nRun tests only on an EMPTY separate test database (set DATABASE_URL to a test branch).\n");
  process.exit(3);
}
module.exports = { BASE: o.base };
