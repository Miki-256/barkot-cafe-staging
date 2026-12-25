/* Barkot Cafe — Phase 1 Offline Mode (PWA + Service Worker + IndexedDB Queue + Idempotency) Test Suite.
   Runs against local Postgres only (never touches live DB).
   Spawns server.js on an ephemeral test port (default 3219), runs syntax/static/API/idempotency/Playwright tests,
   and cleans up all temporary rows and the spawned server process. */
"use strict";

const { spawn, execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { Client } = require("pg");

const APP_DIR = path.resolve(__dirname, "..");
const LOCAL_DB = process.env.LOCAL_DB || "postgres://postgres@127.0.0.1:5439/barkot_test";
const PORT = Number(process.env.TEST_PORT) || 3219;
const BASE = "http://127.0.0.1:" + PORT;

if (!/127\.0\.0\.1|localhost/.test(LOCAL_DB)) {
  console.error("REFUSING: LOCAL_DB must point to a local test database");
  process.exit(2);
}

process.env.DATABASE_URL = process.env.DATABASE_URL_UNPOOLED = process.env.POSTGRES_URL_NON_POOLING = LOCAL_DB;
process.env.SESSION_SECRET = process.env.SESSION_SECRET || "offline-pwa-test-secret-0123456789abcdef";

const core = require("../lib/core.js");

let pass = 0;
let fail = 0;
function ok(cond, msg, detail) {
  if (cond) {
    pass++;
    console.log("ok   " + msg);
  } else {
    fail++;
    console.log("FAIL " + msg + (detail !== undefined ? " -> " + JSON.stringify(detail) : ""));
  }
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url + "/healthz");
      if (r.ok) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Server did not become healthy within " + timeoutMs + "ms");
}

function checkSyntax(relPath) {
  const full = path.join(APP_DIR, relPath);
  try {
    execFileSync(process.execPath, ["--check", full], { stdio: "pipe" });
    ok(true, "syntax valid: " + relPath);
  } catch (err) {
    ok(false, "syntax valid: " + relPath, err.stderr ? err.stderr.toString() : err.message);
  }
}

async function main() {
  console.log("=== 1. Static & CSP Safety Checks ===");
  checkSyntax("public/sw.js");
  checkSyntax("public/shared/offline.js");
  checkSyntax("lib/idempotency.js");
  checkSyntax("server.js");
  checkSyntax("api/index.js");

  const offlineJsSrc = fs.readFileSync(path.join(APP_DIR, "public/shared/offline.js"), "utf8");
  const offlineJsCode = offlineJsSrc.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  ok(!/setAttribute\s*\(\s*["']on[a-z]+["']/i.test(offlineJsCode) && !/<[a-z][^>]*\bon(click|change|input|submit|load|error)\s*=/i.test(offlineJsCode), "offline.js has zero inline HTML event handler attributes");
  ok(!/\binnerHTML\b|\bouterHTML\b|\bdocument\.write\b|\beval\s*\(|new\s+Function\s*\(/.test(offlineJsSrc), "offline.js has zero unsafe HTML/eval sinks");
  ok(!/\.style\./.test(offlineJsSrc), "offline.js has zero inline .style. mutations (strict style-src 'self')");

  const swSrc = fs.readFileSync(path.join(APP_DIR, "public/sw.js"), "utf8");
  ok(!/\beval\s*\(|importScripts\s*\(/.test(swSrc), "sw.js has zero eval or remote importScripts");
  ok(swSrc.includes("barkot-api-v1"), "sw.js defines barkot-api-v1 cache");
  ok(swSrc.includes("hero-burger.mp4"), "sw.js skips hero-burger.mp4 video range requests");
  ok(swSrc.includes("/api/stream"), "sw.js bypasses /api/stream SSE");

  console.log("\n=== 2. Boot server.js & Verify Manifest / SW / Portals ===");
  const child = spawn(process.execPath, ["server.js"], {
    cwd: APP_DIR,
    env: Object.assign({}, process.env, {
      PORT: String(PORT),
      DATABASE_URL: LOCAL_DB,
      DATABASE_URL_UNPOOLED: LOCAL_DB,
      POSTGRES_URL_NON_POOLING: LOCAL_DB,
      SESSION_SECRET: process.env.SESSION_SECRET,
      SEED_STAGING_DUMP: "0"
    }),
    stdio: ["ignore", "pipe", "pipe"]
  });

  let serverLogs = "";
  child.stdout.on("data", (d) => { serverLogs += d.toString(); });
  child.stderr.on("data", (d) => { serverLogs += d.toString(); });

  const db = new Client({ connectionString: LOCAL_DB });
  await db.connect();

  const tmpWaiterName = "PWA_TEST_" + crypto.randomBytes(3).toString("hex");
  const tmpWaiterPin = String(1000 + Math.floor(Math.random() * 8999));
  const tmpTable = "PWAT" + crypto.randomBytes(2).toString("hex").toUpperCase();
  const createdOrderIds = [];
  const createdTxIds = [];
  let tmpWaiterId = null;

  try {
    await waitForServer(BASE);
    ok(true, "server.js started cleanly on port " + PORT);

    // Verify manifest.webmanifest
    const mRes = await fetch(BASE + "/manifest.webmanifest");
    const mCt = mRes.headers.get("content-type") || "";
    ok(mRes.status === 200, "GET /manifest.webmanifest -> 200", mRes.status);
    ok(mCt.includes("application/manifest+json"), "manifest Content-Type is application/manifest+json", mCt);
    const manifest = await mRes.json();
    ok(manifest.name === "Barkot Cafe POS & Menu", "manifest name matches");
    ok(manifest.short_name === "Barkot Cafe", "manifest short_name matches");
    ok(manifest.start_url === "/", "manifest start_url is /");
    ok(manifest.display === "standalone", "manifest display is standalone");
    ok(manifest.background_color === "#17120F", "manifest background_color matches");
    ok(manifest.theme_color === "#C85A17", "manifest theme_color matches");

    const shortcutUrls = (manifest.shortcuts || []).map((s) => s.url);
    for (const u of ["/waiter/", "/cashier/", "/kitchen/", "/bar/", "/admin/"]) {
      ok(shortcutUrls.includes(u), "manifest includes shortcut " + u, shortcutUrls);
    }

    const iconUrls = new Set();
    for (const ic of manifest.icons || []) iconUrls.add(ic.src);
    for (const sc of manifest.shortcuts || []) {
      for (const ic of sc.icons || []) iconUrls.add(ic.src);
    }
    for (const iconUrl of iconUrls) {
      const ir = await fetch(BASE + iconUrl);
      ok(ir.status === 200, "manifest icon returns 200: " + iconUrl, ir.status);
    }

    // Verify /sw.js headers
    const swRes = await fetch(BASE + "/sw.js");
    ok(swRes.status === 200, "GET /sw.js -> 200", swRes.status);
    ok(swRes.headers.get("service-worker-allowed") === "/", "sw.js Service-Worker-Allowed: /", swRes.headers.get("service-worker-allowed"));
    ok((swRes.headers.get("cache-control") || "").includes("no-cache"), "sw.js Cache-Control: no-cache", swRes.headers.get("cache-control"));
    ok((swRes.headers.get("content-security-policy") || "").includes("worker-src 'self'"), "CSP includes worker-src 'self'", swRes.headers.get("content-security-policy"));

    // Verify all 6 portal HTML pages wire manifest, offline.css, offline.js
    const portals = ["/", "/waiter/", "/cashier/", "/kitchen/", "/bar/", "/admin/"];
    for (const p of portals) {
      const r = await fetch(BASE + p);
      const html = await r.text();
      const csp = r.headers.get("content-security-policy") || "";
      ok(r.status === 200, "portal " + p + " -> 200", r.status);
      ok(html.includes('href="/manifest.webmanifest"'), "portal " + p + " links manifest.webmanifest");
      ok(html.includes('href="/shared/offline.css"'), "portal " + p + " links /shared/offline.css");
      ok(html.includes('src="/shared/offline.js"'), "portal " + p + " loads /shared/offline.js");
      ok(csp.includes("worker-src 'self'"), "portal " + p + " CSP includes worker-src 'self'");
    }

    // Verify /images/hero-burger.mp4 Range 206 still works
    const vidRes = await fetch(BASE + "/images/hero-burger.mp4", { headers: { Range: "bytes=0-1023" } });
    ok(vidRes.status === 206, "hero-burger.mp4 Range request returns 206", vidRes.status);

    console.log("\n=== 3. Backend X-Client-Tx-Id Idempotency Guard ===");
    const tblCheck = await db.query("SELECT to_regclass('public.idempotency_keys') AS t");
    ok(!!tblCheck.rows[0].t, "idempotency_keys table exists in Postgres");

    const wIns = await db.query(
      "INSERT INTO waiters (name, active, pin_hash, zone, can_take_payment) VALUES ($1, true, $2, 'Test', false) RETURNING id",
      [tmpWaiterName, core.hashPin(tmpWaiterPin)]
    );
    tmpWaiterId = wIns.rows[0].id;
    await db.query("INSERT INTO tables (label, sort, active) VALUES ($1, 999, true)", [tmpTable]);

    const loginRes = await fetch(BASE + "/api/waiter/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE },
      body: JSON.stringify({ name: tmpWaiterName, pin: tmpWaiterPin })
    });
    ok(loginRes.status === 200, "temp waiter login -> 200", loginRes.status);
    const cookie = (loginRes.headers.get("set-cookie") || "").split(";")[0];

    const meRes = await fetch(BASE + "/api/waiter/me", { headers: { Cookie: cookie } });
    const meData = await meRes.json();
    const csrf = meData.csrf;
    ok(!!csrf, "retrieved waiter CSRF token");

    const txId = crypto.randomUUID();
    createdTxIds.push(txId);
    const r1 = await fetch(BASE + "/api/waiter/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: BASE,
        Cookie: cookie,
        "X-CSRF-Token": csrf,
        "X-Client-Tx-Id": txId
      },
      body: JSON.stringify({ table: tmpTable, guest_count: 2 })
    });
    const d1 = await r1.json();
    ok(r1.status === 201 && d1.id > 0, "first mutation with X-Client-Tx-Id creates order", { status: r1.status, body: d1 });
    if (d1.id) createdOrderIds.push(d1.id);

    // Exact replay
    const r2 = await fetch(BASE + "/api/waiter/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: BASE,
        Cookie: cookie,
        "X-CSRF-Token": csrf,
        "X-Client-Tx-Id": txId
      },
      body: JSON.stringify({ table: tmpTable, guest_count: 2 })
    });
    const d2 = await r2.json();
    ok(r2.status === 201 && d2.id === d1.id, "replay with same X-Client-Tx-Id returns exact cached response & id", { status: r2.status, body: d2 });
    ok(r2.headers.get("x-idempotency-replay") === "true", "replay sets X-Idempotency-Replay: true", r2.headers.get("x-idempotency-replay"));

    // Verify single DB row
    const cntRes = await db.query("SELECT count(*)::int AS n FROM orders WHERE table_label = $1", [tmpTable]);
    ok(cntRes.rows[0].n === 1, "idempotency prevented duplicate order row in Postgres", cntRes.rows[0].n);

    // Verify key reuse across different endpoint returns 409 conflict
    const r3 = await fetch(BASE + "/api/waiter/orders/" + d1.id + "/note", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: BASE,
        Cookie: cookie,
        "X-CSRF-Token": csrf,
        "X-Client-Tx-Id": txId
      },
      body: JSON.stringify({})
    });
    ok(r3.status === 409, "reusing same X-Client-Tx-Id on different path returns 409 Conflict", r3.status);

    console.log("\n=== 4. Playwright PWA, Service Worker, Offline Queue & Auto-Sync ===");
    const pwTable = "PWAB" + crypto.randomBytes(2).toString("hex").toUpperCase();
    await db.query("INSERT INTO tables (label, sort, active) VALUES ($1, 1000, true)", [pwTable]);

    const pyScript = `
import json, os, sys
from playwright.sync_api import sync_playwright

BASE = os.environ["PW_BASE"]
WAITER_NAME = os.environ["PW_WAITER_NAME"]
WAITER_PIN = os.environ["PW_WAITER_PIN"]
PW_TABLE = os.environ["PW_TABLE"]

results = []
errors = []
csp_violations = []
offline_conflict_test = {"active": False}

def check(cond, msg, detail=None):
    results.append({"ok": bool(cond), "msg": msg, "detail": detail})

def attach(page, label):
    def on_console(m):
        txt = m.text or ""
        if "content security policy" in txt.lower() or "csp" in txt.lower():
            csp_violations.append(f"{label}: {txt}")
        elif m.type == "error":
            # Ignore expected offline network failures & intentional 404 conflict-replay test
            if ("ERR_INTERNET_DISCONNECTED" in txt
                or "Failed to fetch" in txt
                or "Failed to load resource: net::ERR_" in txt
                or "status of 504 (Offline)" in txt
                or "status of 503 (Offline)" in txt
                or (offline_conflict_test["active"] and "status of 404 (Not Found)" in txt)):
                return
            errors.append(f"{label}: {txt}")
    page.on("console", on_console)
    page.on("pageerror", lambda e: errors.append(f"{label} pageerror: {e}"))

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/usr/bin/google-chrome")
    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    attach(page, "pwa")

    # 1. Load / online and wait for SW to activate and cache
    page.goto(BASE + "/", wait_until="networkidle")
    page.wait_for_timeout(600)
    sw_info = page.evaluate("""async () => {
        if (!('serviceWorker' in navigator)) return { supported: false };
        const reg = await navigator.serviceWorker.ready;
        const keys = await caches.keys();
        const apiCache = await caches.open('barkot-api-v1');
        const menuHit = await apiCache.match(location.origin + '/api/menu');
        return {
            supported: true,
            active: !!reg.active,
            scope: reg.scope,
            scriptURL: reg.active ? reg.active.scriptURL : '',
            caches: keys,
            menuCached: !!menuHit,
            pillHidden: document.getElementById('bk-offline-pill').classList.contains('is-hidden')
        };
    }""")
    check(sw_info.get("supported") and sw_info.get("active"), "SW registers and activates cleanly", sw_info)
    check(sw_info.get("scope") == BASE + "/", "SW scope is root /", sw_info.get("scope"))
    check("barkot-shell-v1" in sw_info.get("caches", []), "barkot-shell-v1 cache populated", sw_info.get("caches"))
    check("barkot-assets-v1" in sw_info.get("caches", []), "barkot-assets-v1 cache populated", sw_info.get("caches"))
    check(sw_info.get("menuCached") is True, "/api/menu cached in barkot-api-v1", sw_info)
    check(sw_info.get("pillHidden") is True, "status pill is hidden when online & queue empty")

    # Log in as temp waiter via API inside browser context so cookies + CSRF work
    csrf = page.evaluate("""async ([name, pin]) => {
        const r = await fetch('/api/waiter/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, pin })
        });
        if (!r.ok) throw new Error('login failed ' + r.status);
        const me = await fetch('/api/waiter/me').then(x => x.json());
        return me.csrf;
    }""", [WAITER_NAME, WAITER_PIN])
    check(bool(csrf), "browser context authenticated as temp waiter")

    # 2. Go offline and reload /
    ctx.set_offline(True)
    page.goto(BASE + "/", wait_until="domcontentloaded")
    page.wait_for_timeout(700)
    offline_menu = page.evaluate("""() => ({
        title: document.title,
        hasOfflineApi: !!window.BarkotOffline,
        pillVisible: !document.getElementById('bk-offline-pill').classList.contains('is-hidden'),
        pillText: document.getElementById('bk-offline-pill-text').textContent
    })""")
    check("BARKOT CAFE" in offline_menu.get("title", ""), "offline reload of / renders Barkot Cafe page", offline_menu)
    for portal in ["/waiter/", "/cashier/", "/kitchen/", "/bar/", "/admin/"]:
        page.goto(BASE + portal, wait_until="domcontentloaded")
        ptitle = page.title()
        check("BARKOT CAFE" in ptitle, f"offline load of {portal} renders shell", ptitle)
    page.goto(BASE + "/", wait_until="domcontentloaded")
    page.wait_for_timeout(400)
    check(offline_menu.get("hasOfflineApi") is True, "window.BarkotOffline available offline")

    # Verify cached /api/menu works offline via SW
    menu_res = page.evaluate("""async () => {
        const r = await fetch('/api/menu', { cache: 'no-store' });
        const d = await r.json();
        return { status: r.status, offlineHdr: r.headers.get('X-Barkot-Offline-Cache'), items: (d.items || []).length };
    }""")
    check(menu_res.get("status") == 200 and menu_res.get("items", 0) > 0 and menu_res.get("offlineHdr") == "1", "offline /api/menu served from SW barkot-api-v1 cache", menu_res)

    # 3. Queue a valid waiter order mutation + a guaranteed-404 mutation while offline
    queued = page.evaluate("""async ([csrf, tbl]) => {
        const r1 = await fetch('/api/waiter/orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
            body: JSON.stringify({ table: tbl, guest_count: 3 })
        });
        const j1 = await r1.json();
        const q = await window.BarkotOffline.getQueue();
        return {
            status: r1.status,
            body: j1,
            queueLen: q.length,
            txId: j1.client_tx_id,
            queuedId: q[0] ? q[0].id : null,
            pillText: document.getElementById('bk-offline-pill-text').textContent
        };
    }""", [csrf, PW_TABLE])
    check(queued.get("status") == 202 and queued.get("body", {}).get("queued_offline") is True, "offline mutation returns synthetic 202 queued_offline", queued)
    check(queued.get("queueLen") == 1 and queued.get("queuedId") == queued.get("txId"), "mutation stored in IndexedDB outbox", queued)
    check("1 queued" in queued.get("pillText", ""), "pill shows '1 queued' while offline", queued.get("pillText"))

    # Open drawer and verify UI lists the queued item
    page.click("#bk-offline-pill")
    page.wait_for_timeout(150)
    drawer_text = page.locator("#bk-offline-drawer").inner_text()
    check("Offline Sync Queue" in drawer_text and "Update order" in drawer_text, "queue drawer displays queued item", drawer_text)
    page.click(".bk-offline-close")

    # 4. Also queue a bad mutation (400/404) so we can verify conflict handling + Clear Failed button
    bad_queued = page.evaluate("""async ([csrf]) => {
        const r = await fetch('/api/waiter/orders/99999999/cancel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
            body: JSON.stringify({ reason: 'test' })
        });
        return { status: r.status, count: await window.BarkotOffline.getCount() };
    }""", [csrf])
    check(bad_queued.get("status") == 202 and bad_queued.get("count") == 2, "second offline mutation queued (count=2)", bad_queued)

    offline_conflict_test["active"] = True
    # 5. Go back online -> wait for auto-sync
    ctx.set_offline(False)
    # Trigger online event explicitly in case headless Chromium delays it, then wait
    page.evaluate("() => window.dispatchEvent(new Event('online'))")
    page.wait_for_timeout(2000)

    after_sync = page.evaluate("""async () => {
        const q = await window.BarkotOffline.getQueue();
        return {
            remaining: q.map(x => ({ url: x.url, status: x.status, err: x.lastError })),
            pillText: document.getElementById('bk-offline-pill-text').textContent,
            pillClass: document.getElementById('bk-offline-pill').className
        };
    }""")
    check(len(after_sync["remaining"]) == 1 and after_sync["remaining"][0]["status"] == "failed",
          "valid item synced & removed; permanent 4xx marked failed", after_sync)
    check("failed" in after_sync.get("pillText", "").lower(), "pill shows failed conflict count", after_sync)

    # Open drawer and click Clear Failed
    page.click("#bk-offline-pill")
    page.wait_for_timeout(150)
    page.click("#bk-offline-clear-btn")
    page.wait_for_timeout(250)
    final_q = page.evaluate("""async () => ({
        count: await window.BarkotOffline.getCount(),
        pillHidden: document.getElementById('bk-offline-pill').classList.contains('is-hidden')
    })""")
    check(final_q["count"] == 0 and final_q["pillHidden"] is True, "Clear Failed empties drawer and hides pill", final_q)

    check(len(csp_violations) == 0, "zero CSP violations during full online/offline/sync flow", csp_violations)
    check(len(errors) == 0, "zero console/page errors during full online/offline/sync flow", errors)

    browser.close()

print(json.dumps({"results": results, "tx_id": queued.get("txId")}))
`;

    const pwOut = execFileSync("python3", ["-c", pyScript], {
      env: Object.assign({}, process.env, {
        PW_BASE: BASE,
        PW_WAITER_NAME: tmpWaiterName,
        PW_WAITER_PIN: tmpWaiterPin,
        PW_TABLE: pwTable
      }),
      encoding: "utf8",
      timeout: 60000
    });
    const pwData = JSON.parse(pwOut.trim().split("\n").pop());
    for (const item of pwData.results) {
      ok(item.ok, "[playwright] " + item.msg, item.detail);
    }
    if (pwData.tx_id) createdTxIds.push(pwData.tx_id);

    // Verify synced offline order actually persisted in Postgres ONCE
    const pwOrders = await db.query("SELECT id FROM orders WHERE table_label = $1", [pwTable]);
    ok(pwOrders.rowCount === 1, "synced offline order persisted exactly once in Postgres", pwOrders.rowCount);
    for (const row of pwOrders.rows) createdOrderIds.push(row.id);

    // Clean up PW table after removing orders
    await db.query("DELETE FROM orders WHERE table_label IN ($1, $2)", [tmpTable, pwTable]);
    await db.query("DELETE FROM tables WHERE label IN ($1, $2)", [tmpTable, pwTable]);
  } finally {
    try {
      if (createdOrderIds.length) {
        await db.query("DELETE FROM operation_audit_logs WHERE order_id = ANY($1::int[])", [createdOrderIds]).catch(() => {});
        await db.query("DELETE FROM audit_logs WHERE order_id = ANY($1::int[])", [createdOrderIds]).catch(() => {});
        await db.query("DELETE FROM orders WHERE id = ANY($1::int[])", [createdOrderIds]).catch(() => {});
      }
      await db.query("DELETE FROM tables WHERE label LIKE 'PWAT%' OR label LIKE 'PWAB%'").catch(() => {});
      if (createdTxIds.length) {
        await db.query("DELETE FROM idempotency_keys WHERE key = ANY($1::text[])", [createdTxIds]).catch(() => {});
      }
      if (tmpWaiterId) {
        await db.query("DELETE FROM waiters WHERE id = $1", [tmpWaiterId]).catch(() => {});
      }
    } catch (_) {}
    await db.end().catch(() => {});
    child.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 300));
    if (child.exitCode === null) child.kill("SIGKILL");
  }

  console.log("\n=== SUMMARY: " + pass + " passed, " + fail + " failed ===");
  if (fail > 0) {
    console.log("Server logs tail:\n" + serverLogs.slice(-1500));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
