/* Quick smoke test against a deployed URL. PINs come from ADMIN-CREDENTIALS.txt (never printed). Creates and cleans up TEST data. */
"use strict";
const { BASE: __BASE } = require("./_guard.js");
const fs = require("fs"), path = require("path");
const B = process.argv[2] || "https://barkot-cafe.vercel.app";
const cred = fs.readFileSync(path.join(__dirname, "..", "ADMIN-CREDENTIALS.txt"), "utf8");
const APIN = /ADMIN PIN[^:]*:\s*(\d+)/.exec(cred)[1], CPIN = /CASHIER login[^:]*:.*?PIN[^:]*:\s*(\d+)/.exec(cred)[1];
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log("FAIL:", m); } };
function client(role) { let ck = "", csrf = ""; const f = async (method, p, body, raw, ctype) => { const h = { Origin: B }; if (ck) h.Cookie = ck; if (csrf) h["X-CSRF-Token"] = csrf; let bd; if (raw) { h["Content-Type"] = ctype; bd = raw; } else if (body !== undefined) { h["Content-Type"] = "application/json"; bd = JSON.stringify(body); } const r = await fetch(B + "/api/" + role + p, { method, headers: h, body: bd }); const s = r.headers.get("set-cookie"); if (s && (s.split(";")[0].split("=")[1] || "").length > 5) ck = s.split(";")[0]; const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { s: r.status, d, h: r.headers }; }; f.csrf = c => { csrf = c; }; return f; }
(async () => {
  // public
  let r = await fetch(B + "/"); const html = await r.text(); ok(r.status === 200 && /BARKOT CAFE/.test(html), "menu html");
  ok(!/cart|checkout|order now/i.test(html), "no ordering words on menu page");
  ok((r.headers.get("content-security-policy") || "").includes("default-src 'self'"), "CSP header");
  const menu = await (await fetch(B + "/api/menu")).json();
  ok(menu.sections.length === 11 && menu.items.length === 86, "11 sections / 86 items");
  ok(menu.items.every(i => i.name_om || i.name_am || i.name_en), "all dishes named");
  const t2 = menu.items.find(i => i.name_om === "Tortaa 2kg"); ok(t2 && t2.price === 3600, "torta 2kg = 3600");
  ok(menu.items.some(i => /[\u1200-\u137F]/.test(i.name_am)), "Amharic text present");
  for (const f of ["/fonts/et-sans.woff2", "/brand/logo-512.png", "/favicon.ico", "/menu.js", "/cashier/", "/admin/"]) ok((await fetch(B + f)).status === 200, "GET " + f);
  for (const [m, p] of [["POST", "/api/order"], ["POST", "/api/orders"], ["POST", "/api/cashier/orders"], ["GET", "/api/cashier/state"], ["GET", "/api/admin/state"], ["POST", "/api/admin/items"]]) { const x = await fetch(B + p, { method: m, headers: { "Content-Type": "application/json" }, body: m === "POST" ? "{}" : undefined }); ok([401, 403, 404].includes(x.status), `anon ${m} ${p} -> ${x.status}`); }
  // admin
  const A = client("admin");
  ok((await A("POST", "/login", { pin: "000000" })).s === 401, "wrong admin pin 401");
  ok((await A("POST", "/login", { pin: APIN })).s === 200, "admin login");
  const st = await A("GET", "/state"); ok(st.s === 200, "admin state"); A.csrf(st.d.csrf);
  ok((await client("admin")("GET", "/state")).s === 401, "no cookie 401");
  const badCsrf = client("admin"); await badCsrf("POST", "/login", { pin: APIN }); ok((await badCsrf("POST", "/items", {})).s === 403, "CSRF required");
  const secs = (await A("GET", "/sections")).d.sections;
  const add = await A("POST", "/items", { section_id: secs[0].id, name_om: "TEST Om", name_am: "ሙከራ", name_en: "TEST dish", price: 100, available: true }); ok(add.s === 201, "add dish");
  ok((await A("POST", "/items", { section_id: secs[0].id, name_om: "", name_am: "", name_en: "", price: 100 })).s === 400, "validation: no names");
  ok((await A("POST", "/items", { section_id: secs[0].id, name_en: "x", price: -5 })).s === 400, "validation: price");
  const tid = add.d.id;
  ok((await A("PUT", "/items/" + tid, { price: 250, name_en: "TEST dish 2" })).s === 200, "edit dish");
  ok((await fetch(B + "/api/menu").then(x => x.json())).items.find(i => i.id === tid).price === 250, "edit visible publicly");
  ok((await A("PUT", "/items/" + tid, { available: false })).s === 200, "hide dish");
  ok((await fetch(B + "/api/menu").then(x => x.json())).items.find(i => i.id === tid).available === false, "unavailable flag public");
  // logo upload + reset & photo replace/restore
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const lg = await A("POST", "/logo", undefined, png, "image/png"); ok(lg.s === 200 && /uploads\/logo-/.test(lg.d.logo), "logo upload");
  ok((await fetch(B + lg.d.logo)).headers.get("content-type") === "image/png", "logo served");
  ok((await A("POST", "/logo", undefined, Buffer.from("not an image at all"), "image/png")).s === 415, "fake image rejected");
  ok((await fetch(B + "/api/menu").then(x => x.json())).settings.logo.includes("/uploads/logo-"), "logo in public menu");
  ok((await A("DELETE", "/logo")).d.logo === "/brand/logo-512.png", "logo reset");
  const ph = await A("POST", "/items/" + tid + "/photo", undefined, png, "image/png"); ok(ph.s === 200, "photo replace");
  ok((await fetch(B + "/api/menu").then(x => x.json())).items.find(i => i.id === tid).photo === ph.d.photo, "photo on public menu");
  ok((await A("POST", "/items/" + tid + "/photo-restore", {})).s === 200, "photo restore");
  // default language
  ok((await A("PUT", "/settings", { default_lang: "en" })).s === 200, "set default en"); ok((await fetch(B + "/api/menu").then(x => x.json())).settings.default_lang === "en", "default lang en");
  ok((await A("PUT", "/settings", { default_lang: "am" })).s === 200 && (await fetch(B + "/api/menu").then(x => x.json())).settings.default_lang === "am", "default lang am restored");
  // cashier
  const K = client("cashier");
  ok((await K("POST", "/login", { name: "Cashier", pin: "0000x" })).s === 401, "bad cashier pin");
  ok((await K("POST", "/login", { name: "Cashier", pin: CPIN })).s === 200, "cashier login");
  const cs = await K("GET", "/state"); ok(cs.s === 200 && cs.d.tables.length === 12 && cs.d.waiters.length === 4, "cashier state: 12 tables, 4 waiters"); K.csrf(cs.d.csrf);
  ok((await A("GET", "/settings")).d.service_pct === 0, "service default 0");
  ok((await K("GET", "/state")).s === 200, "cashier state again"); ok((await client("cashier")("GET", "/state")).s === 401, "cashier anon 401");
  ok((await K("GET", "/../admin/state")).s !== 200, "cashier cannot reach admin");
  const cm = (await K("GET", "/menu")).d; ok(cm.items.every(i => i.available), "cashier menu only available items");
  const dishA = cm.items.find(i => i.name_om === "Buna"), dishB = cm.items.find(i => i.name_om === "Shayii");
  const o = await K("POST", "/orders", { table: "TEST-1" }); ok(o.s === 201, "open table w/o waiter"); const oid = o.d.id;
  ok((await K("POST", "/orders", { table: "TEST-1" })).s === 409, "double open blocked");
  let d = await K("POST", `/orders/${oid}/lines`, { item_id: dishA.id, qty: 2 }); ok(d.s === 200 && d.d.totals.total === 180, "add 2x coffee = 180");
  d = await K("POST", `/orders/${oid}/lines`, { item_id: dishB.id, qty: 1, note: "no sugar" }); ok(d.d.totals.total === 230, "+tea = 230");
  const lb = d.d.lines.find(l => l.item_id === dishB.id);
  ok((await K("POST", `/orders/${oid}/line`, { line_id: lb.id, void: true })).s === 400, "void needs reason");
  d = await K("POST", `/orders/${oid}/line`, { line_id: lb.id, void: true, reason: "TEST wrong item" }); ok(d.d.totals.total === 180, "void -> 180");
  await A("PUT", "/settings", { service_pct: 10, vat_pct: 15 });
  d = await K("GET", `/orders/${oid}`); ok(d.d.totals.service === 18 && d.d.totals.vat === 30 && d.d.totals.total === 228, "with 10% svc + 15% VAT = 228 (got " + d.d.totals.total + ")");
  ok((await K("POST", `/orders/${oid}/pay`, { method: "cash", tendered: 100 })).s === 400, "underpaid cash rejected");
  d = await K("POST", `/orders/${oid}/pay`, { method: "cash", tendered: 300 }); ok(d.s === 200 && d.d.order.status === "paid" && d.d.order.change_given === 72 && d.d.order.receipt_no > 0, "pay cash change 72");
  const rno = d.d.order.receipt_no;
  ok((await K("POST", `/orders/${oid}/lines`, { item_id: dishA.id })).s === 409, "paid bill locked");
  ok((await K("GET", "/state")).d.tables.find(t => t.label === "TEST-1") === undefined, "TEST-1 not a grid table (closed)");
  await A("PUT", "/settings", { service_pct: 0, vat_pct: 0 });
  // second bill w/ waiter, no extras
  const w = cs.d.waiters[0]; const o2 = (await K("POST", "/orders", { table: "TEST-2", waiter_id: w.id })).d.id;
  await K("POST", `/orders/${o2}/lines`, { item_id: dishA.id, qty: 1 }); d = await K("POST", `/orders/${o2}/pay`, { method: "card" }); ok(d.s === 200 && d.d.totals.total === 90 && d.d.order.waiter_name === w.name, "bill 2 card 90 with waiter");
  const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  const rep = (await A("GET", `/report?from=${today}&to=${today}`)).d; ok(rep.totals.bills === 2 && rep.totals.revenue === 318, "report: 2 bills, 318 (got " + rep.totals.bills + "/" + rep.totals.revenue + ")");
  ok(rep.byWaiter.some(x => x.waiter === w.name), "report by waiter");
  const csv = await A("GET", `/bills.csv?from=${today}&to=${today}`); ok(typeof csv.d === "string" && csv.d.split("\n").length === 3, "csv 2 rows");
  // cleanup: delete only TEST records
  const { Client } = require("pg"); const { env } = require("../scripts/migrate.js"); const e = env(); const c = new Client({ connectionString: e.DATABASE_URL_UNPOOLED || e.DATABASE_URL, ssl: { rejectUnauthorized: false } }); await c.connect();
  const ids = (await c.query("SELECT id FROM orders WHERE table_label LIKE 'TEST-%'")).rows.map(x => x.id);
  await c.query("DELETE FROM audit WHERE order_id = ANY($1)", [ids]); await c.query("DELETE FROM orders WHERE id = ANY($1)", [ids]);
  await c.query("DELETE FROM audit WHERE action IN ('login','settings','logo_upload','logo_reset','item_add','item_edit','photo_replace','photo_restore') AND ts > now() - interval '30 minutes' AND order_id IS NULL");
  await c.query("DELETE FROM items WHERE id=$1", [tid]); await c.query("DELETE FROM uploads WHERE name NOT IN (SELECT upload FROM items) AND name LIKE 'd-%'"); await c.query("DELETE FROM uploads WHERE name LIKE 'logo-%'");
  await c.query("DELETE FROM rate_hits"); await c.end();
  const after = (await A("GET", `/report?from=${today}&to=${today}`)).d; ok(after.totals.bills === 0, "reports clean after cleanup");
  console.log(`receipt no used in test: ${rno} (deleted; sequence restarts at 1)\nPASSED ${pass}  FAILED ${fail}`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error("ERR", e); process.exit(2); });
