/* BARKOT CAFE — Mobile-First Waiter App (PIN login, Floor, Orders, Live Ready SSE, Payment & Receipts) */
"use strict";
const S = { csrf: "", me: null, settings: null, methods: ["cash", "mobile", "card", "other"] };
const api = makeApi("/api/waiter", S), root = $("#root"), banner = $("#w-ready-banner"), bnav = $("#w-bnav");
let TAB = "tables", TABLES = [], MENU = null, TICKETS = [], READY = [], UNACK = 0, CUR = null;
let SEL_SEC = "all", SEARCH = "", ONLY_MINE = false, SHOW_ALL_TK = false, BILL_SHEET = false;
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
      h("button", { class: "btn sm solid", onclick: () => pickupTicket(top.id) }, "Mark Served ✓"),
      READY.length > 1 ? h("button", { class: "btn sm", onclick: () => { CUR = null; TAB = "ready"; renderNav(); renderReady(); pollTickets(); } }, "All (" + READY.length + ")") : null
    )
  ));
}
function renderNav() {
  bnav.classList.toggle("hidden", !S.me);
  if (!S.me) return;
  const btn = (id, ic, lbl, badge) => h("button", { type: "button", class: TAB === id ? "on" : "", onclick: () => { CUR = null; BILL_SHEET = false; TAB = id; renderNav(); renderTab(); if (id === "ready") pollTickets(); } },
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
const W_FLOOR_META = {
  available: { label: "Available", cls: "fl-avail" },
  occupied: { label: "Occupied", cls: "fl-occ" },
  in_kitchen: { label: "In Kitchen", cls: "fl-kds" },
  ready: { label: "Ready!", cls: "fl-ready" },
  bill_requested: { label: "Bill Req.", cls: "fl-bill" },
  cleaning: { label: "Cleaning", cls: "fl-clean" },
};
const W_MODS = ["No onion", "Extra spicy", "Less sugar", "No ice", "Well done", "Medium rare", "Allergy", "Takeaway box"];
const W_REASONS = ["Customer changed mind", "Wrong item entered", "Kitchen out of stock / 86", "Duplicate ticket", "Long wait / service issue", "Quality issue / remake", "Manager comp / VIP", "Other (specify)"];
const W_MLABEL = { cash: "Cash", telebirr: "Telebirr", cbe_birr: "CBE Birr", card: "Card / POS", split: "Split" };

async function openTable(t) {
  try {
    if (t.free) {
      const gcInp = h("input", { type: "number", inputmode: "numeric", min: 1, max: 50, value: "2" });
      const go = await dlg({
        title: "Open Table " + t.label,
        desc: "How many guests are seated?",
        ok: "Open Table",
        body: h("div", { class: "ops-stack" }, h("label", null, "Guest Count"), gcInp),
        onOk: async () => Math.max(1, Number(gcInp.value || 1)),
      });
      if (!go) return;
      const r = await api("POST", "/orders", { table: t.label, guest_count: go });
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
async function markTableClean(label, ev) {
  ev.stopPropagation();
  try { await api("POST", "/tables/" + encodeURIComponent(label) + "/status", { status: "available" }); await refreshTablesQuiet(); }
  catch (e) { dlg({ title: "Error", desc: e.message, cancel: false }); }
}
function renderTables() {
  const list = ONLY_MINE ? TABLES.filter(t => t.free || t.waiter_id === S.me.id) : TABLES;
  const occCount = TABLES.filter(t => !t.free).length;
  root.replaceChildren(
    h("div", { class: "row between", style: "margin-bottom:12px" },
      h("div", null, h("h2", null, "Live Floor Plan"), h("p", { class: "hint" }, occCount + " occupied · " + (TABLES.length - occCount) + " free")),
      h("div", { class: "row" },
        h("button", { class: "btn sm " + (ONLY_MINE ? "" : "sec"), onclick: () => { ONLY_MINE = !ONLY_MINE; renderTables(); } }, ONLY_MINE ? "My Tables ✓" : "All Tables"),
        h("button", { class: "btn sm grey", onclick: async () => { await refreshTablesQuiet(); await pollTickets(); } }, "↻")
      )
    ),
    h("div", { class: "tgrid" }, list.map(t => {
      const isMine = !t.free && t.waiter_id === S.me.id;
      const readyCnt = Number(t.ready_count || 0);
      const fm = W_FLOOR_META[t.floor_status || (t.free ? "available" : "occupied")] || W_FLOOR_META.occupied;
      return h("button", {
        type: "button",
        class: "tcard " + fm.cls + (t.free ? "" : " occ") + (readyCnt > 0 ? " ready" : ""),
        onclick: () => openTable(t)
      },
        h("span", { class: "tbl-badge " + fm.cls }, readyCnt > 0 ? readyCnt + " READY" : fm.label),
        h("div", { class: "tl" }, (t.is_split ? "T" : "T") + t.label),
        h("div", { class: "ts" }, t.free
          ? (t.floor_status === "cleaning" ? "Needs Cleaning" : ("Free" + (t.zone ? " · " + t.zone : "")))
          : ((t.waiter || "Open") + " · " + t.items + " items" + (t.guest_count > 1 ? " · " + t.guest_count + "g" : ""))),
        t.free && t.floor_status === "cleaning"
          ? h("span", { class: "tbl-clean-link", onclick: ev => markTableClean(t.label, ev) }, "Mark Clean ✓")
          : null,
        isMine ? h("span", { class: "w-mine-tag" }, "Mine") : null,
        !t.free ? h("div", { class: "tt num" }, money(t.total) + " ETB") : null
      );
    }))
  );
}
function renderReady() {
  const list = Array.isArray(TICKETS) && TICKETS.length ? TICKETS : (Array.isArray(READY) ? READY : []);
  const cards = list.map(t => h("div", { class: "w-qcard " + t.status, "data-ticket-id": String(t.id), "data-status": t.status },
    h("div", { class: "w-qcard-h" },
      h("div", { class: "row" },
        h("span", { class: "w-qcard-t" }, "Table " + t.table_label),
        h("span", { class: "badge copper" }, t.station === "bar" ? "Bar" : "Kitchen"),
        h("span", { class: "badge " + (t.status === "ready" ? "ok" : t.status === "preparing" ? "warn" : "") }, String(t.status || "new").toUpperCase())
      ),
      h("span", { class: "muted num" }, fmtWait(t.ready_at || t.sent_at))
    ),
    h("div", { class: "w-qcard-items" }, (t.items || []).filter(l => !l.voided).map(l =>
      h("div", { class: "w-qitem" }, h("b", null, l.qty + "× "), dname(l), l.note ? h("span", { class: "muted" }, " (" + l.note + ")") : null)
    )),
    h("div", { class: "row" },
      t.waiter_name ? h("span", { class: "hint w-qwaiter" }, "Waiter: " + t.waiter_name) : null,
      h("span", { class: "spacer" }),
      t.status === "ready" && !t.waiter_ack_at ? h("button", { type: "button", class: "btn sm sec", onclick: () => ackTicket(t.id) }, "Acknowledge") : null,
      t.status === "ready" ? h("button", { type: "button", class: "btn sm ok", onclick: () => pickupTicket(t.id) }, "Mark Served ✓") : null
    )
  ));
  const empty = h("div", { class: "panel c w-ready-empty" },
    h("h3", null, "All caught up"),
    h("p", { class: "muted" }, "No ready or active kitchen or bar tickets right now.")
  );
  root.replaceChildren(
    h("div", { class: "row between w-ready-head" },
      h("div", null, h("h2", null, "Ready & Live Queue"), h("p", { class: "hint" }, READY.length + " ready for pickup · " + UNACK + " unacknowledged")),
      h("div", { class: "row" },
        h("button", { type: "button", class: "btn sm grey", onclick: () => pollTickets() }, "Refresh"),
        h("button", { type: "button", class: "btn sm " + (SHOW_ALL_TK ? "" : "sec"), onclick: () => { SHOW_ALL_TK = !SHOW_ALL_TK; pollTickets(); } }, SHOW_ALL_TK ? "All Waiters" : "My Tickets"),
        h("button", { type: "button", class: "btn sm " + (soundOn ? "ok" : "grey"), onclick: () => { soundOn = !soundOn; if (soundOn) playChime("ready"); renderReady(); } }, soundOn ? "🔔 On" : "Muted")
      )
    ),
    ...(cards.length ? cards : [empty])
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
  const sentQty = Number(line.sent_qty || 0);
  const nq = line.qty + delta;
  if (nq <= 0) {
    if (sentQty === 0) {
      try {
        CUR = await api("POST", "/orders/" + CUR.order.id + "/line", { line_id: line.id, qty: 0 });
        renderOrder();
      } catch (e) { dlg({ title: "Could not remove item", desc: e.message, cancel: false }); }
      return;
    }
    return voidLine(line);
  }
  let reason = "";
  if (nq < sentQty) {
    reason = await askReason({ title: "Reduce sent quantity?", desc: dname(line), reasons: ["Customer changed mind", "Entered by mistake", "Out of stock"] });
    if (!reason) return;
  }
  try {
    const body = reason ? { line_id: line.id, qty: nq, reason } : { line_id: line.id, qty: nq };
    CUR = await api("POST", "/orders/" + CUR.order.id + "/line", body);
    renderOrder();
  } catch (e) { dlg({ title: "Could not update qty", desc: e.message, cancel: false }); }
}
async function editNote(line) {
  const inp = h("input", { type: "text", maxlength: 180, value: line.note || "", placeholder: "e.g. no onion, extra spicy, allergy" });
  const chips = h("div", { class: "ops-chip-row" }, ((S && S.quick_modifiers) || W_MODS).map(m =>
    h("button", { type: "button", class: "ops-mod-chip", onclick: () => {
      const cur = inp.value.trim();
      if (!cur.toLowerCase().includes(m.toLowerCase())) inp.value = cur ? cur + ", " + m : m;
    } }, "+ " + m)
  ));
  const ok = await dlg({ title: "Modifiers & Note — " + dname(line), body: h("div", { class: "ops-stack" }, chips, inp), ok: "Save Note", onOk: () => inp.value.trim() });
  if (ok === null) return;
  try { CUR = await api("POST", "/orders/" + CUR.order.id + "/line", { line_id: line.id, note: ok }); renderOrder(); }
  catch (e) { dlg({ title: "Error", desc: e.message, cancel: false }); }
}
async function voidLine(line) {
  if (Number(line.sent_qty || 0) === 0) return changeQty(line, -line.qty);
  const isPostPrep = CUR && CUR.prep_state && !CUR.prep_state.pre_prep && line.sent_qty > 0;
  const sel = h("select", null, ((S && S.reason_codes) || W_REASONS).map(r => h("option", { value: r }, r)));
  const cust = h("input", { type: "text", maxlength: 160, placeholder: "Details (required if Other)" });
  const pin = h("input", { type: "password", inputmode: "numeric", maxlength: 6, autocomplete: "off", placeholder: "Manager/Admin PIN" });
  const disp = h("select", null,
    h("option", { value: "waste" }, "Waste (prep started — do NOT restock)"),
    h("option", { value: "restock" }, "Restock (untouched / unopened)")
  );
  const res = await dlg({
    title: "Void " + dname(line) + "?",
    desc: isPostPrep ? "Post-prep item: Manager PIN & stock disposition are required." : "Pre-prep item: stock will be restocked automatically.",
    danger: true, ok: "Void Item",
    body: h("div", { class: "ops-stack" }, h("label", null, "Reason Code"), sel, cust, isPostPrep ? [h("label", null, "Stock Disposition"), disp, h("label", null, "Manager PIN (required)"), pin] : null),
    valid: () => (sel.value !== "Other (specify)" || cust.value.trim().length > 0) && (!isPostPrep || /^\d{4,6}$/.test(pin.value)),
    onOk: async () => api("POST", "/orders/" + CUR.order.id + "/void-item", {
      line_id: line.id,
      reason: sel.value === "Other (specify)" ? cust.value.trim() : (cust.value.trim() ? sel.value + ": " + cust.value.trim() : sel.value),
      manager_pin: isPostPrep ? pin.value : undefined,
      stock_disposition: isPostPrep ? disp.value : undefined,
    }),
  });
  if (res) { CUR = res; renderOrder(); }
}
async function waiterTransferTable() {
  const free = TABLES.filter(t => t.free && t.label !== CUR.order.table);
  if (!free.length) return dlg({ title: "No free tables", desc: "All tables are currently occupied.", cancel: false });
  const sel = h("select", null, free.map(t => h("option", { value: t.label }, "Table " + t.label + (t.zone ? " (" + t.zone + ")" : ""))));
  const r = await dlg({ title: "Transfer Table " + CUR.order.table, desc: "Kitchen & Bar tickets update live.", ok: "Transfer", body: h("div", { class: "ops-stack" }, h("label", null, "Destination Table"), sel), onOk: async () => api("POST", "/orders/" + CUR.order.id + "/transfer-table", { table: sel.value }) });
  if (r) { CUR = r; await refreshTablesQuiet(); renderOrder(); }
}
async function waiterRequestBill() {
  try { CUR = await api("POST", "/orders/" + CUR.order.id + "/request-bill", {}); const b = $("#w-ord-msg"); if (b) flash(b, "Marked Bill Requested on floor plan.", true); }
  catch (e) { dlg({ title: "Error", desc: e.message, cancel: false }); }
}
async function waiterCancelOrder() {
  const isPostPrep = CUR && CUR.prep_state && !CUR.prep_state.pre_prep;
  const sel = h("select", null, ((S && S.reason_codes) || W_REASONS).map(r => h("option", { value: r }, r)));
  const cust = h("input", { type: "text", maxlength: 160, placeholder: "Details (required if Other)" });
  const pin = h("input", { type: "password", inputmode: "numeric", maxlength: 6, autocomplete: "off", placeholder: "Manager/Admin PIN" });
  const disp = h("select", null, h("option", { value: "waste" }, "Waste (do NOT restock)"), h("option", { value: "restock" }, "Restock (untouched)"));
  const r = await dlg({
    title: "Cancel Order #" + CUR.order.id + "?",
    desc: isPostPrep ? "Post-prep order: Manager PIN & stock disposition are REQUIRED." : "Pre-prep order: ingredients will be restocked automatically.",
    danger: true, ok: "Cancel Order",
    body: h("div", { class: "ops-stack" }, h("label", null, "Reason Code"), sel, cust, isPostPrep ? [h("label", null, "Stock Disposition"), disp, h("label", null, "Manager PIN (required)"), pin] : null),
    valid: () => (sel.value !== "Other (specify)" || cust.value.trim().length > 0) && (!isPostPrep || /^\d{4,6}$/.test(pin.value)),
    onOk: async () => api("POST", "/orders/" + CUR.order.id + "/cancel", {
      reason: sel.value === "Other (specify)" ? cust.value.trim() : (cust.value.trim() ? sel.value + ": " + cust.value.trim() : sel.value),
      manager_pin: isPostPrep ? pin.value : undefined,
      stock_disposition: isPostPrep ? disp.value : undefined,
    }),
  });
  if (r) { CUR = null; await refreshTablesQuiet(); renderTables(); }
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
  let method = "cash", tipAmt = 0, tipMode = "0";
  const total = Number(CUR.totals.total || 0);
  const payable = () => Math.round((total + tipAmt) * 100) / 100;
  const tend = h("input", { type: "number", inputmode: "decimal", value: String(total), min: 0 });
  const chg = h("div", { class: "w-change-box num" }, "Change: 0 ETB");
  const dueLbl = h("b", { class: "num" }, money(total) + " ETB");
  const tipLbl = h("b", { class: "ops-accent num" }, "0 ETB");
  const tipCustom = h("input", { type: "number", inputmode: "decimal", min: 0, value: "0", class: "hidden", placeholder: "Custom tip ETB" });
  const cashWrap = h("div", { class: "ops-stack" });

  const sp1M = h("select", null, ["cash", "telebirr", "cbe_birr", "card"].map(x => h("option", { value: x, selected: x === "cash" }, W_MLABEL[x])));
  const sp1A = h("input", { type: "number", inputmode: "decimal", min: 0, value: String(Math.round(total / 2)) });
  const sp2M = h("select", null, ["cash", "telebirr", "cbe_birr", "card"].map(x => h("option", { value: x, selected: x === "telebirr" }, W_MLABEL[x])));
  const sp2A = h("input", { type: "number", inputmode: "decimal", min: 0, value: String(total - Math.round(total / 2)) });
  const splitWrap = h("div", { class: "ops-stack hidden" },
    h("div", { class: "ops-split-row" }, sp1M, sp1A),
    h("div", { class: "ops-split-row" }, sp2M, sp2A)
  );

  const calc = () => {
    const due = payable();
    tipLbl.textContent = money(tipAmt) + " ETB";
    dueLbl.textContent = money(due) + " ETB";
    const diff = (Number(tend.value) || 0) - due;
    chg.textContent = diff >= 0 ? ("Change: " + money(diff) + " ETB") : ("Short: " + money(-diff) + " ETB");
  };
  tend.addEventListener("input", calc);
  sp1A.addEventListener("input", () => { sp2A.value = Math.max(0, Math.round((payable() - Number(sp1A.value || 0)) * 100) / 100); });
  tipCustom.addEventListener("input", () => { if (tipMode === "custom") { tipAmt = Math.max(0, Number(tipCustom.value || 0)); if (method === "cash") tend.value = String(payable()); calc(); } });

  const tipRow = h("div", { class: "ops-tip-row" }, [["0", "No Tip"], ["5", "5%"], ["10", "10%"], ["15", "15%"], ["custom", "Custom"]].map(([k, lbl]) => {
    const b = h("button", { type: "button", class: "ops-tip-btn" + (k === "0" ? " on" : ""), onclick: () => {
      tipMode = k;
      tipRow.querySelectorAll(".ops-tip-btn").forEach(x => x.classList.toggle("on", x === b));
      tipCustom.classList.toggle("hidden", k !== "custom");
      tipAmt = k === "custom" ? Math.max(0, Number(tipCustom.value || 0)) : Math.round((total * Number(k) / 100) * 100) / 100;
      if (method === "cash") tend.value = String(payable());
      calc();
    } }, lbl);
    return b;
  }));

  const pmBox = h("div", { class: "w-pay-methods" });
  const paint = () => {
    pmBox.replaceChildren(...["cash", "telebirr", "cbe_birr", "card", "split"].map(k =>
      h("button", { type: "button", class: "w-pm" + (method === k ? " on" : ""), onclick: () => { method = k; if (method === "cash") tend.value = String(payable()); paint(); } }, W_MLABEL[k])
    ));
    cashWrap.classList.toggle("hidden", method !== "cash");
    splitWrap.classList.toggle("hidden", method !== "split");
    calc();
  };
  cashWrap.replaceChildren(h("label", null, "Cash Tendered (ETB)"), tend, chg);
  paint();
  const paid = await dlg({
    title: "Pay Table " + CUR.order.table,
    ok: "Confirm Payment",
    body: h("div", { class: "ops-stack" },
      h("div", { class: "dlg-sum" },
        h("div", null, h("span", null, "Bill Total"), h("b", null, money(total) + " ETB")),
        h("div", null, h("span", null, "Tip"), tipLbl),
        h("div", null, h("b", null, "TOTAL DUE"), dueLbl)
      ),
      h("label", null, "Add Tip"), tipRow, tipCustom,
      h("label", null, "Payment Method"), pmBox, cashWrap, splitWrap
    ),
    valid: () => {
      const due = payable();
      if (method === "cash") return Number(tend.value) + 0.01 >= due;
      if (method === "split") return Math.abs(Number(sp1A.value || 0) + Number(sp2A.value || 0) - due) <= 0.05 && Number(sp1A.value) > 0 && Number(sp2A.value) > 0;
      return true;
    },
    onOk: async () => api("POST", "/orders/" + CUR.order.id + "/pay", {
      payment_method: method, method,
      tip_amount: tipAmt, tip_waiter_id: S.me.id,
      tendered: method === "cash" ? Number(tend.value) : undefined,
      payment_breakdown: method === "split" ? [{ method: sp1M.value, amount: Number(sp1A.value) }, { method: sp2M.value, amount: Number(sp2A.value) }] : undefined,
    }),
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
        h("button", { class: "btn sec sm", onclick: async () => { CUR = null; BILL_SHEET = false; await refreshTablesQuiet(); renderTab(); } }, "← Tables"),
        h("h2", null, "Table " + CUR.order.table),
        CUR.order.waiter_name ? h("span", { class: "badge copper" }, CUR.order.waiter_name) : null
      ),
      h("button", { class: "btn grey sm", onclick: printCurrentBill }, "Print Bill")
    ),
    h("div", { id: "w-ord-msg" }),
    h("div", { class: "pos w-pos" },
      h("div", { class: "w-menu-col" },
        h("div", { class: "w-sticky-filter" },
          h("input", { id: "w-ord-q", type: "search", placeholder: "Search dishes to add…", value: SEARCH, oninput: e => { SEARCH = e.target.value; const pos = e.target.selectionStart; renderOrder(); const qel = $("#w-ord-q"); if (qel) { qel.focus(); try { qel.setSelectionRange(pos, pos); } catch {} } } }),
          h("div", { class: "w-cat-bar" },
          h("button", { class: "chip" + (SEL_SEC === "all" ? " on" : ""), onclick: () => { SEL_SEC = "all"; renderOrder(); } }, "All"),
          secs.map(s => h("button", { class: "chip" + (String(SEL_SEC) === String(s.id) ? " on" : ""), onclick: () => { SEL_SEC = String(s.id); renderOrder(); } }, s.name_en || s.name_om))
        ),
        ),
        h("div", { class: "pick w-pick" }, items.map(i => {
          const ph = dishPhoto(i);
          const stCls = !i.available ? "out" : (i.low_stock && i.available_portions != null ? "low" : "");
          const stTxt = !i.available ? "Sold out" : (i.low_stock && i.available_portions != null ? i.available_portions + " left" : "");
          const inOrd = activeLines.filter(l => l.item_id === i.id).reduce((a, l) => a + Number(l.qty || 0), 0);
          return h("button", { type: "button", class: "pitem" + (inOrd ? " in-ord" : ""), disabled: !i.available, onclick: () => addLine(i) },
            h("div", { class: "pitem-ph" },
              ph ? h("img", { src: ph, alt: "", loading: "lazy" }) : botanicalEmblem(i.station),
              inOrd ? h("span", { class: "pitem-q num" }, "×" + inOrd) : null,
              stTxt ? h("span", { class: "pitem-st " + stCls }, stTxt) : null
            ),
            h("div", { class: "pitem-b" }, h("span", { class: "pitem-n" }, cleanDishName(i.name_en || i.name_om, "en")), h("span", { class: "pitem-p num" }, money(i.price) + " ETB"))
          );
        }))
      ),
      h("div", { class: "w-sheet-back" + (BILL_SHEET ? " open" : ""), onclick: () => { BILL_SHEET = false; renderOrder(); } }),
      h("aside", { class: "bill w-bill" + (BILL_SHEET ? " is-sheet-open" : ""), "aria-label": "Current Bill" },
        h("div", { class: "w-sheet-grab", "aria-hidden": "true" }),
        h("div", { class: "row between w-bill-head" },
          h("div", { class: "row" },
            h("h3", null, "Current Bill"),
            unsent > 0 ? h("span", { class: "badge warn" }, unsent + " unsent") : h("span", { class: "badge ok" }, "All sent")
          ),
          h("button", { type: "button", class: "w-sheet-x", "aria-label": "Close bill", onclick: () => { BILL_SHEET = false; renderOrder(); } }, "×")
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
              (Number(l.sent_qty || 0) === 0
                ? h("button", { type: "button", class: "btn ghost sm", onclick: () => changeQty(l, -l.qty) }, "Remove")
                : h("button", { type: "button", class: "btn ghost sm", onclick: () => voidLine(l) }, "Void"))
            )
          ),
          h("div", { style: "display:flex;flex-direction:column;align-items:flex-end;gap:4px" },
            h("div", { class: "qtybox" },
              h("button", { type: "button", "aria-label": "Less", onclick: () => changeQty(l, -1) }, "−"),
              (() => {
                const inp = h("input", {
                  type: "number", class: "w-qty-inp num", min: "0", max: "99", value: String(l.qty),
                  "aria-label": "Quantity for " + dname(l)
                });
                inp.addEventListener("change", () => {
                  const val = parseInt(inp.value, 10);
                  if (!Number.isFinite(val) || val < 0) { inp.value = String(l.qty); return; }
                  const target = Math.min(99, val);
                  if (target !== l.qty) changeQty(l, target - l.qty);
                });
                inp.addEventListener("keydown", ev => { if (ev.key === "Enter") { ev.preventDefault(); inp.blur(); } });
                return inp;
              })(),
              h("button", { type: "button", "aria-label": "More", onclick: () => changeQty(l, 1) }, "+")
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
          h("button", { class: "btn ok lg block", id: "w-pay-btn", disabled: !activeLines.length || !S.me.can_take_payment, onclick: openPayModal }, S.me.can_take_payment ? ("Take Payment · " + money(CUR.totals.total) + " ETB") : "Payment at Cashier Only"),
          h("div", { class: "row", style: "flex-wrap:wrap;gap:6px;margin-top:4px" },
            h("button", { type: "button", class: "btn sec sm", onclick: waiterRequestBill }, "Request Bill"),
            h("button", { type: "button", class: "btn grey sm", onclick: waiterTransferTable }, "Transfer Table"),
            h("button", { type: "button", class: "btn red sm", onclick: waiterCancelOrder }, "Cancel")
          )
        )
      )
    ),
    (() => {
      const cnt = activeLines.reduce((a, l) => a + Number(l.qty || 0), 0);
      return h("button", {
        type: "button",
        class: "w-fab-bar" + (unsent > 0 ? " has-unsent" : ""),
        id: "w-bill-fab",
        "aria-expanded": String(BILL_SHEET),
        onclick: () => { BILL_SHEET = !BILL_SHEET; renderOrder(); }
      },
        h("span", { class: "w-fab-left" },
          h("span", { class: "w-fab-badge num" }, String(cnt)),
          h("span", { class: "w-fab-meta" },
            h("b", { class: "num" }, money(CUR.totals.total) + " ETB"),
            h("small", null, unsent > 0 ? (unsent + " unsent · ready to fire") : (cnt ? "Sent to kitchen" : "Tap dishes to add"))
          )
        ),
        h("span", { class: "w-fab-cta" }, BILL_SHEET ? "Hide ↓" : "View Bill ↑")
      );
    })()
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
    TABLES = st.tables || []; TICKETS = st.tickets || st.ready_alerts || []; READY = st.ready_alerts || []; UNACK = Number(st.unack_count || 0);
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
