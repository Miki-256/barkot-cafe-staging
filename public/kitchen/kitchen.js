/* BARKOT CAFE — Unified Dark High-Contrast Kitchen & Bar TV KDS (Both emit Ready -> Waiter live alerts!) */
"use strict";
const ST = document.body.dataset.station === "bar" ? "bar" : "kitchen";
const BAR = ST === "bar", KP = BAR ? "b_" : "k_";
const S = { csrf: "" }, api = makeApi("/api/" + ST, S), root = $("#root");
let T = [], seen = new Set(), first = true, es = null, liveState = "connecting", lastOk = 0, retryTimer = null, pollTimer = null, backoff = 1200, soundOn = true, showDone = false, CFG = null, tickInt = null;
const LS = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const L = {
  en: { title: BAR ? "Bar Display" : "Kitchen Display", badge: BAR ? "BAR" : "KITCHEN", pin: BAR ? "Enter the bar PIN" : "Enter the kitchen PIN", open: "Open", new: "New Orders", preparing: "Preparing", ready: "Ready · Notify Waiter", served: "Served", table: "Table", addon: "Add-on", start: "Accept & Start", markReady: "Mark Ready", done: "Served", back: "Back", voided: "Voided", ackd: "Waiter Ack'd", waiting: "Waiting Pickup", soundOn: "Sound On", soundOff: "Muted", fs: "Full Screen", logout: "Log Out", live: "Live SSE", poll: "Syncing", off: "Offline", connecting: "Connecting", none: "Clear — no tickets", doneList: "Recently Served", expired: "Session expired — enter PIN", noWaiter: "Counter" },
  am: { title: BAR ? "ባር ማያ" : "ኩሽና ማያ", badge: BAR ? "ባር" : "ኩሽና", pin: BAR ? "የባር PIN ያስገቡ" : "የኩሽና PIN ያስገቡ", open: "ክፈት", new: "አዲስ", preparing: "በዝግጅት", ready: "ዝግጁ", served: "ተሰጥቷል", table: "ጠረጴዛ", addon: "ተጨማሪ", start: "ተቀበል እና ጀምር", markReady: "ዝግጁ ነው", done: "ተሰጥቷል", back: "ተመለስ", voided: "ተሰርዟል", ackd: "አስተናጋጅ አይቷል", waiting: "መውሰጃ ይጠብቃል", soundOn: "ድምፅ በርቷል", soundOff: "ጸጥታ", fs: "ሙሉ ማያ", logout: "ውጣ", live: "ቀጥታ", poll: "በመገናኘት", off: "ከመስመር ውጭ", connecting: "በመገናኘት", none: "ትኬት የለም", doneList: "በቅርቡ የተሰጡ", expired: "ጊዜው አልቋል", noWaiter: "ካውንተር" },
  om: { title: BAR ? "Baarii" : "Kiichinii", badge: BAR ? "BAARII" : "KIICHINII", pin: BAR ? "PIN baarii galchi" : "PIN kiichinii galchi", open: "Bani", new: "Haaraa", preparing: "Qophaa'aa", ready: "Qophaa'e", served: "Kennameera", table: "Minjaala", addon: "Dabalata", start: "Fudhadhu & Jalqabi", markReady: "Qophaa'eera", done: "Kennameera", back: "Duubatti", voided: "Haqameera", ackd: "Astanagajii bareera", waiting: "Fudhatamuu eega", soundOn: "Sagalee", soundOff: "Callisee", fs: "Waliigala", logout: "Ba'i", live: "Kallattii", poll: "Wal-qabsiisaa", off: "Offline", connecting: "Wal-qabsiisaa", none: "Tikeetiin hin jiru", doneList: "Dhihoo kenname", expired: "Yeroon darbeera", noWaiter: "Kaawuntarii" }
};
let M_FILTER = "all";
let LANG = LS.get(KP + "lang"); if (!L[LANG]) LANG = "en";
soundOn = LS.get(KP + "sound") !== "0";
const tr = () => L[LANG];
const dname = l => { const k = LANG === "am" ? ["name_am", "name_en", "name_om"] : LANG === "om" ? ["name_om", "name_en", "name_am"] : ["name_en", "name_om", "name_am"]; for (const f of k) if (l[f]) return cleanDishName(l[f], f.slice(5)); return "—"; };
const elapsedMin = iso => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
const elapsedSec = iso => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
const fmtClock = iso => { const s = elapsedSec(iso); const m = Math.floor(s / 60), r = s % 60; return m + ":" + String(r).padStart(2, "0"); };
const timerCls = iso => { const m = elapsedMin(iso); return m >= 20 ? "red" : (m >= 10 ? "amber" : ""); };
function showLogin(msg) {
  stopStream(); if (tickInt) { clearInterval(tickInt); tickInt = null; }
  const err = h("div"), inp = h("input", { type: "password", inputmode: "numeric", maxlength: 6, placeholder: "••••", "aria-label": "PIN" });
  if (msg) flash(err, msg, false);
  const go = async () => {
    try { await api("POST", "/login", { pin: inp.value }); inp.value = ""; boot(); }
    catch (e) { flash(err, e.message); inp.value = ""; inp.focus(); }
  };
  inp.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
  root.replaceChildren(h("div", { class: "k-login" },
    h("img", { src: (CFG && CFG.logo) || "/brand/logo-192.png", alt: "Barkot Cafe" }),
    h("h1", null, tr().title),
    h("p", null, tr().pin),
    inp, err,
    h("p", { style: "margin-top:16px" }, h("button", { class: "btn lg block", onclick: go }, tr().open))
  ));
  setTimeout(() => inp.focus(), 50);
}
function stopStream() { if (es) { es.close(); es = null; } clearTimeout(retryTimer); clearTimeout(pollTimer); }
function applySnap(snap) {
  if (!snap || !Array.isArray(snap.tickets)) return;
  lastOk = Date.now();
  const prevIds = new Set(seen);
  let hasNew = false;
  for (const t of snap.tickets) { if (t.status === "new" && !seen.has(t.id)) { hasNew = true; } seen.add(t.id); }
  T = snap.tickets;
  render();
  if (!first && hasNew && soundOn) playChime("new");
  first = false;
  if (window.BarkotMotion && !first && hasNew) {
    for (const t of T) if (t.status === "new" && !prevIds.has(t.id)) {
      const el = document.querySelector("[data-tid=\"" + t.id + "\"]");
      if (el) window.BarkotMotion.animate(el, { opacity: [0.3, 1], transform: ["translateY(-14px) scale(0.97)", "translateY(0) scale(1)"] }, { type: "spring", stiffness: 360, damping: 28 });
    }
  }
}
function connectStream() {
  stopStream();
  if (document.hidden) return;
  liveState = "connecting"; updateLiveBadge();
  try {
    es = new EventSource("/api/stream?role=" + ST);
    es.addEventListener("snapshot", e => { backoff = 1200; liveState = "live"; updateLiveBadge(); try { applySnap(JSON.parse(e.data)); } catch {} });
    es.addEventListener("mode", () => { liveState = "live"; updateLiveBadge(); });
    es.addEventListener("bye", () => { es.close(); es = null; retryTimer = setTimeout(connectStream, 600); });
    es.onerror = () => {
      if (es) { es.close(); es = null; }
      liveState = "off"; updateLiveBadge();
      pollOnce();
      retryTimer = setTimeout(connectStream, Math.min(backoff, 15000));
      backoff = Math.min(backoff * 1.6, 15000);
    };
  } catch { liveState = "poll"; pollOnce(); }
}
async function pollOnce() {
  try { const d = await api("GET", "/tickets"); liveState = "poll"; applySnap(d); updateLiveBadge(); }
  catch (e) { if (e.status === 401) showLogin(tr().expired); else { liveState = "off"; updateLiveBadge(); } }
}
function updateLiveBadge() {
  const el = $("#k-live"); if (!el) return;
  const dot = el.querySelector(".live-dot"), tx = el.querySelector("span:last-child");
  dot.className = "live-dot" + (liveState === "live" ? "" : liveState === "off" ? " off" : " warn");
  tx.textContent = liveState === "live" ? tr().live : liveState === "off" ? tr().off : tr().poll;
}
async function setStatus(t, next) {
  try {
    await api("POST", "/tickets/" + t.id + "/status", { status: next });
    if (next === "ready" && soundOn) playChime("ready");
    await pollOnce();
  } catch (e) {
    if (e.status === 401) showLogin(tr().expired);
    else { const f = $("#k-err"); if (f) flash(f, e.message, false); }
  }
}
function ticketCard(t) {
  const t0 = tr();
  const late = t.status !== "served" && elapsedMin(t.sent_at) >= 20;
  const tCls = timerCls(t.status === "ready" && t.ready_at ? t.ready_at : t.sent_at);
  const lines = (t.items || []).map(l => h("li", { class: "k-line" + (l.voided ? " void" : "") },
    h("span", { class: "k-qty num" }, l.qty),
    h("div", { class: "k-ln" }, h("div", null, dname(l)), l.note ? h("div", { class: "k-note" }, "Note: " + l.note) : null)
  ));
  const acts = [];
  if (t.status === "new") {
    acts.push(h("button", { class: "btn warn", onclick: () => setStatus(t, "preparing") }, t0.start));
  } else if (t.status === "preparing") {
    acts.push(h("button", { class: "btn ok", onclick: () => setStatus(t, "ready") }, t0.markReady));
    acts.push(h("button", { class: "btn sec sm", onclick: () => setStatus(t, "new") }, t0.back));
  } else if (t.status === "ready") {
    acts.push(h("button", { class: "btn ok", onclick: () => setStatus(t, "served") }, t0.done));
    acts.push(h("button", { class: "btn sec sm", onclick: () => setStatus(t, "preparing") }, t0.back));
  }
  const readyTag = t.status === "ready" ? (t.waiter_ack_at ? h("span", { class: "k-tag ack" }, t0.ackd) : h("span", { class: "k-tag wait" }, t0.waiting)) : null;
  return h("article", { class: "k-card st-" + t.status + (late ? " is-late" : "") + (t.status === "cancelled" ? " is-cancelled" : ""), "data-tid": t.id },
    h("div", { class: "k-ch" },
      h("div", null,
        h("div", { class: "k-table" }, t0.table + " " + t.table_label),
        h("div", { class: "k-meta" },
          h("span", { class: "k-tag" }, t.waiter_name || t0.noWaiter),
          t.batch_no > 1 ? h("span", { class: "k-tag addon" }, t0.addon + " #" + t.batch_no) : null,
          readyTag
        )
      ),
      h("div", { class: "k-timer " + tCls, "data-since": t.sent_at }, fmtClock(t.sent_at))
    ),
    h("ul", { class: "k-lines" }, lines),
    h("div", { class: "k-act" }, acts)
  );
}
function render() {
  const t0 = tr();
  const active = T.filter(x => x.status !== "served" && x.status !== "cancelled");
  const done = T.filter(x => x.status === "served").slice(0, 12);
  const gNew = active.filter(x => x.status === "new");
  const gPrep = active.filter(x => x.status === "preparing");
  const gReady = active.filter(x => x.status === "ready");
  const col = (cls, title, list) => h("section", { class: "k-col " + cls },
    h("div", { class: "k-col-h" }, h("h2", null, title), h("span", { class: "k-col-count" }, list.length)),
    list.length ? list.map(ticketCard) : h("div", { class: "k-col-empty" }, t0.none)
  );
  root.replaceChildren(
    h("header", { class: "k-top" },
      h("div", { class: "k-brand" },
        h("img", { src: (CFG && CFG.logo) || "/brand/logo-192.png", alt: "" }),
        h("h1", null, (CFG && CFG.cafe_name) || "BARKOT CAFE"),
        h("span", { class: "st-badge" }, t0.badge)
      ),
      h("div", { class: "k-stats" },
        h("span", { class: "k-stat new" }, gNew.length + " " + t0.new.split(" ")[0]),
        h("span", { class: "k-stat prep" }, gPrep.length + " " + t0.preparing),
        h("span", { class: "k-stat ready" }, gReady.length + " Ready")
      ),
      h("div", { class: "k-controls" },
        h("span", { class: "live-pill", id: "k-live" }, h("span", { class: "live-dot" + (liveState === "live" ? "" : liveState === "off" ? " off" : " warn") }), h("span", null, liveState === "live" ? t0.live : liveState === "off" ? t0.off : t0.poll)),
        h("div", { class: "k-lang" }, ["en", "am", "om"].map(k => h("button", { type: "button", class: LANG === k ? "on" : "", onclick: () => { LANG = k; LS.set(KP + "lang", k); render(); } }, k.toUpperCase()))),
        h("button", { type: "button", class: "k-btn" + (soundOn ? " on" : ""), onclick: () => { soundOn = !soundOn; LS.set(KP + "sound", soundOn ? "1" : "0"); if (soundOn) playChime("new"); render(); } }, soundOn ? t0.soundOn : t0.soundOff),
        h("button", { type: "button", class: "k-btn", onclick: () => { if (!document.fullscreenElement) document.documentElement.requestFullscreen?.(); else document.exitFullscreen?.(); } }, t0.fs),
        h("button", { type: "button", class: "k-btn", onclick: async () => { await api("POST", "/logout"); showLogin(); } }, t0.logout)
      )
    ),
    liveState === "off" ? h("div", { class: "k-off" }, "OFFLINE — reconnecting… showing last known orders") : "",
    h("div", { id: "k-err", style: "padding:0 20px" }),
    h("nav", { class: "k-mfilter", "aria-label": "Filter tickets" },
      [["all", "All", active.length], ["new", t0.new.split(" ")[0], gNew.length], ["preparing", t0.preparing, gPrep.length], ["ready", "Ready", gReady.length]].map(([id, lbl, cnt]) =>
        h("button", { type: "button", class: "k-mf-btn st-" + id + (M_FILTER === id ? " on" : ""), onclick: () => { M_FILTER = id; render(); } },
          h("span", null, lbl),
          h("b", { class: "num" }, String(cnt))
        )
      )
    ),
    h("main", { class: "k-board mf-" + M_FILTER },
      col("col-new", t0.new, gNew),
      col("col-prep", t0.preparing, gPrep),
      col("col-ready", t0.ready, gReady)
    ),
    done.length ? h("section", { class: "k-done-wrap" },
      h("button", { type: "button", class: "k-btn", onclick: () => { showDone = !showDone; render(); } }, t0.doneList + " (" + done.length + ") " + (showDone ? "▲" : "▼")),
      showDone ? h("div", { class: "k-done-grid" }, done.map(t => h("div", { class: "k-done-card" }, h("b", null, t0.table + " " + t.table_label + " · #" + t.batch_no), " — " + (t.items || []).map(l => l.qty + "× " + dname(l)).join(", ")))) : null
    ) : ""
  );
}
async function boot() {
  try {
    CFG = await api("GET", "/state");
    S.csrf = CFG.csrf;
    if (tickInt) clearInterval(tickInt);
    tickInt = setInterval(() => {
      document.querySelectorAll(".k-timer[data-since]").forEach(el => {
        const s = el.dataset.since;
        el.textContent = fmtClock(s);
        el.className = "k-timer " + timerCls(s);
      });
    }, 1000);
    await pollOnce();
    connectStream();
  } catch (e) {
    if (e.status === 401) showLogin();
    else root.replaceChildren(h("div", { class: "k-login" }, h("h1", null, "Connection Error"), h("p", null, e.message), h("button", { class: "btn", onclick: boot }, "Retry")));
  }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && S.csrf) connectStream(); else if (document.hidden && es) { es.close(); es = null; } });
boot();
