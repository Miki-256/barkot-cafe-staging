/* BARKOT CAFE Local Cafe Hub - first-boot database preparation (idempotent, safe on every restart).
   Never touches a database that already has the Barkot tables. Zero extra dependencies (uses pg). */
"use strict";
const fs = require("fs"), path = require("path");
const { Client } = require("pg");

const ROOT = path.join(__dirname, "..");
const URL_ = process.env.DATABASE_URL || process.env.LOCAL_DATABASE_URL || "";
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function connectWithRetry() {
  const deadline = Date.now() + 120000;
  for (;;) {
    const c = new Client({ connectionString: URL_, connectionTimeoutMillis: 8000 });
    try { await c.connect(); return c; }
    catch (e) {
      await c.end().catch(() => {});
      if (Date.now() > deadline) throw e;
      console.log("hub-bootstrap: waiting for local database (" + e.code || e.message + ")");
      await sleep(2000);
    }
  }
}

(async () => {
  if (!URL_) { console.log("hub-bootstrap: no DATABASE_URL set, skipping"); return; }
  const c = await connectWithRetry();
  try {
    // Serialize app + sync containers booting at the same time.
    await c.query("SELECT pg_advisory_lock(727001)");
    const has = (await c.query("SELECT to_regclass('public.items') AS t")).rows[0].t;
    if (!has && process.env.HUB_SEED_ON_EMPTY === "1") {
      // Brand-new database: the bundled dump creates the full schema AND the menu, tables and test PINs.
      console.log("hub-bootstrap: fresh database, loading scripts/render-staging-seed.sql (one time)");
      await c.query("BEGIN");
      try { await c.query(fs.readFileSync(path.join(ROOT, "scripts", "render-staging-seed.sql"), "utf8")); await c.query("COMMIT"); }
      catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
      const m = (await c.query("SELECT count(*)::int AS n FROM public.items")).rows[0].n;
      console.log("hub-bootstrap: seed loaded, items = " + m);
    } else if (!has) {
      console.log("hub-bootstrap: fresh database, applying scripts/schema.sql");
      await c.query("BEGIN");
      try { await c.query(fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8")); await c.query("COMMIT"); }
      catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
    }
    await c.query("SELECT pg_advisory_unlock(727001)");
  } finally { await c.end().catch(() => {}); }
})().catch(e => { console.error("hub-bootstrap failed:", e.message); process.exit(1); });
