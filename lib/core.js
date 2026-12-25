/* BARKOT CAFE - shared server helpers: db, http, validation, PIN hashing, signed-cookie sessions, CSRF, rate limits. */
"use strict";
const crypto = require("crypto");
const { Pool } = require("pg");

const SECRET = process.env.SESSION_SECRET || "";
const pool = new Pool({ connectionString: process.env.DATABASE_URL || process.env.POSTGRES_URL, max: 3, idleTimeoutMillis: 10000, connectionTimeoutMillis: 8000 });
pool.on("error", () => {});
const q = (text, params) => pool.query(text, params);
const log = (...a) => console.log(...a);
const TZ = "Africa/Addis_Ababa";

const SEC_HEADERS = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "X-Frame-Options": "DENY" };
const CSP = "default-src 'self'; img-src 'self' data: blob: https:; style-src 'self'; script-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
function send(res, status, body, headers = {}) {
  res.writeHead(status, Object.assign({}, SEC_HEADERS, headers));
  res.end(res.req && res.req.method === "HEAD" ? undefined : body);
}
function json(res, status, obj, extra = {}) {
  send(res, status, JSON.stringify(obj), Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, extra));
}
const bad = (msg, status = 400, details) => Object.assign(new Error(msg), { status, details });

function readBody(req, limit, tooBig) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0, done = false;
    const err = () => Object.assign(new Error(tooBig || "Request too large"), { status: 413 });
    if (Number(req.headers["content-length"] || 0) > limit) { done = true; return reject(err()); }
    req.on("data", c => { if (done) return; size += c.length; if (size > limit) { done = true; reject(err()); return; } chunks.push(c); });
    req.on("end", () => { if (!done) { done = true; resolve(Buffer.concat(chunks)); } });
    req.on("error", e => { if (!done) { done = true; reject(e); } });
  });
}
async function readJSON(req) {
  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) throw bad("Content-Type must be application/json", 415);
  const buf = await readBody(req, 128 * 1024);
  try { const o = JSON.parse(buf.toString("utf8") || "{}"); if (!o || typeof o !== "object" || Array.isArray(o)) throw 0; return o; } catch { throw bad("Invalid JSON"); }
}
function clientIp(req) {
  const xf = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return String(xf || req.headers["x-real-ip"] || (req.socket && req.socket.remoteAddress) || "?");
}
const isHttps = req => req.headers["x-forwarded-proto"] === "https";
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

/* ---- validation ---- */
function cleanText(v, field, max, required) {
  if (v == null) v = "";
  if (typeof v !== "string") throw bad(field + " must be text");
  v = v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (required && !v) throw bad(field + " is required");
  if (v.length > max) throw bad(field + " is too long (max " + max + " characters)");
  return v;
}
function cleanInt(v, field, min, max) {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v.trim()) : v;
  if (typeof n !== "number" || !Number.isInteger(n)) throw bad(field + " must be a whole number");
  if (n < min || n > max) throw bad(field + " must be between " + min + " and " + max);
  return n;
}
function cleanDecimal(v, field, min, max, allowZero = true) {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v.trim()) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) throw bad(field + " must be a valid number");
  if (allowZero ? n < min : n <= min) throw bad(field + " must be " + (allowZero ? "at least " : "greater than ") + min);
  if (n > max) throw bad(field + " must be at most " + max);
  return n;
}
function cleanPct(v, field) {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v.trim()) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 100) throw bad(field + " must be a number from 0 to 100");
  if (Math.round(n * 100) / 100 !== n) throw bad(field + " can have at most 2 decimals");
  return n;
}
const asId = v => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw bad("Invalid id", 400); return n; };

/* ---- PIN hashing (scrypt) ---- */
function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  const N = 16384, r = 8, p = 1;
  const h = crypto.scryptSync(String(pin), salt, 32, { N, r, p });
  return ["scrypt", N, r, p, salt.toString("hex"), h.toString("hex")].join("$");
}
function verifyPin(pin, stored) {
  try {
    const [algo, N, r, p, salt, hash] = String(stored).split("$");
    if (algo !== "scrypt") return false;
    const got = crypto.scryptSync(String(pin), Buffer.from(salt, "hex"), 32, { N: +N, r: +r, p: +p });
    return crypto.timingSafeEqual(got, Buffer.from(hash, "hex"));
  } catch { return false; }
}
const DUMMY_HASH = hashPin("0000");

/* ---- signed-cookie sessions with embedded CSRF token ---- */
const SESSION_TTL = { admin: 12 * 3600 * 1000, cashier: 12 * 3600 * 1000, kitchen: 16 * 3600 * 1000, bar: 16 * 3600 * 1000, waiter: 16 * 3600 * 1000 };
const COOKIES = { admin: "barkot_admin", cashier: "barkot_cashier", kitchen: "barkot_kitchen", bar: "barkot_bar", waiter: "barkot_waiter" };
const b64u = b => Buffer.from(b).toString("base64url");
const sig = s => crypto.createHmac("sha256", SECRET).update("barkot|" + s).digest("hex");
function makeToken(role, id, name, pv) {
  const payload = b64u(JSON.stringify({ r: role, id, n: name, pv: pv || "", c: crypto.randomBytes(16).toString("hex"), exp: Date.now() + SESSION_TTL[role] }));
  return payload + "." + sig(payload);
}
function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || "").split(";").forEach(p => { const i = p.indexOf("="); if (i > 0) out[p.slice(0, i).trim()] = p.slice(i + 1).trim(); });
  return out;
}
const tokenHash = t => crypto.createHash("sha256").update(t).digest("hex");
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
async function getSession(req, role) {
  if (!SECRET || !COOKIES[role]) return null;
  const t = parseCookies(req)[COOKIES[role]];
  const m = t && /^([A-Za-z0-9_-]{20,600})\.([a-f0-9]{64})$/.exec(t);
  if (!m || !safeEq(sig(m[1]), m[2])) return null;
  let p; try { p = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8")); } catch { return null; }
  if (!p || p.r !== role || !(p.exp > Date.now())) return null;
  const rev = await q("SELECT 1 FROM revoked_sessions WHERE hash=$1", [tokenHash(t)]);
  if (rev.rowCount) return null;
  return { role, id: p.id, name: p.n, pv: p.pv, csrf: p.c, exp: p.exp, token: t };
}
function sessionCookie(req, role, token, maxAge) {
  return `${COOKIES[role]}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}` + (isHttps(req) ? "; Secure" : "");
}
function requireCsrf(req, sess) {
  const m = req.method;
  if (m === "GET" || m === "HEAD") return;
  if (!sameOrigin(req)) throw bad("Bad origin", 403);
  if (!safeEq(req.headers["x-csrf-token"] || "", sess.csrf)) throw bad("Missing or invalid CSRF token. Reload the page.", 403);
}
async function revoke(sess) {
  await q("INSERT INTO revoked_sessions(hash,exp) VALUES ($1,to_timestamp($2::double precision/1000)) ON CONFLICT DO NOTHING", [tokenHash(sess.token), sess.exp]);
  await q("DELETE FROM revoked_sessions WHERE exp < now()");
}

/* ---- Postgres-backed rate limits ---- */
async function hitCount(bucket, key, windowMs) {
  const r = await q("SELECT count(*)::int AS n, min(ts) AS first FROM rate_hits WHERE bucket=$1 AND ($2::text IS NULL OR key=$2) AND ts > now() - ($3 || ' milliseconds')::interval", [bucket, key, String(windowMs)]);
  return { n: r.rows[0].n, first: r.rows[0].first ? new Date(r.rows[0].first).getTime() : 0 };
}
async function addHit(bucket, key) {
  await q("INSERT INTO rate_hits(bucket,key) VALUES ($1,$2)", [bucket, key]);
  if (Math.random() < 0.05) await q("DELETE FROM rate_hits WHERE ts < now() - interval '1 hour'");
}
const WINDOW = 15 * 60 * 1000, PER_KEY = 5, GLOBAL = 40;
async function loginWait(bucket, key) {
  const [a, g] = await Promise.all([hitCount(bucket, key, WINDOW), hitCount(bucket, null, WINDOW)]);
  if (a.n >= PER_KEY) return Math.ceil((a.first + WINDOW - Date.now()) / 1000);
  if (g.n >= GLOBAL) return Math.ceil((g.first + WINDOW - Date.now()) / 1000);
  return 0;
}

async function audit(c, role, actor, action, orderId, detail) {
  await (c || pool).query("INSERT INTO audit(role,actor,action,order_id,detail) VALUES ($1,$2,$3,$4,$5)", [role, actor || "", action, orderId || null, JSON.stringify(detail || {})]);
}

/* ---- settings ---- */
const DEFAULTS = {
  cafe_name: "BARKOT CAFE", address: "", phone: "", bill_footer: "Thank you!", default_lang: "am", default_theme: "light",
  tables: Array.from({ length: 12 }, (_, i) => String(i + 1)), service_pct: 0, vat_pct: 0, currency: "ETB",
  base_url: "", hide_unavailable: false, logo_upload: ""
};
async function getSettings(c) {
  const r = await (c || pool).query("SELECT value FROM settings WHERE key='app'");
  return Object.assign({}, DEFAULTS, r.rows[0] ? r.rows[0].value : {});
}
async function putSettings(s, c) {
  await (c || pool).query("INSERT INTO settings(key,value) VALUES ('app',$1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()", [JSON.stringify(s)]);
}

/* ---- image sniffing ---- */
function sniffImage(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.slice(0, 4).toString("latin1") === "RIFF" && buf.slice(8, 12).toString("latin1") === "WEBP") return "webp";
  return null;
}
const CT = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };
const MAX_UPLOAD = 4 * 1024 * 1024;
async function storeUpload(req, prefix) {
  const ct = String(req.headers["content-type"] || "").toLowerCase().split(";")[0].trim();
  if (!{ "image/jpeg": 1, "image/png": 1, "image/webp": 1 }[ct]) throw bad("Only JPG, PNG or WebP photos are allowed", 415);
  const buf = await readBody(req, MAX_UPLOAD, "File too large (photos must be 4 MB or smaller)");
  const kind = sniffImage(buf);
  if (!kind) throw bad("File is not a valid JPG, PNG or WebP image", 415);
  if (CT[kind] !== ct) throw bad("File content does not match its type", 415);
  const name = prefix + "-" + crypto.randomBytes(12).toString("hex") + "." + kind;
  await q("INSERT INTO uploads(name,content_type,data) VALUES ($1,$2,$3)", [name, CT[kind], buf]);
  return name;
}

/* ---- live-update version counters & event-driven Postgres NOTIFY ---- */
async function notifyLive(payload) {
  try { await q("SELECT pg_notify('barkot_live', $1)", [typeof payload === "string" ? payload : JSON.stringify(payload)]); } catch {}
}
async function bumpVersion(key, payload) {
  await q("INSERT INTO settings(key,value) VALUES ($1,'1') ON CONFLICT (key) DO UPDATE SET value=to_jsonb(((settings.value#>>'{}')::bigint)+1), updated_at=now()", [key]);
  await notifyLive(payload || key);
}
async function kitchenVersion() {
  const r = await q("SELECT key, value#>>'{}' AS n FROM settings WHERE key IN ('bills_v','menu_v','kitchen_v','waiter_v')");
  return r.rows.map(x => x.key + x.n).sort().join("|");
}
async function getVersions() {
  const r = await q("SELECT key, (value#>>'{}')::bigint AS n FROM settings WHERE key IN ('menu_v','bills_v','kitchen_v','waiter_v')");
  const m = Object.fromEntries(r.rows.map(x => [x.key, Number(x.n)]));
  return { v: m.menu_v || 0, b: m.bills_v || 0, k: m.kitchen_v || 0, w: m.waiter_v || 0 };
}
/* Buffer the response of a mutating request so the version can be bumped BEFORE the client sees the reply
   (serverless functions may be frozen right after res.end). */
function deferResponse(res) {
  const wh = res.writeHead, en = res.end; let st = null, hd = null, body;
  res.writeHead = (s, h) => { st = s; hd = h; return res; };
  res.end = b => { body = b; };
  return { status: () => st, restore() { res.writeHead = wh; res.end = en; }, flush() { res.writeHead = wh; res.end = en; if (st != null) res.writeHead(st, hd); res.end(body); } };
}

module.exports = { bumpVersion, notifyLive, kitchenVersion, getVersions, deferResponse, crypto, pool, q, log, TZ, SECRET, SEC_HEADERS, CSP, send, json, bad, readBody, readJSON, clientIp, isHttps, sameOrigin,
  cleanText, cleanInt, cleanDecimal, cleanPct, asId, hashPin, verifyPin, DUMMY_HASH, makeToken, getSession, sessionCookie, requireCsrf, revoke, COOKIES, SESSION_TTL,
  hitCount, addHit, loginWait, audit, DEFAULTS, getSettings, putSettings, storeUpload, sniffImage, tokenHash };
