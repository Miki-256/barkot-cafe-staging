/* BARKOT CAFE — Phase 1 Offline Mode (PWA Registration + IndexedDB Outbox + Fetch Wrapper + Live Status Pill).
   Strict CSP safe: zero inline scripts, zero onclick attributes, zero inline style mutations. */
(function () {
  "use strict";
  if (window.__barkotOfflineLoaded) return;
  window.__barkotOfflineLoaded = true;

  const DB_NAME = "barkot_offline_v1";
  const DB_VERSION = 1;
  const STORE_NAME = "outbox";
  const SYNC_INTERVAL_MS = 15000;
  const MUTATION_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);
  const origFetch = window.fetch ? window.fetch.bind(window) : null;

  let dbPromise = null;
  let memoryOutbox = [];
  let useMemoryFallback = false;
  let syncing = false;
  let drawerOpen = false;
  let toastTimer = null;
  let lastQueueSnapshot = [];
  let ui = null;

  function makeUuid() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    if (window.crypto && typeof window.crypto.getRandomValues === "function") {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
  }

  function openDb() {
    if (useMemoryFallback) return Promise.resolve(null);
    if (!("indexedDB" in window)) {
      useMemoryFallback = true;
      return Promise.resolve(null);
    }
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      try {
        const req = window.indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
            store.createIndex("createdAt", "createdAt", { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          useMemoryFallback = true;
          resolve(null);
        };
        req.onblocked = () => resolve(null);
      } catch (_) {
        useMemoryFallback = true;
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function dbGetAll() {
    const db = await openDb();
    if (!db) return memoryOutbox.slice().sort(sortFifo);
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve((req.result || []).slice().sort(sortFifo));
        req.onerror = () => resolve([]);
      } catch (_) {
        resolve([]);
      }
    });
  }

  async function dbPut(entry) {
    const db = await openDb();
    if (!db) {
      const idx = memoryOutbox.findIndex((x) => x.id === entry.id);
      if (idx >= 0) memoryOutbox[idx] = entry;
      else memoryOutbox.push(entry);
      return entry;
    }
    return new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(entry);
        tx.oncomplete = () => resolve(entry);
        tx.onerror = () => reject(tx.error || new Error("IndexedDB write failed"));
      } catch (err) {
        reject(err);
      }
    });
  }

  async function dbDelete(id) {
    const db = await openDb();
    if (!db) {
      memoryOutbox = memoryOutbox.filter((x) => x.id !== id);
      return;
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (_) {
        resolve();
      }
    });
  }

  function sortFifo(a, b) {
    const diff = (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0);
    if (diff !== 0) return diff;
    return String(a.id || "").localeCompare(String(b.id || ""));
  }

  function isExcludedPath(pathname) {
    if (!pathname.startsWith("/api/")) return true;
    if (pathname === "/api/stream" || pathname === "/api/version") return true;
    if (pathname.endsWith("/login") || pathname.endsWith("/logout")) return true;
    if (pathname.includes("/login/") || pathname.includes("/logout/")) return true;
    return false;
  }

  function inferLabel(method, pathname) {
    const p = pathname.toLowerCase();
    if (p.includes("/pay")) return "Record payment";
    if (p.includes("/cancel")) return "Cancel order";
    if (p.includes("/void")) return "Void item";
    if (p.includes("/refund")) return "Refund order";
    if (p.includes("/split")) return "Split bill";
    if (p.includes("/transfer") || p.includes("/move")) return "Transfer table";
    if (p.includes("/request-bill")) return "Request bill";
    if (p.includes("/shifts/open")) return "Open shift";
    if (p.includes("/shifts/close")) return "Close shift";
    if (p.includes("/shifts/") && p.includes("cash")) return "Shift cash log";
    if (p.includes("/send")) return "Send to kitchen/bar";
    if (p.includes("/ready") || p.includes("/served") || p.includes("/ack")) return "Ticket status update";
    if (p.includes("/orders") && method === "POST") return "Update order";
    if (p.includes("/kitchen") || p.includes("/bar")) return "Kitchen/bar update";
    if (p.includes("/tables")) return "Table update";
    if (p.includes("/inventory") || p.includes("/stock")) return "Inventory update";
    if (p.includes("/items")) return "Menu item update";
    return method + " " + pathname.replace(/^\/api\//, "");
  }

  function headersToObject(raw) {
    const out = {};
    if (!raw) return out;
    const h = new Headers(raw);
    h.forEach((value, key) => {
      const k = key.toLowerCase();
      if (k === "content-length" || k === "host" || k === "cookie") return;
      out[key] = value;
    });
    return out;
  }

  function getHeader(obj, targetLower) {
    const keys = Object.keys(obj);
    for (let i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === targetLower) return obj[keys[i]];
    }
    return "";
  }

  function isQueueableBody(body) {
    if (body == null) return true;
    if (typeof body === "string") return true;
    if (body instanceof URLSearchParams) return true;
    return false;
  }

  function serializeBody(body) {
    if (body == null) return null;
    if (typeof body === "string") return body;
    if (body instanceof URLSearchParams) return body.toString();
    return null;
  }

  function syntheticQueuedResponse(txId) {
    return new Response(
      JSON.stringify({
        ok: true,
        queued_offline: true,
        client_tx_id: txId,
        message: "Saved offline — will sync automatically when connection returns."
      }),
      {
        status: 202,
        statusText: "Accepted",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "X-Barkot-Queued": "1"
        }
      }
    );
  }

  function isNetworkFailure(err) {
    if (!err) return false;
    if (err.name === "AbortError") return false;
    if (err instanceof TypeError) return true;
    if (navigator.onLine === false) return true;
    return false;
  }

  async function enqueueAction(entry) {
    const item = {
      id: entry.id || makeUuid(),
      url: entry.url,
      method: String(entry.method || "POST").toUpperCase(),
      headers: Object.assign({}, entry.headers || {}),
      body: entry.body == null ? null : String(entry.body),
      createdAt: entry.createdAt || Date.now(),
      label: entry.label || inferLabel(String(entry.method || "POST").toUpperCase(), entry.url.split("?")[0]),
      status: "queued",
      attempts: 0,
      lastError: ""
    };
    if (!getHeader(item.headers, "x-client-tx-id")) {
      item.headers["X-Client-Tx-Id"] = item.id;
    }
    await dbPut(item);
    await refreshUI();
    showToast("Saved offline — will sync automatically", "warn");
    window.dispatchEvent(new CustomEvent("barkot:offline-queued", { detail: { id: item.id, url: item.url, label: item.label } }));
    return item;
  }

  function formatTime(ts) {
    try {
      return new Date(ts).toLocaleTimeString("en-GB", {
        timeZone: "Africa/Addis_Ababa",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false
      }) + " EAT";
    } catch (_) {
      return "";
    }
  }

  function showToast(msg, kind) {
    if (!ui || !ui.toast) return;
    ui.toast.textContent = msg;
    ui.toast.className = "bk-offline-toast" + (kind === "ok" ? " is-ok" : kind === "warn" ? " is-warn" : "");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (ui && ui.toast) ui.toast.className = "bk-offline-toast is-hidden";
    }, 3200);
  }

  function setDrawerOpen(open) {
    drawerOpen = Boolean(open);
    if (!ui) return;
    ui.drawer.classList.toggle("is-hidden", !drawerOpen);
    ui.backdrop.classList.toggle("is-hidden", !drawerOpen);
    ui.pill.setAttribute("aria-expanded", String(drawerOpen));
    if (drawerOpen) renderDrawerList(lastQueueSnapshot);
  }

  function renderDrawerList(items) {
    if (!ui || !ui.list) return;
    while (ui.list.firstChild) ui.list.removeChild(ui.list.firstChild);

    const online = navigator.onLine !== false;
    ui.stateBadge.textContent = online ? "Online" : "Offline";
    ui.stateBadge.classList.toggle("is-online", online);
    ui.note.textContent = online
      ? (items.length ? "Connected — queued actions replay in order with duplicate protection." : "All offline changes are synced.")
      : "Offline mode active. Changes are saved on this device and sync automatically when internet returns.";

    const failedCount = items.filter((i) => i.status === "failed").length;
    const queuedCount = items.filter((i) => i.status === "queued" || i.status === "syncing").length;
    ui.syncBtn.disabled = syncing || !online || queuedCount === 0;
    ui.syncBtn.textContent = syncing ? "Syncing..." : "Sync Now";
    ui.clearFailedBtn.disabled = failedCount === 0;

    if (!items.length) {
      const empty = document.createElement("li");
      empty.className = "bk-offline-empty";
      empty.textContent = "No queued offline actions.";
      ui.list.appendChild(empty);
      return;
    }

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const li = document.createElement("li");
      li.className = "bk-offline-item" + (it.status === "failed" ? " is-failed" : "");

      const top = document.createElement("div");
      top.className = "bk-offline-item-top";

      const label = document.createElement("span");
      label.className = "bk-offline-item-label";
      label.textContent = it.label || it.url;

      const badge = document.createElement("span");
      badge.className = "bk-offline-badge" + (it.status === "failed" ? " is-failed" : it.status === "syncing" ? " is-syncing" : "");
      badge.textContent = it.status === "failed" ? "Failed" : it.status === "syncing" ? "Syncing" : "Queued";

      top.appendChild(label);
      top.appendChild(badge);
      li.appendChild(top);

      const meta = document.createElement("div");
      meta.className = "bk-offline-item-meta";
      meta.textContent = it.method + " " + it.url + " · " + formatTime(it.createdAt);
      li.appendChild(meta);

      if (it.lastError) {
        const err = document.createElement("div");
        err.className = "bk-offline-item-err";
        err.textContent = it.lastError;
        li.appendChild(err);
      }

      ui.list.appendChild(li);
    }
  }

  async function refreshUI() {
    const items = await dbGetAll();
    lastQueueSnapshot = items;
    if (!ui) return items;

    const online = navigator.onLine !== false;
    const queuedCount = items.filter((i) => i.status === "queued" || i.status === "syncing").length;
    const failedCount = items.filter((i) => i.status === "failed").length;
    const total = items.length;

    let cls = "bk-offline-pill";
    let text = "";
    if (online && total === 0 && !syncing) {
      cls += " is-hidden";
    } else if (syncing) {
      cls += " is-syncing";
      text = "Syncing " + Math.max(queuedCount, 1) + "…";
    } else if (!online) {
      cls += " is-offline";
      text = queuedCount > 0 ? "Offline · " + queuedCount + " queued" : "Offline";
    } else if (failedCount > 0 && queuedCount === 0) {
      cls += " is-error";
      text = failedCount + " sync failed";
    } else if (queuedCount > 0) {
      cls += " is-pending";
      text = queuedCount + " queued";
    } else {
      cls += " is-hidden";
    }

    ui.pill.className = cls;
    ui.pillText.textContent = text;
    if (drawerOpen) renderDrawerList(items);
    return items;
  }

  async function syncNow() {
    if (syncing || !origFetch || navigator.onLine === false) {
      await refreshUI();
      return { synced: 0, failed: 0, remaining: lastQueueSnapshot.length };
    }
    const items = await dbGetAll();
    const pending = items.filter((x) => x.status === "queued");
    if (!pending.length) {
      await refreshUI();
      return { synced: 0, failed: 0, remaining: items.length };
    }

    syncing = true;
    await refreshUI();
    let syncedCount = 0;
    let failedCount = 0;

    try {
      for (let i = 0; i < pending.length; i++) {
        const item = pending[i];
        if (navigator.onLine === false) break;

        item.status = "syncing";
        await dbPut(item);
        await refreshUI();

        const replayHeaders = Object.assign({}, item.headers || {});
        if (!getHeader(replayHeaders, "x-client-tx-id")) {
          replayHeaders["X-Client-Tx-Id"] = item.id;
        }
        const init = {
          method: item.method,
          headers: replayHeaders,
          credentials: "same-origin",
          cache: "no-store"
        };
        if (item.body != null && item.method !== "GET" && item.method !== "HEAD") {
          init.body = item.body;
        }

        try {
          const res = await origFetch(item.url, init);
          if (res.ok) {
            await dbDelete(item.id);
            syncedCount++;
            continue;
          }
          let errMsg = "HTTP " + res.status;
          try {
            const data = await res.clone().json();
            if (data && data.error) errMsg = "HTTP " + res.status + ": " + data.error;
          } catch (_) {}

          if (res.status === 408 || res.status === 429 || res.status >= 500) {
            item.status = "queued";
            item.attempts = (item.attempts || 0) + 1;
            item.lastError = errMsg + " (will retry)";
            await dbPut(item);
            break;
          }

          /* Permanent 4xx conflict/rejection: mark failed so staff can inspect and clear it without blocking FIFO queue. */
          console.warn("[BarkotOffline] Sync conflict/rejected:", item.method, item.url, item.id, errMsg);
          item.status = "failed";
          item.attempts = (item.attempts || 0) + 1;
          item.lastError = errMsg;
          await dbPut(item);
          failedCount++;
        } catch (err) {
          item.status = "queued";
          item.attempts = (item.attempts || 0) + 1;
          item.lastError = err && err.message ? err.message : "Network error (will retry)";
          await dbPut(item);
          break;
        }
      }
    } finally {
      syncing = false;
    }

    const remaining = await refreshUI();
    if (syncedCount > 0 && failedCount > 0) {
      showToast("Synced " + syncedCount + " change(s); " + failedCount + " failed", "warn");
    } else if (syncedCount > 0) {
      showToast("Synced " + syncedCount + " offline change" + (syncedCount === 1 ? "" : "s"), "ok");
    } else if (failedCount > 0) {
      showToast(failedCount + " offline change" + (failedCount === 1 ? "" : "s") + " need review", "warn");
    }
    if (syncedCount > 0 || failedCount > 0) {
      window.dispatchEvent(new CustomEvent("barkot:offline-synced", {
        detail: { synced: syncedCount, failed: failedCount, remaining: remaining.length }
      }));
    }
    return { synced: syncedCount, failed: failedCount, remaining: remaining.length };
  }

  async function clearFailed() {
    const items = await dbGetAll();
    const failed = items.filter((x) => x.status === "failed");
    for (let i = 0; i < failed.length; i++) {
      await dbDelete(failed[i].id);
    }
    await refreshUI();
    if (failed.length) {
      showToast("Cleared " + failed.length + " failed item" + (failed.length === 1 ? "" : "s"), "ok");
    }
    return failed.length;
  }

  function installFetchWrapper() {
    if (!origFetch) return;
    window.fetch = async function barkotOfflineFetch(input, init) {
      let urlStr = "";
      let reqObj = null;
      if (typeof input === "string") {
        urlStr = input;
      } else if (input instanceof URL) {
        urlStr = input.href;
      } else if (typeof Request !== "undefined" && input instanceof Request) {
        reqObj = input;
        urlStr = input.url;
      } else {
        return origFetch(input, init);
      }

      let parsed;
      try {
        parsed = new URL(urlStr, window.location.origin);
      } catch (_) {
        return origFetch(input, init);
      }

      const method = String((init && init.method) || (reqObj && reqObj.method) || "GET").toUpperCase();
      if (parsed.origin !== window.location.origin || !MUTATION_METHODS.has(method) || isExcludedPath(parsed.pathname)) {
        return origFetch(input, init);
      }

      const mergedHeaders = headersToObject(reqObj ? reqObj.headers : undefined);
      if (init && init.headers) {
        const extra = headersToObject(init.headers);
        Object.keys(extra).forEach((k) => { mergedHeaders[k] = extra[k]; });
      }
      let txId = getHeader(mergedHeaders, "x-client-tx-id");
      if (!txId) {
        txId = makeUuid();
        mergedHeaders["X-Client-Tx-Id"] = txId;
      }

      let rawBody = init && init.body !== undefined ? init.body : undefined;
      let canQueue = isQueueableBody(rawBody);
      let bodyText = canQueue ? serializeBody(rawBody) : null;
      if (rawBody === undefined && reqObj) {
        try {
          const clone = reqObj.clone();
          const txt = await clone.text();
          bodyText = txt === "" ? null : txt;
          canQueue = true;
        } catch (_) {
          canQueue = false;
        }
      }

      const relUrl = parsed.pathname + parsed.search;

      if (canQueue && navigator.onLine === false) {
        await enqueueAction({
          id: txId,
          url: relUrl,
          method,
          headers: mergedHeaders,
          body: bodyText
        });
        return syntheticQueuedResponse(txId);
      }

      let finalInit = init ? Object.assign({}, init, { headers: mergedHeaders }) : { method, headers: mergedHeaders };
      if (reqObj) {
        finalInit = Object.assign({ method, credentials: reqObj.credentials, cache: reqObj.cache }, finalInit);
        if (bodyText != null && finalInit.body === undefined) finalInit.body = bodyText;
      }

      try {
        return await origFetch(relUrl, finalInit);
      } catch (err) {
        if (canQueue && isNetworkFailure(err)) {
          await enqueueAction({
            id: txId,
            url: relUrl,
            method,
            headers: mergedHeaders,
            body: bodyText
          });
          return syntheticQueuedResponse(txId);
        }
        throw err;
      }
    };
  }

  function mountUI() {
    if (ui || !document.body) return;

    const root = document.createElement("div");
    root.id = "bk-offline-root";
    root.className = "bk-offline-root noprint";

    const toast = document.createElement("div");
    toast.id = "bk-offline-toast";
    toast.className = "bk-offline-toast is-hidden";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");

    const pill = document.createElement("button");
    pill.id = "bk-offline-pill";
    pill.type = "button";
    pill.className = "bk-offline-pill is-hidden";
    pill.setAttribute("aria-expanded", "false");
    pill.setAttribute("aria-controls", "bk-offline-drawer");

    const dot = document.createElement("span");
    dot.className = "bk-offline-dot";
    dot.setAttribute("aria-hidden", "true");

    const pillText = document.createElement("span");
    pillText.id = "bk-offline-pill-text";

    pill.appendChild(dot);
    pill.appendChild(pillText);
    root.appendChild(toast);
    root.appendChild(pill);

    const backdrop = document.createElement("div");
    backdrop.id = "bk-offline-backdrop";
    backdrop.className = "bk-offline-backdrop is-hidden noprint";

    const drawer = document.createElement("section");
    drawer.id = "bk-offline-drawer";
    drawer.className = "bk-offline-drawer is-hidden noprint";
    drawer.setAttribute("role", "dialog");
    drawer.setAttribute("aria-modal", "false");
    drawer.setAttribute("aria-label", "Offline Sync Queue");

    const dhdr = document.createElement("div");
    dhdr.className = "bk-offline-dhdr";

    const dtitleWrap = document.createElement("div");
    dtitleWrap.className = "bk-offline-dtitle-wrap";

    const dtitle = document.createElement("h2");
    dtitle.className = "bk-offline-dtitle";
    dtitle.textContent = "Offline Sync Queue";

    const stateBadge = document.createElement("span");
    stateBadge.className = "bk-offline-dstate";

    dtitleWrap.appendChild(dtitle);
    dtitleWrap.appendChild(stateBadge);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "bk-offline-close";
    closeBtn.setAttribute("aria-label", "Close offline queue");
    closeBtn.textContent = "×";

    dhdr.appendChild(dtitleWrap);
    dhdr.appendChild(closeBtn);

    const note = document.createElement("p");
    note.className = "bk-offline-note";

    const list = document.createElement("ul");
    list.className = "bk-offline-list";

    const actions = document.createElement("div");
    actions.className = "bk-offline-actions";

    const syncBtn = document.createElement("button");
    syncBtn.type = "button";
    syncBtn.id = "bk-offline-sync-btn";
    syncBtn.className = "bk-offline-btn is-primary";
    syncBtn.textContent = "Sync Now";

    const clearFailedBtn = document.createElement("button");
    clearFailedBtn.type = "button";
    clearFailedBtn.id = "bk-offline-clear-btn";
    clearFailedBtn.className = "bk-offline-btn";
    clearFailedBtn.textContent = "Clear Failed";

    actions.appendChild(syncBtn);
    actions.appendChild(clearFailedBtn);

    drawer.appendChild(dhdr);
    drawer.appendChild(note);
    drawer.appendChild(list);
    drawer.appendChild(actions);

    document.body.appendChild(root);
    document.body.appendChild(backdrop);
    document.body.appendChild(drawer);

    pill.addEventListener("click", () => setDrawerOpen(!drawerOpen));
    closeBtn.addEventListener("click", () => setDrawerOpen(false));
    backdrop.addEventListener("click", () => setDrawerOpen(false));
    syncBtn.addEventListener("click", () => { syncNow(); });
    clearFailedBtn.addEventListener("click", () => { clearFailed(); });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && drawerOpen) setDrawerOpen(false);
    });

    ui = { root, toast, pill, pillText, backdrop, drawer, stateBadge, note, list, syncBtn, clearFailedBtn };
    refreshUI();
  }

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    const doRegister = () => {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((err) => {
        console.warn("[BarkotOffline] Service Worker registration failed:", err && err.message ? err.message : err);
      });
    };
    if (document.readyState === "complete") doRegister();
    else window.addEventListener("load", doRegister, { once: true });
  }

  installFetchWrapper();

  const readyPromise = openDb().then(() => {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", mountUI, { once: true });
    } else {
      mountUI();
    }
    registerServiceWorker();
    setTimeout(() => {
      if (navigator.onLine !== false) syncNow();
    }, 1500);
    setInterval(() => {
      if (navigator.onLine !== false && !syncing) {
        dbGetAll().then((items) => {
          if (items.some((x) => x.status === "queued")) syncNow();
        });
      }
    }, SYNC_INTERVAL_MS);
  });

  window.addEventListener("online", () => {
    refreshUI();
    syncNow();
  });

  window.addEventListener("offline", () => {
    refreshUI();
  });

  window.BarkotOffline = {
    getQueue: dbGetAll,
    getCount: async () => (await dbGetAll()).length,
    syncNow,
    clearFailed,
    enqueue: enqueueAction,
    isOnline: () => navigator.onLine !== false,
    openDrawer: () => setDrawerOpen(true),
    closeDrawer: () => setDrawerOpen(false),
    ready: readyPromise
  };
})();
