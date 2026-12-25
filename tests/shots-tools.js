/* 390px screenshots of cashier + admin. Creates TEST-SHOT order (deleted after). */
"use strict";
const { BASE: __BASE } = require("./_guard.js");
const fs = require("fs"), path = require("path");
const { chromium } = require("/usr/local/lib/node_modules/playwright-core");
const B = "https://barkot-cafe.vercel.app", OUT = "/workspace/barkot-cafe/screenshots/redesign";
const cred = fs.readFileSync(path.join(__dirname, "..", "ADMIN-CREDENTIALS.txt"), "utf8");
const APIN = /ADMIN PIN[^:]*:\s*(\d+)/.exec(cred)[1], CPIN = /CASHIER login[^:]*:.*?PIN[^:]*:\s*(\d+)/.exec(cred)[1];
(async () => {
  const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }); const p = await ctx.newPage();
  const errs = []; p.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
  await p.goto(B + "/cashier/"); await p.screenshot({ path: OUT + "/cashier-login.png" });
  await p.selectOption("#ln", "Cashier"); await p.fill("#lp", CPIN); await p.click("#lgo"); await p.waitForSelector(".tbl");
  await p.screenshot({ path: OUT + "/cashier-grid.png" });
  await p.click(".tbl >> nth=2"); await p.waitForSelector("#wsel"); await p.selectOption("#wsel", { index: 1 }); await p.click("button:has-text(\"Open table\")"); await p.waitForSelector(".pitem");
  await p.locator(".pitem").nth(0).click(); await p.waitForTimeout(500); await p.locator(".pitem").nth(3).click(); await p.waitForTimeout(500);
  await p.screenshot({ path: OUT + "/cashier-order.png" });
  await p.click("text=Show / print bill"); await p.waitForSelector(".rcpt"); await p.screenshot({ path: OUT + "/cashier-bill.png" });
  await p.click("text=Close"); await p.click("text=← Tables"); await p.waitForSelector(".tbl.open"); await p.screenshot({ path: OUT + "/cashier-grid-open.png" });
  // admin
  const a = await ctx.newPage(); a.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
  await a.goto(B + "/admin/"); await a.fill("#lp", APIN); await a.click("#lgo"); await a.waitForSelector("table");
  await a.screenshot({ path: OUT + "/admin-dishes.png" }); await a.click("text=Reports"); await a.waitForSelector(".kpis"); await a.screenshot({ path: OUT + "/admin-reports.png" });
  await a.click("text=Settings"); await a.waitForSelector("text=Save settings"); await a.screenshot({ path: OUT + "/admin-settings.png" });
  await b.close();
  const { Client } = require("pg"); const { env } = require("../scripts/migrate.js"); const e = env(); const c = new Client({ connectionString: e.DATABASE_URL_UNPOOLED || e.DATABASE_URL, ssl: { rejectUnauthorized: false } }); await c.connect();
  const ids = (await c.query("SELECT id FROM orders WHERE status='open' AND opened_by='Cashier'")).rows.map(x => x.id);
  await c.query("DELETE FROM audit WHERE order_id=ANY($1)", [ids]); await c.query("DELETE FROM orders WHERE id=ANY($1)", [ids]); await c.query("DELETE FROM rate_hits"); await c.end();
  console.log("shots done; console errors:", errs.filter(x => !/favicon/.test(x)).length, errs.slice(0, 2).join("|").slice(0, 200));
})().catch(e => { console.error("ERR", e.message); process.exit(1); });
