"use strict";
/* Admin → Menu QR → Custom design: turn ANY file the browser can read into a PNG/JPEG under the size cap, in the browser.
   images (png jpg webp gif bmp avif svg heic-where-supported…) via createImageBitmap / <img>; SVG is only ever rasterised inside an <img> (no script can run) and never stored;
   PDF via the vendored pdf.js (public/admin/vendor/pdfjs, no CDN) rendered at ~190 dpi. The server only accepts the resulting PNG/JPEG. */
(function () {
  const MAX_IN = 40 * 1024 * 1024, MAX_OUT = 1500 * 1024, SIDE = 2200; /* input cap, stored-size target (server cap is 2 MB), long-side px (≈ A4 at 190 dpi) */
  const FRIENDLY = "This file can’t be used as a picture. Please choose an image (PNG, JPG, WebP, GIF, BMP, AVIF or SVG) or a PDF. Word, Excel, ZIP and other documents don’t work — save your design as a PDF or an image first.";
  const err = m => Object.assign(new Error(m), { friendly: true });
  const isPdf = async f => /pdf/i.test(f.type) || /\.pdf$/i.test(f.name) || new TextDecoder().decode(new Uint8Array(await f.slice(0, 5).arrayBuffer())) === "%PDF-";
  const isSvg = f => /svg/i.test(f.type) || /\.svgz?$/i.test(f.name);
  let lib = null;
  async function pdfLib() {
    if (!lib) { lib = await import("/admin/vendor/pdfjs/pdf.min.mjs"); lib.GlobalWorkerOptions.workerSrc = "/admin/vendor/pdfjs/pdf.worker.min.mjs"; }
    return lib;
  }
  const white = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, w, h); return c; };
  const fit = (w, h) => { const k = Math.min(1, SIDE / Math.max(w, h)); return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))]; };
  const toBlob = (c, type, q) => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error("encode")), type, q));
  /* canvas → JPEG under MAX_OUT: lower quality first, then shrink */
  async function squeeze(c) {
    let cv = c;
    for (let round = 0; round < 6; round++) {
      for (const q of [0.92, 0.84, 0.76, 0.68, 0.58]) { const b = await toBlob(cv, "image/jpeg", q); if (b.size <= MAX_OUT) return b; }
      const n = white(Math.round(cv.width * 0.85), Math.round(cv.height * 0.85)); n.getContext("2d").drawImage(cv, 0, 0, n.width, n.height); cv = n;
    }
    throw err("This design is too detailed to shrink below 1.5 MB. Please use a simpler or smaller image.");
  }
  async function decodeImg(file) {
    const blob = isSvg(file) && !/svg/i.test(file.type) ? new Blob([file], { type: "image/svg+xml" }) : file;
    if (!isSvg(file) && window.createImageBitmap) { try { const b = await createImageBitmap(blob); return { src: b, w: b.width, h: b.height, done: () => b.close && b.close() }; } catch {} }
    const url = URL.createObjectURL(blob), im = new Image(); im.decoding = "async";
    try { await new Promise((ok, no) => { im.onload = ok; im.onerror = () => no(new Error("decode")); im.src = url; }); } catch (e) { URL.revokeObjectURL(url); throw e; }
    let w = im.naturalWidth, h = im.naturalHeight;
    if (isSvg(file)) { if (!w || !h) { w = 1240; h = 1754; } const k = SIDE / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k); } /* vector: render at full output size */
    if (!w || !h) { URL.revokeObjectURL(url); throw new Error("decode"); }
    return { src: im, w, h, done: () => URL.revokeObjectURL(url) };
  }
  /* open(file) → { pdf, pages, toBlob(page), close() }. Throws an Error with .friendly=true and a message fit for the admin. */
  async function open(file) {
    if (!file) throw err("Choose a file first.");
    if (file.size > MAX_IN) throw err("That file is very large (" + Math.round(file.size / 1048576) + " MB). Please use a file under 40 MB.");
    if (!file.size) throw err("That file is empty.");
    if (await isPdf(file)) {
      let doc;
      try { const L = await pdfLib(); doc = await L.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, disableFontFace: true, standardFontDataUrl: "/admin/vendor/pdfjs/standard_fonts/" }).promise; }
      catch (e) { if (e && e.name === "PasswordException") throw err("This PDF is password-protected. Remove the password and try again."); throw err("This PDF can’t be read. " + FRIENDLY); }
      return {
        pdf: true, pages: doc.numPages, close() { try { doc.destroy(); } catch {} },
        async toBlob(n) {
          try {
            const pg = await doc.getPage(Math.min(Math.max(1, n || 1), doc.numPages)), v1 = pg.getViewport({ scale: 1 }), k = Math.min(6, SIDE / Math.max(v1.width, v1.height)), vp = pg.getViewport({ scale: k });
            const c = white(Math.ceil(vp.width), Math.ceil(vp.height)); await pg.render({ canvas: c, canvasContext: c.getContext("2d"), viewport: vp, background: "#ffffff" }).promise; pg.cleanup();
            return await squeeze(c);
          } catch (e) { if (e.friendly) throw e; throw err("This PDF page can’t be drawn. " + FRIENDLY); }
        }
      };
    }
    let d;
    try { d = await decodeImg(file); } catch { throw err(FRIENDLY + (/\.hei[cf]$/i.test(file.name) ? " (HEIC photos only open in Safari — save as JPG first.)" : "")); }
    return {
      pdf: false, pages: 1, close() { d.done && d.done(); },
      async toBlob() { const [w, h] = fit(d.w, d.h), c = white(w, h); c.getContext("2d").drawImage(d.src, 0, 0, w, h); return await squeeze(c); }
    };
  }
  window.QRDesignFile = { open, FRIENDLY, MAX_OUT };
})();
