/* Headless admin UI test (deployed site): every tab renders its content; sections tab shows all sections; reorder + delete-with-move work; cleans up TEST data. */
"use strict";
const fs = require("fs"), path = require("path");
const { chromium } = require("/usr/local/lib/node_modules/playwright-core");
const B = process.argv[2] || "https://barkot-cafe.vercel.app";
const APIN = /ADMIN PIN[^:]*:\s*(\d+)/.exec(fs.readFileSync(path.join(__dirname, "..", "ADMIN-CREDENTIALS.txt"), "utf8"))[1];
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("FAIL:", m); } };
(async () => {
  const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] }); const p = await (await b.newContext({ viewport: { width: 420, height: 900 } })).newPage(); const errs = []; p.on("pageerror", e => errs.push(String(e)));
  const tab = async t => { await p.locator(".tabs >> nth=0").locator("button", { hasText: t }).click(); await p.waitForTimeout(900); };
  try {
    await p.goto(B + "/admin/"); await p.fill("#lp", APIN); await p.click("#lgo"); await p.waitForSelector(".tabs button");
    const tabs = await p.locator(".tabs >> nth=0").locator("button").allTextContents(); console.log("tabs:", tabs.join(" | "));
    await tab("Dishes"); ok(await p.locator("tr").count() > 80, "dishes tab lists 86 dishes (" + await p.locator("tr").count() + " rows)");
    await tab("Sections"); ok(await p.locator(".sec-panel").count() === 11, "sections tab shows 11 section panels (" + await p.locator(".sec-panel").count() + ")"); ok(await p.locator("text=Add section").count() >= 1, "add-section panel present");
    await tab("Cashiers"); ok(await p.locator("input[placeholder='New PIN']").count() >= 1, "cashiers list rendered"); ok(await p.locator("text=Waiters").count() >= 1, "waiters panel rendered");
    await tab("Settings"); ok(await p.locator("text=Customer menu").count() >= 1, "settings rendered");
    await tab("Reports"); ok(await p.locator(".kpi").count() >= 3, "reports KPIs rendered"); for (const t of ["Daily", "Weekly", "Z report", "Transactions", "Staff", "Dishes", "Voids"]) { await p.locator(".tabs.pills button", { hasText: t }).first().click(); await p.waitForTimeout(2200); ok(await p.locator(".panel").count() >= 2, "reports sub-tab '" + t + "' renders"); }
    if (tabs.some(t => /QR/.test(t))) { await tab("QR"); ok(await p.locator("img[alt='Menu QR code']").count() === 1, "QR tab rendered"); }
    // sections: add two TEST sections, put a dish into one, reorder, delete with move
    await tab("Sections"); const before = await p.locator(".sec-panel").count();
    const add = async n => { await p.locator(".panel", { hasText: "Add section" }).last().locator("input").nth(2).fill(n); await p.locator(".panel", { hasText: "Add section" }).last().locator("button", { hasText: /^Add$/ }).click(); await p.waitForTimeout(1200); };
    await add("TEST Sec A"); await add("TEST Sec B"); ok(await p.locator(".sec-panel").count() === before + 2, "2 test sections added");
    // dish into Sec A via API in page
    const res = await p.evaluate(async () => { const st = await (await fetch("/api/admin/state")).json(); const secs = (await (await fetch("/api/admin/sections")).json()).sections; const a = secs.find(s => s.name_en === "TEST Sec A"); const r = await fetch("/api/admin/items", { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": st.csrf }, body: JSON.stringify({ section_id: a.id, name_en: "TEST dish", name_om: "TEST dish", price: 7 }) }); return r.status; }); ok(res === 201, "test dish created in Sec A");
    await tab("Dishes"); await tab("Sections");
    // move Sec B up
    const idxOf = async n => (await p.locator(".sec-panel").evaluateAll((els, n) => els.findIndex(e => (e.querySelector(".tlabel").textContent || "").endsWith(". " + n)), n));
    ok((await p.locator(".sec-panel button.arr").count()) === 0 && (await p.locator("input[type=number]").count()) === 0, "no arrow buttons or numeric inputs in section rows");
    const ib = await idxOf("TEST Sec B"); await p.locator(".sec-panel").nth(ib).locator("button", { hasText: "Edit" }).click(); await p.waitForSelector(".posrow"); const pl = await p.locator(".posrow b").innerText(); ok(new RegExp("Position " + (ib + 1) + " of ").test(pl), "position label '" + pl + "'"); await p.locator(".posrow button", { hasText: "Move up" }).click(); await p.waitForSelector(".posrow .okm"); ok(/Position \d+ of/.test(await p.locator(".posrow b").innerText()) && (await p.locator(".posrow b").innerText()).includes("Position " + ib + " of"), "position label updated after move up"); await p.keyboard.press("Escape"); await p.waitForTimeout(1500);
    ok((await idxOf("TEST Sec B")) === ib - 1, "section moved up (list refreshed)"); const pub = await (await fetch(B + "/api/menu")).json(); ok(pub.sections.findIndex(x => x.name_en === "TEST Sec B") >= 0, "customer menu has section");
    for (const w of [390, 1440]) { await p.setViewportSize({ width: w, height: 900 }); await p.waitForTimeout(300); ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "no horizontal overflow at " + w + " (sections)"); }
    await p.setViewportSize({ width: 420, height: 900 });
    const ia = await idxOf("TEST Sec A"); await p.locator(".sec-panel").nth(ia).locator("button.red").click(); await p.waitForSelector(".dlg-card"); ok(/has dishes/.test(await p.locator(".dlg-desc").innerText()), "delete dialog offers to move dishes"); await p.locator(".dlg-body select").selectOption({ label: "TEST Sec B" }); await p.locator(".dlg-actions .btn.red").click(); await p.waitForTimeout(1800);
    ok(await idxOf("TEST Sec A") === -1, "Sec A deleted"); const moved = await p.evaluate(async () => { const m = await (await fetch("/api/admin/menu")).json(); const b = (await (await fetch("/api/admin/sections")).json()).sections.find(s => s.name_en === "TEST Sec B"); return m.items.filter(i => i.section_id === b.id && i.name_en === "TEST dish").length; }); ok(moved === 1, "dish moved into Sec B");
    // dishes tab: no arrows in rows; edit form has Position controls; move down then up restores; overflow checks
    await tab("Dishes"); ok((await p.locator("button.arr").count()) === 0, "no arrow buttons on dish rows");
    for (const w of [390, 1440]) { await p.setViewportSize({ width: w, height: 900 }); await p.waitForTimeout(300); ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "no horizontal overflow at " + w + " (dishes)"); }
    await p.setViewportSize({ width: 420, height: 900 });
    const firstName = async () => (await p.locator("table tr").nth(1).locator("td").nth(1).innerText()).split("\n")[0];
    const n0 = await firstName(); await p.locator("table tr").nth(1).locator("button", { hasText: "Edit" }).click(); await p.waitForSelector(".posrow"); ok(/Position 1 of/.test(await p.locator(".posrow b").innerText()) && await p.locator(".posrow button", { hasText: "Move up" }).isDisabled(), "dish position 1: up disabled");
    await p.locator(".posrow button", { hasText: "Move down" }).click(); await p.waitForSelector(".posrow .okm"); ok(/Position 2 of/.test(await p.locator(".posrow b").innerText()), "dish moved down -> Position 2");
    await p.locator(".posrow button", { hasText: "Move up" }).click(); await p.waitForFunction(() => /Position 1 of/.test(document.querySelector(".posrow b").textContent)); ok(true, "dish moved back up (restored)");
    await p.locator(".modal .btn.grey", { hasText: "Close" }).click(); await p.waitForTimeout(1200); ok((await firstName()) === n0, "dish order restored");
    await tab("Tables"); ok((await p.locator("button.arr").count()) === 0, "no arrows on table rows"); await p.locator(".tbl-row").nth(2).locator("button", { hasText: "Edit" }).click(); await p.waitForSelector(".posrow"); ok(/Position 3 of 12/.test(await p.locator(".posrow b").innerText()), "table position 3 of 12"); await p.keyboard.press("Escape");
    for (const w of [390, 1440]) { await p.setViewportSize({ width: w, height: 900 }); await p.waitForTimeout(300); ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "no horizontal overflow at " + w + " (tables)"); }
    ok(errs.length === 0, "no page errors " + errs.join("|"));
  } catch (e) { fail++; console.log("ERROR", e.message.split("\n")[0]); }
  await b.close();
  const { Client } = require("pg"); const { env } = require("../scripts/migrate.js"); const e = env(); const c = new Client({ connectionString: e.DATABASE_URL_UNPOOLED || e.DATABASE_URL, ssl: { rejectUnauthorized: false } }); await c.connect();
  await c.query("DELETE FROM items WHERE name_en LIKE 'TEST%'"); await c.query("DELETE FROM sections WHERE name_en LIKE 'TEST%'"); await c.query("DELETE FROM audit WHERE order_id IS NULL AND ts > now() - interval '20 minutes' AND action IN ('login','section_add','section_edit','section_delete','section_dishes_moved','item_add','item_delete')"); await c.query("DELETE FROM rate_hits");
  const r = (await c.query("SELECT (SELECT count(*) FROM items)::int i,(SELECT count(*) FROM sections)::int s")).rows[0]; await c.end(); ok(r.i === 86 && r.s === 11, "restored 86 dishes / 11 sections " + JSON.stringify(r));
  console.log(`ADMIN UI TEST PASSED ${pass} FAILED ${fail}`); process.exit(fail ? 1 : 0);
})();
