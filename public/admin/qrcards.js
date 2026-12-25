"use strict";
/* Admin → Menu QR: customer poster (A5/A4) + table cards (4 per A4 sheet). Screen UI here; print rules are in qrcards.css.
   While this tab is shown <body> carries .qr-print (+ .qr-m-poster / .qr-m-cards = what is on screen = what prints), so the global
   "print only the Z report" rule in tools.css no longer blanks the page. admin.js view() clears the classes when you leave the tab. */
(function () {
  const ORN = '<svg viewBox="0 0 100 100"><path d="M4 74V18Q4 4 18 4H74"/><path d="M9 56V22Q9 9 22 9H56"/><path d="M22 22C42 22 52 36 43 46C36 54 24 48 29 40C32 35 39 38 36 42"/><path d="M22 22C22 42 36 52 46 43C54 36 48 24 40 29C35 32 38 39 42 36"/><path d="M14 14C20 24 26 26 34 22"/><path d="M14 14C24 20 26 26 22 34"/><path d="M60 4C68 14 78 14 86 8"/><path d="M4 60C14 68 14 78 8 86"/><circle cx="4" cy="76" r="1.8"/><circle cx="76" cy="4" r="1.8"/><circle cx="22" cy="22" r="2.6"/><circle cx="88" cy="7" r="1.4"/><circle cx="7" cy="88" r="1.4"/></svg>';
  const TXT = { en: "Scan to see our menu", om: "Menyuu ilaaluuf koodii iskaan godhaa", am: "ሜኑውን ለማየት ስካን ያድርጉ" }; /* Oromo + Amharic lines as in the bi-fold */
  const LABEL_OK = /^[A-Za-z0-9 _-]{1,20}$/;
  const orn = cls => { const o = h("div", { class: "qp-orn " + cls }); o.innerHTML = ORN; return o; };
  const qrUrl = t => "/api/admin/qr.svg" + (t ? "?table=" + encodeURIComponent(t) : "");
  const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true });
  /* a varied set of real dish photos: one per section (menu order), then any other distinct photo */
  function pickPhotos(menu, n) {
    const secs = menu.sections.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0) || a.id - b.id), seen = new Set(), out = [], ok = i => i.photo && i.available !== false;
    for (const s of secs) { const it = menu.items.find(i => i.section_id === s.id && ok(i) && !seen.has(i.photo)); if (it) { seen.add(it.photo); out.push(it.photo); } }
    for (const i of menu.items) if (ok(i) && !seen.has(i.photo)) { seen.add(i.photo); out.push(i.photo); }
    return out.slice(0, n);
  }
  const photo = (src, k) => h("div", { class: "qp-ph p" + k }, h("img", { src, alt: "" }));
  const frame = () => [h("div", { class: "qp-frame" }), orn("tl"), orn("tr"), orn("bl"), orn("br")];
  const qrCard = t => h("div", { class: "qp-qr" }, h("i", { class: "c tl" }), h("i", { class: "c tr" }), h("i", { class: "c bl" }), h("i", { class: "c br" }), h("img", { src: qrUrl(t), alt: t ? "QR code for table " + t : "Menu QR code" }));
  const scan = () => [h("div", { class: "qp-en" }, h("span", null, TXT.en)), h("div", { class: "qp-am" }, h("span", null, TXT.am)), h("div", { class: "qp-om" }, h("span", null, TXT.om))];
  const brand = C => [h("img", { class: "qp-logo", src: C.logo, alt: "" }), h("div", { class: "qp-name" }, h("span", null, C.name))];
  /* poster(): default design, or the uploaded design (D = { has, s: settings, url }) in "replace" (design is the whole poster + QR on top) or "layer" (design behind the default poster) mode */
  function poster(C, size, D) {
    const P = C.photos, ph = [0, 1, 2, 3, 4, 5, 6, 7].filter(i => P[i]).map(i => photo(P[i], i + 1));
    if (!D || !D.has) return h("div", { class: "qp-wrap " + size }, h("div", { class: "qp poster" }, frame(), ph, brand(C), h("div", { class: "qp-div" }, h("i")), scan(), qrCard("")));
    const S = D.s, bg = h("img", { class: "qp-bg " + S.fit, src: D.url, alt: "", "data-design": "1" });
    if (S.mode === "layer") {
      return h("div", { class: "qp-wrap " + size }, h("div", { class: "qp poster custom layer" }, bg, h("div", { class: "qp-ov tint-" + S.tint, style: "opacity:" + (S.overlay / 100) }), frame(), S.show_photos ? ph : null, brand(C), h("div", { class: "qp-div" }, h("i")), scan(), qrCard("")));
    }
    /* replace: QR at an admin-chosen preset + size (outer size in design mm, 148 x 210 sheet), optional plate; logo / name / scan lines only if switched on */
    const sz = Math.round(148 * S.qr_size) / 100, M = 9, [vy, hx] = S.qr_pos === "center" ? ["center", "center"] : S.qr_pos.split("-").length === 2 ? S.qr_pos.split("-") : ["center", "center"];
    const x = { left: M, center: (148 - sz) / 2, right: 148 - M - sz }[hx], y = { top: M, center: (210 - sz) / 2, bottom: 210 - M - sz }[vy];
    const q = qrCard(""); q.classList.add("cust", "plate-" + S.qr_plate); q.style.cssText = "width:" + sz + "em;height:" + sz + "em;left:" + x + "em;top:" + y + "em;margin:0;padding:" + (S.qr_plate === "none" ? 0 : (sz * 0.085).toFixed(2)) + "em";
    const lg = h("img", { class: "qp-logo", src: C.logo, alt: "" }), nm = h("div", { class: "qp-name" }, h("span", null, C.name));
    return h("div", { class: "qp-wrap " + size }, h("div", { class: "qp poster custom replace" }, bg, S.show_logo ? lg : null, S.show_name ? nm : null, S.show_scan ? scan() : null, q));
  }
  function tcard(C, label, onRemove) {
    const P = [0, 2, 4, 6].map(i => C.photos[i]).filter(Boolean), cls = label.length > 10 ? " xl" : label.length > 5 ? " lg" : "";
    return h("div", { class: "tc-wrap" }, h("div", { class: "qp tcard" }, frame(), P.map((s, i) => photo(s, i + 1)), brand(C), h("div", { class: "tc-t" }, h("small", null, "Table"), h("b", { class: cls.trim() }, label)), scan(), qrCard(label)),
      onRemove ? h("button", { class: "qx-x noprint", type: "button", "aria-label": "Remove table " + label, onclick: onRemove }, "✕") : null);
  }
  /* wait for fonts + images so the first print is never missing a photo or the QR */
  async function ready(area) {
    try { await document.fonts.ready; } catch {}
    const imgs = [...area.querySelectorAll("img")];
    await Promise.all(imgs.map(i => i.complete ? 0 : new Promise(r => { i.addEventListener("load", r, { once: true }); i.addEventListener("error", r, { once: true }); })));
    await Promise.all(imgs.map(i => i.decode ? i.decode().catch(() => {}) : 0));
  }
  /* ---- Custom design controls (poster only). Everything auto-saves to the server (PUT /qr-design) so it survives reloads and other devices. ---- */
  const POSITIONS = [["top-left", "Top left"], ["top-center", "Top centre"], ["top-right", "Top right"], ["center-left", "Middle left"], ["center", "Centre"], ["center-right", "Middle right"], ["bottom-left", "Bottom left"], ["bottom-center", "Bottom centre"], ["bottom-right", "Bottom right"]];
  function designPanel({ api, D, DEF, err, redraw }) {
    const msg = h("div", { class: "qd-msg", role: "status" }), file = h("input", { type: "file", id: "qd-file", class: "hidden", "aria-label": "Choose your design file" }); /* no accept list: any file the browser can read */
    const status = h("p", { class: "hint" }), pageRow = h("div", { class: "row hidden" }), pageSel = h("select", { "aria-label": "PDF page" }); pageRow.append(h("div", null, h("label", null, "PDF page"), pageSel));
    let cur = null, timer = null, busy = false;
    const say = (t, bad) => { msg.replaceChildren(t ? h("div", { class: "msg " + (bad ? "err" : "okm"), role: bad ? "alert" : "status" }, t) : ""); };
    const save = () => { clearTimeout(timer); timer = setTimeout(async () => { try { await api("PUT", "/qr-design", { settings: D.s }); say("Saved ✓"); } catch (e) { say(e.message, true); } }, 450); };
    const set = (k, v) => { D.s[k] = v; redraw(); sync(); save(); };
    const seg = (key, opts) => { const b = h("div", { class: "qx-segs qd-seg", role: "group" }, opts.map(([v, t]) => h("button", { type: "button", class: "qx-seg", "data-v": v, "aria-pressed": "false", onclick: () => set(key, v) }, t))); b.dataset.key = key; return b; };
    const range = (key, lo, hi, unit) => { const o = h("output", null), i = h("input", { type: "range", min: lo, max: hi, step: 1, "aria-label": key }); i.dataset.key = key; i.addEventListener("input", () => { o.textContent = i.value + unit; set(key, Number(i.value)); }); return h("div", { class: "qd-range" }, i, o); };
    const chk = (key, text) => { const i = h("input", { type: "checkbox" }); i.dataset.key = key; i.addEventListener("change", () => set(key, i.checked)); return h("label", { class: "chk" }, i, " " + text); };
    const sel = (key, opts) => { const e = h("select", { "aria-label": key }, opts.map(([v, t]) => h("option", { value: v }, t))); e.dataset.key = key; e.addEventListener("change", () => set(key, e.value)); return e; };
    const posGrid = h("div", { class: "qd-pos", role: "group", "aria-label": "QR position" }, POSITIONS.map(([v, t]) => h("button", { type: "button", class: "qd-p", "data-v": v, "aria-label": t, "aria-pressed": "false", title: t, onclick: () => set("qr_pos", v) }, h("i"))));
    const modeSeg = seg("mode", [["replace", "Replace — my design is the whole poster"], ["layer", "Layer — my design behind the standard poster"]]);
    const repBox = h("div", { class: "qd-box", "data-for": "replace" }, h("label", null, "QR position"), posGrid, h("label", null, "QR size"), range("qr_size", 15, 70, " %"), h("label", null, "Plate behind the QR"), sel("qr_plate", [["cream", "Cream, rounded (best for scanning)"], ["white", "White, rounded"], ["none", "No plate"]]),
      h("label", null, "Also show on top of my design"), h("div", { class: "qd-chk" }, chk("show_logo", "Logo"), chk("show_name", "Cafe name"), chk("show_scan", "Scan lines (3 languages)")));
    const layBox = h("div", { class: "qd-box", "data-for": "layer" }, h("label", null, "Fade over my design (keeps the text readable)"), range("overlay", 0, 90, " %"), h("label", null, "Fade colour"), sel("tint", [["cream", "Cream"], ["white", "White"], ["orange", "Dark orange"], ["dark", "Near black"]]), chk("show_photos", "Show the dish photo strip"));
    const fitSel = sel("fit", [["cover", "Fill the sheet (crop edges if needed)"], ["contain", "Show the whole design (cream margins)"]]);
    const body = h("div", { class: "qd-body" }, h("label", null, "How to use it"), modeSeg, h("label", null, "Fit"), fitSel, repBox, layBox);
    const pickBtn = h("button", { class: "btn", type: "button", onclick: () => file.click() }, "Upload design"), rmBtn = h("button", { class: "btn grey", type: "button", onclick: remove }, "Remove (use standard poster)");
    function sync() {
      const has = D.has; body.classList.toggle("hidden", !has); rmBtn.classList.toggle("hidden", !has); pickBtn.textContent = has ? "Replace file…" : "Upload design";
      status.textContent = has ? "Your design is used for the printed poster (" + (D.mime || "image") + ", " + Math.max(1, Math.round(D.bytes / 1024)) + " KB). Remove it to go back to the standard poster." : "Standard poster. Upload your own design (image or PDF) to print that instead.";
      for (const e of body.querySelectorAll("[data-key]")) { const k = e.dataset.key, v = D.s[k]; if (e.classList.contains("qd-seg")) e.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.v === v))), e.querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.v === v)); else if (e.type === "checkbox") e.checked = !!v; else if (e.type === "range") { e.value = v; e.nextSibling.textContent = v + (k === "qr_size" || k === "overlay" ? " %" : ""); } else e.value = v; }
      posGrid.querySelectorAll("button").forEach(b => { b.setAttribute("aria-pressed", String(b.dataset.v === D.s.qr_pos)); b.classList.toggle("on", b.dataset.v === D.s.qr_pos); });
      repBox.classList.toggle("hidden", D.s.mode !== "replace"); layBox.classList.toggle("hidden", D.s.mode !== "layer");
    }
    async function send(page) {
      if (busy || !cur) return; busy = true; pickBtn.disabled = true; say("Preparing your design…");
      try {
        const blob = await cur.toBlob(page); say("Uploading " + Math.round(blob.size / 1024) + " KB…");
        await api("PUT", "/qr-design-image", undefined, blob); await api("PUT", "/qr-design", { settings: D.s });
        D.has = true; D.mime = blob.type; D.bytes = blob.size; D.url = "/api/admin/qr-design-image?v=" + Date.now(); redraw(); sync(); say("Design uploaded ✓" + (cur.pdf && cur.pages > 1 ? " (PDF page " + page + " of " + cur.pages + ")" : ""));
      } catch (e) { say(e.friendly || e.status ? e.message : "Upload failed: " + e.message, true); }
      finally { busy = false; pickBtn.disabled = false; }
    }
    file.addEventListener("change", async () => {
      const f = file.files && file.files[0]; file.value = ""; if (!f) return; say("Reading " + f.name + "…");
      try {
        if (cur) cur.close(); cur = null; cur = await QRDesignFile.open(f);
        pageSel.replaceChildren(...Array.from({ length: cur.pages }, (_, i) => h("option", { value: i + 1 }, "Page " + (i + 1) + " of " + cur.pages))); pageRow.classList.toggle("hidden", !(cur.pdf && cur.pages > 1));
        if (cur.pdf && cur.pages > 1) say("This PDF has " + cur.pages + " pages — using page 1. Pick another page below if you want a different one.");
        await send(1);
      } catch (e) { say(e.message, true); }
    });
    pageSel.addEventListener("change", () => send(Number(pageSel.value)));
    async function remove() { const ok = await dlg({ title: "Use the standard poster?", desc: "Your uploaded design will be deleted from the server. The standard Barkot poster is printed again.", danger: true, ok: "Remove design", icon: "!" }); if (!ok) return; try { await api("DELETE", "/qr-design"); D.has = false; D.url = ""; D.s = Object.assign({}, DEF); if (cur) { cur.close(); cur = null; } pageRow.classList.add("hidden"); redraw(); sync(); say("Back to the standard poster ✓"); } catch (e) { say(e.message, true); } }
    const el = h("div", { class: "qd" }, h("h4", null, "Custom design (optional)"), status, h("div", { class: "row" }, pickBtn, rmBtn, file), pageRow, msg, body);
    D.s = Object.assign({}, DEF, D.s); sync(); return el;
  }
  const MODES = ["poster", "cards"];
  const PG = ["qr-pg-a5", "qr-pg-a4", "qr-pg-cards"]; /* named @page (size) must sit on <html>: on a child it would force a blank first page */
  function setMode(m, size) { document.body.classList.add("qr-print"); for (const k of MODES) document.body.classList.toggle("qr-m-" + k, k === m); const pg = m === "cards" ? "qr-pg-cards" : "qr-pg-" + (size || "a5"); for (const c of PG) document.documentElement.classList.toggle(c, c === pg); }
  window.QRX = {
    clear() { document.body.classList.remove("qr-print", "qr-m-poster", "qr-m-cards"); document.documentElement.classList.remove(...PG); },
    async render(body, o) {
      const api = o.api, S = o.settings, err = h("div");
      let menu = { sections: [], items: [] }; try { menu = await api("GET", "/menu"); } catch {}
      const C = { name: (S.cafe_name || "BARKOT CAFE").toUpperCase(), logo: S.logo_upload ? "/uploads/" + S.logo_upload : "/admin/bifold/logo.png", photos: pickPhotos(menu, 8) };
      const D = { has: false, s: {}, url: "", mime: "", bytes: 0 }; let DEF = {};
      try { const d = await api("GET", "/qr-design"); DEF = d.defaults; D.s = d.settings; D.has = d.has_image; D.mime = d.mime; D.bytes = d.bytes; D.url = d.has_image ? "/api/admin/qr-design-image?v=" + encodeURIComponent(d.updated_at || "0") : ""; } catch { D.s = {}; }
      const st = { mode: "poster", size: "a5", labels: [] }, root = h("section", { class: "qx", "data-m": "poster" });
      const posterBox = h("div", { class: "qx-poster" }), cardsBox = h("div", { class: "qx-cards" }), cardsList = h("div", { class: "qc-list" });
      const drawPoster = () => posterBox.replaceChildren(poster(C, st.size, D));
      const drawCards = () => {
        st.labels.sort(natural); const sheets = [];
        for (let i = 0; i < st.labels.length; i += 4) sheets.push(h("div", { class: "qc-sheet" }, st.labels.slice(i, i + 4).map(l => tcard(C, l, () => { st.labels = st.labels.filter(x => x !== l); drawCards(); }))));
        cardsList.replaceChildren(...(sheets.length ? sheets : [h("p", { class: "hint noprint" }, "No cards yet — add a table number above, or press “Add all tables”.")]));
        count.textContent = st.labels.length ? st.labels.length + " card" + (st.labels.length === 1 ? "" : "s") + " · " + Math.ceil(st.labels.length / 4) + " A4 sheet" + (st.labels.length > 4 ? "s" : "") : "";
      };
      const addLabel = t => { t = String(t).trim(); if (!t) return; if (!LABEL_OK.test(t)) return flash(err, "Table label: letters, numbers, space, - or _ (max 20)"); if (!st.labels.includes(t)) st.labels.push(t); err.replaceChildren(); };
      const nt = h("input", { placeholder: "Table label, e.g. 5", "aria-label": "Table label", maxlength: 20 }), count = h("span", { class: "hint" });
      const addBtn = h("button", { class: "btn", type: "button", onclick: () => { addLabel(nt.value); nt.value = ""; drawCards(); } }, "Add card");
      nt.addEventListener("keydown", e => { if (e.key === "Enter") addBtn.click(); });
      const allBtn = h("button", { class: "btn sec", type: "button", onclick: async () => { try { const r = await api("GET", "/tables"); r.tables.filter(t => t.active).forEach(t => addLabel(t.label)); drawCards(); } catch (e) { flash(err, e.message); } } }, "Add all tables");
      const clrBtn = h("button", { class: "btn grey", type: "button", onclick: () => { st.labels = []; drawCards(); } }, "Clear");
      const sizeSel = h("select", { "aria-label": "Poster size" }, [["a5", "A5 (148 × 210 mm)"], ["a4", "A4 (210 × 297 mm)"]].map(([v, t]) => h("option", { value: v }, t)));
      sizeSel.addEventListener("change", () => { st.size = sizeSel.value; drawPoster(); setMode(st.mode, st.size); });
      const printBtn = h("button", { class: "btn", type: "button" }, "Print");
      printBtn.addEventListener("click", async () => { printBtn.disabled = true; try { setMode(st.mode, st.size); await ready(st.mode === "poster" ? posterBox : cardsBox); window.print(); } finally { printBtn.disabled = false; } });
      const segs = MODES.map(m => h("button", { type: "button", class: "qx-seg" + (m === st.mode ? " on" : ""), "aria-pressed": String(m === st.mode), onclick: () => switchTo(m) }, m === "poster" ? "Menu QR poster" : "Table cards"));
      const dz = designPanel({ api, D, DEF, err, redraw: drawPoster });
      const pc = h("div", null, h("div", { class: "row" }, h("div", null, h("label", null, "Paper size"), sizeSel)), dz), cc = h("div", { class: "row" }, nt, addBtn, allBtn, clrBtn, count);
      const hint = h("p", { class: "hint" });
      function switchTo(m) {
        st.mode = m; root.dataset.m = m; setMode(m, st.size); segs.forEach((b, i) => { const on = MODES[i] === m; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
        pc.classList.toggle("hidden", m !== "poster"); cc.classList.toggle("hidden", m !== "cards");
        printBtn.textContent = m === "poster" ? "Print poster" : "Print table cards";
        hint.textContent = m === "poster" ? "Prints one page in full colour (A5 by default). Customers scan the QR to open the menu." : "Four cards per A4 sheet (A6 each) — cut along the dashed lines. Each QR opens the menu for that table.";
      }
      cardsBox.append(cardsList);
      root.append(h("div", { class: "panel qx-ui noprint" }, h("h3", null, "Menu QR"), h("div", { class: "qx-segs", role: "group", "aria-label": "What to print" }, segs), pc, cc, err, h("div", { class: "row" }, printBtn), hint), posterBox, cardsBox);
      body.append(root); drawPoster(); drawCards(); switchTo("poster");
    }
  };
})();
