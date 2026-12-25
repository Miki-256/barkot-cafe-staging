/* Theme test (deployed): default light, toggle persists, admin default applies with no saved choice, no flash (data-theme set before body), all 3 pages. Restores default_theme=light. */
"use strict";
const fs = require("fs"), path = require("path");
const { chromium } = require("/usr/local/lib/node_modules/playwright-core");
const B = process.argv[2] || "https://barkot-cafe.vercel.app";
const cred = fs.readFileSync(path.join(__dirname, "..", "ADMIN-CREDENTIALS.txt"), "utf8");
const APIN = /ADMIN PIN[^:]*:\s*(\d+)/.exec(cred)[1], CPIN = /CASHIER login[^:]*:.*?PIN[^:]*:\s*(\d+)/.exec(cred)[1];
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("FAIL:", m); } };
const SH = "/workspace/barkot-cafe/screenshots/redesign/";
(async () => {
  let ck = "", csrf = ""; const A = async (m, p, b) => { const h = { Origin: B, "Content-Type": "application/json" }; if (ck) h.Cookie = ck; if (csrf) h["X-CSRF-Token"] = csrf; const r = await fetch(B + "/api/admin" + p, { method: m, headers: h, body: b ? JSON.stringify(b) : undefined }); const s = r.headers.get("set-cookie"); if (s && (s.split(";")[0].split("=")[1] || "").length > 5) ck = s.split(";")[0]; return r.json(); };
  await A("POST", "/login", { pin: APIN }); csrf = (await A("GET", "/state")).csrf;
  const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const th = p => p.evaluate(() => document.documentElement.getAttribute("data-theme"));
  try {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 } }), p = await ctx.newPage(); const errs = []; p.on("pageerror", e => errs.push(String(e)));
    await p.goto(B + "/"); await p.waitForSelector(".card"); ok(await th(p) === "light", "default is light");
    ok(await p.locator("#themebtn").count() === 1, "customer has toggle"); await p.waitForTimeout(400); await p.screenshot({ path: SH + "customer-top-light.png" });
    await p.click("#themebtn"); ok(await th(p) === "dark", "toggle -> dark"); await p.waitForTimeout(300); await p.screenshot({ path: SH + "customer-top-dark.png" });
    await p.click("#mnav a >> nth=2"); await p.waitForTimeout(1800); await p.screenshot({ path: SH + "customer-mid-dark.png" });
    await p.reload(); ok(await th(p) === "dark", "dark persists after reload");
    // no flash: attribute set before first paint -> check at DOMContentLoaded via a fresh page with init script
    const p2 = await ctx.newPage(); await p2.addInitScript(() => { document.addEventListener("readystatechange", () => { if (document.readyState === "interactive") window.__early = document.documentElement.getAttribute("data-theme"); }); }); await p2.goto(B + "/cashier/"); ok(await p2.evaluate(() => window.__early) === "dark", "theme applied before first paint (cashier)");
    ok(await p2.locator("#themebtn").count() === 1, "cashier login has toggle");
    // admin default = dark applies for fresh visitor
    await A("PUT", "/settings", { default_theme: "dark" }); const fresh = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage(); await fresh.goto(B + "/"); await fresh.waitForSelector(".card"); await fresh.waitForTimeout(500); ok(await th(fresh) === "dark", "admin default dark applies with no saved choice");
    await fresh.click("#themebtn"); ok(await th(fresh) === "light", "user override to light"); await fresh.reload(); ok(await th(fresh) === "light", "user override beats admin default");
    // live: admin flips default back to light; fresh visitor without choice follows
    const v2 = await (await b.newContext()).newPage(); await v2.goto(B + "/"); await v2.waitForSelector(".card"); await v2.waitForTimeout(500); ok(await th(v2) === "dark", "second visitor dark"); await A("PUT", "/settings", { default_theme: "light" }); await v2.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "light", null, { timeout: 12000 }); ok(true, "default change applies live");
    // cashier + admin dark screenshots
    await p2.evaluate(() => __theme.set("dark")); await p2.selectOption("#ln", "Cashier"); await p2.fill("#lp", CPIN); await p2.click("#lgo"); await p2.waitForSelector(".tbl"); await p2.waitForTimeout(500); await p2.screenshot({ path: SH + "cashier-grid-dark.png" });
    const pa = await ctx.newPage(); await pa.goto(B + "/admin/"); ok(await th(pa) === "dark", "admin dark"); await pa.fill("#lp", APIN); await pa.click("#lgo"); await pa.waitForSelector(".tabs button"); ok(await pa.locator("#themebtn").count() === 1, "admin has toggle");
    await pa.locator(".tabs >> nth=0").locator("button", { hasText: "Reports" }).click(); await pa.waitForTimeout(1800); await pa.screenshot({ path: SH + "admin-reports-dark.png" });
    await pa.locator(".tabs >> nth=0").locator("button", { hasText: "Settings" }).click(); await pa.waitForTimeout(1200); ok(await pa.locator("text=Default theme").count() >= 1, "admin Default theme setting present");
    ok(errs.length === 0, "no page errors " + errs.join("|"));
  } catch (e) { fail++; console.log("ERROR", e.message.split("\n").slice(0, 3).join("|")); }
  await b.close(); await A("PUT", "/settings", { default_theme: "light" });
  console.log(`THEME TEST PASSED ${pass} FAILED ${fail}`); process.exit(fail ? 1 : 0);
})();
