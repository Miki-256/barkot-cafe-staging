/* Local test harness: serves public/ + the API against a SEPARATE local Postgres (never the live DB). Usage: LOCAL_DB=postgres://... node tests/local-server.js [port] */
"use strict";
const http = require("http"), fs = require("fs"), path = require("path");
if (!process.env.LOCAL_DB) { console.error("LOCAL_DB required"); process.exit(2); }
process.env.DATABASE_URL = process.env.DATABASE_URL_UNPOOLED = process.env.POSTGRES_URL_NON_POOLING = process.env.LOCAL_DB;
process.env.SESSION_SECRET = process.env.SESSION_SECRET || "local-test-secret-0123456789abcdef";
const api = require("../api/index.js"), stream = require("../api/stream.js"), PUB = path.join(__dirname, "..", "public");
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
  ".txt": "text/plain; charset=utf-8",
  ".mp4": "video/mp4",
  ".webm": "video/webm"
};
const CSP = "default-src 'self'; img-src 'self' data: blob: https:; style-src 'self'; script-src 'self'; connect-src 'self'; font-src 'self'; media-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
http.createServer((req, res) => {
  res.req = req;
  const p = new URL(req.url, "http://x").pathname;
  if (p === "/api/stream") return stream(req, res);
  if (p.startsWith("/api/") || p.startsWith("/uploads/") || p === "/healthz") return api(req, res);
  let target = path.join(PUB, p.endsWith("/") ? p + "index.html" : p);
  if (target.startsWith(PUB) && fs.existsSync(target) && fs.statSync(target).isDirectory()) {
    res.writeHead(302, { Location: p + "/" });
    return res.end();
  }
  if (!target.startsWith(PUB) || !fs.existsSync(target)) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    return res.end("nf");
  }
  const type = MT[path.extname(target)] || "application/octet-stream";
  const base = { "Content-Type": type, "Content-Security-Policy": CSP, "X-Content-Type-Options": "nosniff" };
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
}).listen(Number(process.argv[2] || 3100), () => console.log("local server up"));
