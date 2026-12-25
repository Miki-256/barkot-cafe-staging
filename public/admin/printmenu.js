/* Admin tab "Print menu": edit the bi-fold print menu. Dishes + sections come LIVE from the Dishes/Sections tabs; only print-specific
   text, layout and per-dish print overrides are stored (GET/PUT/DELETE /api/admin/print-menu). Uses h(), api, flash, field, dlg from admin.js / common.js. */
"use strict";
const PM = { content: null, saved: "", defaults: null, live: null, fmt: "a3", zoom: "fit", tm: null };
try { const f = localStorage.getItem("barkot_pm_fmt"); if (f === "a4" || f === "a4b") PM.fmt = f; else if (f === "a4h") PM.fmt = "a4b"; } catch {}

const pmJ = () => JSON.stringify(PM.content);
const pmDirty = () => pmJ() !== PM.saved;
const pmClone = o => JSON.parse(JSON.stringify(o));

async function pmLoad(keepDraft) {
  const d = await api("GET", "/print-menu");
  PM.defaults = d.defaults; PM.live = d.live;
  if (!keepDraft || !PM.content) { PM.content = Bifold.merge(d.defaults, d.content); PM.saved = pmJ(); }
}
const pmModel = () => Bifold.resolve(PM.content, PM.live);
const pmItem = id => PM.live.items.find(i => i.id === id);
const pmLiveVal = (i, f) => f === "price" ? String(i.price) : (i[f] || "");

async function printmenu(body, err) {
  await pmLoad(true);
  const C = () => PM.content;
  const msg = h("div"), warn = h("div"), state = h("span", { class: "hint pm-state" });
  const prevWrap = h("div", { class: "pm-prev" }), prevBox = h("div", { class: "pm-scale" }); prevWrap.append(prevBox);
  const lists = h("div"), texts = h("div");
  let root = null, seq = 0;

  const fitPreview = () => {
    if (!root || !document.body.contains(prevWrap)) return;
    const base = 420 * 96 / 25.4, hh = 297 * 96 / 25.4, avail = prevWrap.clientWidth || 800;
    const s = PM.zoom === "fit" ? Math.min(1, avail / base) : Number(PM.zoom);
    root.style.transformOrigin = "0 0"; root.style.transform = "scale(" + s + ")";
    prevBox.style.width = Math.round(base * s) + "px"; prevBox.style.height = Math.round(hh * s) + "px";
  };
  const upState = () => { state.textContent = pmDirty() ? "● Unsaved changes" : "All changes saved"; state.classList.toggle("pm-dirty", pmDirty()); };
  async function drawPreview() {
    const my = ++seq;
    root = Bifold.render(C(), PM.live, pmModel()); root.classList.toggle("pm-a4", PM.fmt !== "a3");
    prevBox.replaceChildren(root); fitPreview(); upState();
    try { await document.fonts.ready; await Bifold.images(root); } catch {}
    if (my !== seq || !document.body.contains(prevWrap)) return;
    const ov = Bifold.overflow(root), names = ["left", "right"].filter((_, i) => ov[i]);
    warn.replaceChildren(...(names.length ? [h("div", { class: "msg err", role: "alert" }, "⚠ The " + names.join(" and ") + " page " + (names.length > 1 ? "have" : "has") + " more content than fits and would be cut off. Lower “Text size”, move a section to the other page, or hide some dishes in print.")] : []));
  }
  const later = () => { upState(); clearTimeout(PM.tm); PM.tm = setTimeout(drawPreview, 250); };

  /* ---- text fields ---- */
  const tf = (label, key, max, sub) => { const o = sub ? C()[sub] : C(); const i = h("input", { type: "text", maxlength: max, value: o[key], "aria-label": label, oninput: () => { o[key] = i.value; later(); } }); return field(label, i); };
  const buildTexts = () => {
    const v = C().vat, show = h("input", { type: "checkbox", id: "pmvat", checked: v.show, onchange: e => { v.show = e.target.checked; later(); } });
    if (v.show) show.checked = true; else show.checked = false;
    const size = h("input", { type: "number", min: 0.6, max: 1.4, step: 0.01, value: C().size, "aria-label": "Text size", oninput: e => { const n = Number(e.target.value); if (n >= 0.6 && n <= 1.4) { C().size = Math.round(n * 100) / 100; later(); } } });
    texts.replaceChildren(h("div", { class: "panel" }, h("h3", null, "Text on the menu"),
      h("p", { class: "hint" }, "Everything printed that is not a dish. Dishes and prices come from the Dishes tab automatically."),
      h("div", { class: "row" }, tf("Brand name", "brand", 60), tf("Menu title (left page, large script)", "title", 30)),
      h("div", { class: "row" }, tf("Left page tagline", "tag_left", 70), tf("Right page tagline", "tag_right", 70)),
      h("div", { class: "row" }, tf("Scan the code – English", "scan_en", 60), tf("Scan the code – Amharic", "scan_am", 60), tf("Scan the code – Afaan Oromo", "scan_om", 70)),
      h("div", { class: "row" }, tf("Footer text (both pages)", "footer", 70), field("Text size (1 = normal; lower to fit more)", size)),
      h("h4", { class: "pm-h4" }, "“ALL INCLUSIVE VAT” badge (same on both pages)"),
      h("div", { class: "row" }, h("label", { class: "pm-chk", for: "pmvat" }, show, " Show the badge on both pages"), tf("Badge text", "text", 40, "vat"), tf("Badge bold part", "strong", 30, "vat"))));
  };

  /* ---- layout mutators (all structural: redraw lists + preview) ---- */
  const ids = a => a.map(s => s.id);
  const setPages = (l, r) => { C().pages = { left: l, right: r }; };
  const redraw = () => { buildLists(); later(); };
  const moveSec = (m, side, i, d) => { const l = ids(m.left), r = ids(m.right), a = side === "left" ? l : r, j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; setPages(l, r); redraw(); };
  const otherPage = (m, side, i) => { const l = ids(m.left), r = ids(m.right), from = side === "left" ? l : r, to = side === "left" ? r : l, [id] = from.splice(i, 1); if (side === "left") to.unshift(id); else to.push(id); setPages(l, r); redraw(); };
  const setSecTitle = (s, f, val) => { const o = C().sec[s.id] || (C().sec[s.id] = {}); if (val === (s.live[f] || "")) delete o[f]; else o[f] = val; if (!Object.keys(o).length) delete C().sec[s.id]; };
  const setSecHide = (s, hide) => { const o = C().sec[s.id] || (C().sec[s.id] = {}); if (hide) o.hide = true; else delete o.hide; if (!Object.keys(o).length) delete C().sec[s.id]; };
  const setDish = (d, f, val) => { const o = C().dish[d.id] || (C().dish[d.id] = {}); if (val === pmLiveVal(d.live, f)) delete o[f]; else o[f] = val; if (!Object.keys(o).length) delete C().dish[d.id]; };
  const setDishHide = (d, hide) => { const o = C().dish[d.id] || (C().dish[d.id] = {}); if (hide) o.hide = true; else delete o.hide; if (!Object.keys(o).length) delete C().dish[d.id]; };
  const resetDish = d => { const o = C().dish[d.id]; if (!o) return; for (const f of Bifold.DISH_FIELDS) delete o[f]; if (!Object.keys(o).length) delete C().dish[d.id]; redraw(); };
  const moveDish = (s, i, d) => { const a = ids(s.items), j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; C().order[s.id] = a; redraw(); };

  const dishRow = (s, d, i, n) => {
    const inp = (f, label, cls, max) => { const x = h("input", { type: "text", class: cls + (d.over[f] ? " pm-ovr" : ""), maxlength: max, value: d[f], "aria-label": label + " – " + (d.live.name_en || d.live.name_om), oninput: () => { setDish(d, f, x.value); x.classList.toggle("pm-ovr", x.value !== pmLiveVal(d.live, f)); const any = Bifold.DISH_FIELDS.some(k => (C().dish[d.id] || {})[k] !== undefined); rb.hidden = !any; badge.hidden = !any; later(); } }); return x; };
    const rb = h("button", { type: "button", class: "btn sm grey", onclick: () => resetDish(d) }, "↺ Reset to dish value"), badge = h("span", { class: "pm-badge" }, "print override");
    const anyOver = Object.keys(d.over).length > 0; rb.hidden = !anyOver; badge.hidden = !anyOver;
    const hide = h("input", { type: "checkbox", "aria-label": "Print this dish", onchange: e => { setDishHide(d, !e.target.checked); redraw(); } }); hide.checked = !d.hide;
    return h("div", { class: "pm-dish" + (d.hide ? " pm-off" : "") },
      h("div", { class: "pm-mv" }, h("button", { type: "button", class: "btn sm grey", "aria-label": "Move up", disabled: i === 0, onclick: () => moveDish(s, i, -1) }, "▲"), h("button", { type: "button", class: "btn sm grey", "aria-label": "Move down", disabled: i === n - 1, onclick: () => moveDish(s, i, 1) }, "▼")),
      h("div", { class: "pm-f" },
        h("div", { class: "pm-names" }, inp("name_en", "English name", "pm-en", 80), inp("name_om", "Afaan Oromo name", "pm-om", 80), inp("name_am", "Amharic name", "pm-am", 80), inp("price", "Price", "pm-price", 14)),
        inp("description_en", "English description", "pm-desc", 300),
        h("div", { class: "pm-acts" }, h("label", { class: "pm-chk" }, hide, " Print this dish"), badge, rb)));
  };
  const secCard = (m, side, s, i, n) => {
    const t = (f, label) => { const x = h("input", { type: "text", maxlength: 80, class: s.titleOver[f] ? "pm-ovr" : "", value: s.title[f], "aria-label": label + " – section", oninput: () => { setSecTitle(s, f, x.value); x.classList.toggle("pm-ovr", x.value !== (s.live[f] || "")); later(); } }); return field(label, x); };
    const hide = h("input", { type: "checkbox", "aria-label": "Print this section", onchange: e => { setSecHide(s, !e.target.checked); redraw(); } }); hide.checked = !s.hide;
    const shown = s.items.filter(d => !d.hide).length;
    const anyT = Object.values(s.titleOver).some(Boolean);
    return h("details", { class: "pm-sec" + (s.hide ? " pm-off" : ""), open: false },
      h("summary", null, h("b", null, s.title.name_en || s.title.name_om || "Section"), h("span", { class: "hint" }, "  " + shown + " of " + s.items.length + " dishes printed" + (s.hide ? " · section hidden" : ""))),
      h("div", { class: "pm-secbar" },
        h("button", { type: "button", class: "btn sm grey", disabled: i === 0, onclick: () => moveSec(m, side, i, -1) }, "▲ Up"), h("button", { type: "button", class: "btn sm grey", disabled: i === n - 1, onclick: () => moveSec(m, side, i, 1) }, "▼ Down"),
        h("button", { type: "button", class: "btn sm grey", onclick: () => otherPage(m, side, i) }, side === "left" ? "→ Move to right page" : "← Move to left page"),
        h("label", { class: "pm-chk" }, hide, " Print this section"),
        C().order[s.id] ? h("button", { type: "button", class: "btn sm grey", onclick: () => { delete C().order[s.id]; redraw(); } }, "↺ Dish order from Dishes tab") : null),
      h("div", { class: "row" }, t("name_en", "Title (English)"), t("name_om", "Title (Afaan Oromo)"), t("name_am", "Title (Amharic)")),
      anyT ? h("p", { class: "hint" }, "Orange fields differ from the Sections tab (print-only). Clear them to the original text to remove the override.") : null,
      h("div", { class: "pm-dishes" }, s.items.map((d, k) => dishRow(s, d, k, s.items.length))));
  };
  const buildLists = () => {
    const open = new Set([...lists.querySelectorAll("details.pm-sec[open]")].map(x => x.dataset.k)), m = pmModel();
    const col = (side, title, arr) => h("div", { class: "panel" }, h("h3", null, title), arr.length ? arr.map((s, i) => { const c = secCard(m, side, s, i, arr.length); c.dataset.k = s.id; if (open.has(String(s.id))) c.open = true; return c; }) : h("p", { class: "hint" }, "No sections on this page."));
    lists.replaceChildren(
      h("div", { class: "panel pm-note" }, h("h3", null, "Pages, sections and dishes"), h("p", { class: "hint" }, "The list below is read live from the Dishes and Sections tabs: add, edit, delete, reorder or re-price a dish there and it appears here and on the print automatically (use ↻ Refresh after changing them in another window). New sections join the right page. Changes made here are print-only overrides and never touch the app menu."), h("p", { class: "hint" }, "Fields shaded orange are print overrides. “Reset to dish value” puts the dish's own text/price back.")),
      col("left", "Left page", m.left), col("right", "Right page", m.right));
    lists.querySelectorAll("details.pm-sec").forEach(d => { if (d.dataset.k === undefined) d.dataset.k = ""; });
  };

  /* ---- toolbar ---- */
  const save = async () => { try { await api("PUT", "/print-menu", { content: C() }); PM.saved = pmJ(); upState(); flash(msg, "Saved. The printed menu now uses these texts and layout.", true); return true; } catch (e) { if (e.status === 401) { showLogin(); return false; } flash(msg, e.message); return false; } };
  const fmtSel = h("select", { id: "pmfmt", "aria-label": "Print format", onchange: e => { PM.fmt = e.target.value; try { localStorage.setItem("barkot_pm_fmt", PM.fmt); } catch {} fmtNote.textContent = fmtText(); root && root.classList.toggle("pm-a4", PM.fmt !== "a3"); } },
    h("option", { value: "a3" }, "A3 landscape – 1 page (bi-fold spread)"), h("option", { value: "a4" }, "A4 portrait – 2 pages (left, then right)"), h("option", { value: "a4b" }, "Same as my PDF (2 pages)"));
  fmtSel.value = PM.fmt;
  const fmtText = () => PM.fmt === "a3" ? "Prints ONE A3 landscape page with both halves side by side." : PM.fmt === "a4" ? "Prints TWO A4 portrait pages, not scaled: page 1 = left half, page 2 = right half." : "Prints two full pages, one complete menu page per sheet, text size and layout identical to the 2-page A4 option (the PDF you sent).";
  const fmtNote = h("div", { class: "hint" }, fmtText());
  const zoomSel = h("select", { "aria-label": "Preview zoom", onchange: e => { PM.zoom = e.target.value; fitPreview(); } }, [["fit", "Fit width"], ["0.5", "50%"], ["0.75", "75%"], ["1", "100%"]].map(([v, t]) => h("option", { value: v }, t)));
  zoomSel.value = PM.zoom;
  const printBtn = h("button", { type: "button", class: "btn", id: "pmprint", onclick: async () => {
    const w = window.open("", "_blank"); /* opened synchronously so pop-up blockers allow it */
    if (pmDirty() && !(await save())) { if (w) w.close(); return; }
    const url = "/admin/bifold/print.html?fmt=" + PM.fmt;
    if (w) w.location.href = url; else flash(msg, "Your browser blocked the print window. Allow pop-ups for this site, or open " + url);
  } }, "🖨 Print / Save as PDF");
  const bar = h("div", { class: "panel pm-bar" },
    h("div", { class: "row" },
      h("button", { type: "button", class: "btn", id: "pmsave", onclick: save }, "💾 Save"),
      h("button", { type: "button", class: "btn sec", id: "pmreset", onclick: async () => { const r = await dlg({ title: "Reset print menu to default?", desc: "Texts, VAT badge, page layout, dish order and all print overrides go back to the defaults. Dishes and prices in the app are not changed.", icon: "↺", danger: true, ok: "Reset to default", cancel: "Keep editing", onOk: async () => { await api("DELETE", "/print-menu"); } }); if (r === null || r === undefined) return; await pmLoad(false); buildTexts(); buildLists(); drawPreview(); flash(msg, "Print menu reset to default.", true); } }, "↺ Reset to default"),
      h("button", { type: "button", class: "btn grey", id: "pmrefresh", onclick: async () => { try { await pmLoad(true); buildLists(); drawPreview(); flash(msg, "Refreshed from the Dishes tab.", true); } catch (e) { flash(msg, e.message); } } }, "↻ Refresh dishes"),
      h("div", null, h("label", { for: "pmfmt" }, "Print format"), fmtSel), printBtn),
    state);
  const info = h("div", null, fmtNote, msg, warn);

  body.append(h("h3", { class: "pm-title" }, "Print menu (bi-fold)"), bar, info,
    h("div", { class: "panel" }, h("div", { class: "row" }, h("h3", null, "Preview"), h("div", null, h("label", null, "Zoom"), zoomSel)), prevWrap,
      h("p", { class: "hint" }, "Live preview of the printed sheet (left page | right page). The QR code opens the menu. In the print dialog turn on “Background graphics” if the colours look pale.")),
    texts, lists);
  buildTexts(); buildLists(); drawPreview();
  const onResize = () => { if (!document.body.contains(prevWrap)) { window.removeEventListener("resize", onResize); window.removeEventListener("focus", onFocus); return; } fitPreview(); };
  const onFocus = async () => { if (!document.body.contains(prevWrap)) return; try { const before = JSON.stringify([PM.live.sections, PM.live.items]); await pmLoad(true); if (JSON.stringify([PM.live.sections, PM.live.items]) !== before) { buildLists(); drawPreview(); } } catch {} };
  window.addEventListener("resize", onResize); window.addEventListener("focus", onFocus);
}
