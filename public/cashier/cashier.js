"use strict";
const S = { csrf: "" }, api = makeApi("/api/cashier", S), root = $("#root");
let ST = null, MENU = null, CUR = null, sel = "", secSel = 0, VIEW = "login", poller = null;
const nm = o => o.name_en || o.name_om || o.name_am;
const label = o => [o.name_om, o.name_am, o.name_en].filter(Boolean).join(" / ");
async function boot() {
  try { ST = await api("GET", "/state"); } catch (e) { return showLogin(); }
  S.csrf = ST.csrf; applyThemeDefault(ST.settings.default_theme); $("#me").textContent = ST.me.name; $("#out").classList.remove("hidden"); $("#logo").src = ST.settings.logo;
  MENU = await api("GET", "/menu"); grid();
  if (!poller) { poller = livePoll(v => v.v + ":" + v.b + ":" + (v.k || 0), liveRefresh, 5000); liveStream(); }
}
function showLogin() { VIEW = "login"; $("#out").classList.add("hidden"); $("#me").textContent = ""; loginView(root, "Cashier login", "/brand/logo-512.png", true, boot, "/api/cashier"); }
$("#out").addEventListener("click", async () => { try { await api("POST", "/logout", {}); } catch {} S.csrf = ""; showLogin(); });
const elapsed = t => { const m = Math.max(0, Math.floor((Date.now() - new Date(t).getTime()) / 60000)); return m < 60 ? m + " min" : Math.floor(m / 60) + "h " + String(m % 60).padStart(2, "0") + "m"; };
const tick = () => document.querySelectorAll("[data-since]").forEach(e => { e.textContent = "⏱ " + elapsed(e.dataset.since); const m = (Date.now() - new Date(e.dataset.since).getTime()) / 60000; e.classList.toggle("late", m > 90); });
setInterval(tick, 30000);
/* instant updates: one SSE connection; every server-side change pushes a tick, then we re-render in place. 5 s polling above stays as fallback. */
let es = null, lastTick = "";
function liveStream() {
  if (!window.EventSource || es) return;
  es = new EventSource("/api/stream?role=cashier");
  es.addEventListener("tick", e => { const k = e.data; if (k === lastTick) return; const first = lastTick === ""; lastTick = k; if (!first) { window.__lastPush = Date.now(); liveRefresh(); } });
  es.addEventListener("bye", () => {}); es.onerror = () => { if (es.readyState === 2) { es = null; setTimeout(liveStream, 3000); } };
}
async function grid() {
  CUR = null; VIEW = "grid"; const [st, sh] = await Promise.all([api("GET", "/state"), api("GET", "/shift").catch(() => null)]); ST = st; const err = h("div"), cur = ST.settings.currency;
  const busy = ST.tables.filter(t => !t.free), owed = busy.reduce((a, t) => a + t.total, 0);
  const strip = sh ? h("div", { class: "shift", "aria-label": "Your shift today" }, [["Your sales today", money(sh.total) + " " + cur], ["Bills closed", sh.bills], ["Avg bill", money(sh.avg)], ["Cash in hand", money(sh.cash)], ["Open tables", sh.open_tables], ["Your voids", sh.voids]].map(([k, v]) => h("div", null, h("b", null, v), h("span", null, k)))) : null;
  const ovStrip = (ST.overdue_ready && ST.overdue_ready.length)
    ? h("div", { class: "overdue-strip", role: "alert" },
        h("span", null, "⚠ OVERDUE READY TICKETS (" + ST.overdue_ready.length + ") — waiting > 3 min:"),
        h("div", { class: "items" }, ST.overdue_ready.map(t => h("span", { class: "overdue-chip" }, "T" + t.table_label + " · " + (t.station === "bar" ? "Bar" : "Kitchen") + (t.waiter_name ? " (" + t.waiter_name + ")" : ""))))
      )
    : null;
  root.replaceChildren(ovStrip, strip, h("div", { class: "row spread" }, h("h2", null, "Tables"), h("div", { class: "legend" }, h("span", { class: "dot free" }), "Free " + (ST.tables.length - busy.length), h("span", { class: "dot busy" }), "Open " + busy.length + " · " + money(owed) + " " + cur)), err,
    h("div", { class: "tables" }, ST.tables.map(t => h("button", { class: "tbl" + (t.free ? "" : " open") + (t.ready_count > 0 ? " has-ready" : ""), onclick: () => t.free ? openTable(t.label) : show(t.order_id), "aria-label": "Table " + t.label + (t.free ? ", free" : ", open, " + money(t.total) + " " + cur) },
      t.ready_count > 0 ? h("span", { class: "tready" }, t.ready_count + " READY") : null, h("small", null, "Table"), h("b", null, t.label), t.free ? [h("span", { class: "st" }, "Free"), t.seats || t.zone ? h("small", null, [t.seats ? t.seats + " seats" : null, t.zone].filter(Boolean).join(" · ")) : null] : [h("span", { class: "st" }, money(t.total) + " " + cur), h("small", null, t.items + " item" + (t.items === 1 ? "" : "s") + (t.waiter ? " · " + t.waiter : "")), h("small", { class: "since", "data-since": t.opened_at }, "⏱ " + elapsed(t.opened_at))]))),
    h("p", null, h("button", { class: "btn sec", onclick: recent }, "Recent receipts"), " ", h("button", { class: "btn grey", onclick: grid }, "Refresh")));
  tick();
}
function waiterSelect(cur) { return h("select", { id: "wsel", "aria-label": "Waiter" }, h("option", { value: "" }, "No waiter selected"), ST.waiters.map(w => h("option", { value: w.id, selected: String(cur) === String(w.id) }, w.name))); }
function openTable(label) {
  const ws = waiterSelect("");
  return dlg({ title: "Open table " + label, desc: "Start a new bill. Waiter is optional.", icon: "+", body: h("div", null, h("label", { for: "wsel" }, "Waiter (optional)"), ws), ok: "Open table",
    onOk: async () => { try { const r = await api("POST", "/orders", { table: label, waiter_id: ws.value || null }); show(r.id); } catch (e) { if (e.data && e.data.id) show(e.data.id); else throw e; } } });
}
async function show(id) { const d = await api("GET", "/orders/" + id); CUR = d; order(d); }
function order(d) {
  CUR = d; VIEW = "order"; const o = d.order, open = o.status === "open", err = h("div", { id: "err" });
  const secs = MENU.sections;
  const term = h("input", { id: "psearch", class: "search", type: "search", placeholder: "Search dish…", "aria-label": "Search dish", value: sel });
  const list = h("div", { class: "pick", id: "plist" });
  const fill = () => {
    list.replaceChildren(); const t = term.value.trim().toLowerCase();
    for (const s of secs) { if (!t && secSel && s.id !== secSel) continue;
      const its = MENU.items.filter(i => i.section_id === s.id && (!t || [i.name_om, i.name_am, i.name_en].join(" ").toLowerCase().includes(t)));
      if (!its.length) continue; list.append(h("h4", null, s.name_en || s.name_om || s.name_am));
      its.forEach(i => { const n = d.lines.filter(l => !l.voided && l.item_id === i.id).reduce((a, l) => a + l.qty, 0); const ph = dishPhoto(i); const stCls = !i.available ? "out" : (i.low_stock && i.available_portions != null ? "low" : ""); const stTxt = !i.available ? "Sold out" : (i.low_stock && i.available_portions != null ? i.available_portions + " left" : ""); list.append(h("button", { class: "pitem" + (n ? " inorder" : ""), disabled: !i.available, onclick: () => add(i.id) }, h("div", { class: "pitem-ph" }, ph ? h("img", { src: ph, alt: "", loading: "lazy" }) : botanicalEmblem(i.station), stTxt ? h("span", { class: "pitem-st " + stCls }, stTxt) : null), h("div", { class: "pitem-b" }, h("span", { class: "pitem-n" }, cleanDishName(i.name_en || i.name_om, "en")), h("span", { class: "pr" }, n ? h("em", { class: "qbadge" }, "×" + n) : null, h("b", { class: "pitem-p num" }, money(i.price) + " ETB"))))); }); }
  };
  term.addEventListener("input", () => { sel = term.value; fill(); });
  const secBtns = h("div", { class: "tabs pills" }, h("button", { class: secSel ? "" : "on", onclick: () => { secSel = 0; order(CUR); } }, "All"), secs.map(s => h("button", { class: secSel === s.id ? "on" : "", onclick: () => { secSel = s.id; order(CUR); } }, s.name_en || s.name_om || s.name_am)));
  const gone = l => !l.voided && l.item_id != null && !MENU.items.some(i => i.id === l.item_id);
  const lines = d.lines.map(l => h("div", { class: "line" + (l.voided ? " v" : "") }, h("div", { class: "row" }, h("div", null, h("b", null, nm(l)), gone(l) ? h("span", { class: "tag" }, "no longer on menu / unavailable") : null, l.note ? h("div", null, "Note: " + l.note) : null, sentTag(l), l.voided ? h("div", null, "VOID: " + l.void_reason) : null),
    l.voided ? null : h("div", { class: "qty" }, h("button", { "aria-label": "Less", onclick: () => qty(l, l.qty - 1) }, "−"), h("b", null, l.qty), h("button", { "aria-label": "More", onclick: () => qty(l, l.qty + 1) }, "+")),
    h("b", null, money(l.line_total))),
    l.voided ? null : h("div", { class: "row" }, h("button", { class: "btn grey sm", onclick: () => noteLine(l) }, "Note"), h("button", { class: "btn red sm", onclick: () => voidLine(l) }, "Void / remove"))));
  const K = d.kitchen || { tickets: [], unsent: 0 };
  const ST_L = { new: "Waiting", preparing: "Preparing", ready: "READY", served: "Served", cancelled: "Cancelled" };
  const kbar = h("div", { class: "kbar" }, SQ.get()[d.order.id] ? h("div", { class: "kwarn", role: "alert", id: "kwarn" }, h("b", null, "NOT SENT YET"), " — the kitchen has not received these items. Queued: sends automatically when online. ", h("button", { class: "btn sm", type: "button", id: "retryk", onclick: () => sendKitchen(d.order.id) }, "Retry now")) : null, K.tickets.length ? h("div", { class: "ktix" }, K.tickets.map(t => h("span", { class: "kt " + t.status }, (t.batch_no > 1 ? "Add-on " + (t.batch_no - 1) : "Order") + ": " + ST_L[t.status]))) : null,
    h("div", { class: "kflex" }, kTimingView(K.timing)),
    open ? h("button", { class: "btn kbtn", id: "sendk", disabled: !K.unsent, onclick: sendKitchen }, K.unsent ? (K.tickets.length ? "Send " + K.unsent + " new item" + (K.unsent === 1 ? "" : "s") + " to kitchen / bar" : "Send to kitchen / bar") : (K.tickets.length ? "✔ All sent" : "Nothing to send")) : null);
  const T = d.totals;
  const tot = h("table", { class: "totals" }, h("tr", null, h("td", null, "Subtotal"), h("td", { class: "n" }, money(T.subtotal))),
    T.service_pct ? h("tr", null, h("td", null, "Service charge " + T.service_pct + "%"), h("td", { class: "n" }, money(T.service))) : null,
    T.vat_pct ? h("tr", null, h("td", null, "VAT " + T.vat_pct + "%"), h("td", { class: "n" }, money(T.vat))) : null,
    h("tr", { class: "g" }, h("td", null, "TOTAL " + ST.settings.currency), h("td", { class: "n" }, money(T.total))));
  root.replaceChildren(h("p", null, h("button", { class: "btn grey", onclick: grid }, "← Tables")),
    h("h2", null, "Table " + o.table + (open ? "" : " — " + o.status)), err,
    h("div", { class: "split" },
      open ? h("div", { class: "panel" }, h("h3", null, "Add dishes"), term, secBtns, list) : null,
      h("div", { class: "panel" }, h("h3", null, "Order"), open ? h("div", null, h("label", { for: "wsel" }, "Waiter (optional)"), (() => { const s = waiterSelect(o.waiter_id); s.addEventListener("change", async () => { try { order(await api("POST", "/orders/" + o.id + "/waiter", { waiter_id: s.value || null })); } catch (e) { flash(err, e.message); } }); return s; })()) : h("p", null, "Waiter: " + (o.waiter_name || "—")),
        kbar, lines.length ? lines : h("p", null, "No items yet."), tot,
        h("div", { class: "row" }, h("button", { class: "btn sec", onclick: () => bill(d) }, "Show / print bill"), open ? [h("button", { class: "btn", onclick: () => pay(d), disabled: !d.lines.some(l => !l.voided) }, ST.payment_mode === "manager" ? "Pay (manager)" : "Pay"), h("button", { class: "btn grey", onclick: () => moveT(o) }, "Move table"), h("button", { class: "btn red", onclick: () => cancel(o) }, "Cancel bill")] : null))));
  fill();
  if (open) { const cnt = d.lines.filter(l => !l.voided).reduce((a, l) => a + l.qty, 0); root.append(h("div", { class: "runbar noprint" }, h("div", null, h("span", null, cnt + " item" + (cnt === 1 ? "" : "s") + " · Table " + o.table), h("b", null, money(d.totals.total) + " " + ST.settings.currency)), h("button", { class: "btn", onclick: () => pay(d), disabled: !cnt }, "Pay"))); }
}
const sentTag = l => { if (l.voided || l.kitchen === false) return null; const n = l.sent_qty || 0; return h("span", { class: "sent " + (n >= l.qty ? "ok" : n ? "part" : "no") }, n >= l.qty ? "✔ Sent" : n ? "Sent ×" + n + " · " + (l.qty - n) + " new, NOT SENT YET" : "NOT SENT YET"); };
/* Send to kitchen: never silently fails. A client-generated send key is saved BEFORE the request; if the network/server fails the order stays
   "NOT SENT YET" with a visible warning + Retry, and is re-sent automatically when back online. The server treats the same key as the same ticket (no duplicates). */
let sending = false;
const SQ = { get() { try { return JSON.parse(localStorage.getItem("k_sendq") || "{}"); } catch { return {}; } }, set(o) { try { localStorage.setItem("k_sendq", JSON.stringify(o)); } catch {} } };
const newKey = () => ((window.crypto && crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "") : Math.random().toString(36).slice(2) + Date.now().toString(36)) + "0000000000").slice(0, 32);
const retryable = e => !e.status || e.status >= 500 || e.status === 429;
async function sendKitchen(oid, auto) {
  oid = typeof oid === "number" ? oid : CUR.order.id; if (sending) return; sending = true;
  const b = $("#sendk"); if (b && !auto) b.disabled = true;
  const q = SQ.get(), key = q[oid] || newKey(); q[oid] = key; SQ.set(q);
  const here = () => CUR && CUR.order.id === oid && VIEW === "order";
  try {
    const r = await Promise.race([api("POST", "/orders/" + oid + "/send", { key }), new Promise((_, no) => setTimeout(() => no(new Error("No answer from the server")), 15000))]);
    const q2 = SQ.get(); delete q2[oid]; SQ.set(q2);
    if (here()) { order(r); flash($("#err"), r.sent && r.sent.duplicate ? "Already sent ✔" : "Sent to kitchen / bar ✔", true); }
  } catch (e) {
    if (retryable(e)) { window.__sendFailed = (window.__sendFailed || 0) + 1; if (here()) { order(CUR); flash($("#err"), "NOT SENT YET — " + (navigator.onLine ? "the server did not answer" : "no connection") + ". Queued: it will be sent automatically when online. You can also press Retry."); } }
    else { const q2 = SQ.get(); delete q2[oid]; SQ.set(q2); if (here()) { flash($("#err"), e.message); try { order(await api("GET", "/orders/" + oid)); } catch {} } }
  } finally { sending = false; }
}
async function flushSendQueue() { if (!navigator.onLine || sending || VIEW === "login") return; for (const k of Object.keys(SQ.get())) { await sendKitchen(Number(k), true); } }
window.addEventListener("online", flushSendQueue); setInterval(flushSendQueue, 5000);
async function act(p, body) { try { order(await api("POST", "/orders/" + CUR.order.id + p, body)); } catch (e) { flash($("#err"), e.message); } }
const add = id => act("/lines", { item_id: id, qty: 1 });
const REASONS = { line: ["Customer changed mind", "Wrong item entered", "Kitchen ran out", "Quality complaint", "Other"], qty: ["Customer changed mind", "Entered too many", "Other"], bill: ["Guest left", "Entered by mistake", "Duplicate bill", "Other"] };
const qty = (l, n) => { if (n < 1) return voidLine(l); if (n < l.qty) return askReason({ title: "Reduce quantity", desc: nm(l) + ": " + l.qty + " → " + n, icon: "−", reasons: REASONS.qty, ok: "Reduce quantity" }).then(r => { if (r) return act("/line", { line_id: l.id, qty: n, reason: r }); }); return act("/line", { line_id: l.id, qty: n }); };
const noteLine = l => { const n = h("input", { type: "text", maxlength: 120, value: l.note || "", placeholder: "e.g. no onions, extra spicy", "aria-label": "Note" }); return dlg({ title: "Note for " + nm(l), desc: "Shown on the kitchen ticket and the bill.", icon: "✎", body: n, ok: "Save note" }).then(r => { if (r) act("/line", { line_id: l.id, note: n.value }); }); };
const voidLine = l => askReason({ title: "Remove dish?", desc: "This is logged with your name and the reason.", icon: "×", danger: true, reasons: REASONS.line, ok: "Remove dish", summary: h("div", { class: "dlg-sum" }, h("div", null, h("b", null, l.qty + " × " + nm(l)), h("span", null, money(l.line_total) + " " + ST.settings.currency))) }).then(r => { if (r) return act("/line", { line_id: l.id, void: true, reason: r }); });
const moveT = o => {
  let pick = ""; const grid = h("div", { class: "tpick" }), info = h("p", { class: "hint" }, "Pick a table.");
  ST.tables.forEach(t => { if (t.label === o.table || t.inactive) return; const b = h("button", { type: "button", class: t.free ? "" : "occ", "aria-pressed": "false", onclick: () => { pick = t.label; grid.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", String(x === b))); info.textContent = t.free ? "Move bill to free table " + t.label + "." : "⚠ Table " + t.label + " already has an open bill (" + money(t.total) + " " + ST.settings.currency + "). The system will refuse unless it is free."; } }, h("b", null, t.label), h("small", null, t.free ? "free" : "occupied")); grid.append(b); });
  return dlg({ title: "Move table " + o.table, desc: "Choose the new table for this bill.", icon: "⇄", body: h("div", null, grid, info), ok: "Move bill", valid: () => !!pick, onOk: async () => { CUR = await api("POST", "/orders/" + o.id + "/move", { table: pick }); order(CUR); return true; } });
};
async function cancel(o) {
  const T = CUR.totals, n = CUR.lines.filter(l => !l.voided).length;
  const r = await askReason({ title: "Cancel the whole bill?", desc: "Table " + o.table + " will be freed. This cannot be undone and is logged.", danger: true, icon: "!", reasons: REASONS.bill, ok: "Yes, cancel bill", summary: h("div", { class: "dlg-sum" }, h("div", null, h("span", null, "Table"), h("b", null, o.table)), h("div", null, h("span", null, "Items"), h("b", null, n)), h("div", null, h("span", null, "Value"), h("b", null, money(T.total) + " " + ST.settings.currency))) });
  if (!r) return; try { await api("POST", "/orders/" + o.id + "/cancel", { reason: r }); grid(); } catch (e) { flash($("#err"), e.message); }
}
function receipt(d) {
  const o = d.order, T = d.totals, c = d.cafe, paid = o.status === "paid";
  const dt = new Date(paid ? o.paid_at : Date.now()).toLocaleString("en-GB", { timeZone: "Africa/Addis_Ababa" });
  return h("div", { class: "rcpt" }, h("img", { class: "lg", src: c.logo, alt: "" }), h("h4", null, c.name), c.address ? h("div", { class: "c" }, c.address) : null, c.phone ? h("div", { class: "c" }, c.phone) : null, h("hr"),
    h("div", null, paid ? "Receipt #" + o.receipt_no : "BILL (not paid)"), h("div", null, "Table: " + o.table), h("div", null, dt + " (EAT)"), o.waiter_name ? h("div", null, "Waiter: " + o.waiter_name) : null, h("div", null, "Order entered by: " + o.opened_by), paid && o.paid_by ? h("div", null, "Collected by: " + o.paid_by) : null, h("hr"),
    h("table", null, d.lines.filter(l => !l.voided).map(l => h("tr", null, h("td", null, l.qty + " × " + nm(l) + (l.note ? " (" + l.note + ")" : "")), h("td", { class: "n" }, money(l.line_total))))), h("hr"),
    h("table", null, h("tr", null, h("td", null, "Subtotal"), h("td", { class: "n" }, money(T.subtotal))), T.service_pct ? h("tr", null, h("td", null, "Service charge " + T.service_pct + "%"), h("td", { class: "n" }, money(T.service))) : null,
      T.vat_pct ? h("tr", null, h("td", null, "VAT " + T.vat_pct + "%"), h("td", { class: "n" }, money(T.vat))) : null, h("tr", null, h("td", null, h("b", null, "TOTAL " + c.currency)), h("td", { class: "n" }, h("b", null, money(T.total))))),
    paid ? [h("div", null, "Paid by: " + o.method), o.method === "cash" ? h("div", null, "Tendered " + money(o.tendered) + " · Change " + money(o.change_given)) : null] : null, h("hr"), h("div", { class: "c" }, c.footer));
}
function bill(d) { document.body.classList.add("rcpt-open"); /* print CSS (tools.css) shows only the receipt while this class is set */ const p = dlg({ title: d.order.status === "paid" ? "Receipt #" + d.order.receipt_no : "Bill — table " + d.order.table, icon: "🧾", body: h("div", { class: "rcpt-wrap" }, receipt(d), d.kitchen ? kTimingView(d.kitchen.timing) : null), ok: "Print", cancel: "Close", onOk: async () => { window.print(); return true; } }); p.then(() => document.body.classList.remove("rcpt-open")); return p; }
function managerAuth(d) {
  const pin = h("input", { type: "password", inputmode: "numeric", maxlength: 6, autocomplete: "off", "aria-label": "Manager PIN", placeholder: "••••••" });
  return dlg({ title: "Manager takes payment", desc: "The manager enters their admin PIN to authorise this one payment. The PIN is not stored.", icon: "🔑", body: h("div", null, h("label", null, "Manager PIN"), pin), ok: "Authorise", valid: () => /^\d{6}$/.test(pin.value),
    onOk: async () => { const r = await api("POST", "/manager-auth", { order_id: d.order.id, pin: pin.value }); pin.value = ""; return r.token; } });
}
function pay(d, mgrToken) {
  const T = d.totals, cur = ST.settings.currency, mgrOnly = ST.payment_mode === "manager" && !mgrToken;
  if (mgrOnly) return managerAuth(d).then(t => { if (t) pay(d, t); });
  const meth = h("select", { id: "pm", "aria-label": "Payment method" }, ST.methods.map(x => h("option", { value: x }, x)));
  const ten = h("input", { id: "tend", type: "number", inputmode: "numeric", min: 0, value: T.total, "aria-label": "Amount tendered" }), chg = h("b", null, "0"), cashrow = h("div", { id: "cashrow" }, h("label", { for: "tend" }, "Amount tendered"), ten, h("p", null, "Change: ", chg, " " + cur));
  const upd = () => { chg.textContent = money(Math.max(0, Number(ten.value || 0) - T.total)); cashrow.classList.toggle("hidden", meth.value !== "cash"); };
  meth.addEventListener("change", upd); ten.addEventListener("input", upd);
  const mgrBtn = mgrToken ? null : h("button", { type: "button", class: "btn sec sm", onclick: async e => { const t = await managerAuth(d); if (t) { e.target.closest(".dlg-back").querySelector(".dlg-actions .btn.grey").click(); setTimeout(() => pay(d, t), 250); } } }, "Manager takes payment");
  const body = h("div", null, mgrToken ? h("p", { class: "msg okm" }, "✔ Manager authorised — this payment will be recorded as collected by the Manager.") : null, h("div", { class: "dlg-sum" }, h("div", null, h("span", null, "Subtotal"), h("span", null, money(T.subtotal))), T.service_pct ? h("div", null, h("span", null, "Service " + T.service_pct + "%"), h("span", null, money(T.service))) : null, T.vat_pct ? h("div", null, h("span", null, "VAT " + T.vat_pct + "%"), h("span", null, money(T.vat))) : null, h("div", null, h("b", null, "TOTAL"), h("b", null, money(T.total) + " " + cur))), h("label", { for: "pm" }, "Payment method"), meth, cashrow, mgrBtn ? h("p", null, mgrBtn) : null);
  setTimeout(upd, 0);
  return dlg({ title: "Pay table " + d.order.table, desc: "Confirm payment to close the table and issue a receipt.", icon: "$", body, ok: "Confirm payment & close table", valid: () => meth.value !== "cash" || Number(ten.value) >= T.total,
    onOk: async () => { const r = await api("POST", "/orders/" + d.order.id + "/pay", { method: meth.value, tendered: meth.value === "cash" ? Number(ten.value) : undefined, manager_token: mgrToken || undefined }); CUR = r; order(r); setTimeout(() => bill(r), 250); } });
}
async function recent() { const r = await api("GET", "/receipts"); return dlg({ title: "Recent receipts", icon: "🧾", cancel: false, ok: "Close", body: r.receipts.length ? h("table", null, r.receipts.map(x => h("tr", null, h("td", null, "#" + x.receipt_no), h("td", null, "T" + x.table_label), h("td", null, x.method), h("td", { class: "n" }, money(x.total)), h("td", { class: "hint" }, x.kitchen && x.kitchen.state !== "none" ? (x.kitchen.state === "served" ? "Order to served: " : "In progress: ") + kMin(x.kitchen.total_min) + (x.kitchen.slow ? " ⚑" : "") : "—"), h("td", null, h("button", { class: "btn sm sec", type: "button", onclick: async e => { e.target.closest(".dlg-back").querySelector(".dlg-actions .btn").click(); bill(await api("GET", "/orders/" + x.id)); } }, "View"))))) : h("p", null, "No receipts yet.") }); }
/* live refresh (admin changes + other cashier sessions): re-fetch state/menu/order and re-render in place, keeping focus, search text, scroll and open dialogs */
async function liveRefresh() {
  if (VIEW === "login") return;
  if (document.querySelector(".dlg-back")) return; // don't re-render under an open dialog; next poll refreshes
  try {
    const [st, mn] = await Promise.all([api("GET", "/state"), api("GET", "/menu")]);
    ST = st; MENU = mn; applyThemeDefault(ST.settings.default_theme); $("#logo").src = ST.settings.logo; $("#me").textContent = ST.me.name;
    const ae = document.activeElement, keep = ae && ae.id === "psearch" ? { pos: ae.selectionStart } : null, pl = document.getElementById("plist"), sc = pl ? pl.scrollTop : 0, ws = window.scrollY;
    if (VIEW === "grid") { await grid(); }
    else if (VIEW === "order" && CUR) {
      const d = await api("GET", "/orders/" + CUR.order.id); order(d);
      const n = document.getElementById("plist"); if (n) n.scrollTop = sc;
      if (keep) { const t = document.getElementById("psearch"); if (t) { t.focus(); try { t.setSelectionRange(keep.pos, keep.pos); } catch {} } }
    }
    window.scrollTo({ top: ws, behavior: "instant" }); window.__liveRefreshes = (window.__liveRefreshes || 0) + 1;
  } catch (e) { if (e.status === 401) { S.csrf = ""; showLogin(); } }
}
boot();
