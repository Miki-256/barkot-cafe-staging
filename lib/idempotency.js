/* BARKOT CAFE — Idempotency Guard for offline queue replays & duplicate mutation protection.
   Uses additive PostgreSQL table idempotency_keys (24h retention). */
"use strict";

const C = require("./core.js");
const { pool } = C;

const TTL_HOURS = 24;
const KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS idempotency_keys (
    key text PRIMARY KEY,
    status integer NOT NULL,
    response jsonb NOT NULL,
    method text NOT NULL DEFAULT '',
    path text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE idempotency_keys ADD COLUMN IF NOT EXISTS method text NOT NULL DEFAULT ''`,
  `ALTER TABLE idempotency_keys ADD COLUMN IF NOT EXISTS path text NOT NULL DEFAULT ''`,
  `CREATE INDEX IF NOT EXISTS idempotency_keys_created_idx ON idempotency_keys (created_at)`
];

let schemaReadyPromise = null;

async function ensureIdempotencySchema(db) {
  if (db) {
    for (const stmt of SCHEMA_STATEMENTS) await db.query(stmt);
    return;
  }
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      const c = await pool.connect();
      try {
        for (const stmt of SCHEMA_STATEMENTS) await c.query(stmt);
      } finally {
        c.release();
      }
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  return schemaReadyPromise;
}

function readKey(req) {
  if (!req || !req.headers) return "";
  const raw = req.headers["x-client-tx-id"] || req.headers["x-idempotency-key"] || "";
  const key = String(Array.isArray(raw) ? raw[0] : raw).trim();
  if (!key || !KEY_RE.test(key)) return "";
  return key;
}

async function lookup(key, method, path) {
  if (!key) return null;
  await ensureIdempotencySchema();
  const r = await pool.query(
    `SELECT status, response, method, path
     FROM idempotency_keys
     WHERE key = $1 AND created_at > now() - interval '${TTL_HOURS} hours'`,
    [key]
  );
  if (!r.rowCount) return null;
  const row = r.rows[0];
  if (row.method && row.path && (row.method !== method || row.path !== path)) {
    return { conflict: true, status: 409, response: { error: "Idempotency key already used for a different request." } };
  }
  return { conflict: false, status: Number(row.status), response: row.response };
}

function serializeResponseForStorage(body) {
  if (body == null || body === "") return { ok: true };
  const text = Buffer.isBuffer(body) ? body.toString("utf8") : String(body);
  try {
    return JSON.parse(text);
  } catch (_) {
    return { _raw: text };
  }
}

async function store(key, method, path, status, rawBody) {
  if (!key) return;
  if (status == null || status < 200 || status >= 300) return;
  await ensureIdempotencySchema();
  const payload = serializeResponseForStorage(rawBody);
  await pool.query(
    `INSERT INTO idempotency_keys (key, status, response, method, path, created_at)
     VALUES ($1, $2, $3::jsonb, $4, $5, now())
     ON CONFLICT (key) DO UPDATE SET
       status = EXCLUDED.status,
       response = EXCLUDED.response,
       method = EXCLUDED.method,
       path = EXCLUDED.path,
       created_at = now()
     WHERE idempotency_keys.created_at <= now() - interval '${TTL_HOURS} hours'`,
    [key, Number(status), JSON.stringify(payload), String(method || ""), String(path || "")]
  );
  if (Math.random() < 0.02) {
    pool.query(`DELETE FROM idempotency_keys WHERE created_at < now() - interval '${TTL_HOURS} hours'`).catch(() => {});
  }
}

function sendCached(res, hit) {
  const payload = hit.response;
  if (payload && typeof payload === "object" && typeof payload._raw === "string" && Object.keys(payload).length === 1) {
    return C.send(res, hit.status, payload._raw, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Idempotency-Replay": "true"
    });
  }
  return C.json(res, hit.status, payload, { "X-Idempotency-Replay": "true" });
}

function captureResponse(res) {
  const wh = res.writeHead;
  const en = res.end;
  let st = null;
  let hd = null;
  let body;
  res.writeHead = (s, h) => { st = s; hd = h; return res; };
  res.end = (b) => { body = b; };
  return {
    status: () => st,
    body: () => body,
    restore() { res.writeHead = wh; res.end = en; },
    flush() {
      res.writeHead = wh;
      res.end = en;
      if (st != null) res.writeHead(st, hd);
      res.end(body);
    }
  };
}

module.exports = {
  ensureIdempotencySchema,
  readKey,
  lookup,
  store,
  sendCached,
  captureResponse,
  TTL_HOURS
};
