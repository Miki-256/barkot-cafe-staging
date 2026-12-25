#!/usr/bin/env node
/* BARKOT CAFE - Local Cafe Hub cloud sync daemon (Phase 2 offline kit).
   Zero extra dependencies: uses only Node built-ins and the app's existing "pg" package.

   PUSH  local -> cloud : closed orders (paid / cancelled) + their order_lines, closed pos_shifts,
                          cash_movements of closed shifts, inventory_movements, order_audit_logs.
                          Local integer ids and cloud integer ids are independent, so every pushed row is
                          remembered in cloud table hub_sync_map (hub_id, entity, local_id -> cloud_id).
                          Re-runs update the same cloud row instead of inserting duplicates, and a row that
                          already exists in the cloud with the identical content (e.g. cloud was copied to the
                          hub at setup) is adopted instead of duplicated.
   PULL  cloud -> local : sections, suppliers, ingredients, items, dish_recipes, waiters, cashiers, settings,
                          uploads (dish photos stored in the DB). Cloud is the authority for menu, prices and
                          staff PINs. ingredients.current_stock / avg_unit_cost are NEVER overwritten locally,
                          because the cafe floor owns live stock (stock changes travel as ledger movements).

   Usage:
     node local-hub/sync-daemon.js                 run forever, every SYNC_INTERVAL_MS (default 60000)
     node local-hub/sync-daemon.js --once          run one cycle and exit
     node local-hub/sync-daemon.js --once --dry-run
                                                   read-only: detect schema, print local table counts and the
                                                   sync plan; creates nothing, writes nothing, exit 0
   Environment:
     LOCAL_DATABASE_URL (or DATABASE_URL)   hub Postgres
     CLOUD_DATABASE_URL                     optional; blank = cloud sync disabled, daemon idles calmly
     SYNC_INTERVAL_MS, HUB_ID, SYNC_TIMEOUT_MS (default 20000)
*/
"use strict";

const { Client } = require("pg");

const argv = process.argv.slice(2);
const ONCE = argv.includes("--once");
const DRY = argv.includes("--dry-run");
const LOCAL_URL = process.env.LOCAL_DATABASE_URL || process.env.DATABASE_URL || "";
const CLOUD_URL = (process.env.CLOUD_DATABASE_URL || "").trim();
const INTERVAL = Math.max(5000, Number(process.env.SYNC_INTERVAL_MS) || 60000);
const TIMEOUT = Math.max(3000, Number(process.env.SYNC_TIMEOUT_MS) || 20000);
const HUB_ID = (process.env.HUB_ID || "barkot-addis-main").trim();
const OVERLAP_MS = 10 * 60 * 1000; // re-check rows changed up to 10 min before the watermark (clock skew / late commits)

const PUSH_TABLES = ["orders", "order_lines", "pos_shifts", "cash_movements", "inventory_movements", "order_audit_logs"];
const PULL_TABLES = ["sections", "suppliers", "ingredients", "items", "dish_recipes", "waiters", "cashiers", "settings", "uploads"];
const COUNT_TABLES = ["sections", "items", "ingredients", "dish_recipes", "suppliers", "waiters", "cashiers", "settings", "tables",
  "orders", "order_lines", "pos_shifts", "cash_movements", "inventory_movements", "order_audit_logs", "uploads"];

const log = (...a) => console.log(new Date().toISOString(), "[hub-sync]", ...a);
const qi = s => '"' + String(s).replace(/"/g, '""') + '"';

/* ---------- connections ---------- */
function sslFor(cs) {
  try {
    const u = new URL(cs);
    if (u.searchParams.has("sslmode") || u.searchParams.has("ssl")) {
      const m = u.searchParams.get("sslmode");
      if (m === "disable") return false;
      return { rejectUnauthorized: m === "verify-full" || m === "verify-ca" };
    }
    if (/\.render\.com$/i.test(u.hostname) || /\.neon\.tech$/i.test(u.hostname) || /\.aws\.neon\.tech$/i.test(u.hostname)) return { rejectUnauthorized: false };
    if (!/^(localhost|127\.0\.0\.1|::1|db)$/i.test(u.hostname) && u.hostname.includes(".")) return { rejectUnauthorized: false };
  } catch {}
  return undefined;
}
function mkClient(cs) {
  const cfg = { connectionString: cs, connectionTimeoutMillis: TIMEOUT, query_timeout: TIMEOUT, statement_timeout: TIMEOUT, application_name: "barkot-hub-sync" };
  const ssl = sslFor(cs);
  if (ssl !== undefined) cfg.ssl = ssl;
  const c = new Client(cfg);
  c.on("error", () => {}); // network drop mid-cycle must not crash the process
  return c;
}
function withTimeout(p, ms, label) {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(Object.assign(new Error(label + " timed out after " + ms + " ms"), { code: "SYNC_TIMEOUT" })), ms); })]).finally(() => clearTimeout(t));
}
function calmReason(e) {
  const code = e && (e.code || "");
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "cloud host not reachable (no internet / DNS)";
  if (code === "ECONNREFUSED") return "cloud refused the connection";
  if (code === "ETIMEDOUT" || code === "SYNC_TIMEOUT" || /timeout/i.test(e && e.message || "")) return "cloud connection timed out";
  if (code === "ENETUNREACH" || code === "EHOSTUNREACH") return "network unreachable";
  if (code === "28P01" || code === "28000") return "cloud login rejected (check CLOUD_DATABASE_URL)";
  if (code === "3D000") return "cloud database does not exist";
  return (e && e.message) || String(e);
}

/* ---------- schema helpers ---------- */
async function tableExists(c, t) { return !!(await c.query("SELECT to_regclass($1) AS t", ["public." + t])).rows[0].t; }
async function columns(c, t) {
  const r = await c.query("SELECT column_name, data_type FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position", [t]);
  return r.rows;
}
async function count(c, t) { return Number((await c.query("SELECT count(*) AS n FROM public." + qi(t))).rows[0].n); }

async function localCounts(c) {
  const out = {};
  for (const t of COUNT_TABLES) out[t] = (await tableExists(c, t)) ? await count(c, t) : null;
  return out;
}

/* Sync bookkeeping tables (created only in real runs, never in --dry-run). */
async function ensureLocalState(c) {
  await c.query(`CREATE TABLE IF NOT EXISTS hub_sync_state (
    key text PRIMARY KEY,
    last_synced_id bigint,
    last_synced_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now())`);
  // cloud id -> local id, learned while pulling (used to translate FKs when pushing)
  await c.query(`CREATE TABLE IF NOT EXISTS hub_sync_pull_map (
    entity text NOT NULL,
    cloud_id bigint NOT NULL,
    local_id bigint NOT NULL,
    PRIMARY KEY (entity, cloud_id))`);
}
async function ensureCloudState(c) {
  await c.query(`CREATE TABLE IF NOT EXISTS hub_sync_map (
    hub_id text NOT NULL,
    entity text NOT NULL,
    local_id bigint NOT NULL,
    cloud_id bigint NOT NULL,
    row_hash text NOT NULL DEFAULT '',
    synced_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (hub_id, entity, local_id))`);
  await c.query(`CREATE INDEX IF NOT EXISTS hub_sync_map_cloud_idx ON hub_sync_map (hub_id, entity, cloud_id)`);
}

async function getState(c, key) {
  if (!(await tableExists(c, "hub_sync_state"))) return null;
  const r = await c.query("SELECT last_synced_id, last_synced_at FROM hub_sync_state WHERE key=$1", [key]);
  return r.rows[0] || null;
}
async function setState(c, key, id, at) {
  await c.query(`INSERT INTO hub_sync_state (key, last_synced_id, last_synced_at, updated_at) VALUES ($1,$2,$3,now())
    ON CONFLICT (key) DO UPDATE SET last_synced_id=COALESCE(EXCLUDED.last_synced_id, hub_sync_state.last_synced_id),
      last_synced_at=COALESCE(EXCLUDED.last_synced_at, hub_sync_state.last_synced_at), updated_at=now()`, [key, id, at]);
}

/* ---------- id maps ---------- */
async function cloudMap(cloud, entity) {
  const r = await cloud.query("SELECT local_id, cloud_id FROM hub_sync_map WHERE hub_id=$1 AND entity=$2", [HUB_ID, entity]);
  const m = new Map(); for (const x of r.rows) m.set(String(x.local_id), Number(x.cloud_id));
  return m;
}
async function putCloudMap(cloud, entity, localId, cloudId, hash) {
  await cloud.query(`INSERT INTO hub_sync_map (hub_id, entity, local_id, cloud_id, row_hash, synced_at) VALUES ($1,$2,$3,$4,$5,now())
    ON CONFLICT (hub_id, entity, local_id) DO UPDATE SET cloud_id=EXCLUDED.cloud_id, row_hash=EXCLUDED.row_hash, synced_at=now()`,
    [HUB_ID, entity, localId, cloudId, hash || ""]);
}
async function pullMapLocalToCloud(local, entity) {
  const m = new Map();
  if (!(await tableExists(local, "hub_sync_pull_map"))) return m;
  const r = await local.query("SELECT cloud_id, local_id FROM hub_sync_pull_map WHERE entity=$1", [entity]);
  for (const x of r.rows) m.set(String(x.local_id), Number(x.cloud_id));
  return m;
}

/* Translate a local FK id to the cloud id: learned pull map first, else same id if it exists in cloud, else null. */
async function fkToCloud(cloud, maps, entity, table, localId) {
  if (localId === null || localId === undefined) return null;
  const k = String(localId);
  if (maps[entity] && maps[entity].has(k)) return maps[entity].get(k);
  const r = await cloud.query("SELECT 1 FROM public." + qi(table) + " WHERE id=$1", [localId]);
  return r.rowCount ? Number(localId) : null;
}

/* ---------- generic row writer ---------- */
function castFor(dataType) {
  if (dataType === "jsonb") return "::jsonb";
  if (dataType === "json") return "::json";
  return "";
}
function param(v, dataType) {
  if (v === undefined) return null;
  if ((dataType === "jsonb" || dataType === "json") && v !== null && typeof v !== "string") return JSON.stringify(v);
  return v;
}
async function insertRow(c, table, cols, row, values) {
  const names = [], ph = [], params = [];
  for (const col of cols) {
    if (col.column_name === "id") continue;
    names.push(qi(col.column_name));
    params.push(param(col.column_name in values ? values[col.column_name] : row[col.column_name], col.data_type));
    ph.push("$" + params.length + castFor(col.data_type));
  }
  const r = await c.query("INSERT INTO public." + qi(table) + " (" + names.join(",") + ") VALUES (" + ph.join(",") + ") RETURNING id", params);
  return Number(r.rows[0].id);
}
async function updateRow(c, table, cols, row, values, id, skip = []) {
  const sets = [], params = [];
  for (const col of cols) {
    if (col.column_name === "id" || skip.includes(col.column_name)) continue;
    params.push(param(col.column_name in values ? values[col.column_name] : row[col.column_name], col.data_type));
    sets.push(qi(col.column_name) + "=$" + params.length + castFor(col.data_type));
  }
  params.push(id);
  await c.query("UPDATE public." + qi(table) + " SET " + sets.join(",") + " WHERE id=$" + params.length, params);
}
async function rowById(c, table, id) {
  const r = await c.query("SELECT * FROM public." + qi(table) + " WHERE id=$1", [id]);
  return r.rows[0] || null;
}

/* Content fingerprint used to adopt identical pre-existing cloud rows (setup copy) instead of duplicating. */
const crypto = require("crypto");
function fingerprint(row, cols, ignore = []) {
  const o = {};
  for (const col of cols) {
    const n = col.column_name;
    if (n === "id" || ignore.includes(n)) continue;
    let v = row[n];
    if (v instanceof Date) v = v.toISOString();
    else if (Buffer.isBuffer(v)) v = v.toString("base64");
    else if (v !== null && typeof v === "object") v = JSON.stringify(v);
    else if (v !== null && v !== undefined && /numeric|bigint|integer/.test(col.data_type)) v = String(Number(v)) === "NaN" ? String(v) : String(v);
    o[n] = v === undefined ? null : v;
  }
  return crypto.createHash("sha1").update(JSON.stringify(o)).digest("hex");
}

/* ================= PUSH local -> cloud ================= */
const stats = () => ({ inserted: 0, updated: 0, adopted: 0, unchanged: 0, deferred: 0, warnings: [] });

async function pushOrders(local, cloud, maps, since, st, dry) {
  const cols = await columns(local, "orders");
  const cloudCols = dry ? cols : await columns(cloud, "orders");
  const useCols = cols.filter(c => cloudCols.some(x => x.column_name === c.column_name));
  const changedExpr = "GREATEST(opened_at, COALESCE(paid_at, opened_at), COALESCE(cancelled_at, opened_at), COALESCE(canceled_at, opened_at), COALESCE(refunded_at, opened_at))";
  const params = [];
  let where = "status IN ('paid','cancelled')";
  if (since) { params.push(new Date(since.getTime() - OVERLAP_MS)); where += " AND " + changedExpr + " >= $1"; }
  const rows = (await local.query("SELECT *, " + changedExpr + " AS _changed FROM orders WHERE " + where + " ORDER BY id", params)).rows;
  const map = dry ? new Map() : await cloudMap(cloud, "orders");
  const lineCols = (await tableExists(local, "order_lines")) ? await columns(local, "order_lines") : [];
  const cloudLineCols = dry ? lineCols : ((await tableExists(cloud, "order_lines")) ? await columns(cloud, "order_lines") : []);
  const useLineCols = lineCols.filter(c => cloudLineCols.some(x => x.column_name === c.column_name));
  const lineMap = dry || !lineCols.length ? new Map() : await cloudMap(cloud, "order_lines");
  const shiftMap = dry ? new Map() : await cloudMap(cloud, "pos_shifts");

  if (dry) return { candidates: rows.length };

  for (const o of rows) {
    const v = {};
    v.waiter_id = await fkToCloud(cloud, maps, "waiters", "waiters", o.waiter_id);
    v.cashier_id = await fkToCloud(cloud, maps, "cashiers", "cashiers", o.cashier_id);
    v.tip_waiter_id = await fkToCloud(cloud, maps, "waiters", "waiters", o.tip_waiter_id);
    v.shift_id = o.shift_id == null ? null : (shiftMap.get(String(o.shift_id)) ?? null);
    v.parent_order_id = o.parent_order_id == null ? null : (map.get(String(o.parent_order_id)) ?? null);
    // receipt numbers are unique in the cloud; if another cloud order already owns this number, keep the
    // number inside receipt_text history and store NULL rather than failing the whole order.
    let cloudId = map.get(String(o.id));
    if (o.receipt_no != null) {
      const clash = await cloud.query("SELECT id FROM orders WHERE receipt_no=$1", [o.receipt_no]);
      if (clash.rowCount && Number(clash.rows[0].id) !== cloudId) {
        const same = await rowById(cloud, "orders", clash.rows[0].id);
        if (!(cloudId === undefined && same && fingerprint(same, useCols) === fingerprint(o, useCols))) {
          v.receipt_no = null;
          st.warnings.push("order " + o.id + ": receipt_no " + o.receipt_no + " already used in cloud by another order; stored without receipt_no");
        }
      }
    }
    const hash = fingerprint(o, useCols);
    if (cloudId !== undefined && !(await rowById(cloud, "orders", cloudId))) cloudId = undefined; // cloud row deleted manually
    if (cloudId === undefined) {
      const twin = await rowById(cloud, "orders", o.id);
      const taken = await cloud.query("SELECT 1 FROM hub_sync_map WHERE hub_id=$1 AND entity='orders' AND cloud_id=$2", [HUB_ID, o.id]);
      if (twin && !taken.rowCount && fingerprint(twin, useCols) === fingerprint(o, useCols)) {
        cloudId = Number(o.id); await putCloudMap(cloud, "orders", o.id, cloudId, hash); st.adopted++;
      } else {
        cloudId = await insertRow(cloud, "orders", useCols, o, v); await putCloudMap(cloud, "orders", o.id, cloudId, hash); st.inserted++;
      }
    } else {
      const prev = await cloud.query("SELECT row_hash FROM hub_sync_map WHERE hub_id=$1 AND entity='orders' AND local_id=$2", [HUB_ID, o.id]);
      if (prev.rows[0] && prev.rows[0].row_hash === hash) st.unchanged++;
      else { await updateRow(cloud, "orders", useCols, o, v, cloudId); await putCloudMap(cloud, "orders", o.id, cloudId, hash); st.updated++; }
    }
    map.set(String(o.id), cloudId);

    // order_lines: mirror the local lines of this order (upsert by map, delete cloud copies of lines removed locally)
    if (!useLineCols.length) continue;
    const lines = (await local.query("SELECT * FROM order_lines WHERE order_id=$1 ORDER BY id", [o.id])).rows;
    const keep = [];
    for (const l of lines) {
      const lv = { order_id: cloudId };
      lv.item_id = await fkToCloud(cloud, maps, "items", "items", l.item_id);
      lv.section_id = await fkToCloud(cloud, maps, "sections", "sections", l.section_id);
      const lh = fingerprint(l, useLineCols, ["order_id"]);
      let lid = lineMap.get(String(l.id));
      if (lid !== undefined && !(await rowById(cloud, "order_lines", lid))) lid = undefined;
      if (lid === undefined) {
        const twin = await rowById(cloud, "order_lines", l.id);
        const taken = await cloud.query("SELECT 1 FROM hub_sync_map WHERE hub_id=$1 AND entity='order_lines' AND cloud_id=$2", [HUB_ID, l.id]);
        if (twin && !taken.rowCount && Number(twin.order_id) === cloudId && fingerprint(twin, useLineCols, ["order_id"]) === lh) {
          lid = Number(l.id); st.adopted++;
        } else { lid = await insertRow(cloud, "order_lines", useLineCols, l, lv); st.inserted++; }
        await putCloudMap(cloud, "order_lines", l.id, lid, lh);
      } else {
        const prev = await cloud.query("SELECT row_hash FROM hub_sync_map WHERE hub_id=$1 AND entity='order_lines' AND local_id=$2", [HUB_ID, l.id]);
        if (!(prev.rows[0] && prev.rows[0].row_hash === lh)) { await updateRow(cloud, "order_lines", useLineCols, l, lv, lid); await putCloudMap(cloud, "order_lines", l.id, lid, lh); st.updated++; }
        else st.unchanged++;
      }
      lineMap.set(String(l.id), lid);
      keep.push(lid);
    }
    const removed = await cloud.query("SELECT local_id, cloud_id FROM hub_sync_map WHERE hub_id=$1 AND entity='order_lines' AND cloud_id IN (SELECT id FROM order_lines WHERE order_id=$2)", [HUB_ID, cloudId]);
    for (const r of removed.rows) {
      if (!keep.includes(Number(r.cloud_id))) {
        await cloud.query("DELETE FROM order_lines WHERE id=$1", [r.cloud_id]);
        await cloud.query("DELETE FROM hub_sync_map WHERE hub_id=$1 AND entity='order_lines' AND local_id=$2", [HUB_ID, r.local_id]);
      }
    }
  }
  // Backfill parent links for split bills whose parent closed after the child was synced.
  const links = (await local.query("SELECT id, parent_order_id FROM orders WHERE parent_order_id IS NOT NULL AND status IN ('paid','cancelled')")).rows;
  for (const x of links) {
    const c = map.get(String(x.id)), p = map.get(String(x.parent_order_id));
    if (c && p) await cloud.query("UPDATE orders SET parent_order_id=$1 WHERE id=$2 AND parent_order_id IS DISTINCT FROM $1", [p, c]);
  }
  return { candidates: rows.length };
}

async function pushShifts(local, cloud, maps, since, st, dry) {
  if (!(await tableExists(local, "pos_shifts")) || (!dry && !(await tableExists(cloud, "pos_shifts")))) return { candidates: 0, skipped: "table missing" };
  const cols = await columns(local, "pos_shifts"), cc = cols;
  const useCols = cols.filter(c => cc.some(x => x.column_name === c.column_name));
  const params = [];
  let where = "status='closed'";
  if (since) { params.push(new Date(since.getTime() - OVERLAP_MS)); where += " AND GREATEST(opened_at, COALESCE(closed_at, opened_at)) >= $1"; }
  const rows = (await local.query("SELECT * FROM pos_shifts WHERE " + where + " ORDER BY id", params)).rows;
  if (dry) {
    let cash = 0;
    if (await tableExists(local, "cash_movements")) cash = Number((await local.query("SELECT count(*) n FROM cash_movements m JOIN pos_shifts s ON s.id=m.shift_id WHERE s.status='closed'")).rows[0].n);
    return { candidates: rows.length, cash_movements_of_closed_shifts: cash };
  }
  const map = await cloudMap(cloud, "pos_shifts");
  for (const s of rows) {
    const v = { cashier_id: await fkToCloud(cloud, maps, "cashiers", "cashiers", s.cashier_id) };
    const hash = fingerprint(s, useCols);
    let cid = map.get(String(s.id));
    if (cid !== undefined && !(await rowById(cloud, "pos_shifts", cid))) cid = undefined;
    if (cid === undefined) {
      const twin = await rowById(cloud, "pos_shifts", s.id);
      const taken = await cloud.query("SELECT 1 FROM hub_sync_map WHERE hub_id=$1 AND entity='pos_shifts' AND cloud_id=$2", [HUB_ID, s.id]);
      if (twin && !taken.rowCount && fingerprint(twin, useCols) === hash) { cid = Number(s.id); st.adopted++; }
      else { cid = await insertRow(cloud, "pos_shifts", useCols, s, v); st.inserted++; }
    } else {
      const prev = await cloud.query("SELECT row_hash FROM hub_sync_map WHERE hub_id=$1 AND entity='pos_shifts' AND local_id=$2", [HUB_ID, s.id]);
      if (prev.rows[0] && prev.rows[0].row_hash === hash) st.unchanged++;
      else { await updateRow(cloud, "pos_shifts", useCols, s, v, cid); st.updated++; }
    }
    await putCloudMap(cloud, "pos_shifts", s.id, cid, hash);
    map.set(String(s.id), cid);
  }
  // cash movements belonging to closed shifts (append-only)
  if ((await tableExists(local, "cash_movements")) && (await tableExists(cloud, "cash_movements"))) {
    const mcols = await columns(local, "cash_movements"), mcc = await columns(cloud, "cash_movements");
    const useM = mcols.filter(c => mcc.some(x => x.column_name === c.column_name));
    const mmap = await cloudMap(cloud, "cash_movements");
    const ms = (await local.query("SELECT m.* FROM cash_movements m JOIN pos_shifts s ON s.id=m.shift_id WHERE s.status='closed' ORDER BY m.id")).rows;
    for (const m of ms) {
      if (mmap.has(String(m.id))) { st.unchanged++; continue; }
      const shiftCloud = map.get(String(m.shift_id));
      if (!shiftCloud) { st.deferred++; continue; }
      const twin = await rowById(cloud, "cash_movements", m.id);
      const taken = await cloud.query("SELECT 1 FROM hub_sync_map WHERE hub_id=$1 AND entity='cash_movements' AND cloud_id=$2", [HUB_ID, m.id]);
      let cid;
      if (twin && !taken.rowCount && fingerprint(twin, useM, ["shift_id"]) === fingerprint(m, useM, ["shift_id"])) { cid = Number(m.id); st.adopted++; }
      else { cid = await insertRow(cloud, "cash_movements", useM, m, { shift_id: shiftCloud }); st.inserted++; }
      await putCloudMap(cloud, "cash_movements", m.id, cid, "");
    }
  }
  // orders synced before their shift closed: fill in shift_id now
  const os = (await local.query("SELECT id, shift_id FROM orders WHERE shift_id IS NOT NULL AND status IN ('paid','cancelled')")).rows;
  const omap = await cloudMap(cloud, "orders");
  for (const o of os) {
    const c = omap.get(String(o.id)), s = map.get(String(o.shift_id));
    if (c && s) await cloud.query("UPDATE orders SET shift_id=$1 WHERE id=$2 AND shift_id IS DISTINCT FROM $1", [s, c]);
  }
  return { candidates: rows.length };
}

async function pushAppendOnly(local, cloud, maps, entity, st, dry) {
  if (!(await tableExists(local, entity))) return { candidates: 0, skipped: "missing locally" };
  const state = await getState(local, "push:" + entity);
  const lastId = state && state.last_synced_id != null ? Number(state.last_synced_id) : 0;
  const pending = Number((await local.query("SELECT count(*) n FROM public." + qi(entity) + " WHERE id > $1", [dry ? lastId : lastId])).rows[0].n);
  if (dry) return { candidates: pending, after_id: lastId };
  if (!(await tableExists(cloud, entity))) return { candidates: pending, skipped: "missing in cloud" };
  const cols = await columns(local, entity), cc = await columns(cloud, entity);
  const useCols = cols.filter(c => cc.some(x => x.column_name === c.column_name));
  const map = await cloudMap(cloud, entity);
  const rows = (await local.query("SELECT * FROM public." + qi(entity) + " WHERE id > $1 ORDER BY id LIMIT 5000", [lastId])).rows;
  let maxId = lastId;
  for (const r of rows) {
    if (!map.has(String(r.id))) {
      const v = {};
      if (entity === "inventory_movements") {
        const ing = await fkToCloud(cloud, maps, "ingredients", "ingredients", r.ingredient_id);
        if (!ing) { st.deferred++; break; } // ingredient not in cloud yet; retry next cycle, keep order
        v.ingredient_id = ing;
      }
      if (entity === "order_audit_logs" && r.order_id != null) {
        const om = maps._orders || (maps._orders = await cloudMap(cloud, "orders"));
        v.order_id = om.get(String(r.order_id)) ?? null;
        if (v.order_id == null) {
          // Order still open locally (not pushed yet): wait, unless the order no longer exists.
          const ex = await local.query("SELECT status FROM orders WHERE id=$1", [r.order_id]);
          if (ex.rowCount && ex.rows[0].status === "open") { st.deferred++; break; }
        }
      }
      const twin = await rowById(cloud, entity, r.id);
      const taken = await cloud.query("SELECT 1 FROM hub_sync_map WHERE hub_id=$1 AND entity=$2 AND cloud_id=$3", [HUB_ID, entity, r.id]);
      const ignore = ["ingredient_id", "order_id"];
      let cid;
      if (twin && !taken.rowCount && fingerprint(twin, useCols, ignore) === fingerprint(r, useCols, ignore)) { cid = Number(r.id); st.adopted++; }
      else { cid = await insertRow(cloud, entity, useCols, r, v); st.inserted++; }
      await putCloudMap(cloud, entity, r.id, cid, "");
    } else st.unchanged++;
    maxId = Number(r.id);
  }
  if (maxId > lastId) await setState(local, "push:" + entity, maxId, new Date());
  return { candidates: pending, pushed_through_id: maxId };
}

/* ================= PULL cloud -> local ================= */
async function pullMapCloudToLocal(local, entity) {
  const m = new Map();
  if (!(await tableExists(local, "hub_sync_pull_map"))) return m;
  const r = await local.query("SELECT cloud_id, local_id FROM hub_sync_pull_map WHERE entity=$1", [entity]);
  for (const x of r.rows) m.set(String(x.cloud_id), Number(x.local_id));
  return m;
}
async function savePull(local, entity, cloudId, localId) {
  await local.query(`INSERT INTO hub_sync_pull_map (entity, cloud_id, local_id) VALUES ($1,$2,$3)
    ON CONFLICT (entity, cloud_id) DO UPDATE SET local_id=EXCLUDED.local_id`, [entity, cloudId, localId]);
}
async function bumpSeq(local, table) {
  await local.query("SELECT setval(pg_get_serial_sequence($1, 'id'), GREATEST((SELECT COALESCE(MAX(id), 1) FROM public." + qi(table) + "), 1), true)", ["public." + table]);
}

/* Match a cloud row to a local row: existing map -> same id -> natural key -> none. */
async function matchLocal(local, table, map, cloudRow, naturalSql, naturalParams) {
  const m = map.get(String(cloudRow.id));
  if (m !== undefined && (await rowById(local, table, m))) return m;
  if (await rowById(local, table, cloudRow.id)) {
    // Same id locally: accept if natural key agrees or table has no natural key.
    if (!naturalSql) return Number(cloudRow.id);
    const r = await local.query("SELECT id FROM public." + qi(table) + " WHERE id=$1 AND " + naturalSql, [cloudRow.id, ...naturalParams]);
    if (r.rowCount) return Number(cloudRow.id);
  }
  if (naturalSql) {
    const r = await local.query("SELECT id FROM public." + qi(table) + " WHERE " + naturalSql + " ORDER BY id LIMIT 1", naturalParams);
    if (r.rowCount) return Number(r.rows[0].id);
  }
  return null;
}

async function pullTable(local, cloud, table, opts, st, dry) {
  if (!(await tableExists(cloud, table)) || !(await tableExists(local, table))) return { skipped: "missing" };
  const state = await getState(local, "pull:" + table);
  const since = state && state.last_synced_at ? new Date(state.last_synced_at) : null;
  const lcols = await columns(local, table), ccols = await columns(cloud, table);
  const useCols = lcols.filter(c => ccols.some(x => x.column_name === c.column_name));
  const tsCol = opts.ts && lcols.some(c => c.column_name === opts.ts) ? opts.ts : null;
  const params = [];
  let where = "";
  if (since && tsCol) { params.push(new Date(since.getTime() - OVERLAP_MS)); where = " WHERE " + qi(tsCol) + " >= $1"; }
  const started = new Date();
  const rows = (await cloud.query("SELECT * FROM public." + qi(table) + where + " ORDER BY id", params)).rows;
  if (dry) return { candidates: rows.length, since: since ? since.toISOString() : "never (full pull)" };
  const map = await pullMapCloudToLocal(local, table);
  for (const r of rows) {
    const nat = opts.natural ? opts.natural(r) : null;
    let lid = await matchLocal(local, table, map, r, nat && nat.sql, nat && nat.params);
    const v = opts.values ? await opts.values(r, local) : {};
    if (lid === null) {
      // Insert keeping the cloud id when it is free, otherwise let the local sequence assign one.
      const taken = await rowById(local, table, r.id);
      if (!taken) {
        const names = ["id"], ph = ["$1"], ps = [r.id];
        for (const col of useCols) {
          if (col.column_name === "id") continue;
          names.push(qi(col.column_name));
          ps.push(param(col.column_name in v ? v[col.column_name] : r[col.column_name], col.data_type));
          ph.push("$" + ps.length + castFor(col.data_type));
        }
        await local.query("INSERT INTO public." + qi(table) + " (" + names.join(",") + ") VALUES (" + ph.join(",") + ")", ps);
        lid = Number(r.id);
      } else {
        lid = await insertRow(local, table, useCols, r, v);
      }
      st.inserted++;
    } else {
      await updateRow(local, table, useCols, r, v, lid, opts.keepLocal || []);
      st.updated++;
    }
    await savePull(local, table, r.id, lid);
  }
  if (rows.length) await bumpSeq(local, table);
  await setState(local, "pull:" + table, null, started);
  return { candidates: rows.length };
}

async function pullKeyed(local, cloud, table, key, st, dry, opts = {}) {
  if (!(await tableExists(cloud, table)) || !(await tableExists(local, table))) return { skipped: "missing" };
  const state = await getState(local, "pull:" + table);
  const since = state && state.last_synced_at ? new Date(state.last_synced_at) : null;
  const params = [];
  let where = "";
  const kcols = await columns(cloud, table);
  const kts = kcols.some(c => c.column_name === "updated_at") ? "updated_at" : (kcols.some(c => c.column_name === "created_at") ? "created_at" : null);
  if (since && kts) { params.push(new Date(since.getTime() - OVERLAP_MS)); where = " WHERE " + qi(kts) + " >= $1"; }
  const started = new Date();
  const rows = (await cloud.query("SELECT * FROM public." + qi(table) + where, params)).rows;
  if (dry) return { candidates: rows.length, since: since ? since.toISOString() : "never (full pull)" };
  const lcols = await columns(local, table), ccols = await columns(cloud, table);
  const useCols = lcols.filter(c => ccols.some(x => x.column_name === c.column_name) && c.column_name !== key);
  for (const r of rows) {
    const exists = (await local.query("SELECT 1 FROM public." + qi(table) + " WHERE " + qi(key) + "=$1", [r[key]])).rowCount;
    const names = [qi(key)], ph = ["$1"], ps = [r[key]], sets = [];
    for (const col of useCols) {
      names.push(qi(col.column_name));
      ps.push(param(r[col.column_name], col.data_type));
      ph.push("$" + ps.length + castFor(col.data_type));
      sets.push(qi(col.column_name) + "=EXCLUDED." + qi(col.column_name));
    }
    await local.query("INSERT INTO public." + qi(table) + " (" + names.join(",") + ") VALUES (" + ph.join(",") + ") ON CONFLICT (" + qi(key) + ") DO UPDATE SET " + sets.join(","), ps);
    if (exists) st.updated++; else st.inserted++;
  }
  await setState(local, "pull:" + table, null, started);
  return { candidates: rows.length };
}

async function pullRecipes(local, cloud, st, dry) {
  const table = "dish_recipes";
  if (!(await tableExists(cloud, table)) || !(await tableExists(local, table))) return { skipped: "missing" };
  const rows = (await cloud.query("SELECT * FROM dish_recipes ORDER BY id")).rows;
  if (dry) return { candidates: rows.length, since: "full compare (small table)" };
  const items = await pullMapCloudToLocal(local, "items"), ings = await pullMapCloudToLocal(local, "ingredients");
  let upserts = 0;
  for (const r of rows) {
    const item = items.get(String(r.item_id)) ?? ((await rowById(local, "items", r.item_id)) ? r.item_id : null);
    const ing = ings.get(String(r.ingredient_id)) ?? ((await rowById(local, "ingredients", r.ingredient_id)) ? r.ingredient_id : null);
    if (!item || !ing) { st.deferred++; continue; }
    await local.query(`INSERT INTO dish_recipes (item_id, ingredient_id, qty_per_serving, waste_factor, notes) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (item_id, ingredient_id) DO UPDATE SET qty_per_serving=EXCLUDED.qty_per_serving, waste_factor=EXCLUDED.waste_factor, notes=EXCLUDED.notes`,
      [item, ing, r.qty_per_serving, r.waste_factor, r.notes]);
    upserts++;
  }
  return { candidates: rows.length, upserts };
}

async function pullAll(local, cloud, dry) {
  const st = stats();
  const plan = {};
  const fkLocal = async (entity, table, cloudId) => {
    if (cloudId == null) return null;
    const m = await pullMapCloudToLocal(local, entity);
    if (m.has(String(cloudId))) return m.get(String(cloudId));
    return (await rowById(local, table, cloudId)) ? cloudId : null;
  };
  plan.sections = await pullTable(local, cloud, "sections", { natural: r => ({ sql: "slug=$2", params: [r.slug] }) }, st, dry);
  plan.suppliers = await pullTable(local, cloud, "suppliers", { ts: "updated_at", natural: r => ({ sql: "name=$2", params: [r.name] }) }, st, dry);
  plan.ingredients = await pullTable(local, cloud, "ingredients", {
    ts: "updated_at",
    natural: r => ({ sql: "name=$2", params: [r.name] }),
    keepLocal: ["current_stock", "avg_unit_cost"], // cafe floor owns live stock
    values: async r => ({ supplier_id: dry ? null : await fkLocal("suppliers", "suppliers", r.supplier_id) }),
  }, st, dry);
  // items has no updated_at and the table is small: always compare the full menu so price edits propagate.
  plan.items = await pullTable(local, cloud, "items", {
    natural: r => ({ sql: "name_en=$2 AND name_am=$3 AND name_om=$4", params: [r.name_en, r.name_am, r.name_om] }),
    values: async r => dry ? {} : ({
      section_id: (await fkLocal("sections", "sections", r.section_id)) ?? r.section_id,
      stock_ingredient_id: await fkLocal("ingredients", "ingredients", r.stock_ingredient_id),
    }),
  }, st, dry);
  plan.dish_recipes = await pullRecipes(local, cloud, st, dry);
  plan.waiters = await pullTable(local, cloud, "waiters", { ts: "updated_at", natural: r => ({ sql: "name=$2", params: [r.name] }) }, st, dry);
  plan.cashiers = await pullTable(local, cloud, "cashiers", { natural: r => ({ sql: "name=$2", params: [r.name] }) }, st, dry);
  plan.settings = await pullKeyed(local, cloud, "settings", "key", st, dry);
  plan.uploads = await pullKeyed(local, cloud, "uploads", "name", st, dry);
  return { plan, st };
}

/* ================= one cycle ================= */
async function dryRun() {
  if (!LOCAL_URL) { log("LOCAL_DATABASE_URL is not set."); return 2; }
  const local = mkClient(LOCAL_URL);
  await withTimeout(local.connect(), TIMEOUT, "local connect");
  try {
    await local.query("BEGIN READ ONLY");
    const counts = await localCounts(local);
    const schema = {};
    for (const t of ["hub_sync_state", "hub_sync_pull_map"]) schema[t] = (await tableExists(local, t)) ? "present" : "missing (created on first real sync)";
    const missing = [...PUSH_TABLES, ...PULL_TABLES].filter(t => counts[t] === null && t !== "suppliers" && t !== "uploads");
    const push = {};
    for (const t of ["orders", "pos_shifts"]) {
      if (!(await tableExists(local, t))) { push[t] = { skipped: "missing locally" }; continue; }
      const s = await getState(local, "push:" + t);
      const since = s && s.last_synced_at ? new Date(s.last_synced_at) : null;
      push[t] = t === "orders" ? await pushOrders(local, null, {}, since, stats(), true) : await pushShifts(local, null, {}, since, stats(), true);
      if (t === "orders" && (await tableExists(local, "order_lines"))) {
        push.order_lines = { candidates: Number((await local.query("SELECT count(*) n FROM order_lines l JOIN orders o ON o.id=l.order_id WHERE o.status IN ('paid','cancelled')")).rows[0].n) };
      }
    }
    for (const t of ["inventory_movements", "order_audit_logs"]) push[t] = await pushAppendOnly(local, null, {}, t, stats(), true);
    if (push.pos_shifts && push.pos_shifts.cash_movements_of_closed_shifts !== undefined) push.cash_movements = { candidates: push.pos_shifts.cash_movements_of_closed_shifts };
    let cloud = { configured: !!CLOUD_URL, reachable: false };
    let pull = null;
    if (CLOUD_URL) {
      const cc = mkClient(CLOUD_URL);
      try {
        await withTimeout(cc.connect(), TIMEOUT, "cloud connect");
        await cc.query("BEGIN READ ONLY");
        cloud.reachable = true;
        cloud.hub_sync_map = (await tableExists(cc, "hub_sync_map")) ? "present" : "missing (created on first real sync)";
        pull = (await pullAll(local, cc, true)).plan;
        await cc.query("ROLLBACK");
      } catch (e) { cloud.note = calmReason(e); }
      finally { await cc.end().catch(() => {}); }
    } else {
      pull = "cloud not configured: pull plan needs CLOUD_DATABASE_URL; tables that would be pulled: " + PULL_TABLES.join(", ");
    }
    await local.query("ROLLBACK");
    const report = {
      mode: "dry-run (read-only, nothing was created or modified)",
      hub_id: HUB_ID,
      local_table_counts: counts,
      local_sync_schema: schema,
      missing_required_tables: missing,
      push_local_to_cloud: push,
      cloud,
      pull_cloud_to_local: pull,
    };
    console.log(JSON.stringify(report, null, 2));
    return 0;
  } finally { await local.end().catch(() => {}); }
}

async function cycle() {
  if (!LOCAL_URL) { log("LOCAL_DATABASE_URL is not set; nothing to sync."); return false; }
  if (!CLOUD_URL) { log("cloud sync disabled (CLOUD_DATABASE_URL is blank). Hub keeps running fully offline."); return true; }
  const local = mkClient(LOCAL_URL);
  let cloud = null;
  try {
    await withTimeout(local.connect(), TIMEOUT, "local connect");
    if (!(await tableExists(local, "items"))) { log("local database not initialised yet (no items table); will retry next cycle."); return false; }
    cloud = mkClient(CLOUD_URL);
    try { await withTimeout(cloud.connect(), TIMEOUT, "cloud connect"); }
    catch (e) { log("offline: " + calmReason(e) + ". Nothing lost; queued changes sync on the next cycle."); return false; }
    if (!(await tableExists(cloud, "items"))) { log("cloud database has no Barkot tables yet; will retry next cycle."); return false; }

    await ensureLocalState(local);
    await ensureCloudState(cloud);

    // Only one sync at a time per hub.
    const lock = await local.query("SELECT pg_try_advisory_lock(727002) AS ok");
    if (!lock.rows[0].ok) { log("another sync cycle is still running; skipping this one."); return true; }

    const summary = {};
    // 1) PULL config first so pushed rows can translate item / staff ids.
    await local.query("BEGIN");
    try {
      const p = await pullAll(local, cloud, false);
      await local.query("COMMIT");
      summary.pull = { inserted: p.st.inserted, updated: p.st.updated, deferred: p.st.deferred };
    } catch (e) { await local.query("ROLLBACK").catch(() => {}); throw e; }

    // 2) PUSH floor data.
    const maps = {
      items: await pullMapLocalToCloud(local, "items"),
      sections: await pullMapLocalToCloud(local, "sections"),
      ingredients: await pullMapLocalToCloud(local, "ingredients"),
      waiters: await pullMapLocalToCloud(local, "waiters"),
      cashiers: await pullMapLocalToCloud(local, "cashiers"),
    };
    const st = stats();
    const started = new Date();
    await cloud.query("BEGIN");
    try {
      const so = await getState(local, "push:orders");
      summary.orders = await pushOrders(local, cloud, maps, so && so.last_synced_at ? new Date(so.last_synced_at) : null, st, false);
      const ss = await getState(local, "push:pos_shifts");
      summary.shifts = await pushShifts(local, cloud, maps, ss && ss.last_synced_at ? new Date(ss.last_synced_at) : null, st, false);
      summary.inventory_movements = await pushAppendOnly(local, cloud, maps, "inventory_movements", st, false);
      summary.order_audit_logs = await pushAppendOnly(local, cloud, maps, "order_audit_logs", st, false);
      await cloud.query("COMMIT");
    } catch (e) { await cloud.query("ROLLBACK").catch(() => {}); throw e; }
    await setState(local, "push:orders", null, started);
    await setState(local, "push:pos_shifts", null, started);
    await setState(local, "last_success", null, new Date());
    summary.push = { inserted: st.inserted, updated: st.updated, adopted: st.adopted, unchanged: st.unchanged, deferred: st.deferred };
    log("sync ok " + JSON.stringify(summary));
    for (const w of st.warnings) log("note: " + w);
    await local.query("SELECT pg_advisory_unlock(727002)").catch(() => {});
    return true;
  } catch (e) {
    log("sync paused: " + calmReason(e) + ". Will retry next cycle.");
    return false;
  } finally {
    await local.end().catch(() => {});
    if (cloud) await cloud.end().catch(() => {});
  }
}

async function main() {
  if (DRY) { try { process.exitCode = await dryRun(); } catch (e) { log("dry-run could not read the local database: " + calmReason(e)); process.exitCode = 1; } return; }
  if (ONCE) { await cycle(); return; }
  log("started. hub_id=" + HUB_ID + " interval=" + INTERVAL + "ms cloud=" + (CLOUD_URL ? "configured" : "not configured"));
  let stopped = false;
  const stop = () => { stopped = true; log("stopping."); process.exit(0); };
  process.on("SIGTERM", stop); process.on("SIGINT", stop);
  while (!stopped) {
    await cycle();
    await new Promise(r => setTimeout(r, INTERVAL));
  }
}
process.on("unhandledRejection", e => log("unexpected error (continuing): " + calmReason(e)));
main();
