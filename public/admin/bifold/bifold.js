/* Bi-fold print menu: merges LIVE dishes/sections with the stored print-only content and builds the sheet (DOM only, text via textContent).
   Shared by the admin editor (preview) and print.html (output). No inline styles/scripts (CSP). */
"use strict";
(function () {
  const ORN = '<svg viewBox="0 0 100 100"><path d="M4 74V18Q4 4 18 4H74"/><path d="M9 56V22Q9 9 22 9H56"/><path d="M22 22C42 22 52 36 43 46C36 54 24 48 29 40C32 35 39 38 36 42"/><path d="M22 22C22 42 36 52 46 43C54 36 48 24 40 29C35 32 38 39 42 36"/><path d="M14 14C20 24 26 26 34 22"/><path d="M14 14C24 20 26 26 22 34"/><path d="M60 4C68 14 78 14 86 8"/><path d="M4 60C14 68 14 78 8 86"/><circle cx="4" cy="76" r="1.8"/><circle cx="76" cy="4" r="1.8"/><circle cx="22" cy="22" r="2.6"/><circle cx="88" cy="7" r="1.4"/><circle cx="7" cy="88" r="1.4"/></svg>';
  const cap = s => s.slice(0, 1).toUpperCase() + s.slice(1);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const DISH_FIELDS = ["name_en", "name_om", "name_am", "description_en", "price"];

  /* content = stored print content merged over server defaults; live = {sections, items, hide_unavailable, logo, custom_logo} */
  function merge(defaults, stored) {
    const c = JSON.parse(JSON.stringify(defaults));
    if (stored) for (const k of Object.keys(c)) if (stored[k] !== undefined) c[k] = k === "vat" ? Object.assign(c.vat, stored.vat) : JSON.parse(JSON.stringify(stored[k]));
    return c;
  }

  /* Returns { left:[sec], right:[sec], hidden:[sec] }; sec = {id,live,title:{en,om,am},hide,photo,items:[dish]};
     dish = {id,live,name_en,name_om,name_am,description_en,price,hide,over:{field:true}}. Anything deleted from the dishes tables simply is not in live, so its overrides are ignored. */
  function resolve(content, live) {
    const secs = live.sections.filter(s => s.visible !== false);
    const byId = new Map(secs.map(s => [s.id, s]));
    const itemsBy = new Map();
    for (const i of live.items) { if (!byId.has(i.section_id)) continue; if (live.hide_unavailable && i.available === false) continue; if (!itemsBy.has(i.section_id)) itemsBy.set(i.section_id, []); itemsBy.get(i.section_id).push(i); }
    const build = s => {
      const so = content.sec[s.id] || {}, list = (itemsBy.get(s.id) || []).slice();
      const ord = content.order[s.id] || [], pos = new Map(ord.map((id, ix) => [id, ix]));
      list.sort((a, b) => { const pa = pos.has(a.id), pb = pos.has(b.id); if (pa && pb) return pos.get(a.id) - pos.get(b.id); if (pa !== pb) return pa ? -1 : 1; return 0; });
      const items = list.map(i => { const o = content.dish[i.id] || {}, d = { id: i.id, live: i, hide: !!o.hide, over: {} };
        for (const f of DISH_FIELDS) { const lv = f === "price" ? String(i.price) : (i[f] || ""); if (o[f] !== undefined && o[f] !== lv) { d[f] = o[f]; d.over[f] = true; } else d[f] = lv; }
        return d; });
      const t = {}; for (const f of ["name_en", "name_om", "name_am"]) t[f] = so[f] !== undefined && so[f] !== s[f] ? so[f] : (s[f] || "");
      const ph = items.find(x => !x.hide && x.live.photo);
      return { id: s.id, live: s, hide: !!so.hide, title: t, titleOver: { name_en: t.name_en !== (s.name_en || ""), name_om: t.name_om !== (s.name_om || ""), name_am: t.name_am !== (s.name_am || "") }, photo: ph ? ph.live.photo : "", items };
    };
    const order = secs.slice().sort((a, b) => (a.sort - b.sort) || (a.id - b.id)).map(s => s.id);
    let L, R;
    if (content.pages) { L = content.pages.left.filter(id => byId.has(id)); R = content.pages.right.filter(id => byId.has(id) && !L.includes(id)); for (const id of order) if (!L.includes(id) && !R.includes(id)) R.push(id); }
    else { const n = Math.ceil(order.length / 2); L = order.slice(0, n); R = order.slice(n); }
    const m = id => build(byId.get(id));
    const left = L.map(m), right = R.map(m);
    return { left, right, hidden: left.concat(right).filter(s => s.hide) };
  }

  function dishNode(d) {
    const e = el("div", "dish"), l1 = el("div", "l1"); l1.append(el("span", "n", cap(d.name_en.trim())), el("i", "dots"), el("span", "p", d.price));
    e.append(l1);
    const om = d.name_om.trim(), am = d.name_am.replace(/\s+/g, " ").trim();
    if (om || am) { const a = el("div", "a"); if (om) { a.append(el("b", null, om)); if (am) a.append(" · " + am); } else a.append(am); e.append(a); }
    if (d.description_en.trim()) e.append(el("div", "d", d.description_en.trim()));
    return e;
  }
  function secHead(s, cont) {
    const h = el("div", "sh"), t = el("div", "t");
    t.append(el("div", "en", cap(s.title.name_en) + (cont ? " (cont.)" : "")));
    const sub = [s.title.name_om, s.title.name_am].filter(Boolean).join(" \u00b7 "); if (sub) t.append(el("div", "am", sub));
    h.append(t); if (s.photo) { const i = el("img", "cp"); i.alt = ""; i.src = s.photo; h.append(i); }
    return h;
  }
  function secNode(s, items, cont) {
    const e = el("div", "sec"); e.append(secHead(s, cont));
    for (const d of (items || s.items.filter(x => !x.hide))) e.append(dishNode(d));
    return e;
  }
  function pageNode(side, secs, c, live) {
    const p = el("div", "page " + side); p.append(el("div", "frame"));
    for (const k of ["tl", "tr", "bl", "br"]) { const o = el("div", "orn " + k); o.innerHTML = ORN; p.append(o); }
    const head = el("div", "head");
    if (side === "l") {
      const lg = el("img", "logo"); lg.alt = ""; lg.src = live.custom_logo ? live.logo : "/admin/bifold/logo.png";
      const mt = el("div"); mt.append(el("div", "menu-t", c.title));
      const r = el("div", "hr"); r.append(el("div", "nm", c.brand), el("div", "tag", c.tag_left));
      head.append(lg, mt, r);
    } else {
      const a = el("div"); a.append(el("div", "nm", c.brand), el("div", "tag", c.tag_right));
      const sb = el("div", "scanbox"), tx = el("div"); tx.append(el("div", "sc1", c.scan_en), el("div", "sc2", c.scan_am), el("div", "sc3", c.scan_om));
      const qc = el("div", "qrcard"), qi = el("img"); qi.alt = ""; qi.src = "/admin/bifold/qr.svg"; qc.append(qi); sb.append(tx, qc);
      head.append(a, sb);
    }
    p.append(head);
    const cont = el("div", "cont"); for (const s of secs) if (!s.hide) cont.append(secNode(s)); p.append(cont);
    p.append(el("div", "foot", c.footer));
    if (c.vat.show) { const v = el("div", "vat"); if (c.vat.text) v.append(c.vat.text); if (c.vat.strong) v.append(el("b", null, (c.vat.text ? "\u00a0 " : "") + c.vat.strong)); p.append(v); }
    return p;
  }
  /* Builds the spread element (class "bf": left page then right page). */
  function render(content, live, model) {
    const m = model || resolve(content, live), root = el("div", "bf");
    root.style.setProperty("--u", String(content.size)); /* CSSOM: allowed by the CSP */
    root.append(pageNode("l", m.left, content, live), pageNode("r", m.right, content, live));
    return root;
  }
  /* Overflow: a half page overflows when its columns spill sideways (extra columns) - call after fonts + layout. */
  function overflow(root) { return [...root.querySelectorAll(".cont")].map(c => c.scrollWidth > c.clientWidth + 1); }
  function images(root) { return Promise.all([...root.querySelectorAll("img")].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))); }


  window.Bifold = { merge, resolve, render, overflow, images, DISH_FIELDS };
})();
