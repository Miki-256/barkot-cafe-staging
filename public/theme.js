/* Theme: applied in <head> before first paint (external file: CSP is script-src 'self'). Saved choice > admin default (cached) > light. */
(function () {
  var d = document.documentElement, L = window.localStorage, get = function (k) { try { return L.getItem(k); } catch (e) { return null; } };
  function eff() { var c = get("barkot_theme"), a = get("barkot_theme_default"); return c === "dark" || c === "light" ? c : (a === "dark" ? "dark" : "light"); }
  function apply() { var t = eff(); d.setAttribute("data-theme", t); var m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute("content", t === "dark" ? "#0f0b08" : "#17120F"); }
  window.__theme = { get: eff, apply: apply,
    set: function (t) { try { L.setItem("barkot_theme", t); } catch (e) {} apply(); },
    setDefault: function (t) { try { L.setItem("barkot_theme_default", t === "dark" ? "dark" : "light"); } catch (e) {} apply(); } };
  apply(); document.addEventListener("DOMContentLoaded", apply);
})();
