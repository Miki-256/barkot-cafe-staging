/* BARKOT CAFE - live channel (Server-Sent Events) for kitchen, bar, cashier & waiter screens.
   Uses Postgres LISTEN/NOTIFY (direct connection) for instant (<20 ms) delivery with a lean 15 s safety-net check to minimize Vercel fluid CPU. */
"use strict";
const { Client } = require("pg");
const C = require("../lib/core.js"), K = require("../lib/kitchen.js");
const MAX_MS = Number(process.env.STREAM_MAX_MS) || 52000;
const BEAT_MS = 15000;
const FALLBACK_CHECK_MS = Number(process.env.STREAM_CHECK_MS) || 15000;

module.exports = async function stream(req, res) {
  const role = new URL(req.url, "http://x").searchParams.get("role");
  let sess;
  try {
    if (role !== "kitchen" && role !== "bar" && role !== "cashier" && role !== "waiter") return C.json(res, 404, { error: "Not found" });
    sess = await C.getSession(req, role);
    if (!sess) return C.json(res, 401, { error: "Not logged in" });
  } catch (e) { return C.json(res, 500, { error: "Server error" }); }

  res.writeHead(200, Object.assign({}, C.SEC_HEADERS, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  }));
  res.write("retry: 2000\n\n");

  let last = null, busy = false, again = false, closed = false, listen = null, timers = [];
  const write = s => { if (!closed) try { res.write(s); } catch {} };

  const check = async () => {
    if (closed) return;
    if (busy) { again = true; return; }
    busy = true;
    try {
      do {
        again = false;
        const v = await C.kitchenVersion();
        if (v !== last) {
          last = v;
          if (role === "kitchen" || role === "bar") {
            write("id: " + Buffer.from(v).toString("base64url") + "\nevent: snapshot\ndata: " + JSON.stringify(Object.assign(await K.snapshot(role), { v })) + "\n\n");
          } else if (role === "waiter") {
            write("id: " + Buffer.from(v).toString("base64url") + "\nevent: snapshot\ndata: " + JSON.stringify(Object.assign(await K.waiterSnapshot(sess.id, false), { v })) + "\n\n");
          } else {
            const vs = await C.getVersions();
            write("event: tick\ndata: " + JSON.stringify(Object.assign({ sent: Date.now() }, vs)) + "\n\n");
          }
        }
      } while (again);
    } catch (e) { write("event: warn\ndata: {}\n\n"); }
    busy = false;
  };

  const end = () => {
    if (closed) return;
    closed = true;
    timers.forEach(clearTimeout);
    timers.forEach(clearInterval);
    timers = [];
    if (listen) {
      const l = listen; listen = null;
      l.removeAllListeners();
      l.end().catch(() => {});
    }
    try { res.end(); } catch {}
  };

  req.on("close", end);
  if (res.on) res.on("close", end);

  await check();
  let mode = "poll";
  try {
    const cs = process.env.DATABASE_URL_UNPOOLED || process.env.POSTGRES_URL_NON_POOLING;
    if (cs) {
      listen = new Client({ connectionString: cs, connectionTimeoutMillis: 3000 });
      listen.on("error", () => { mode = "poll"; });
      await listen.connect();
      await listen.query("LISTEN barkot_live");
      listen.on("notification", msg => {
        if (role === "waiter" && msg && msg.payload && msg.payload.startsWith("{")) {
          try {
            const evt = JSON.parse(msg.payload);
            if (evt.event === "ticket_ready" && (evt.waiter_id == null || evt.waiter_id === sess.id)) {
              write("event: ready\ndata: " + JSON.stringify(evt) + "\n\n");
            }
          } catch {}
        }
        check();
      });
      mode = "listen";
    }
  } catch {
    if (listen) { listen.end().catch(() => {}); listen = null; }
  }
  write("event: mode\ndata: " + JSON.stringify({ mode }) + "\n\n");
  timers.push(setInterval(() => check(), FALLBACK_CHECK_MS));
  timers.push(setInterval(() => write(": beat\n\n"), BEAT_MS));
  timers.push(setTimeout(() => { write("event: bye\ndata: {}\n\n"); end(); }, MAX_MS));
  await check();
};
