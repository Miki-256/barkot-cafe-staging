/* Headless check of the customer menu: smooth scroll to each category + active chip update + screenshots. */
"use strict";
const { chromium } = require("/usr/local/lib/node_modules/playwright-core");
const B = process.argv[2] || "https://barkot-cafe.vercel.app", OUT = process.argv[3] || "/workspace/barkot-cafe/screenshots/redesign";
require("fs").mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("FAIL:", m); } };
(async () => {
  const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }); const p = await ctx.newPage();
  const errs = []; p.on("console", m => { if (m.type() === "error") errs.push(m.text()); }); p.on("pageerror", e => errs.push(String(e)));
  await p.goto(B + "/"); await p.waitForSelector(".card");
  await p.evaluate(() => localStorage.clear());
  for (const lang of ["am", "en", "om"]) {
    await p.click(`.seg button[data-l="${lang}"]`); await p.waitForTimeout(300); await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(400);
    if (lang === "am") await p.screenshot({ path: `${OUT}/customer-top-am.png` });
    if (lang === "en") await p.screenshot({ path: `${OUT}/customer-top-en.png` });
    if (lang === "om") await p.screenshot({ path: `${OUT}/customer-top-om.png` });
    const n = await p.locator("#mnav a").count(); ok(n === 11, `${lang}: 11 chips (got ${n})`);
    ok(await p.evaluate(() => document.fonts.check("16px Cormorant") && document.fonts.check("16px 'Ethiopic Sans'", "ሀ")), lang + ": fonts loaded");
    for (let i = 0; i < n; i++) {
      await p.locator("#mnav a").nth(i).click(); await p.waitForTimeout(1500);
      const r = await p.evaluate(() => { const nav = document.getElementById("mnav").getBoundingClientRect(); const act = document.querySelector("#mnav a.on"); const sid = act && act.dataset.s; const sec = sid && document.getElementById(sid); return { navB: nav.bottom, top: sec ? sec.getBoundingClientRect().top : null, sid, active: act && act.textContent, chipVisible: act ? (act.getBoundingClientRect().left >= -1 && act.getBoundingClientRect().right <= innerWidth + 1) : false, atEnd: innerHeight + scrollY >= document.documentElement.scrollHeight - 4 }; });
      const want = await p.locator("#mnav a").nth(i).getAttribute("data-s");
      ok(r.sid === want, `${lang} chip ${i}: active updates (${r.sid} vs ${want})`);
      ok(r.atEnd || Math.abs(r.top - r.navB) <= 6, `${lang} chip ${i}: section top ${Math.round(r.top)} near nav bottom ${Math.round(r.navB)}`);
      ok(r.chipVisible, `${lang} chip ${i}: active chip visible`);
      if (i === 4) await p.screenshot({ path: `${OUT}/customer-mid-${lang}.png` });
    }
    // natural scroll updates active
    await p.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" })); await p.waitForTimeout(300);
    const y = await p.evaluate(() => document.getElementById(document.querySelectorAll(".section")[6].id).offsetTop - 20);
    await p.evaluate(y => window.scrollTo({ top: y, behavior: "instant" }), y); await p.waitForTimeout(600);
    const idx = await p.evaluate(() => [...document.querySelectorAll("#mnav a")].findIndex(a => a.classList.contains("on"))); ok(idx === 6, `${lang}: manual scroll activates chip 7 (got ${idx})`);
  }
  // default-lang persistence & search
  await p.reload(); await p.waitForSelector(".card"); ok(await p.evaluate(() => document.documentElement.lang) === "om", "language remembered");
  await p.fill("#q", "tibes"); await p.waitForTimeout(300); ok(await p.locator(".card").count() >= 1, "search works");
  ok(!errs.some(e => !/favicon/.test(e)), "no console errors: " + errs.join("|"));
  await b.close(); console.log(`SCROLL TEST PASSED ${pass} FAILED ${fail}`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
