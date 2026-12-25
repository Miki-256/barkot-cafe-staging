/* Shared helpers (no inline scripts: CSP is script-src 'self'). All dynamic text goes through textContent. */
"use strict";
window.$ = (s, r) => (r || document).querySelector(s);
window.$$ = (s, r) => Array.from((r || document).querySelectorAll(s));
window.h = function (tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const k in attrs || {}) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "style") e.style.cssText = v; /* CSSOM is CSP-safe; setAttribute("style") is not */
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "value") e.value = v;
    else if (k === "checked" || k === "selected" || k === "disabled" || k === "required" || k === "readOnly") e[k] = Boolean(v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(2)) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
};
window.money = n => Number(n || 0).toLocaleString("en-US");
window.moneyDec = (n, d = 2) => Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: d });

/* Self-hosted fallback dish photos verified present in /public/images/ai/<id>.jpg */
window.AI_PHOTO_IDS = new Set([2,3,4,5,6,7,9,10,12,13,14,15,17,21,23,24,25,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,63,64,65,68,69,70,71,72,74,75,76,78,82,83,85]);
window.dishPhoto = function (item) {
  if (!item) return "";
  if (item.photo) return item.photo;
  if (item.photo_removed) return "";
  if (window.AI_PHOTO_IDS.has(Number(item.id))) return "/images/ai/" + item.id + ".jpg";
  return "";
};

/* Refined botanical/espresso SVG emblem for dishes without a photo (replaces brown letter tiles) */
window.botanicalEmblem = function (station) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 64 64");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("emblem-svg");
  const mk = (tag, attrs) => {
    const el = document.createElementNS(ns, tag);
    for (const k in attrs) el.setAttribute(k, attrs[k]);
    return el;
  };
  svg.append(mk("circle", { cx: "32", cy: "32", r: "27", fill: "none", stroke: "currentColor", "stroke-opacity": "0.28", "stroke-width": "1" }));
  if (station === "bar") {
    // Stylized espresso cup & steam
    svg.append(
      mk("path", { d: "M19 30h21v9a10.5 10.5 0 0 1-21 0v-9z", fill: "none", stroke: "currentColor", "stroke-width": "1.6", "stroke-linejoin": "round" }),
      mk("path", { d: "M40 32h3.5a3.5 3.5 0 0 1 0 7H40", fill: "none", stroke: "currentColor", "stroke-width": "1.6", "stroke-linecap": "round" }),
      mk("line", { x1: "16", y1: "47", x2: "43", y2: "47", stroke: "currentColor", "stroke-width": "1.6", "stroke-linecap": "round" }),
      mk("path", { d: "M25 24c0-3 2.5-3 2.5-6M32 24c0-3 2.5-3 2.5-6", fill: "none", stroke: "currentColor", "stroke-width": "1.4", "stroke-linecap": "round", "stroke-opacity": "0.75" })
    );
  } else {
    // Stylized coffee branch / plate emblem
    svg.append(
      mk("circle", { cx: "32", cy: "33", r: "14", fill: "none", stroke: "currentColor", "stroke-width": "1.5" }),
      mk("circle", { cx: "32", cy: "33", r: "8.5", fill: "none", stroke: "currentColor", "stroke-width": "1", "stroke-opacity": "0.5" }),
      mk("path", { d: "M24 22c4-5 12-5 16 0", fill: "none", stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round" }),
      mk("circle", { cx: "32", cy: "17.5", r: "1.8", fill: "currentColor" })
    );
  }
  return svg;
};

/* Tasteful display typo cleanup (never mutates DB records) */
const NAME_FIX = {
  "biff burger": "Beef Burger",
  "meet roll": "Meat Roll",
  "vegetables roll": "Vegetable Roll",
  "biff pizza": "Beef Pizza",
  "margarita pizza": "Margherita Pizza",
  "tuna by cheese pizza": "Tuna & Cheese Pizza",
  "vegetable by cheese pizza": "Vegetable & Cheese Pizza",
  "vegetable by tuna pizza": "Vegetable & Tuna Pizza",
  "chekolet": "Chocolate Cake",
  "caramel": "Caramel Cake",
  "strawberry": "Strawberry Cake",
  "torta11/2kg": "Torta 1.5 kg",
  "torta 1kg": "Torta 1 kg",
  "torta 2kg": "Torta 2 kg",
  "water1l": "Water 1 L",
  "water1/2l": "Water 0.5 L",
  "specialfetira": "Special Fetira",
  "specialchechebsa": "Special Chechebsa",
  "egg souse": "Egg Sauce",
  "egg firer": "Egg Firfir",
  "firfer": "Firfir",
  "sprees juice": "Spris Juice",
  "smuzi shake juice": "Smoothie Shake",
  "cheese": "Extra Cheese",
  "honey": "Natural Honey",
  "doughnut": "Doughnut"
};
const DESC_FIX = [
  [/Meet/g, "Beef"],
  [/meet/g, "meat"],
  [/Cheeses/g, "Cheese"],
  [/with Chips/gi, "with crispy chips"],
  [/fried meet/gi, "seared beef"],
  [/Biff/g, "Beef"],
  [/Margarita/g, "Margherita"],
  [/Smuzi/g, "Smoothie"],
];
window.cleanDishName = function (name, lang) {
  const s = String(name || "").trim();
  if (!s) return "";
  if (lang === "am") return s;
  const low = s.toLowerCase();
  if (NAME_FIX[low] && lang !== "om") return NAME_FIX[low];
  if (lang === "om") {
    // Fix a few mashed-together Oromo labels gently
    return s
      .replace(/PiizaaBiifii/g, "Piizaa Biifii")
      .replace(/PiizaaMaggaarrat/g, "Piizaa Maargaariitaa")
      .replace(/PiizaaKuduraa/g, "Piizaa Kuduraa")
      .replace(/ChiisPiizaaKuduraan/g, "Piizaa Chiizii fi Kuduraa")
      .replace(/TuunaaPiizaaKuduraan/g, "Piizaa Tuunaa fi Kuduraa")
      .replace(/KeekiiMuramaa/g, "Keekii Muramaa")
      .replace(/KeekiiKireemi/g, "Keekii Kireemii")
      .replace(/KeekiiKarameellaa/g, "Keekii Karameellaa")
      .replace(/KeekiiIstiroobarii/g, "Keekii Istiroobarii")
      .replace(/JuusiiMakaaIspeeshalii/g, "Juusii Makaa Ispeeshaalii")
      .replace(/JuusiiMakaaISmuzii/g, "Juusii Makaa Ismuuzii")
      .replace(/JuusiiMakaa/g, "Juusii Makaa")
      .replace(/IstiroobeeriJuusii/g, "Juusii Istiroobarii")
      .replace(/WaanHo’aa/g, "Waan Ho’aa")
      .replace(/kanJuusii/g, "Kan Juusii");
  }
  return s.charAt(0).toUpperCase() + s.slice(1);
};
window.cleanDesc = function (desc) {
  let s = String(desc || "").trim();
  if (!s) return "";
  for (const [re, rep] of DESC_FIX) s = s.replace(re, rep);
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/* Crisp Web Audio API notification chime (no external audio files; CSP-safe) */
let _audioCtx = null;
window.playChime = function (kind) {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!_audioCtx) _audioCtx = new AC();
    if (_audioCtx.state === "suspended") _audioCtx.resume().catch(() => {});
    const now = _audioCtx.currentTime;
    const notes = kind === "ready" ? [659.25, 880, 1046.5] : kind === "urgent" ? [880, 659.25, 880, 1046.5] : [587.33, 783.99];
    notes.forEach((freq, i) => {
      const osc = _audioCtx.createOscillator();
      const gain = _audioCtx.createGain();
      osc.type = kind === "urgent" ? "triangle" : "sine";
      osc.frequency.setValueAtTime(freq, now + i * 0.11);
      gain.gain.setValueAtTime(0.0001, now + i * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.16, now + i * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.11 + 0.28);
      osc.connect(gain);
      gain.connect(_audioCtx.destination);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.3);
    });
  } catch {}
};

window.makeApi = function (base, state) {
  return async function (method, path, body, raw) {
    const opt = { method, headers: {}, credentials: "same-origin" };
    if (state && state.csrf) opt.headers["X-CSRF-Token"] = state.csrf;
    if (raw) { opt.headers["Content-Type"] = raw.type; opt.body = raw; }
    else if (body !== undefined) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
    const r = await fetch(base + path, opt);
    const ct = r.headers.get("content-type") || "";
    const d = ct.includes("json") ? await r.json() : await r.text();
    if (!r.ok) { const e = new Error((d && d.error) || "Error " + r.status); e.status = r.status; e.data = d; throw e; }
    return d;
  };
};
window.flash = function (box, text, ok) {
  if (!box) return;
  box.replaceChildren(h("div", { class: "msg " + (ok ? "okm" : "err"), role: "alert" }, text));
  if (ok) setTimeout(() => box.replaceChildren(), 3600);
};
window.loginView = function (root, title, logo, withName, onLogin, base) {
  const err = h("div"), name = withName ? h("select", { id: "ln", autocomplete: "username", "aria-label": "Cashier name" }, h("option", { value: "" }, "Loading…")) : null;
  const pin = h("input", { id: "lp", type: "password", inputmode: "numeric", autocomplete: "current-password", maxlength: 6, "aria-label": "PIN" });
  const go = async () => {
    if (withName && !name.value) return flash(err, "Choose your name");
    try { const b = { pin: pin.value }; if (withName) { b.name = name.value; try { localStorage.setItem("barkot_cashier_name", name.value); } catch {} } await makeApi(base, {})("POST", "/login", b); pin.value = ""; onLogin(); }
    catch (e) { flash(err, e.message); pin.value = ""; }
  };
  const btn = h("button", { class: "btn", id: "lgo", onclick: go }, "Log in");
  pin.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
  root.replaceChildren(h("div", { class: "login" }, h("img", { src: logo, alt: "BARKOT CAFE logo" }), h("h1", { class: "c" }, title),
    withName ? [h("label", { for: "ln" }, "Cashier"), name] : null, h("label", { for: "lp" }, withName ? "PIN" : "Admin PIN"), pin, err, h("p", null, btn)));
  if (withName) makeApi(base, {})("GET", "/names").then(r => {
    const names = r.names || [];
    if (!names.length) { name.replaceChildren(h("option", { value: "" }, "No cashiers set up")); name.disabled = pin.disabled = btn.disabled = true; return flash(err, "No cashier accounts exist yet. Ask the administrator to add one in Admin → Cashiers & waiters."); }
    const last = (() => { try { return localStorage.getItem("barkot_cashier_name"); } catch { return null; } })();
    name.replaceChildren(...(names.length > 1 ? [h("option", { value: "" }, "Choose your name…")] : []), ...names.map(n => h("option", { value: n }, n)));
    if (names.includes(last) || names.length === 1) name.value = names.includes(last) ? last : names[0];
    (name.value ? pin : name).focus();
  }).catch(() => { name.replaceChildren(h("option", { value: "" }, "Could not load")); flash(err, "Could not load the cashier list. Check your connection and reload."); });
};

/* Live updates: poll GET /api/version conservatively (default 8s to spare CPU) while visible */
window.livePoll = function (pick, onChange, ms) {
  ms = ms || 8000; let last = null, timer = null, busy = false;
  const tick = async () => {
    clearTimeout(timer);
    if (!document.hidden && !busy) {
      busy = true;
      try {
        const r = await fetch("/api/version", { cache: "no-store", credentials: "same-origin" });
        if (r.ok) {
          const v = await r.json(), k = pick(v);
          if (last !== null && k !== last) {
            try { await onChange(v); last = k; } catch (e) { console.error("live refresh failed", e); }
          } else last = k;
        }
      } catch {}
      busy = false;
    }
    timer = setTimeout(tick, ms);
  };
  document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
  window.addEventListener("focus", tick); tick();
  return { reset: () => { last = null; } };
};

/* Accessible modal / bottom-sheet system (zero alert/confirm/prompt) */
window.dlg = function (o) {
  return new Promise(resolve => {
    const prev = document.activeElement, err = h("div", { class: "dlg-err" }), id = "dlg" + Math.random().toString(36).slice(2, 7);
    const okb = h("button", { class: "btn" + (o.danger ? " red" : ""), type: "button" }, o.ok || "OK");
    const cb = o.cancel === false ? null : h("button", { class: "btn grey", type: "button" }, o.cancel || "Cancel");
    const card = h("div", { class: "dlg-card" + (o.danger ? " danger" : "") + (o.wide ? " wide" : ""), role: o.danger ? "alertdialog" : "dialog", "aria-modal": "true", "aria-labelledby": id + "t", "aria-describedby": o.desc ? id + "d" : null, tabindex: -1 },
      h("div", { class: "dlg-head" }, h("span", { class: "dlg-ic", "aria-hidden": "true" }, o.icon || (o.danger ? "!" : "i")), h("div", null, h("h3", { id: id + "t" }, o.title), o.desc ? h("p", { id: id + "d", class: "dlg-desc" }, o.desc) : null)),
      o.body ? h("div", { class: "dlg-body" }, o.body) : null, err, h("div", { class: "dlg-actions" }, cb, okb));
    const wrap = h("div", { class: "dlg-back" }, card); let done = false;
    const close = v => { if (done) return; done = true; wrap.classList.add("out"); document.removeEventListener("keydown", key, true); setTimeout(() => { wrap.remove(); if (prev && prev.focus) try { prev.focus(); } catch {} }, 180); resolve(v); };
    const sync = () => { okb.disabled = o.valid ? !o.valid() : false; };
    if (o.valid) { card.addEventListener("input", sync); card.addEventListener("click", () => setTimeout(sync, 0)); sync(); }
    const submit = async () => { if (okb.disabled) return; okb.disabled = true; try { const r = o.onOk ? await o.onOk() : true; close(r === undefined ? true : r); } catch (e) { err.replaceChildren(h("div", { class: "msg err", role: "alert" }, e.message)); sync(); } };
    const key = e => {
      if (e.key === "Escape") { e.stopPropagation(); close(null); }
      else if (e.key === "Enter" && e.target.tagName !== "TEXTAREA" && e.target.tagName !== "BUTTON" && e.target.tagName !== "SELECT") { e.preventDefault(); submit(); }
      else if (e.key === "Tab") {
        const f = [...card.querySelectorAll("button:not([disabled]),input,select,textarea,[tabindex='0']")].filter(x => x.offsetParent !== null);
        if (!f.length) return;
        const a = f[0], z = f[f.length - 1];
        if (e.shiftKey && (document.activeElement === a || document.activeElement === card)) { e.preventDefault(); z.focus(); }
        else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
      }
    };
    okb.addEventListener("click", submit);
    if (cb) cb.addEventListener("click", () => close(null));
    wrap.addEventListener("mousedown", e => { if (e.target === wrap) close(null); });
    document.addEventListener("keydown", key, true);
    document.body.append(wrap);
    requestAnimationFrame(() => {
      wrap.classList.add("in");
      const f = card.querySelector("input:not([type=hidden]),textarea,select") || (o.danger && cb) || okb;
      if (f && f.focus) f.focus();
    });
  });
};
window.askReason = function (o) {
  let chosen = ""; const note = h("input", { type: "text", maxlength: 120, placeholder: "Extra detail (optional)", "aria-label": "Extra detail" });
  const chips = h("div", { class: "chips", role: "group", "aria-label": "Reason" }, o.reasons.map(r => h("button", { type: "button", class: "chip", "aria-pressed": "false", onclick: e => { chosen = chosen === r ? "" : r; chips.querySelectorAll(".chip").forEach(c => c.setAttribute("aria-pressed", String(c.textContent === chosen))); e.target.dispatchEvent(new Event("input", { bubbles: true })); } }, r)));
  return dlg(Object.assign({}, o, { body: h("div", null, o.summary || null, h("label", null, "Reason (required)"), chips, note), valid: () => !!chosen, onOk: () => chosen + (note.value.trim() ? " — " + note.value.trim() : "") }));
};

/* Theme toggle auto-mount on staff pages & custom slot on menu */
window.addEventListener("DOMContentLoaded", function () {
  if (!window.__theme || document.getElementById("themebtn")) return;
  const host = document.querySelector(".hdr") || document.querySelector(".langbar");
  if (!host) return;
  const sun = "☀", moon = "☾", b = h("button", { type: "button", class: "theme-toggle", id: "themebtn" });
  const paint = () => {
    const d = __theme.get() === "dark";
    b.textContent = d ? sun : moon;
    b.setAttribute("aria-label", d ? "Switch to light theme" : "Switch to dark theme");
    b.title = b.getAttribute("aria-label");
    b.setAttribute("aria-pressed", String(d));
  };
  b.addEventListener("click", () => { __theme.set(__theme.get() === "dark" ? "light" : "dark"); paint(); });
  paint();
  const out = host.querySelector("#out");
  if (out) host.insertBefore(b, out); else host.append(b);
});
window.applyThemeDefault = t => {
  if (window.__theme) {
    __theme.setDefault(t);
    const b = document.getElementById("themebtn");
    if (b) {
      const d = __theme.get() === "dark";
      b.textContent = d ? "☀" : "☾";
      b.setAttribute("aria-pressed", String(d));
    }
  }
};

/* Kitchen timing summary (preserves existing Reports / Cashier / Admin UI) */
window.kMin = m => m == null ? "—" : (m < 10 ? (Math.round(m * 10) / 10) : Math.round(m)) + " min";
window.kTimingText = function (tm) {
  if (!tm || tm.state === "none") return "—";
  return tm.state === "served" ? "Order to served: " + kMin(tm.total_min) : "In progress: " + kMin(tm.total_min) + " (live)";
};
window.kTimingView = function (tm) {
  const hm = t => new Date(t).toLocaleTimeString("en-GB", { timeZone: "Africa/Addis_Ababa", hour: "2-digit", minute: "2-digit", hour12: false });
  if (!tm || tm.state === "none") return h("div", { class: "ktime none" }, h("b", null, "Kitchen: "), "— (not sent to kitchen/bar)");
  return h("div", { class: "ktime " + tm.state + (tm.slow ? " slow" : "") },
    h("div", { class: "kt-total" }, h("b", null, kTimingText(tm)), tm.slow ? h("span", { class: "kt-flag" }, "slow (over " + tm.slow_minutes + " min)") : null),
    tm.batches.map(b => h("div", { class: "kt-b" + (b.slow ? " slow" : "") }, (b.batch_no > 1 ? "Add-on " + (b.batch_no - 1) : "Order") + ": Sent " + hm(b.sent_at) + " · " + (b.ready_min != null ? "Ready " + kMin(b.ready_min) : "waiting " + kMin(b.elapsed_min) + " (live)") + " · " + (b.served_min != null ? "Served " + kMin(b.served_min) : "not served yet"))));
};
