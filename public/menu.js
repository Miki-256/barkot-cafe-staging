/* BARKOT CAFE — Modern Talabat App Customer Menu (ETag-cached, strict CSP) */
"use strict";
const UI = {
  om: {
    eyebrow: "Itoophiyaa · Buna & Nyaata", search: "Menu barbaadi…", explore: "Menu Ilaali",
    all: "Hunda", kitchen: "Kiichinii", bar: "Baarii", off: "Dhumeera", low: "hafan", avail: "Ni argama",
    none: "Homaatu hin argamne", curr: "ETB", tagline: "Bargaarii Addaa · Piizaa · Ciree · Buna",
    chips: ["Birooshii Harkaan Tolfame", "Ibiddaan Bilcheeffame", "Ajaja Irratti Qophaa'a"],
    hud: ["Birooshii Saalqunxuraa", "Baaduu Cheddar", "Soosii Manaa"], scroll: "Gadi",
    note: "Gatiin Birrii Itoophiyaatiin", items: "akaakuu", call: "Nu Bilbilaa",
    sigTitle: "Kan Baay'ee Jaallataman", sigLead: "Guyyaa guyyaan ajaja irratti qophaa'u",
    dishes: "akaakuu", close: "Cufi"
  },
  am: {
    eyebrow: "ኢትዮጵያ · ቡና እና ምግብ", search: "ሜኑ ይፈልጉ…", explore: "ሜኑን ይመልከቱ",
    all: "ሁሉም", kitchen: "ኩሽና", bar: "ባር", off: "አልቋል", low: "ቀርቷል", avail: "ይገኛል",
    none: "ምንም አልተገኘም", curr: "ብር", tagline: "ልዩ በርገር · ፒዛ · ቁርስ · ቡና",
    chips: ["በእጅ የተሰራ ብሪዮሽ", "በእሳት የተጠበሰ", "በትዕዛዝ የሚዘጋጅ"],
    hud: ["ሰሊጥ ያለው ብሪዮሽ", "የበሰለ ቼዳር", "የቤት ሶስ"], scroll: "ወደ ታች",
    note: "ዋጋ በኢትዮጵያ ብር", items: "ምርቶች", call: "ይደውሉልን",
    sigTitle: "በብዛት የሚታዘዙ", sigLead: "የደንበኞች ተወዳጅ ትኩስ ምግቦች",
    dishes: "ምርቶች", close: "ዝጋ"
  },
  en: {
    eyebrow: "Ethiopia · Specialty Cafe & Kitchen", search: "Search menu…", explore: "Explore Menu",
    all: "All", kitchen: "Kitchen", bar: "Bar", off: "Sold out", low: "left", avail: "Available",
    none: "No dishes match your search", curr: "ETB", tagline: "Signature Burgers · Pizza · Breakfast · Coffee",
    chips: ["Handcrafted Brioche", "Flame-Seared", "Made to Order"],
    hud: ["Sesame brioche", "Aged cheddar", "House copper sauce"], scroll: "Scroll",
    note: "All prices in Ethiopian Birr", items: "items", call: "Call",
    sigTitle: "Most Popular", sigLead: "Customer favorites made fresh to order",
    dishes: "items", close: "Close"
  }
};
const ORDER = { am: ["am", "en", "om"], en: ["en", "om", "am"], om: ["om", "en", "am"] };
let DATA = null, ETAG = null, LAST_FETCH = 0, lang = "en", stationFilter = "all", lockUntil = 0, io = null, activeSec = "";
const reduce = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const M = () => window.BarkotMotion || null;
const pickRaw = (o, l) => { for (const k of ORDER[l]) if (o && o["name_" + k]) return o["name_" + k]; return ""; };
const pickName = (o, l) => cleanDishName(pickRaw(o, l), l);
const syncTopbarH = () => {
  const th = Math.round($("#topbar")?.getBoundingClientRect().height || 55);
  document.documentElement.style.setProperty("--topbar-h", th + "px");
  return th;
};
const railH = () => ($("#cat-rail-wrap")?.getBoundingClientRect().height || 100) + syncTopbarH();

function plusIcon() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.6");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("aria-hidden", "true");
  const l1 = document.createElementNS(ns, "line");
  l1.setAttribute("x1", "12"); l1.setAttribute("y1", "5"); l1.setAttribute("x2", "12"); l1.setAttribute("y2", "19");
  const l2 = document.createElementNS(ns, "line");
  l2.setAttribute("x1", "5"); l2.setAttribute("y1", "12"); l2.setAttribute("x2", "19"); l2.setAttribute("y2", "12");
  svg.append(l1, l2);
  return svg;
}

function movePill(anchor, instant) {
  const ind = $("#cat-pill-ind"), nav = $("#mnav");
  if (!ind || !nav || !anchor) { if (ind) ind.style.opacity = "0"; return; }
  const left = anchor.offsetLeft, width = anchor.offsetWidth;
  ind.style.opacity = "1";
  const mo = M();
  if (instant || !mo || reduce()) { ind.style.width = width + "px"; ind.style.transform = "translateX(" + left + "px)"; }
  else mo.animate(ind, { width: width + "px", transform: "translateX(" + left + "px)" }, { type: "spring", stiffness: 420, damping: 38, mass: 0.72 });
  if (nav.scrollWidth > nav.clientWidth) {
    const target = left - (nav.clientWidth - width) / 2;
    nav.scrollTo({ left: Math.max(0, target), behavior: reduce() ? "auto" : "smooth" });
  }
}
function setActive(id, instant) {
  if (!id) return; activeSec = id; let activeA = null;
  document.querySelectorAll("#mnav a").forEach(a => {
    const on = a.dataset.s === id;
    a.classList.toggle("on", on);
    if (on) { a.setAttribute("aria-current", "true"); activeA = a; } else a.removeAttribute("aria-current");
  });
  if (activeA) movePill(activeA, instant);
}
function goTo(id) {
  const el = document.getElementById(id); if (!el) return;
  const top = el.getBoundingClientRect().top + window.scrollY - railH() + 4;
  lockUntil = Date.now() + 900; setActive(id);
  window.scrollTo({ top, behavior: reduce() ? "auto" : "smooth" });
}
function observeSections() {
  if (io) io.disconnect();
  const topOff = Math.round(railH());
  io = new IntersectionObserver(es => {
    if (Date.now() < lockUntil) return;
    const vis = es.filter(e => e.isIntersecting);
    if (vis.length) setActive(vis[vis.length - 1].target.id);
  }, { rootMargin: "-" + (topOff + 8) + "px 0px -60% 0px", threshold: 0 });
  document.querySelectorAll(".msec").forEach(s => io.observe(s));
}
window.addEventListener("scroll", () => {
  const tb = $("#topbar"); if (tb) tb.classList.toggle("scrolled", window.scrollY > 36);
  if (Date.now() < lockUntil) return;
  const secs = document.querySelectorAll(".msec"); if (!secs.length) return;
  if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 8) setActive(secs[secs.length - 1].id);
  else if (window.scrollY < 260) setActive(secs[0].id);
}, { passive: true });

let sheetPrevFocus = null;
function closeSheet() {
  const back = $("#sheet-back"), sheet = $("#sheet");
  if (!back || back.classList.contains("hidden")) return;
  const mo = M();
  const finish = () => {
    back.classList.add("hidden"); back.setAttribute("aria-hidden", "true"); document.body.style.overflow = "";
    if (sheetPrevFocus && sheetPrevFocus.focus) try { sheetPrevFocus.focus(); } catch {}
  };
  if (mo && !reduce()) {
    mo.animate(sheet, { opacity: [1, 0], transform: ["translateY(0px) scale(1)", "translateY(20px) scale(0.985)"] }, { duration: 0.16 }).finished.then(finish, finish);
    mo.animate(back, { opacity: [1, 0] }, { duration: 0.16 });
  } else finish();
}
function openSheet(item) {
  const L = UI[lang], back = $("#sheet-back"), sheet = $("#sheet");
  sheetPrevFocus = document.activeElement;
  const ph = dishPhoto(item), mainName = pickName(item, lang);
  const alts = ORDER[lang].slice(1).map(k => ({ k, v: cleanDishName(item["name_" + k], k) })).filter(x => x.v && x.v !== mainName);
  const stockEl = !item.available
    ? h("span", { class: "sheet-pill out" }, L.off)
    : (item.low_stock && item.available_portions != null
      ? h("span", { class: "sheet-pill low" }, item.available_portions + " " + L.low)
      : h("span", { class: "sheet-pill avail" }, L.avail));
  const stEl = h("span", { class: "sheet-pill" }, item.station === "bar" ? L.bar : L.kitchen);
  sheet.replaceChildren(
    h("button", { type: "button", class: "sheet-close", "aria-label": L.close, onclick: closeSheet }, "×"),
    h("div", { class: "sheet-media" + (ph ? "" : " no-photo") }, ph ? h("img", { src: ph, alt: mainName }) : botanicalEmblem(item.station)),
    h("div", { class: "sheet-info" },
      h("div", { class: "sheet-badges" }, stEl, stockEl),
      h("h2", { class: "sheet-title", id: "sheet-title" }, mainName),
      alts.length ? h("div", { class: "sheet-names" }, alts.map(x => h("span", { lang: x.k }, x.v))) : null,
      item.description_en ? h("p", { class: "sheet-desc" }, cleanDesc(item.description_en)) : null
    ),
    h("div", { class: "sheet-price-row" },
      h("div", { class: "sheet-price num" }, h("small", null, L.curr), money(item.price)),
      h("button", { type: "button", class: "sheet-dismiss", onclick: closeSheet }, L.close)
    )
  );
  back.classList.remove("hidden"); back.setAttribute("aria-hidden", "false"); document.body.style.overflow = "hidden";
  const mo = M();
  if (mo && !reduce()) {
    mo.animate(back, { opacity: [0, 1] }, { duration: 0.18 });
    const mobile = window.innerWidth <= 820;
    mo.animate(sheet, { opacity: [0, 1], transform: [mobile ? "translateY(42px)" : "translateY(14px) scale(0.97)", "translateY(0px) scale(1)"] }, { type: "spring", stiffness: 340, damping: 34, mass: 0.85 });
  }
  setTimeout(() => sheet.focus(), 40);
}
$("#sheet-back")?.addEventListener("mousedown", e => { if (e.target === $("#sheet-back")) closeSheet(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") closeSheet(); });

function pickPopular(items) {
  const pool = items.filter(i => {
    if (!i.available || !dishPhoto(i)) return false;
    if (stationFilter !== "all" && (i.station || "kitchen") !== stationFilter) return false;
    return true;
  });
  const prefs = [
    /barkot.*burger|special.*burger/i,
    /cheese.*burger|beef.*burger/i,
    /club.*sandwich/i,
    /special.*pizza/i,
    /chicken.*pizza|margherita/i,
    /special.*juice|spris/i,
    /avocado/i,
    /macchiato|cappuccino/i,
    /chocolate.*cake|caramel/i,
    /chechebsa|fetira/i
  ];
  const picked = [];
  const used = new Set();
  for (const re of prefs) {
    const match = pool.find(i => !used.has(i.id) && re.test((i.name_en || "") + " " + (i.name_om || "")));
    if (match) { picked.push(match); used.add(match.id); }
  }
  for (const i of pool) {
    if (picked.length >= 10) break;
    if (!used.has(i.id)) { picked.push(i); used.add(i.id); }
  }
  return picked.slice(0, 10);
}

function renderPopular(hideForSearch) {
  const grid = $("#sig-grid"), band = $("#signatures");
  if (!grid || !band || !DATA) return;
  if (hideForSearch) { band.classList.add("hidden"); return; }
  const L = UI[lang];
  $("#sig-heading").textContent = L.sigTitle;
  $("#sig-lead").textContent = L.sigLead;
  const pops = pickPopular(DATA.items);
  if (!pops.length) { band.classList.add("hidden"); return; }
  band.classList.remove("hidden");
  grid.replaceChildren(...pops.map(item => {
    const nm = pickName(item, lang), ph = dishPhoto(item);
    return h("li", {
      class: "pop-card", tabindex: 0, role: "button",
      "aria-label": nm + " — " + L.curr + " " + money(item.price),
      onclick: () => openSheet(item),
      onkeydown: e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openSheet(item); } }
    },
      h("div", { class: "pop-media" },
        h("img", { class: "pop-img", src: ph, alt: nm, loading: "lazy", decoding: "async" }),
        h("span", { class: "pop-plus", "aria-hidden": "true" }, plusIcon())
      ),
      h("div", { class: "pop-body" },
        h("h3", { class: "pop-name" }, nm),
        h("p", { class: "pop-price num" }, h("small", null, L.curr), money(item.price))
      )
    );
  }));
}

function buildDishCard(i, L) {
  const nm = pickName(i, lang), ph = dishPhoto(i);
  const altLang = ORDER[lang][1], altText = cleanDishName(i["name_" + altLang], altLang);
  const statusEl = !i.available
    ? h("span", { class: "t-stock out" }, L.off)
    : (i.low_stock && i.available_portions != null ? h("span", { class: "t-stock low" }, i.available_portions + " " + L.low) : null);
  return h("li", {
    class: "t-card" + (i.available ? "" : " is-soldout"), "data-item": i.id, tabindex: 0, role: "button",
    "aria-label": nm + " — " + L.curr + " " + money(i.price),
    onclick: () => openSheet(i),
    onkeydown: e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openSheet(i); } }
  },
    h("div", { class: "t-left" },
      h("h3", { class: "t-name" }, nm),
      altText && altText !== nm ? h("div", { class: "t-alt", lang: altLang }, altText) : null,
      i.description_en ? h("p", { class: "t-desc" }, cleanDesc(i.description_en)) : null,
      h("div", { class: "t-bottom" },
        h("p", { class: "t-price num" }, h("small", null, L.curr), money(i.price)),
        statusEl
      )
    ),
    h("div", { class: "t-right" + (ph ? "" : " no-photo") },
      ph ? h("img", { class: "t-img", src: ph, alt: nm, loading: "lazy", decoding: "async" }) : botanicalEmblem(i.station),
      h("span", { class: "t-plus", "aria-hidden": "true" }, plusIcon())
    )
  );
}

function render() {
  if (!DATA) return; const L = UI[lang]; document.documentElement.lang = lang;
  syncTopbarH();
  document.querySelectorAll(".lang-seg button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.l === lang)));
  $("#eyebrow").textContent = L.eyebrow; $("#tag").textContent = L.tagline;
  ["#chip-brioche", "#chip-sear", "#chip-order"].forEach((sel, i) => { const el = $(sel); if (el && L.chips) el.textContent = L.chips[i]; });
  ["#hud-a", "#hud-b", "#hud-c"].forEach((sel, i) => { const el = $(sel); if (el && L.hud) el.textContent = L.hud[i]; });
  const sl = $("#hero-scroll-label"); if (sl && L.scroll) sl.textContent = L.scroll; $("#cta-explore").textContent = L.explore;
  $("#q").placeholder = L.search; $("#qlabel").textContent = L.search;
  $("#sf-all").textContent = L.all; $("#sf-kitchen").textContent = L.kitchen; $("#sf-bar").textContent = L.bar;
  $("#fcur").textContent = L.note; $("#ftag").textContent = L.tagline;

  const term = $("#q").value.trim().toLowerCase(), nav = $("#mnav"), menu = $("#menu");
  const qc = $("#qclear"); if (qc) qc.classList.toggle("hidden", !term);
  renderPopular(Boolean(term));

  const ind = $("#cat-pill-ind") || h("span", { class: "cat-pill-ind", id: "cat-pill-ind", "aria-hidden": "true" });
  nav.replaceChildren(ind); menu.replaceChildren();
  let totalShown = 0;

  for (const s of DATA.sections) {
    const items = DATA.items.filter(i => {
      if (i.section_id !== s.id) return false;
      if (stationFilter !== "all" && (i.station || "kitchen") !== stationFilter) return false;
      if (term) {
        const hay = [i.name_om, i.name_am, i.name_en, cleanDishName(i.name_en, "en"), i.description_en].join(" ").toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
    if (!items.length) continue; totalShown += items.length;
    const title = pickName(s, lang) || "—", sid = "s" + s.id;
    nav.append(h("a", { href: "#" + sid, "data-s": sid, onclick: e => { e.preventDefault(); goTo(sid); } }, title));
    menu.append(h("section", { class: "msec", id: sid, "aria-labelledby": sid + "h" },
      h("div", { class: "section-head" },
        h("h2", { id: sid + "h" }, title),
        h("span", { class: "section-count num" }, items.length + " " + L.dishes)
      ),
      h("ul", { class: "t-grid" }, items.map(i => buildDishCard(i, L)))
    ));
  }

  $("#hero-meta").textContent = DATA.items.length + " " + L.items;
  if (!totalShown) menu.append(h("p", { class: "menu-empty" }, L.none));
  else {
    observeSections();
    const first = $("#mnav a");
    const keep = activeSec && document.querySelector("#mnav a[data-s=\"" + activeSec + "\"]") ? activeSec : (first ? first.dataset.s : "");
    requestAnimationFrame(() => setActive(keep, true));
    animateReveals();
  }
}

function animateReveals() {
  const mo = M(); if (!mo || reduce()) return;
  const sig = $("#signatures");
  if (sig && !sig.classList.contains("hidden")) {
    const cards = Array.from(sig.querySelectorAll(".pop-card")).slice(0, 8);
    if (cards.length) mo.inView(sig, () => {
      mo.animate(cards, { opacity: [0.35, 1], transform: ["translateY(14px)", "translateY(0px)"] }, { duration: 0.48, delay: mo.stagger(0.045), easing: [0.22, 1, 0.36, 1] });
    }, { amount: 0.1 });
  }
}

function applySettings(s) {
  if (!s) return; const name = s.cafe_name || "BARKOT CAFE";
  $("#cafe").textContent = name; $("#topname").textContent = name; $("#fname").textContent = name; document.title = name + " — Menu";
  if (s.logo) { $("#toplogo").src = s.logo; $("#flogo").src = s.logo; }
  if (s.address) $("#faddr").textContent = s.address;
  if (s.phone) { $("#fphone").textContent = s.phone; const cl = $("#calllink"); cl.href = "tel:" + s.phone.replace(/[^\d+]/g, ""); cl.textContent = UI[lang].call + " · " + s.phone; $("#callbar").classList.remove("hidden"); }
  if (s.default_theme) applyThemeDefault(s.default_theme);
}

async function loadMenu(force) {
  if (!force && DATA && Date.now() - LAST_FETCH < 60000) return;
  const headers = {}; if (ETAG && DATA) headers["If-None-Match"] = ETAG;
  try {
    const r = await fetch("/api/menu", { headers }); LAST_FETCH = Date.now();
    if (r.status === 304) return; if (!r.ok) throw new Error("Failed");
    const nextEtag = r.headers.get("etag"); if (nextEtag) ETAG = nextEtag;
    DATA = await r.json(); applySettings(DATA.settings); render();
  } catch (e) { if (!DATA) $("#menu").replaceChildren(h("p", { class: "menu-empty" }, "Could not load the menu. Please refresh.")); }
}

/* Cinematic burger hero: full-bleed looping film, pointer depth, scroll-linked scale/drift + copy fade, HUD parallax; poster-only on reduced motion / data saver */
function bootCinema() {
  const hero = $("#top"), stage = $("#hero-stage"), frame = $("#hero-cinema-frame"), par = $("#hero-cinema-parallax"), video = $("#hero-cinema-video");
  const hud = $("#hero-hud"), inner = $(".hero-inner"), cue = $("#hero-scroll");
  if (!stage || !frame || !par || !video) return;
  if (cue) cue.addEventListener("click", e => { e.preventDefault(); const top = $("#cat-rail-wrap").getBoundingClientRect().top + window.scrollY - syncTopbarH(); window.scrollTo({ top, behavior: reduce() ? "auto" : "smooth" }); });
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const saveData = !!(conn && (conn.saveData || /(^|-)2g$/.test(conn.effectiveType || "")));
  video.muted = true; video.defaultMuted = true;
  if (reduce() || saveData) {
    stage.classList.add("is-still");
    const freeze = () => { try { video.pause(); } catch {} };
    video.removeAttribute("autoplay"); video.autoplay = false; freeze();
    video.addEventListener("play", freeze);
    video.querySelectorAll("source").forEach(s => s.removeAttribute("src"));
    video.removeAttribute("src"); video.preload = "none";
    try { video.load(); } catch {}
    return;
  }
  if (!video.querySelector("source") && video.dataset.src) {
    const src = document.createElement("source"); src.src = video.dataset.src; src.type = "video/mp4";
    video.append(src); video.preload = "auto"; try { video.load(); } catch {}
  }
  const tryPlay = () => { if (document.hidden) return; const p = video.play(); if (p && p.catch) p.catch(() => {}); };
  tryPlay();
  video.addEventListener("canplay", tryPlay, { once: true });
  document.addEventListener("visibilitychange", () => { if (document.hidden) video.pause(); else tryPlay(); });
  const fine = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  if (fine && hero) {
    let tx = 0, ty = 0, cx = 0, cy = 0, raf = 0;
    const tick = () => {
      cx += (tx - cx) * 0.08; cy += (ty - cy) * 0.08;
      frame.style.setProperty("--hero-mx", (cx * -14).toFixed(2) + "px");
      frame.style.setProperty("--hero-my", (cy * -10).toFixed(2) + "px");
      if (hud) { hud.style.setProperty("--hud-x", (cx * 18).toFixed(2) + "px"); hud.style.setProperty("--hud-y", (cy * 12).toFixed(2) + "px"); }
      raf = (Math.abs(tx - cx) > 0.002 || Math.abs(ty - cy) > 0.002) ? requestAnimationFrame(tick) : 0;
    };
    const kick = () => { if (!raf) raf = requestAnimationFrame(tick); };
    hero.addEventListener("pointermove", e => {
      const r = hero.getBoundingClientRect();
      tx = (e.clientX - r.left) / r.width - 0.5;
      ty = (e.clientY - r.top) / r.height - 0.5;
      kick();
    }, { passive: true });
    hero.addEventListener("pointerleave", () => { tx = 0; ty = 0; kick(); });
  }
  let sraf = 0;
  const onScroll = () => {
    if (sraf) return;
    sraf = requestAnimationFrame(() => {
      sraf = 0;
      const hgt = (hero || stage).offsetHeight || 600;
      const p = Math.min(1, Math.max(0, window.scrollY / hgt));
      const e = 1 - Math.pow(1 - p, 2);
      par.style.setProperty("--hero-py", (e * hgt * 0.18).toFixed(2) + "px");
      par.style.setProperty("--hero-ps", (1.02 + e * 0.12).toFixed(4));
      stage.style.setProperty("--hero-fade", String(Math.max(0.15, 1 - p * 0.85).toFixed(3)));
      if (inner) { inner.style.setProperty("--hero-copy-y", (-e * 70).toFixed(2) + "px"); inner.style.setProperty("--hero-copy-o", String(Math.max(0, 1 - p * 1.35).toFixed(3))); }
      if (hud) { hud.style.setProperty("--hud-sy", (e * hgt * 0.1).toFixed(2) + "px"); hud.style.setProperty("--hud-o", String(Math.max(0, 1 - p * 1.6).toFixed(3))); }
      if (cue) cue.style.opacity = String(Math.max(0, 1 - p * 4).toFixed(3));
    });
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();
  const mo = M();
  if (mo) {
    mo.animate(stage, { opacity: [0, 1] }, { duration: 1.3, easing: [0.22, 1, 0.36, 1] });
    mo.animate(par, { transform: ["translate3d(0px, 0px, 0px) scale(1.12)", "translate3d(0px, 0px, 0px) scale(1.02)"] }, { duration: 2.2, easing: [0.22, 1, 0.36, 1] });
    if (hud) mo.animate(hud.querySelectorAll(".hud-pill"), { opacity: [0, 1], transform: ["translateY(14px)", "translateY(0px)"] }, { duration: 0.9, delay: mo.stagger(0.14, { startDelay: 0.55 }), easing: [0.22, 1, 0.36, 1] });
  }
}
function animateHero() {
  const mo = M(); if (!mo || reduce()) return;
  const els = [$(".hero-eyebrow"), $(".hero-tag"), $(".hero-chips"), $(".hero-actions")].filter(Boolean);
  mo.animate(els, { opacity: [0, 1], transform: ["translateY(22px)", "translateY(0px)"] }, { duration: 0.85, delay: mo.stagger(0.1, { startDelay: 0.25 }), easing: [0.22, 1, 0.36, 1] });
  const title = $(".hero-title");
  if (title) mo.animate(title, { opacity: [0, 1], transform: ["translateY(46px)", "translateY(0px)"], clipPath: ["inset(0% 0% 100% 0%)", "inset(0% 0% 0% 0%)"] }, { duration: 1.15, delay: 0.1, easing: [0.22, 1, 0.36, 1] });
  const rule = $(".hero-rule span");
  if (rule) mo.animate(rule, { transform: ["scaleX(0)", "scaleX(1)"], opacity: [0, 1] }, { duration: 0.9, delay: 0.45, easing: [0.22, 1, 0.36, 1] });
}
document.querySelectorAll(".lang-seg button").forEach(b => b.addEventListener("click", () => { lang = b.dataset.l; try { localStorage.setItem("barkot_lang", lang); } catch {} render(); if (DATA && DATA.settings && DATA.settings.phone) $("#calllink").textContent = UI[lang].call + " · " + DATA.settings.phone; }));
document.querySelectorAll(".sf-btn").forEach(b => b.addEventListener("click", () => { stationFilter = b.dataset.st; document.querySelectorAll(".sf-btn").forEach(x => x.classList.toggle("on", x === b)); render(); }));
$("#q").addEventListener("input", () => render());
$("#qclear")?.addEventListener("click", () => { $("#q").value = ""; $("#q").focus(); render(); });
$("#sig-prev")?.addEventListener("click", () => { $("#sig-grid")?.scrollBy({ left: -420, behavior: reduce() ? "auto" : "smooth" }); });
$("#sig-next")?.addEventListener("click", () => { $("#sig-grid")?.scrollBy({ left: 420, behavior: reduce() ? "auto" : "smooth" }); });
$("#cta-explore").addEventListener("click", e => { e.preventDefault(); const top = $("#cat-rail-wrap").getBoundingClientRect().top + window.scrollY - syncTopbarH(); window.scrollTo({ top, behavior: reduce() ? "auto" : "smooth" }); });
window.addEventListener("resize", () => { syncTopbarH(); const cur = document.querySelector("#mnav a.on"); if (cur) movePill(cur, true); }, { passive: true });
document.addEventListener("visibilitychange", () => { if (!document.hidden) loadMenu(false); });
(() => { try { const saved = localStorage.getItem("barkot_lang"); if (saved && UI[saved]) lang = saved; } catch {} syncTopbarH(); loadMenu(true).then(() => { animateHero(); bootCinema(); }); })();

(() => {
  const tb = document.getElementById("themebtn");
  if (!tb || !window.__theme) return;
  const paint = () => {
    const dark = window.__theme.get() === "dark";
    tb.textContent = dark ? "☀" : "☾";
    tb.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
  };
  paint();
  tb.addEventListener("click", () => {
    window.__theme.set(window.__theme.get() === "dark" ? "light" : "dark");
    paint();
  });
})();
