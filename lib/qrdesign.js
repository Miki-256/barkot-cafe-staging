"use strict";
/* Admin → Menu QR → "Custom design": one optional uploaded poster design (raster only: PNG or JPEG) + its layout settings.
   Own table (created on first use, same pattern as print_menu); served ONLY through the admin API. Never touches orders. */
const C = require("./core.js"), q = C.q, bad = C.bad;
const MAX_IMAGE = 2 * 1024 * 1024; /* server cap; the browser downscales to < ~1.5 MB first. Vercel body limit is 4.5 MB */
const TYPES = { "image/png": "png", "image/jpeg": "jpg" }; /* NO svg / gif / webp / pdf stored: the browser converts everything to PNG/JPEG first */
const DEFAULTS = {
  mode: "replace", fit: "cover",
  qr_pos: "bottom-center", qr_size: 34, qr_plate: "cream",
  show_logo: false, show_name: false, show_scan: false,
  overlay: 55, tint: "cream", show_photos: false
};
const POS = ["top-left", "top-center", "top-right", "center-left", "center", "center-right", "bottom-left", "bottom-center", "bottom-right"];
const clean = s => {
  s = s && typeof s === "object" && !Array.isArray(s) ? s : {};
  const pick = (v, list, d) => list.includes(v) ? v : d, num = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d; }, bool = (v, d) => typeof v === "boolean" ? v : d;
  return {
    mode: pick(s.mode, ["replace", "layer"], DEFAULTS.mode), fit: pick(s.fit, ["cover", "contain"], DEFAULTS.fit),
    qr_pos: pick(s.qr_pos, POS, DEFAULTS.qr_pos), qr_size: num(s.qr_size, 15, 70, DEFAULTS.qr_size), qr_plate: pick(s.qr_plate, ["none", "cream", "white"], DEFAULTS.qr_plate),
    show_logo: bool(s.show_logo, DEFAULTS.show_logo), show_name: bool(s.show_name, DEFAULTS.show_name), show_scan: bool(s.show_scan, DEFAULTS.show_scan),
    overlay: num(s.overlay, 0, 90, DEFAULTS.overlay), tint: pick(s.tint, ["cream", "white", "orange", "dark"], DEFAULTS.tint), show_photos: bool(s.show_photos, DEFAULTS.show_photos)
  };
};
let ready = null;
function ensure() {
  if (!ready) ready = q(`CREATE TABLE IF NOT EXISTS qr_design (id integer PRIMARY KEY CHECK (id = 1), image bytea, mime text NOT NULL DEFAULT '', settings jsonb NOT NULL DEFAULT '{}'::jsonb, updated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL DEFAULT '')`)
    .catch(async e => { const r = await q("SELECT to_regclass('public.qr_design') AS t").catch(() => null); if (!r || !r.rows[0].t) { ready = null; throw e; } });
  return ready;
}
const exists = async () => { if (ready) return true; const r = await q("SELECT to_regclass('public.qr_design') AS t").catch(() => null); return !!(r && r.rows[0].t); }; /* reads never create the table; the first save does */
async function load() {
  if (!(await exists())) return { has_image: false, mime: "", bytes: 0, settings: clean({}), updated_at: null };
  await ensure();
  const r = await q("SELECT (image IS NOT NULL) AS has_image, mime, settings, updated_at, coalesce(length(image),0)::int AS bytes FROM qr_design WHERE id=1");
  if (!r.rowCount) return { has_image: false, mime: "", bytes: 0, settings: clean({}), updated_at: null };
  const x = r.rows[0]; return { has_image: x.has_image, mime: x.mime, bytes: x.bytes, settings: clean(x.settings), updated_at: x.updated_at };
}
async function image() { if (!(await exists())) return null; await ensure(); const r = await q("SELECT image, mime FROM qr_design WHERE id=1 AND image IS NOT NULL"); return r.rowCount ? r.rows[0] : null; }
async function saveSettings(s, who) {
  await ensure(); const c = clean(s);
  await q("INSERT INTO qr_design(id, settings, updated_by) VALUES (1,$1,$2) ON CONFLICT (id) DO UPDATE SET settings=$1, updated_by=$2, updated_at=now()", [JSON.stringify(c), who || ""]);
  return c;
}
function sniff(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  return null;
}
async function saveImage(req, who) {
  const ct = String(req.headers["content-type"] || "").toLowerCase().split(";")[0].trim();
  if (!TYPES[ct]) throw bad("Only PNG or JPEG is stored (the browser converts other files first)", 415);
  const buf = await C.readBody(req, MAX_IMAGE, "Image too large: the design must be 2 MB or smaller");
  const kind = sniff(buf);
  if (!kind) throw bad("File is not a valid PNG or JPEG image", 415);
  if (kind !== ct) throw bad("File content does not match its type", 415);
  await ensure();
  await q("INSERT INTO qr_design(id, image, mime, updated_by) VALUES (1,$1,$2,$3) ON CONFLICT (id) DO UPDATE SET image=$1, mime=$2, updated_by=$3, updated_at=now()", [buf, kind, who || ""]);
  return { bytes: buf.length, mime: kind };
}
async function reset() { if (!(await exists())) return; await ensure(); await q("DELETE FROM qr_design WHERE id=1"); }
module.exports = { DEFAULTS, MAX_IMAGE, clean, load, image, saveSettings, saveImage, reset };
