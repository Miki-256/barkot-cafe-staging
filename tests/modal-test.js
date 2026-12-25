/* Headless test of the cashier dialogs (remove dish, move table, cancel bill, pay, note) against the deployed site. Cleans up its bills. */
"use strict";
const { BASE: __BASE } = require("./_guard.js");
const fs = require("fs"), path = require("path");
const { chromium } = require("/usr/local/lib/node_modules/playwright-core");
const B = process.argv[2] || "https://barkot-cafe.vercel.app";
const CPIN = /CASHIER login[^:]*:.*?PIN[^:]*:\s*(\d+)/.exec(fs.readFileSync(path.join(__dirname, "..", "ADMIN-CREDENTIALS.txt"), "utf8"))[1];
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("FAIL:", m); } };
(async () => {
  const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] }); const ctx = await b.newContext({ viewport: { width: 390, height: 844 } }); const p = await ctx.newPage(); const errs = [], native = [];
  p.on("pageerror", e => errs.push(String(e))); p.on("dialog", d => { native.push(d.type()); d.dismiss(); });
  const shot = n => p.screenshot({ path: `/workspace/barkot-cafe/screenshots/redesign/modal-${n}.png` });
  try {
    await p.goto(B + "/cashier/"); await p.selectOption("#ln", "Cashier"); await p.fill("#lp", CPIN); await p.click("#lgo"); await p.waitForSelector(".tbl");
    await p.locator(".tbl", { hasText: "Free" }).first().click(); await p.waitForSelector(".dlg-card"); ok(await p.getAttribute(".dlg-card", "role") === "dialog", "open-table dialog has role=dialog");
    await p.keyboard.press("Escape"); await p.waitForSelector(".dlg-card", { state: "detached" }); ok(true, "Esc closes dialog");
    await p.locator(".tbl", { hasText: "Free" }).first().click(); await p.waitForSelector(".dlg-card"); await p.click(".dlg-actions .btn:not(.grey)"); await p.waitForSelector("#psearch");
    for (const n of ["Buna", "Shiro"]) { await p.fill("#psearch", n); await p.locator(".pitem").first().click(); await p.waitForTimeout(500); }
    await p.fill("#psearch", ""); await p.locator(".line").first().locator("button", { hasText: "Note" }).click(); await p.fill(".dlg-body input", "TEST note"); await p.keyboard.press("Enter"); await p.waitForSelector(".dlg-card", { state: "detached" }); await p.waitForTimeout(1200); ok(await p.locator("text=Note: TEST note").count() === 1, "note dialog saved via Enter");
    // void
    await p.locator(".line").first().locator("button", { hasText: "Void" }).click(); await p.waitForSelector(".dlg-card.danger"); const okb = p.locator(".dlg-actions .btn.red"); ok(await okb.isDisabled(), "remove confirm disabled until reason chosen"); await shot("void");
    await p.locator(".chip").first().click(); await p.waitForTimeout(200); ok(await okb.isEnabled(), "chip enables confirm"); await okb.click(); await p.waitForSelector(".dlg-card", { state: "detached" }); await p.waitForTimeout(1200); ok(await p.locator(".line.v").count() === 1, "line voided with reason");
    // move
    await p.click("text=Move table"); await p.waitForSelector(".tpick"); await shot("move"); await p.locator(".tpick button:not(.occ)").first().click(); await p.click(".dlg-actions .btn:not(.grey)"); await p.waitForSelector(".dlg-card", { state: "detached" }); ok(true, "moved table");
    // focus trap
    await p.click("text=Cancel bill"); await p.waitForSelector(".dlg-card.danger"); for (let i = 0; i < 12; i++) await p.keyboard.press("Tab"); ok(await p.evaluate(() => !!document.activeElement.closest(".dlg-card")), "focus trapped in dialog"); await shot("cancel");
    await p.mouse.click(5, 5); await p.waitForSelector(".dlg-card", { state: "detached" }); ok(true, "click outside closes");
    // pay
    await p.getByRole("button", { name: "Pay", exact: true }).first().click(); await p.waitForSelector("#pm"); await shot("pay"); await p.fill("#tend", "1"); ok(await p.locator(".dlg-actions .btn:not(.grey)").isDisabled(), "pay disabled when tendered < total"); await p.fill("#tend", "100000"); await p.click(".dlg-actions .btn:not(.grey)");
    await p.waitForSelector(".rcpt", { timeout: 8000 }); ok(true, "receipt dialog after payment"); await p.locator(".dlg-actions .btn.grey").click(); await p.waitForSelector(".dlg-card", { state: "detached" });
    // cancel flow on a second bill
    await p.click("text=← Tables"); await p.locator(".tbl", { hasText: "Free" }).first().click(); await p.click(".dlg-actions .btn:not(.grey)"); await p.waitForSelector("#psearch"); await p.click("text=Cancel bill"); await p.waitForSelector(".dlg-card.danger"); await p.locator(".chip").nth(1).click(); await p.locator(".dlg-actions .btn.red").click(); await p.waitForSelector(".tables"); ok(true, "cancel bill flow");
    ok(native.length === 0, "no native browser dialogs used"); ok(errs.length === 0, "no page errors " + errs.join("|"));
  } catch (e) { fail++; console.log("ERROR", e.message.split("\n").slice(0,3).join(" | ")); await shot("error").catch(() => {}); }
  await b.close();
  const { Client } = require("pg"); const { env } = require("../scripts/migrate.js"); const e = env(); const c = new Client({ connectionString: e.DATABASE_URL_UNPOOLED || e.DATABASE_URL, ssl: { rejectUnauthorized: false } }); await c.connect();
  await c.query("DELETE FROM audit WHERE order_id > " + __BASE + ""); await c.query("DELETE FROM orders WHERE id > " + __BASE + ""); await c.query("DELETE FROM audit WHERE order_id IS NULL AND ts > now() - interval '20 minutes' AND action='login'"); await c.query("DELETE FROM rate_hits"); await c.end();
  console.log(`MODAL TEST PASSED ${pass} FAILED ${fail}`); process.exit(fail ? 1 : 0);
})();
