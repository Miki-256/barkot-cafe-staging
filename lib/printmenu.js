/* Print menu (bi-fold) content: ONLY print-specific text/layout/overrides live here. Dishes and sections always come live from
   the dishes tables, so changes made in the Dishes / Sections tabs show up in the print menu automatically.
   Stored as one JSON row in its own table (created lazily, additive; no existing table is touched). */
"use strict";
const C = require("./core.js");
const { q, bad, cleanText } = C;

const DEFAULTS = {
  v: 1,
  brand: "BARKOT CAFE", title: "Menu", tag_left: "Menu · Menyuu · ሜኑ", tag_right: "ባርኮት ካፌ · Prices in ETB",
  scan_en: "Scan the Code", scan_am: "ሜኑውን ለማየት ስካን ያድርጉ", scan_om: "Menyuu ilaaluuf koodii iskaan godhaa",
  footer: "BARKOT CAFE · ETB",
  vat: { show: true, text: "All inclusive", strong: "VAT 15%" },
  size: 0.95,
  pages: null,   // null = automatic (first half of the visible sections on the left page); else { left: [section ids], right: [section ids] }
  sec: {},       // { "<sectionId>": { hide, name_en, name_om, name_am } }  print-only overrides
  order: {},     // { "<sectionId>": [dish ids] } print-only order; dishes not listed follow after, in dishes-tab order
  dish: {}       // { "<dishId>": { hide, name_en, name_om, name_am, description_en, price } }  print-only overrides
};

let ready = null;
function ensure() {
  if (!ready) ready = q(`CREATE TABLE IF NOT EXISTS print_menu (id integer PRIMARY KEY CHECK (id = 1), content jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL DEFAULT '')`)
    .catch(async e => { /* concurrent first use can race on the catalog; accept if the table exists now */
      const r = await q("SELECT to_regclass('public.print_menu') AS t").catch(() => null);
      if (!r || !r.rows[0].t) { ready = null; throw e; }
    });
  return ready;
}

const isObj = v => v && typeof v === "object" && !Array.isArray(v);
const key = k => { if (!/^[1-9]\d{0,9}$/.test(String(k))) throw bad("Invalid id in print menu data"); return String(k); };
const idList = (a, label) => { if (!Array.isArray(a) || a.length > 200) throw bad(label + " must be a list"); const out = []; for (const x of a) { const k = Number(key(x)); if (!out.includes(k)) out.push(k); } return out; };
const bool = (v, label) => { if (typeof v !== "boolean") throw bad(label + " must be true/false"); return v; };

/* Validates and normalises a full content object (unknown keys are dropped). Throws 400 on bad input. */
function clean(b) {
  if (!isObj(b)) throw bad("Invalid print menu content");
  const t = (k, max, label) => cleanText(k in b ? b[k] : DEFAULTS[k], label, max, false);
  const o = { v: 1 };
  o.brand = t("brand", 60, "Brand name"); o.title = t("title", 30, "Menu title"); o.tag_left = t("tag_left", 70, "Left tagline"); o.tag_right = t("tag_right", 70, "Right tagline");
  o.scan_en = t("scan_en", 60, "Scan line (English)"); o.scan_am = t("scan_am", 60, "Scan line (Amharic)"); o.scan_om = t("scan_om", 70, "Scan line (Afaan Oromo)");
  o.footer = t("footer", 70, "Footer text");
  const v = isObj(b.vat) ? b.vat : DEFAULTS.vat;
  o.vat = { show: "show" in v ? bool(v.show, "VAT badge show") : true, text: cleanText(v.text, "VAT badge text", 40, false), strong: cleanText(v.strong, "VAT badge bold text", 30, false) };
  const sz = typeof b.size === "string" ? Number(b.size) : b.size;
  if (b.size == null) o.size = DEFAULTS.size; else { if (typeof sz !== "number" || !isFinite(sz) || sz < 0.6 || sz > 1.4) throw bad("Text size must be between 0.6 and 1.4"); o.size = Math.round(sz * 100) / 100; }
  if (b.pages == null) o.pages = null;
  else { if (!isObj(b.pages)) throw bad("Invalid page layout"); const l = idList(b.pages.left || [], "Left page"), r = idList(b.pages.right || [], "Right page"); o.pages = { left: l, right: r.filter(x => !l.includes(x)) }; }
  o.sec = {}; o.order = {}; o.dish = {};
  if (b.sec != null) { if (!isObj(b.sec) || Object.keys(b.sec).length > 100) throw bad("Invalid section overrides");
    for (const k of Object.keys(b.sec)) { const s = b.sec[k]; if (!isObj(s)) throw bad("Invalid section override"); const e = {};
      if (s.hide != null) { if (bool(s.hide, "Hide section")) e.hide = true; }
      for (const f of ["name_en", "name_om", "name_am"]) if (s[f] != null) e[f] = cleanText(s[f], "Section title", 80, false);
      if (Object.keys(e).length) o.sec[key(k)] = e; } }
  if (b.order != null) { if (!isObj(b.order) || Object.keys(b.order).length > 100) throw bad("Invalid dish order"); for (const k of Object.keys(b.order)) { const l = idList(b.order[k], "Dish order"); if (l.length) o.order[key(k)] = l; } }
  if (b.dish != null) { if (!isObj(b.dish) || Object.keys(b.dish).length > 400) throw bad("Too many dish overrides");
    for (const k of Object.keys(b.dish)) { const d = b.dish[k]; if (!isObj(d)) throw bad("Invalid dish override"); const e = {};
      if (d.hide != null) { if (bool(d.hide, "Hide dish")) e.hide = true; }
      for (const f of ["name_en", "name_om", "name_am"]) if (d[f] != null) e[f] = cleanText(d[f], "Dish name", 80, false);
      if (d.description_en != null) e.description_en = cleanText(d.description_en, "Description", 300, false);
      if (d.price != null) { const p = typeof d.price === "number" ? String(d.price) : d.price; e.price = cleanText(p, "Price", 14, false); }
      if (Object.keys(e).length) o.dish[key(k)] = e; } }
  return o;
}

async function load() {
  await ensure();
  const r = await q("SELECT content, updated_at, updated_by FROM print_menu WHERE id=1");
  if (!r.rowCount) return { content: null, updated_at: null };
  return { content: clean(r.rows[0].content), updated_at: r.rows[0].updated_at };
}
async function save(content, who) {
  await ensure(); const c = clean(content);
  await q("INSERT INTO print_menu(id, content, updated_by) VALUES (1,$1,$2) ON CONFLICT (id) DO UPDATE SET content=$1, updated_by=$2, updated_at=now()", [JSON.stringify(c), who || ""]);
  return c;
}
async function reset() { await ensure(); await q("DELETE FROM print_menu WHERE id=1"); }

module.exports = { DEFAULTS, clean, load, save, reset };
