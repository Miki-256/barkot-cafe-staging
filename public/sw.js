/* BARKOT CAFE — Phase 1 Offline Service Worker (strict CSP compatible, script-src 'self', worker-src 'self').
   Strategies:
   - Static assets (/images/dishes/*, /images/ai/*, /fonts/*, /vendor/*, /brand/*, /images/hero*.jpg): Cache-First with background refresh.
   - Video files (/images/hero-burger.mp4, *.mp4, *.webm) & Range requests: bypassed completely so HTTP 206 streaming stays intact.
   - App shells (HTML, CSS, JS, manifest): Network-First with instant cache fallback so deploys show up immediately and offline loads cleanly.
   - Read-only GET APIs (/api/menu, /api/waiter/names, /api/cashier/names, /api/cashier/state, /api/waiter/state, /api/admin/ops/sop): Network-First into barkot-api-v1.
   - SSE stream (/api/stream), auth (/login, /logout), /healthz, /api/version, and ALL mutations: never cached. */
"use strict";

const SHELL_CACHE = "barkot-shell-v1";
const ASSET_CACHE = "barkot-assets-v1";
const API_CACHE = "barkot-api-v1";
const ACTIVE_CACHES = new Set([SHELL_CACHE, ASSET_CACHE, API_CACHE]);

const PRECACHE_SHELL = [
  "/",
  "/waiter/",
  "/cashier/",
  "/kitchen/",
  "/bar/",
  "/admin/",
  "/manifest.webmanifest",
  "/favicon.ico",
  "/theme.js",
  "/common.js",
  "/app.css",
  "/tools.css",
  "/menu.css",
  "/menu.js",
  "/shared/offline.css",
  "/shared/offline.js",
  "/waiter/waiter.css",
  "/waiter/waiter.js",
  "/cashier/cashier.js",
  "/kitchen/kitchen.css",
  "/kitchen/kitchen.js",
  "/admin/admin.js",
  "/admin/operations.js",
  "/admin/inventory.js",
  "/admin/printmenu.js",
  "/admin/printmenu.css",
  "/admin/qrdesign.js",
  "/admin/qrcards.js",
  "/admin/qrcards.css",
  "/admin/bifold/bifold.css",
  "/admin/bifold/bifold.js"
];

const PRECACHE_ASSETS = [
  "/brand/logo-192.png",
  "/brand/logo-512.png",
  "/brand/icon-180.png",
  "/brand/icon-32.png",
  "/vendor/motion.js",
  "/fonts/cormorant-normal.woff2",
  "/fonts/cormorant-italic.woff2",
  "/fonts/jost-normal.woff2",
  "/fonts/et-serif.woff2",
  "/fonts/et-sans.woff2",
  "/fonts/et-sans-bold.woff2"
];

const PRECACHE_API = [
  "/api/menu",
  "/api/waiter/names",
  "/api/cashier/names"
];

const CACHEABLE_API_PATHS = new Set([
  "/api/menu",
  "/api/waiter/names",
  "/api/cashier/names",
  "/api/cashier/state",
  "/api/waiter/state",
  "/api/admin/ops/sop"
]);

const STATIC_ASSET_PREFIXES = [
  "/images/dishes/",
  "/images/ai/",
  "/fonts/",
  "/vendor/",
  "/brand/",
  "/uploads/"
];

const NEVER_CACHE_PATHS = new Set([
  "/api/stream",
  "/api/version",
  "/healthz"
]);

function isVideoOrRange(req, url) {
  if (req.headers.has("range")) return true;
  if (/\.(mp4|webm|m4v|mov)$/i.test(url.pathname)) return true;
  if (url.pathname === "/images/hero-burger.mp4" || url.pathname === "/images/hero-cinema.mp4") return true;
  return false;
}

function isStaticAsset(pathname) {
  for (let i = 0; i < STATIC_ASSET_PREFIXES.length; i++) {
    if (pathname.startsWith(STATIC_ASSET_PREFIXES[i])) return true;
  }
  if (/^\/images\/.+\.(jpg|jpeg|png|webp|svg|ico)$/i.test(pathname)) return true;
  return false;
}

function isCacheableApi(pathname) {
  return CACHEABLE_API_PATHS.has(pathname);
}

function isAuthOrBypass(pathname) {
  if (NEVER_CACHE_PATHS.has(pathname)) return true;
  if (pathname.includes("/login") || pathname.includes("/logout")) return true;
  return false;
}

async function precacheGroup(cacheName, urls) {
  const cache = await caches.open(cacheName);
  await Promise.allSettled(
    urls.map(async (u) => {
      try {
        const res = await fetch(u, { cache: "no-cache", credentials: "same-origin" });
        if (res && res.ok && !res.redirected) {
          await cache.put(u, res);
        }
      } catch (_) {
        /* Skip transient precache failure so SW still installs cleanly */
      }
    })
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    Promise.all([
      precacheGroup(SHELL_CACHE, PRECACHE_SHELL),
      precacheGroup(ASSET_CACHE, PRECACHE_ASSETS),
      precacheGroup(API_CACHE, PRECACHE_API)
    ]).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k.startsWith("barkot-") && !ACTIVE_CACHES.has(k))
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data !== "object") return;
  if (data.type === "SKIP_WAITING") {
    self.skipWaiting();
  } else if (data.type === "WARM_API" && Array.isArray(data.urls)) {
    event.waitUntil(precacheGroup(API_CACHE, data.urls.filter((u) => typeof u === "string" && isCacheableApi(u))));
  }
});

async function cacheFirstWithRefresh(req, event) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(req);
  const networkPromise = fetch(req)
    .then((res) => {
      if (res && res.ok && res.status === 200 && res.type === "basic") {
        const clone = res.clone();
        event.waitUntil(cache.put(req, clone).catch(() => {}));
      }
      return res;
    })
    .catch(() => null);

  if (cached) {
    event.waitUntil(networkPromise);
    return cached;
  }
  const fresh = await networkPromise;
  if (fresh) return fresh;
  return new Response("", { status: 504, statusText: "Offline" });
}

async function networkFirstApi(req) {
  const cache = await caches.open(API_CACHE);
  try {
    const res = await fetch(req);
    if (res && res.ok && res.status === 200) {
      await cache.put(req, res.clone()).catch(() => {});
    }
    return res;
  } catch (_) {
    const cached = (await cache.match(req)) || (await cache.match(new URL(req.url).pathname));
    if (cached) {
      const headers = new Headers(cached.headers);
      headers.set("X-Barkot-Offline-Cache", "1");
      return new Response(cached.body, { status: cached.status, statusText: cached.statusText, headers });
    }
    return new Response(
      JSON.stringify({ error: "You are offline and no cached snapshot is available yet.", offline: true }),
      { status: 503, statusText: "Offline", headers: { "Content-Type": "application/json; charset=utf-8" } }
    );
  }
}

async function networkFirstShell(req, url) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const res = await fetch(req);
    if (res && res.ok && res.status === 200 && res.type === "basic") {
      await cache.put(req, res.clone()).catch(() => {});
      if (req.mode === "navigate") {
        await cache.put(url.pathname, res.clone()).catch(() => {});
      }
    }
    return res;
  } catch (_) {
    const isNav = req.mode === "navigate";
    let cached = await cache.match(req, { ignoreSearch: isNav });
    if (!cached && isNav) {
      const withSlash = url.pathname.endsWith("/") ? url.pathname : url.pathname + "/";
      cached =
        (await cache.match(url.pathname, { ignoreSearch: true })) ||
        (await cache.match(withSlash, { ignoreSearch: true })) ||
        (await cache.match("/"));
    }
    if (cached) return cached;
    return new Response("Offline — please reconnect to load this page.", {
      status: 503,
      statusText: "Offline",
      headers: { "Content-Type": "text/plain; charset=utf-8" }
    });
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch (_) {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (isVideoOrRange(req, url)) return;
  if (isAuthOrBypass(url.pathname)) return;

  if (url.pathname.startsWith("/api/")) {
    if (isCacheableApi(url.pathname)) {
      event.respondWith(networkFirstApi(req));
    }
    return;
  }

  if (isStaticAsset(url.pathname)) {
    event.respondWith(cacheFirstWithRefresh(req, event));
    return;
  }

  event.respondWith(networkFirstShell(req, url));
});
