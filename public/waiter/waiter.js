/* BARKOT CAFE — Mobile-First Waiter App (PIN login, Floor, Orders, Live Ready SSE, Payment & Receipts) */
"use strict";
const S = { csrf: "", me: null, settings: null, methods: ["cash", "mobile", "card", "other"] };
const api = makeApi("/api/waiter", S), root = $("#root"), banner = $("#w-ready-banner"), bnav = $("#w-bnav");
let TAB = "tables", TABLES = [], MENU = null, TICKETS = [], READY = [], UNACK = 0, CUR = null;
let SEL_SEC = "all", SEARCH = "", ONLY_MINE = false, SHOW_ALL_TK = false;
let es = null, retryTimer = null, liveState = "connecting", backoff = 1200, lastReadyIds = new Set(), firstSnap = true, soundOn = true;
const LS = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const fmtWait = iso => { const m = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000)); return m < 1 ? "just now" : m + "m ago"; };
const sendKey = () => "w-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
const dname = l => cleanDishName(l.name_en || l.name_om || l.name_am || "", "en");
function updateLive() {
  const p = $("#w-live"); if (!p) return;
  p.classList.toggle("hidden", !S.me);
  const dot = p.querySelector(".live-dot"), tx = p.querySelector("span:last-child");
  dot.className = "live-dot" + (liveState === "live" ? "" : liveState === "off" ? " off" : " warn");
  tx.textContent = liveState === "live" ? "Live" : liveState === "off" ? "Offline" : "Sync";
}
function stopStream() { if (es) { es.close(); es = null; } clearTimeout(retryTimer); }
function alertReady(evt) {
  if (soundOn) playChime("ready");
  if (navigator.vibrate) try { navigator.vibrate([180, 80, 180]); } catch {}
  if (evt && window.BarkotMotion && !banner.classList.contains("hidden")) {
    window.BarkotMotion.animate(banner, { transform: ["translateY(-16px)", "translateY(0px)"], opacity: [0.4, 1] }, { type: "spring", stiffness: 420, damping: 30 });
  }
}
function applyTicketSnap(snap) {
  if (!snap) return;
  TICKETS = snap.tickets || [];
  READY = snap.ready_alerts || [];
  UNACK = Number(snap.unack_count || 0);
  let newReady = false;
  const nextIds = new Set(READY.map(x => x.id));
  for (const r of READY) if (!lastReadyIds.has(r.id)) newReady = true;
  lastReadyIds = nextIds;
  renderBanner();
  renderNav();
  if (!firstSnap && newReady) alertReady({});
  firstSnap = false;
  if (TAB === "ready") renderReady();
  else if (TAB === "tables" && !CUR) refreshTablesQuiet();
}
async function refreshTablesQuiet() {
  try { const st = await api("GET", "/state"); TABLES = st.tables || []; if (TAB === "tables" && !CUR) renderTables(); } catch {}
}
function connectStream() {
  stopStream(); if (document.hidden || !S.me) return;
  liveState = "connecting"; updateLive();
  try {
    es = new EventSource("/api/stream?role=waiter");
    es.addEventListener("snapshot", e => { backoff = 1200; liveState = "live"; updateLive(); try { applyTicketSnap(JSON.parse(e.data)); } catch {} });
    es.addEventListener("ready", e => { try { alertReady(JSON.parse(e.data)); } catch { alertReady({}); } pollTickets(); });
    es.addEventListener("bye", () => { es.close(); es = null; retryTimer = setTimeout(connectStream, 600); });
    es.onerror = () => { if (es) { es.close(); es = null; } liveState = "off"; updateLive(); pollTickets(); retryTimer = setTimeout(connectStream, Math.min(backoff, 15000)); backoff = Math.min(backoff * 1.6, 15000); };
  } catch { liveState = "poll"; pollTickets(); }
}
async function pollTickets() {
  try { const d = await api("GET", "/tickets" + (SHOW_ALL_TK ? "?all=1" : "")); applyTicketSnap(d); }
  catch (e) { if (e.status === 401) showLogin("Session expired — please sign in again."); }
}
async function ackTicket(id) {
  try { await api("POST", "/tickets/" + id + "/ack"); await pollTickets(); }
  catch (e) { dlg({ title: "Could not acknowledge", desc: e.message, cancel: false }); }
}
async function pickupTicket(id) {
  try { await api("POST", "/tickets/" + id + "/pickup"); await pollTickets(); await refreshTablesQuiet(); if (CUR) { CUR = await api("GET", "/orders/" + CUR.order.id); renderOrder(); } }
  catch (e) { dlg({ title: "Could not mark picked up", desc: e.message, cancel: false }); }
}
function renderBanner() {
  if (!S.me || !READY.length) { banner.classList.add("hidden"); banner.replaceChildren(); return; }
  const top = READY.find(r => !r.waiter_ack_at) || READY[0];
  const more = READY.length > 1 ? " (+" + (READY.length - 1) + " more)" : "";
  const summary = (top.items || []).filter(l => !l.voided).map(l => l.qty + "× " + dname(l)).join(", ");
  banner.classList.remove("hidden");
  banner.replaceChildren(h("div", { class: "w-rb-inner" },
    h("div", { class: "w-rb-info" },
      h("div", { class: "w-rb-title" }, h("span", { class: "w-rb-dot" }), "READY · Table " + top.table_label + " · " + (top.station === "bar" ? "Bar" : "Kitchen") + more),
      h("div", { class: "w-rb-sub" }, summary + " · " + fmtWait(top.ready_at || top.sent_at))
    ),
    h("div", { class: "w-rb-acts" },
      !top.waiter_ack_at ? h("button", { class: "btn sm", onclick: () => ackTicket(top.id) }, "Acknowledge") : null,
      h("button", { class: "btn sm solid", onclick: () => pickupTicket(top.id) }, "Picked Up ✓"),
      READY.length > 1 ? h("button", { class: "btn sm", onclick: () => { CUR = null; TAB = "ready"; renderNav(); renderReady(); } }, "All (" + READY.length + ")") : null
    )
  ));
}
function renderNav() {
  bnav.classList.toggle("hidden", !S.me);
  if (!S.me) return;
  const btn = (id, ic, lbl, badge) => h("button", { type: "button", class: TAB === id ? "on" : "", onclick: () => { CUR = null; TAB = id; renderNav(); renderTab(); } },
    badge > 0 ? h("span", { class: "nav-badge num" }, badge) : null,
    h("span", { class: "nav-ic", "aria-hidden": "true" }, ic),
    h("span", null, lbl)
  );
  bnav.replaceChildren(
    btn("tables", "▦", "Tables", 0),
    btn("ready", "🔔", "Ready", READY.length),
    btn("menu", "☕", "Menu", 0)
  );
}
function showLogin(msg) {
  stopStream(); S.me = null; S.csrf = ""; CUR = null; banner.classList.add("hidden"); bnav.classList.add("hidden");
  $("#out").classList.add("hidden"); $("#me").textContent = ""; updateLive();
  let pin = ""; const err = h("div"), sel = h("select", { id: "wn", "aria-label": "Waiter" }, h("option", { value: "" }, "Loading waiters…"));
  if (msg) flash(err, msg, false);
  const dots = h("div", { class: "w-dots" }, [0, 1, 2, 3, 4, 5].map(() => h("span", { class: "w-dot" })));
  const paintDots = () => dots.querySelectorAll(".w-dot").forEach((d, i) => d.classList.toggle("on", i < pin.length));
  const submit = async () => {
    if (!sel.value) return flash(err, "Choose your name first");
    if (pin.length < 4) return flash(err, "Enter your PIN");
    try {
      LS.set("barkot_waiter_id", sel.value);
      await api("POST", "/login", { waiter_id: Number(sel.value), pin });
      pin = ""; paintDots(); boot();
    } catch (e) { flash(err, e.message); pin = ""; paintDots(); }
  };
  const press = k => {
    if (k === "C") pin = "";
    else if (k === "←") pin = pin.slice(0, -1);
    else if (k === "GO") { submit(); return; }
    else if (pin.length < 6) pin += k;
    paintDots();
  };
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "←"];
  root.replaceChildren(h("div", { class: "w-login" },
    h("img", { src: "/brand/logo-192.png", alt: "Barkot Cafe" }),
    h("h1", null, "Waiter Sign In"),
    h("p", { class: "sub" }, "Choose your name and tap your PIN"),
    sel, dots, err,
    h("div", { class: "w-pad" }, keys.map(k => h("button", { type: "button", class: "w-key" + (k === "C" || k === "←" ? " fn" : ""), onclick: () => press(k) }, k))),
    h("p", { style: "margin-top:14px" }, h("button", { type: "button", class: "btn lg block", id: "w-login-go", onclick: submit }, "Start Shift"))
  ));
  fetch("/api/waiter/names").then(r => r.json()).then(d => {
    const list = d.waiters || [];
    if (!list.length) { sel.replaceChildren(h("option", { value: "" }, "No waiter PINs configured")); return flash(err, "Ask Admin to set waiter PINs in Admin → Cashiers & Waiters."); }
    const last = LS.get("barkot_waiter_id");
    sel.replaceChildren(...list.map(w => h("option", { value: w.id }, w.name + (w.zone ? " — " + w.zone : ""))));
    if (last && list.some(w => String(w.id) === last)) sel.value = last;
  }).catch(() => flash(err, "Could not load waiters list."));
}
async function openTable(t) {
  try {
    if (t.free) {
      const r = await api("POST", "/orders", { table: t.label });
      CUR = await api("GET", "/orders/" + r.id);
    } else {
      CUR = await api("GET", "/orders/" + t.order_id);
    }
    if (!MENU) MENU = await api("GET", "/menu");
    renderOrder();
  } catch (e) {
    if (e.status === 409 && e.data && e.data.id) { CUR = await api("GET", "/orders/" + e.data.id); if (!MENU) MENU = await api("GET", "/menu"); renderOrder(); }
    else dlg({ title: "Could not open table", desc: e.message, cancel: false });
  }
}
function renderTables() {
  const list = ONLY_MINE ? TABLES.filter(t => t.free || t.waiter_id === S.me.id) : TABLES;
  const occCount = TABLES.filter(t => !t.free).length;
  root.replaceChildren(
    h("div", { class: "row between", style: "margin-bottom:12px" },
      h("div", null, h("h2", null, "Floor Tables"), h("p", { class: "hint" }, occCount + " occupied · " + (TABLES.length - occCount) + " free")),
      h("div", { class: "row" },
        h("button", { class: "btn sm " + (ONLY_MINE ? "" : "sec"), onclick: () => { ONLY_MINE = !ONLY_MINE; renderTables(); } }, ONLY_MINE ? "My Tables ✓" : "All Tables"),
        h("button", { class: "btn sm grey", onclick: async () => { await refreshTablesQuiet(); await pollTickets(); } }, "↻")
      )
    ),
    h("div", { class: "tgrid" }, list.map(t => {
      const isMine = !t.free && t.waiter_id === S.me.id;
      const readyCnt = Number(t.ready_count || 0);
      return h("button", {
        type: "button",
        class: "tcard" + (t.free ? "" : " occ") + (readyCnt > 0 ? " ready" : ""),
        onclick: () => openTable(t)
      },
        readyCnt > 0 ? h("span", { class: "tready" }, readyCnt + " READY") : null,
        h("div", { class: "tl" }, "T" + t.label),
        h("div", { class: "ts" }, t.free ? ("Free" + (t.zone ? " · " + t.zone : "")) : ((t.waiter || "Open") + " · " + t.items + " items")),
        isMine ? h("span", { class: "w-mine-tag" }, "Mine") : null,
        !t.free ? h("div", { class: "tt num" }, money(t.total) + " ETB") : null
      );
    }))
  );
}
function renderReady() {
  const list = TICKETS;
  root.replaceChildren(
    h("div", { class: "row between", style: "margin-bottom:12px" },
      h("div", null, h("h2", null, "Live Order Queue"), h("p", { class: "hint" }, READY.length + " ready for pickup · " + UNACK + " unacknowledged")),
      h("div", { class: "row" },
        h("button", { class: "btn sm " + (SHOW_ALL_TK ? "" : "sec"), onclick: () => { SHOW_ALL_TK = !SHOW_ALL_TK; pollTickets(); } }, SHOW_ALL_TK ? "All Waiters" : "My Tickets"),
        h("button", { class: "btn sm " + (soundOn ? "ok" : "grey"), onclick: () => { soundOn = !soundOn; if (soundOn) playChime("ready"); renderReady(); } }, soundOn ? "🔔 On" : "Muted")
      )
    ),
    list.length ? list.map(t => h("div", { class: "w-qcard " + t.status },
      h("div", { class: "w-qcard-h" },
        h("div", { class: "row" }, h("span", { class: "w-qcard-t" }, "Table " + t.table_label), h("span", { class: "badge copper" }, t.station === "bar" ? "Bar" : "Kitchen"), h("span", { class: "badge " + (t.status === "ready" ? "ok" : t.status === "preparing" ? "warn" : "") }, t.status.toUpperCase())),
        h("span", { class: "muted num" }, fmtWait(t.ready_at || t.sent_at))
      ),
      h("div", null, (t.items || []).filter(l => !l.voided).map(l => h("div", { style: "font-size:14.5px;padding:2px 0" }, h("b", null, l.qty + "× "), dname(l), l.note ? h("span", { class: "muted" }, " (" + l.note + ")") : null))),
      h("div", { class: "row" },
        t.waiter_name ? h("span", { class: "hint", style: "margin:0" }, "Waiter: " + t.waiter_name) : null,
        h("span", { class: "spacer" }),
        t.status === "ready" && !t.waiter_ack_at ? h("button", { class: "btn sm sec", onclick: () => ackTicket(t.id) }, "Acknowledge") : null,
        t.status === "ready" ? h("button", { class: "btn sm ok", onclick: () => pickupTicket(t.id) }, "Picked Up ✓") : null
      )
    )) : h("div", { class: "panel c" }, h("p", { class: "muted" }, "No active kitchen or bar tickets right now."))
  );
}
function renderMenuLookup() {
  if (!MENU) { api("GET", "/menu").then(d => { MENU = d; renderMenuLookup(); }); root.replaceChildren(h("p", { class: "muted c" }, "Loading menu…")); return; }
  const q = SEARCH.trim().toLowerCase();
  const items = MENU.items.filter(i => !q || [i.name_en, cleanDishName(i.name_en, "en"), i.name_om, i.name_am].join(" ").toLowerCase().includes(q));
  root.replaceChildren(
    h("div", { class: "row between", style: "margin-bottom:12px" },
      h("h2", null, "Live Stock & Menu"),
      h("button", { class: "btn sm grey", onclick: async () => { MENU = await api("GET", "/menu"); renderMenuLookup(); } }, "Refresh Stock")
    ),
    h("input", { type: "search", placeholder: "Search dishes…", value: SEARCH, oninput: e => { SEARCH = e.target.value; renderMenuLookup(); }, style: "margin-bottom:14px;max-width:420px" }),
    h("div", { class: "pick" }, items.map(i => {
      const ph = dishPhoto(i);
      const stCls = !i.available ? "out" : (i.low_stock && i.available_portions != null ? "low" : "");
      const stTxt = !i.available ? "Sold out" : (i.available_portions != null ? i.available_portions + " left" : "");
      return h("div", { class: "pitem" },
        h("div", { class: "pitem-ph" }, ph ? h("img", { src: ph, alt: "" }) : botanicalEmblem(i.station), stTxt ? h("span", { class: "pitem-st " + stCls }, stTxt) : null),
        h("div", { class: "pitem-b" }, h("span", { class: "pitem-n" }, cleanDishName(i.name_en || i.name_om, "en")), h("span", { class: "pitem-p num" }, money(i.price) + " ETB"))
      );
    }))
  );
}
async function addLine(item) {
  try {
    CUR = await api("POST", "/orders/" + CUR.order.id + "/lines", { item_id: item.id, qty: 1 });
    SEARCH = "";
    renderOrder();
  } catch (e) { dlg({ title: "Cannot add item", desc: e.message, cancel: false }); }
}
async function changeQty(line, delta) {
  const nq = line.qty + delta;
  if (nq <= 0) { return voidLine(line); }
  let reason = "";
  if (delta < 0 && line.sent_qty > 0) {
    reason = await askReason({ title: "Reduce sent quantity?", desc: dname(line), reasons: ["Customer changed mind", "Entered by mistake", "Out of stock"] });
    if (!reason) return;
  }
  try {
    CUR = await api("POST", "/orders/" + CUR.order.id + "/line", { line_id: line.id, qty: nq, reason });
    renderOrder();
  } catch (e) { dlg({ title: "Could not update qty", desc: e.message, cancel: false }); }
}
async function editNote(line) {
  const inp = h("input", { type: "text", maxlength: 120, value: line.note || "", placeholder: "e.g. no onion, extra hot" });
  const ok = await dlg({ title: "Note for " + dname(line), body: inp, ok: "Save Note", onOk: () => inp.value.trim() });
  if (ok === null) return;
  try { CUR = await api("POST", "/orders/" + CUR.order.id + "/line", { line_id: line.id, note: ok }); renderOrder(); }
  catch (e) { dlg({ title: "Error", desc: e.message, cancel: false }); }
}
async function voidLine(line) {
  const reason = await askReason({ title: "Remove " + dname(line) + "?", danger: true, ok: "Void Line", reasons: ["Customer changed mind", "Entered by mistake", "Out of stock", "Kitchen issue"] });
  if (!reason) return;
  try { CUR = await api("POST", "/orders/" + CUR.order.id + "/line", { line_id: line.id, void: true, reason }); renderOrder(); }
  catch (e) { dlg({ title: "Could not void", desc: e.message, cancel: false }); }
}
async function sendToStations() {
  try {
    const r = await api("POST", "/orders/" + CUR.order.id + "/send", { key: sendKey() });
    CUR = r;
    MENU = await api("GET", "/menu");
    playChime("new");
    renderOrder();
    await pollTickets();
    const msg = r.sent && r.sent.created ? "Sent to Kitchen & Bar (" + r.sent.created + " ticket" + (r.sent.created > 1 ? "s" : "") + "). Stock deducted!" : "Already sent.";
    const box = $("#w-ord-msg"); if (box) flash(box, msg, true);
  } catch (e) {
    if (e.status === 409 && e.data && e.data.shortages) {
      dlg({
        title: "Insufficient Stock — Order Blocked", danger: true, cancel: false, ok: "Got it",
        desc: "To prevent overselling, reduce or void the short item(s) before sending:",
        body: h("div", null, e.data.shortages.map(s => h("div", { class: "msg err" }, s.ingredient + ": need " + s.needed + " " + s.unit + ", only " + s.available + " " + s.unit + " left")))
      });
    } else {
      dlg({ title: "Could not send order", desc: e.message, cancel: false });
    }
  }
}
async function openPayModal() {
  if (!S.me.can_take_payment) { return dlg({ title: "Payment Restricted", desc: "Your waiter account is not permitted to take payments. Please send the customer to the cashier.", cancel: false }); }
  let method = "cash"; const total = CUR.totals.total;
  const tend = h("input", { type: "number", inputmode: "numeric", value: String(total), min: 0 });
  const chg = h("div", { class: "w-change-box num" }, "Change: 0 ETB");
  const cashWrap = h("div");
  const calcChg = () => { const diff = (Number(tend.value) || 0) - total; chg.textContent = diff >= 0 ? ("Change: " + money(diff) + " ETB") : ("Short: " + money(-diff) + " ETB"); };
  tend.addEventListener("input", calcChg);
  const presets = [total, Math.ceil(total / 100) * 100, Math.ceil(total / 500) * 500, Math.ceil(total / 1000) * 1000].filter((v, i, a) => v >= total && a.indexOf(v) === i);
  const pmBox = h("div", { class: "w-pay-methods" });
  const paint = () => {
    pmBox.replaceChildren(...[["cash", "Cash"], ["mobile", "Mobile Money"], ["card", "Card"], ["other", "Other"]].map(([k, lbl]) => h("button", { type: "button", class: "w-pm" + (method === k ? " on" : ""), onclick: () => { method = k; paint(); } }, lbl)));
    cashWrap.classList.toggle("hidden", method !== "cash");
    calcChg();
  };
  cashWrap.replaceChildren(
    h("label", null, "Cash Tendered (ETB)"), tend,
    h("div", { class: "w-quick-cash" }, presets.map(v => h("button", { type: "button", class: "chip", onclick: () => { tend.value = String(v); calcChg(); } }, money(v)))),
    chg
  );
  paint();
  const paid = await dlg({
    title: "Pay Table " + CUR.order.table + " · " + money(total) + " ETB",
    ok: "Confirm Payment",
    body: h("div", null, pmBox, cashWrap),
    onOk: async () => api("POST", "/orders/" + CUR.order.id + "/pay", method === "cash" ? { method, tendered: Number(tend.value) || total } : { method })
  });
  if (paid && paid.receipt_text) {
    MENU = await api("GET", "/menu");
    await showReceiptModal(paid.receipt_text, "Receipt #" + paid.receipt_no);
    CUR = null; await refreshTablesQuiet(); renderTables();
  }
}
async function showReceiptModal(text, title) {
  await dlg({
    title: title || "Table Bill",
    ok: "Print Bill",
    cancel: "Done",
    body: h("div", { class: "rcpt" }, text),
    onOk: () => { window.print(); return true; }
  });
}
async function printCurrentBill() {
  try { const r = await api("GET", "/orders/" + CUR.order.id + "/receipt"); await showReceiptModal(r.receipt_text, "Bill · Table " + CUR.order.table); }
  catch (e) { dlg({ title: "Could not load bill", desc: e.message, cancel: false }); }
}
function renderOrder() {
  const activeLines = CUR.lines.filter(l => !l.voided);
  const unsent = CUR.kitchen ? CUR.kitchen.unsent : 0;
  const q = SEARCH.trim().toLowerCase();
  const secs = MENU ? MENU.sections : [];
  const items = MENU ? MENU.items.filter(i => (SEL_SEC === "all" || i.section_id === Number(SEL_SEC)) && (!q || [i.name_en, cleanDishName(i.name_en, "en"), i.name_om, i.name_am].join(" ").toLowerCase().includes(q))) : [];
  root.replaceChildren(
    h("div", { class: "w-order-top" },
      h("div", { class: "row" },
        h("button", { class: "btn sec sm", onclick: async () => { CUR = null; await refreshTablesQuiet(); renderTab(); } }, "← Tables"),
        h("h2", null, "Table " + CUR.order.table),
        CUR.order.waiter_name ? h("span", { class: "badge copper" }, CUR.order.waiter_name) : null
      ),
      h("button", { class: "btn grey sm", onclick: printCurrentBill }, "Print Bill")
    ),
    h("div", { id: "w-ord-msg" }),
    h("div", { class: "pos" },
      h("div", null,
        h("input", { id: "w-ord-q", type: "search", placeholder: "Search dishes to add…", value: SEARCH, oninput: e => { SEARCH = e.target.value; const pos = e.target.selectionStart; renderOrder(); const qel = $("#w-ord-q"); if (qel) { qel.focus(); try { qel.setSelectionRange(pos, pos); } catch {} } }, style: "margin-bottom:8px" }),
        h("div", { class: "w-cat-bar" },
          h("button", { class: "chip" + (SEL_SEC === "all" ? " on" : ""), onclick: () => { SEL_SEC = "all"; renderOrder(); } }, "All"),
          secs.map(s => h("button", { class: "chip" + (String(SEL_SEC) === String(s.id) ? " on" : ""), onclick: () => { SEL_SEC = String(s.id); renderOrder(); } }, s.name_en || s.name_om))
        ),
        h("div", { class: "pick" }, items.map(i => {
          const ph = dishPhoto(i);
          const stCls = !i.available ? "out" : (i.low_stock && i.available_portions != null ? "low" : "");
          const stTxt = !i.available ? "Sold out" : (i.low_stock && i.available_portions != null ? i.available_portions + " left" : "");
          return h("button", { type: "button", class: "pitem", disabled: !i.available, onclick: () => addLine(i) },
            h("div", { class: "pitem-ph" }, ph ? h("img", { src: ph, alt: "", loading: "lazy" }) : botanicalEmblem(i.station), stTxt ? h("span", { class: "pitem-st " + stCls }, stTxt) : null),
            h("div", { class: "pitem-b" }, h("span", { class: "pitem-n" }, cleanDishName(i.name_en || i.name_om, "en")), h("span", { class: "pitem-p num" }, money(i.price) + " ETB"))
          );
        }))
      ),
      h("aside", { class: "bill" },
        h("div", { class: "row between", style: "margin-bottom:8px" },
          h("h3", null, "Current Bill"),
          unsent > 0 ? h("span", { class: "badge warn" }, unsent + " unsent") : h("span", { class: "badge ok" }, "All sent")
        ),
        activeLines.length ? activeLines.map(l => h("div", { class: "bline" },
          h("div", { style: "min-width:0;flex:1" },
            h("div", { class: "nm" }, dname(l)),
            h("div", { class: "meta" },
              (l.station === "bar" ? "Bar" : "Kitchen"),
              l.sent_qty < l.qty ? " · " + (l.qty - l.sent_qty) + " unsent" : " · Sent",
              l.note ? " · Note: " + l.note : ""
            ),
            h("div", { class: "row", style: "gap:6px;margin-top:4px" },
              h("button", { class: "btn ghost sm", onclick: () => editNote(l) }, "Note"),
              h("button", { class: "btn ghost sm", onclick: () => voidLine(l) }, "Void")
            )
          ),
          h("div", { style: "display:flex;flex-direction:column;align-items:flex-end;gap:4px" },
            h("div", { class: "qtybox" },
              h("button", { type: "button", onclick: () => changeQty(l, -1) }, "−"),
              h("span", { class: "num" }, l.qty),
              h("button", { type: "button", onclick: () => changeQty(l, 1) }, "+")
            ),
            h("span", { class: "num", style: "font-weight:600;font-size:13.5px" }, money(l.line_total))
          )
        )) : h("p", { class: "muted c", style: "padding:18px 0" }, "Tap dishes to build the order."),
        h("div", { class: "totbox num" },
          h("div", { class: "totrow" }, h("span", null, "Subtotal"), h("span", null, money(CUR.totals.subtotal) + " ETB")),
          CUR.totals.service > 0 ? h("div", { class: "totrow" }, h("span", null, "Service (" + CUR.totals.service_pct + "%)"), h("span", null, money(CUR.totals.service) + " ETB")) : null,
          CUR.totals.vat > 0 ? h("div", { class: "totrow" }, h("span", null, "VAT (" + CUR.totals.vat_pct + "%)"), h("span", null, money(CUR.totals.vat) + " ETB")) : null,
          h("div", { class: "totrow grand" }, h("span", null, "Total"), h("span", null, money(CUR.totals.total) + " ETB"))
        ),
        h("div", { style: "display:flex;flex-direction:column;gap:8px;margin-top:12px" },
          h("button", { class: "btn lg block", id: "w-send-btn", disabled: unsent <= 0, onclick: sendToStations }, unsent > 0 ? ("Send to Kitchen & Bar (" + unsent + ")") : "Sent to Kitchen & Bar"),
          h("button", { class: "btn ok lg block", id: "w-pay-btn", disabled: !activeLines.length || !S.me.can_take_payment, onclick: openPayModal }, S.me.can_take_payment ? ("Take Payment · " + money(CUR.totals.total) + " ETB") : "Payment at Cashier Only")
        )
      )
    )
  );
}
function renderTab() {
  if (CUR) return renderOrder();
  if (TAB === "ready") return renderReady();
  if (TAB === "menu") return renderMenuLookup();
  return renderTables();
}
async function boot() {
  try {
    const st = await api("GET", "/state");
    S.csrf = st.csrf; S.me = st.me; S.settings = st.settings; S.methods = st.methods || S.methods;
    TABLES = st.tables || []; READY = st.ready_alerts || []; UNACK = st.unack_count || 0;
    $("#me").textContent = S.me.name + (S.me.zone ? " · " + S.me.zone : "");
    $("#out").classList.remove("hidden");
    if (st.settings && st.settings.default_theme) applyThemeDefault(st.settings.default_theme);
    renderBanner(); renderNav(); renderTab();
    connectStream();
  } catch (e) {
    if (e.status === 401) showLogin();
    else root.replaceChildren(h("div", { class: "panel c" }, h("h2", null, "Connection Error"), h("p", null, e.message), h("button", { class: "btn", onclick: boot }, "Retry")));
  }
}
$("#out").addEventListener("click", async () => { try { await api("POST", "/logout"); } catch {} showLogin(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden && S.me) { connectStream(); refreshTablesQuiet(); } else if (document.hidden && es) { es.close(); es = null; } });
boot();
