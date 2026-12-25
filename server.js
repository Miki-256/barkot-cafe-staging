/* BARKOT CAFE - production Node server for Render (and any plain Node host).
   Serves public/ + the same API handlers Vercel uses (api/index.js, api/stream.js),
   with the same strict CSP and video HTTP Range (206) support as tests/local-server.js.
   Vercel ignores this file (it uses vercel.json + api/*), so Vercel deploys stay unchanged.
   Usage: PORT=10000 node server.js */
"use strict";

/* Render Postgres: map DATABASE_URL onto the unpooled names the SSE stream handler reads. */
if (!process.env.DATABASE_URL && process.env.POSTGRES_URL) process.env.DATABASE_URL = process.env.POSTGRES_URL;
process.env.DATABASE_URL_UNPOOLED = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || "";
process.env.POSTGRES_URL_NON_POOLING = process.env.POSTGRES_URL_NON_POOLING || process.env.DATABASE_URL || "";

/* SSL: Render's EXTERNAL Postgres URL (host ends in .render.com) requires TLS; its certificate is
   not in Node's default trust chain for pg's verify-full, so use libpq-style "require" (encrypted,
   no CA check) via sslmode=no-verify. Render INTERNAL URLs (host like dpg-xxxx-a, no dot) and local
   Postgres work without TLS and are left untouched. URLs that already set sslmode are respected. */
function withRenderSsl(cs) {
  if (!cs) return cs;
  try {
    const u = new URL(cs);
    if (u.searchParams.has("sslmode") || u.searchParams.has("ssl")) return cs;
    if (/\.render\.com$/i.test(u.hostname)) {
      u.searchParams.set("sslmode", "no-verify");
      return u.toString();
    }
  } catch {}
  return cs;
}
for (const k of ["DATABASE_URL", "DATABASE_URL_UNPOOLED", "POSTGRES_URL_NON_POOLING", "POSTGRES_URL"]) {
  if (process.env[k]) process.env[k] = withRenderSsl(process.env[k]);
}

const http = require("http"), fs = require("fs"), path = require("path");
const api = require("./api/index.js"), stream = require("./api/stream.js"), PUB = path.join(__dirname, "public");
const MT = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".mp4": "video/mp4",
  ".webm": "video/webm"
};
const CSP = "default-src 'self'; img-src 'self' data: blob: https:; style-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'; font-src 'self'; media-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const LONG_CACHE = /^\/(images|fonts|vendor)\//;
const STAFF = /^\/(admin|cashier|waiter|kitchen|bar)\//;

const server = http.createServer((req, res) => {
  res.req = req;
  let p;
  try { p = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { res.writeHead(400); return res.end(); }
  if (p === "/api/stream") return stream(req, res);
  if (p.startsWith("/api/") || p.startsWith("/uploads/") || p === "/healthz") return api(req, res);
  if (p === "/print-menu" || p.startsWith("/print-menu/")) { res.writeHead(302, { Location: "/admin/" }); return res.end(); }
  if (p === "/") p = "/index.html";
  let target = path.normalize(path.join(PUB, p.endsWith("/") ? p + "index.html" : p));
  if (target.startsWith(PUB + path.sep) && fs.existsSync(target) && fs.statSync(target).isDirectory()) {
    res.writeHead(302, { Location: p + "/" });
    return res.end();
  }
  if (!target.startsWith(PUB + path.sep) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" });
    return res.end("Not found");
  }
  const type = MT[path.extname(target).toLowerCase()] || "application/octet-stream";
  const base = {
    "Content-Type": type,
    "Content-Security-Policy": CSP,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "X-Frame-Options": "DENY"
  };
  if (p === "/sw.js") {
    base["Cache-Control"] = "no-cache";
    base["Service-Worker-Allowed"] = "/";
  } else if (p === "/manifest.webmanifest") {
    base["Cache-Control"] = "no-cache";
  } else if (LONG_CACHE.test(p)) base["Cache-Control"] = "public, max-age=3600";
  else if (/\.(html)$/.test(target) || /\.(js|css)$/.test(target)) base["Cache-Control"] = "no-cache";
  if (STAFF.test(p)) base["X-Robots-Tag"] = "noindex";
  const size = fs.statSync(target).size;
  const range = req.headers.range;
  if (range && /^video\//.test(type)) {
    base["Accept-Ranges"] = "bytes";
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    let start = 0, end = size - 1, ok = !!m && (m[1] !== "" || m[2] !== "");
    if (ok) {
      if (m[1] === "") { start = Math.max(0, size - Number(m[2])); }
      else { start = Number(m[1]); if (m[2] !== "") end = Math.min(Number(m[2]), size - 1); }
      ok = start < size && start <= end;
    }
    if (!ok) { res.writeHead(416, { ...base, "Content-Range": "bytes */" + size }); return res.end(); }
    res.writeHead(206, { ...base, "Content-Range": "bytes " + start + "-" + end + "/" + size, "Content-Length": end - start + 1 });
    if (req.method === "HEAD") return res.end();
    return fs.createReadStream(target, { start, end }).pipe(res);
  }
  if (/^video\//.test(type)) base["Accept-Ranges"] = "bytes";
  res.writeHead(200, { ...base, "Content-Length": size });
  if (req.method === "HEAD") return res.end();
  fs.createReadStream(target).pipe(res);
});

/* One-time staging seed: when SEED_STAGING_DUMP=1 and the database has no Barkot tables yet,
   load scripts/render-staging-seed.sql (an exact copy of the verified local barkot_test DB).
   Never touches a database that already has the items table, so restarts and redeploys keep live data. */
async function seedIfEmpty() {
  if (process.env.SEED_STAGING_DUMP !== "1") return;
  const { Client } = require("pg");
  const c = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 15000 });
  await c.connect();
  try {
    const r = await c.query("SELECT to_regclass('public.items') AS t");
    if (r.rows[0].t) { console.log("seed: items table already exists, skipping"); return; }
    const sql = fs.readFileSync(path.join(__dirname, "scripts", "render-staging-seed.sql"), "utf8");
    await c.query("BEGIN");
    try { await c.query(sql); await c.query("COMMIT"); }
    catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
    const n = await c.query("SELECT count(*)::int AS n FROM public.items");
    console.log("seed: loaded staging dump, items =" + n.rows[0].n);
  } finally { await c.end().catch(() => {}); }
}

const PORT = Number(process.env.PORT) || 3000;
seedIfEmpty().then(async () => {
  const OPS = require("./lib/operations.js");
  const IDEM = require("./lib/idempotency.js");
  await OPS.ensureOperationsSchema();
  await IDEM.ensureIdempotencySchema();
  console.log("ops: v10 schema ready (idempotency ready)");
  server.listen(PORT, "0.0.0.0", () => console.log("BARKOT CAFE server listening on 0.0.0.0:" + PORT));
}).catch(e => { console.error("boot failed:", e.message); process.exit(1); });
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
