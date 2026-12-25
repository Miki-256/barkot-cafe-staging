/* Print page: /admin/bifold/print.html?fmt=a3|a4  (admin login required; loads the SAVED print content + LIVE dishes, then opens the print dialog) */
"use strict";
(async function () {
  const P = new URLSearchParams(location.search), fmt = P.get("fmt") === "a4h" ? "a4b" /* old link alias */ : ["a4", "a4b"].includes(P.get("fmt")) ? P.get("fmt") : "a3", auto = P.get("noprint") !== "1";
  const stage = document.getElementById("stage"), status = document.getElementById("status"), again = document.getElementById("again");
  document.getElementById("fmtcss").href = fmt === "a3" ? "print-a3.css" : "print-a4.css"; /* a4 and a4b share the same two-page A4 layout */
  document.getElementById("fmtlabel").textContent = fmt === "a3" ? "A3 landscape · 1 page (bi-fold spread)" : fmt === "a4" ? "A4 portrait · 2 pages (left page, then right page)" : "Same as my PDF · 2 pages (left page, then right page)";
  stage.classList.add(fmt === "a3" ? "fa3" : "fa4");
  const api = makeApi("/api/admin", {});
  let d;
  try { await api("GET", "/state"); d = await api("GET", "/print-menu"); }
  catch (e) { status.textContent = e.status === 401 ? "Please log in at /admin/ first, then open the print menu from the Print menu tab." : e.message; return; }
  const content = Bifold.merge(d.defaults, d.content), root = Bifold.render(content, d.live);
  stage.replaceChildren(root);
  const fit = () => { const w = fmt === "a3" ? 420 : 210, px = w * 96 / 25.4, s = Math.min(1, (window.innerWidth - 24) / px); stage.style.transform = "scale(" + s + ")"; };
  fit(); window.addEventListener("resize", fit);
  try { await document.fonts.ready; await Bifold.images(root); } catch {}
  const ov = Bifold.overflow(root); document.documentElement.dataset.ready = "1"; document.documentElement.dataset.overflow = ov.some(Boolean) ? "1" : "0";
  status.textContent = ov.some(Boolean) ? "Warning: a page has more dishes than fit. Reduce the text size in the editor." : "Ready.";
  again.hidden = false; again.addEventListener("click", () => window.print());
  if (auto) setTimeout(() => window.print(), 400);
})();
