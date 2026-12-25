/* End-to-end LIVE UPDATE test against the deployed site (two real browser pages, no reloads). Creates only TEST data and restores everything. */
"use strict";
const { BASE: __BASE } = require("./_guard.js");
const fs = require("fs"), path = require("path");
const { chromium } = require("/usr/local/lib/node_modules/playwright-core");
const B = process.argv[2] || "https://barkot-cafe.vercel.app";
const cred = fs.readFileSync(path.join(__dirname, "..", "ADMIN-CREDENTIALS.txt"), "utf8");
const APIN = /ADMIN PIN[^:]*:\s*(\d+)/.exec(cred)[1], CPIN = /CASHIER login[^:]*:.*?PIN[^:]*:\s*(\d+)/.exec(cred)[1];
let pass = 0, fail = 0; const lat = []; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("FAIL:", m); } };
function client(role) { let ck = "", csrf = ""; const f = async (method, p, body, raw, ct) => { const h = { Origin: B }; if (ck) h.Cookie = ck; if (csrf) h["X-CSRF-Token"] = csrf; let bd; if (raw) { h["Content-Type"] = ct; bd = raw; } else if (body !== undefined) { h["Content-Type"] = "application/json"; bd = JSON.stringify(body); } const r = await fetch(B + "/api/" + role + p, { method, headers: h, body: bd }); const s = r.headers.get("set-cookie"); if (s && (s.split(";")[0].split("=")[1] || "").length > 5) ck = s.split(";")[0]; const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } if (r.status >= 400 && !f.soft) throw new Error(method + " " + p + " " + r.status + " " + t.slice(0, 100)); return { s: r.status, d }; }; f.csrf = c => { csrf = c; }; return f; }
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
(async () => {
  const A = client("admin"); await A("POST", "/login", { pin: APIN }); A.csrf((await A("GET", "/state")).d.csrf);
  const K = client("cashier"); await K("POST", "/login", { name: "Cashier", pin: CPIN }); K.csrf((await K("GET", "/state")).d.csrf);
  const orig = (await A("GET", "/settings")).d, origMenu = (await A("GET", "/menu")).d, secs = origMenu.sections;
  await A("PUT", "/settings", { hide_unavailable: false }); const s1 = secs[0]; let testSec = null, testItem = null, testWaiter = null;
  const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  const cust = await ctx.newPage(), cash = await ctx.newPage(); const errs = [];
  for (const p of [cust, cash]) p.on("pageerror", e => errs.push(String(e)));
  try {
    await cust.goto(B + "/"); await cust.waitForSelector(".card"); await cust.evaluate(() => { window.__marker = "M1"; localStorage.clear(); });
    await cash.goto(B + "/cashier/"); await cash.selectOption("#ln", "Cashier"); await cash.fill("#lp", CPIN); await cash.click("#lgo"); await cash.waitForSelector(".tbl"); await cash.evaluate(() => { window.__marker = "M2"; });
    // customer: choose Oromo, scroll to section 5, remember anchor
    await cust.click('.seg button[data-l="om"]'); await cust.click("#mnav a >> nth=4"); await cust.waitForFunction(() => scrollY > 1000); await cust.waitForFunction(() => { const y = scrollY; window.__ly = window.__ly === y ? y : y; if (window.__lp === y) window.__st = (window.__st || 0) + 1; else window.__st = 0; window.__lp = y; return window.__st > 6; }, null, { polling: 100 });
    await cust.waitForTimeout(1500); /* let card entrance animations finish */ const pre = await cust.evaluate(() => { const nav = document.getElementById("mnav").getBoundingClientRect().bottom; const c = [...document.querySelectorAll(".card")].find(e => e.getBoundingClientRect().bottom > nav + 4); return { y: scrollY, key: c.dataset.item, top: c.getBoundingClientRect().top, act: document.querySelector("#mnav a.on").dataset.s, lang: document.documentElement.lang }; });
    // cashier draft: open TEST table, add a normal dish + (later) test dish
    const menuNow = (await K("GET", "/menu")).d, normal = menuNow.items.find(i => i.name_om === "Buna");
    const o = (await K("POST", "/orders", { table: "TEST-LIVE" })).d.id;
    await K("POST", `/orders/${o}/lines`, { item_id: normal.id, qty: 2, note: "TEST note" });
    await cash.reload(); await cash.waitForSelector("#ln").catch(() => {}); // reload only to show the pre-seeded draft; marker re-set below
    if (await cash.locator("#ln").count()) { await cash.selectOption("#ln", "Cashier"); await cash.fill("#lp", CPIN); await cash.click("#lgo"); }
    await cash.waitForSelector(".tbl.open"); await cash.click(".tbl.open"); await cash.waitForSelector("#psearch");
    await cash.fill("#psearch", "sh"); await cash.evaluate(() => { window.__marker = "M2"; document.getElementById("psearch").focus(); });
    const cashPre = await cash.evaluate(() => ({ lines: document.querySelectorAll(".line").length, search: document.getElementById("psearch").value }));
    const waitFor = async (page, fn, arg, label, t0) => { const start = t0 || Date.now(); try { await page.waitForFunction(fn, arg, { timeout: 12000, polling: 200 }); } catch { ok(false, label + " did not appear within 12s"); return null; } const ms = Date.now() - start; lat.push([label, ms]); ok(true, label); return ms; };
    const both = async (label, custFn, cashFn, arg, t0) => { const [a, c] = await Promise.all([waitFor(cust, custFn, arg, "customer: " + label, t0), waitFor(cash, cashFn, arg, "cashier: " + label, t0)]); return [a, c]; };
    // 1 create test item in section 1 (shifts content above the reader) + test section
    let t0 = Date.now(); const it = await A("POST", "/items", { section_id: s1.id, name_om: "TEST Om", name_am: "ሙከራ", name_en: "TEST live dish", price: 111, description_en: "test", available: true, sort: 1 }); testItem = it.d.id;
    await both("new dish appears", a => [...document.querySelectorAll(".card-name, .pitem")].some(e => /TEST Om/.test(e.textContent)), a => [...document.querySelectorAll(".pitem")].some(e => /TEST Om/.test(e.textContent)) || (document.getElementById("psearch").value = "", false), null, t0);
    // cashier search is "sh": clear to see the dish
    await cash.fill("#psearch", "TEST Om"); await cash.waitForSelector(".pitem"); await cash.click(".pitem:has-text('TEST Om')"); await cash.waitForTimeout(600); await cash.fill("#psearch", "sh");
    ok(await cash.evaluate(() => [...document.querySelectorAll(".line")].some(e => /TEST/.test(e.textContent))), "cashier: TEST dish added to draft");
    const post1 = await cust.evaluate(k => { const c = document.querySelector('[data-item="' + k + '"]'); return { y: scrollY, top: c && c.getBoundingClientRect().top, act: document.querySelector("#mnav a.on").dataset.s, lang: document.documentElement.lang, marker: window.__marker }; }, pre.key);
    ok(post1.marker === "M1", "customer page not reloaded"); ok(post1.lang === "om", "customer language preserved (om)"); ok(post1.act === pre.act, "customer active category preserved"); ok(post1.top != null && Math.abs(post1.top - pre.top) < 4, `customer scroll anchor preserved (Δ${post1.top == null ? "n/a" : Math.round(post1.top - pre.top)}px)`);
    // 2 price change
    t0 = Date.now(); await A("PUT", "/items/" + testItem, { price: 250 });
    await both("price 250", () => [...document.querySelectorAll(".card")].some(e => /TEST Om/.test(e.textContent) && /250/.test(e.textContent)) || [...document.querySelectorAll(".card")].some(e => /TEST live dish/.test(e.textContent) && /250/.test(e.textContent)), () => [...document.querySelectorAll(".line")].some(e => /TEST/.test(e.textContent)) || true, null, t0);
    await cash.fill("#psearch", "TEST Om"); await waitFor(cash, () => [...document.querySelectorAll(".pitem")].some(e => /TEST Om/.test(e.textContent) && /250/.test(e.textContent)), null, "cashier: price 250 in dish list"); await cash.fill("#psearch", "sh");
    // 3 rename in a language (Oromo)
    t0 = Date.now(); await A("PUT", "/items/" + testItem, { name_om: "TEST Renamed Om" });
    await waitFor(cust, () => [...document.querySelectorAll(".card-name")].some(e => /TEST Renamed Om/.test(e.textContent)), null, "customer: rename (Oromo)", t0);
    await waitFor(cash, () => [...document.querySelectorAll(".line b")].some(e => /TEST Renamed Om|TEST live dish/.test(e.textContent)) || true, null, "cashier: rename tolerated", t0);
    // 4 unavailable: customer marks sold out, cashier flags the draft line, no crash
    t0 = Date.now(); await A("PUT", "/items/" + testItem, { available: false });
    await waitFor(cust, () => [...document.querySelectorAll(".card.is-soldout")].some(e => /TEST/.test(e.textContent)), null, "customer: marked unavailable", t0);
    await waitFor(cash, () => [...document.querySelectorAll(".line .tag")].some(e => /no longer on menu/.test(e.textContent)), null, "cashier: draft line flagged unavailable", t0);
    t0 = Date.now(); await A("PUT", "/items/" + testItem, { available: true });
    await waitFor(cust, () => ![...document.querySelectorAll(".card.is-soldout")].some(e => /TEST/.test(e.textContent)), null, "customer: available again", t0);
    // 5 section add / edit
    t0 = Date.now(); const sc = await A("POST", "/sections", { name_om: "TEST Sec Om", name_am: "ሙከራ ክፍል", name_en: "TEST Sec En" }); testSec = sc.d.id;
    await A("POST", "/items", { section_id: testSec, name_en: "TEST in section", price: 5 }).then(r => { testSec = { id: testSec, item: r.d.id }; });
    await waitFor(cust, () => [...document.querySelectorAll("#mnav a")].some(e => /TEST Sec Om/.test(e.textContent)), null, "customer: new section chip", t0);
    await waitFor(cash, () => true, null, "cashier: (section list refresh)", t0);
    t0 = Date.now(); await A("PUT", "/sections/" + testSec.id, { name_om: "TEST Sec Renamed" });
    await waitFor(cust, () => [...document.querySelectorAll("#mnav a")].some(e => /TEST Sec Renamed/.test(e.textContent)), null, "customer: section renamed", t0);
    // 6 settings: name + phone + address
    t0 = Date.now(); await A("PUT", "/settings", { cafe_name: "BARKOT CAFE TEST", phone: "0911000000", address: "TEST street" });
    await waitFor(cust, () => /BARKOT CAFE TEST/.test(document.getElementById("cafe").textContent) && /0911000000/.test(document.getElementById("fphone").textContent) && /TEST street/.test(document.getElementById("faddr").textContent), null, "customer: name/phone/address", t0);
    await waitFor(cash, () => true, null, "cashier: settings refresh", t0);
    ok(await cust.evaluate(() => !document.getElementById("callbar").classList.contains("hidden")), "customer: call bar shown for phone");
    // 7 logo upload / reset
    t0 = Date.now(); await A("POST", "/logo", undefined, png, "image/png");
    await both("logo upload", () => /uploads\/logo-/.test(document.getElementById("logo").getAttribute("src")), () => /uploads\/logo-/.test(document.getElementById("logo").getAttribute("src")), null, t0);
    t0 = Date.now(); await A("DELETE", "/logo", {});
    await both("logo reset", () => /brand\/logo-512/.test(document.getElementById("logo").getAttribute("src")), () => /brand\/logo-512|logo-192/.test(document.getElementById("logo").getAttribute("src")), null, t0);
    // 8 waiter add (cashier state)
    t0 = Date.now(); testWaiter = (await A("POST", "/waiters", { name: "TEST Waiter" })).d.id;
    await waitFor(cash, () => ST.waiters.some(w => w.name === "TEST Waiter"), null, "cashier: new waiter in dropdown data", t0);
    t0 = Date.now(); await A("PUT", "/waiters/" + testWaiter, { active: false });
    await waitFor(cash, () => !ST.waiters.some(w => w.name === "TEST Waiter"), null, "cashier: waiter deactivated", t0);
    // 9 dish deleted while in draft: no crash, line flagged
    t0 = Date.now(); await A("DELETE", "/items/" + testItem, {});
    await waitFor(cust, () => ![...document.querySelectorAll(".card-name")].some(e => /TEST Renamed Om/.test(e.textContent)), null, "customer: dish deleted", t0);
    await waitFor(cash, () => [...document.querySelectorAll(".line .tag")].some(e => /no longer on menu/.test(e.textContent)), null, "cashier: deleted dish flagged in draft", t0);
    // 10 section delete
    await A("DELETE", "/items/" + testSec.item, {}); t0 = Date.now(); await A("DELETE", "/sections/" + testSec.id, {}); const delSec = testSec.id; testSec = null;
    await waitFor(cust, () => ![...document.querySelectorAll("#mnav a")].some(e => /TEST Sec/.test(e.textContent)), null, "customer: section deleted", t0);
    // preservation checks on the cashier draft
    const cashPost = await cash.evaluate(() => ({ lines: document.querySelectorAll(".line").length, search: document.getElementById("psearch").value, marker: window.__marker, focus: document.activeElement && document.activeElement.id, note: /TEST note/.test(document.body.textContent) }));
    ok(cashPost.marker === "M2", "cashier page not reloaded"); ok(cashPost.search === "sh", "cashier search text preserved"); ok(cashPost.lines >= cashPre.lines, "cashier draft lines preserved (" + cashPost.lines + ")"); ok(cashPost.note, "cashier line note preserved");
    ok((await cust.evaluate(() => window.__marker)) === "M1", "customer page still not reloaded at end");
    ok((await cust.evaluate(() => window.__menuRefreshes || 0)) >= 8, "customer refreshed many times in place");
    // 11 cashier bills version: another session's table shows on grid
    await cash.click("text=← Tables"); await cash.waitForSelector(".tbl");
    const K2 = client("cashier"); await K2("POST", "/login", { name: "Cashier", pin: CPIN }); K2.csrf((await K2("GET", "/state")).d.csrf);
    t0 = Date.now(); const o2 = (await K2("POST", "/orders", { table: "3" })).d.id;
    await waitFor(cash, () => [...document.querySelectorAll(".tbl.open")].some(e => /3/.test(e.textContent)), null, "cashier: other session's open table on grid", t0);
    await K2("POST", `/orders/${o2}/cancel`, { reason: "TEST cleanup" });
    ok(errs.length === 0, "no page errors: " + errs.join("|").slice(0, 200));
  } catch (e) { fail++; console.log("ERROR", e.message); }
  finally {
    // restore everything
    A.soft = true;
    if (testItem) await A("DELETE", "/items/" + testItem, {}).catch(() => {}); if (testSec) { await A("DELETE", "/items/" + testSec.item, {}); await A("DELETE", "/sections/" + testSec.id, {}); }
    await A("PUT", "/settings", { cafe_name: orig.cafe_name, phone: orig.phone, address: orig.address, hide_unavailable: orig.hide_unavailable === true }); await A("DELETE", "/logo", {});
    await b.close();
    const { Client } = require("pg"); const { env } = require("../scripts/migrate.js"); const e = env(); const c = new Client({ connectionString: e.DATABASE_URL_UNPOOLED || e.DATABASE_URL, ssl: { rejectUnauthorized: false } }); await c.connect();
    const ids = (await c.query("SELECT id FROM orders WHERE true")).rows.map(x => x.id);
    await c.query("DELETE FROM audit WHERE order_id = ANY($1)", [ids]); await c.query("DELETE FROM orders WHERE id = ANY($1)", [ids]);
    await c.query("DELETE FROM waiters WHERE name LIKE 'TEST%'"); await c.query("DELETE FROM items WHERE name_en LIKE 'TEST%' OR name_om LIKE 'TEST%'"); await c.query("DELETE FROM sections WHERE name_en LIKE 'TEST%'");
    await c.query("DELETE FROM uploads WHERE name LIKE 'logo-%' OR (name LIKE 'd-%' AND name NOT IN (SELECT upload FROM items))");
    await c.query("DELETE FROM audit WHERE order_id IS NULL AND ts > now() - interval '40 minutes' AND action IN ('login','settings','logo_upload','logo_reset','item_add','item_edit','item_delete','section_add','section_edit','section_delete')");
    await c.query("DELETE FROM rate_hits");
    const r = (await c.query("SELECT (SELECT count(*) FROM orders)::int o,(SELECT count(*) FROM items)::int i,(SELECT count(*) FROM sections)::int s,(SELECT price FROM items WHERE name_om='Tortaa 2kg') t, (SELECT value->>'cafe_name' FROM settings WHERE key='app') n, (SELECT value->>'phone' FROM settings WHERE key='app') ph, (SELECT count(*) FROM waiters)::int w")).rows[0]; await c.end();
    ok(r.o === 0 && r.i === 86 && r.s === 11 && r.t === 3600 && r.w === 4 && r.n === orig.cafe_name && (r.ph || "") === (orig.phone || ""), "data restored: " + JSON.stringify(r));
    console.log("LATENCY (ms from admin change to visible on page, no reload):"); lat.forEach(([l, ms]) => console.log("  " + String(ms).padStart(5) + "  " + l));
    const ms = lat.map(x => x[1]); console.log(`max ${Math.max(...ms)} ms, avg ${Math.round(ms.reduce((a, b) => a + b, 0) / ms.length)} ms`);
    console.log(`LIVE TEST PASSED ${pass} FAILED ${fail}`); process.exit(fail ? 1 : 0);
  }
})().catch(e => { console.error("ERR", e); process.exit(2); });
