let CO_SHEET = false;
"use strict";
const S = { csrf: "" }, api = makeApi("/api/cashier", S), root = $("#root");
let ST = null, MENU = null, CUR = null, sel = "", secSel = 0, VIEW = "login", poller = null;
const nm = o => o.name_en || o.name_om || o.name_am;
const mLabel = m => (ST && ST.method_labels && ST.method_labels[m]) || ({ cash: "Cash", telebirr: "Telebirr", cbe_birr: "CBE Birr", card: "Card / POS", split: "Split Payment", "mobile money": "Mobile Money", other: "Other" }[m] || m);
const fmtMoney = n => Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const FLOOR_META = {
  available: { label: "Available", cls: "fl-avail" },
  occupied: { label: "Occupied", cls: "fl-occ" },
  in_kitchen: { label: "In Kitchen", cls: "fl-kds" },
  ready: { label: "Ready!", cls: "fl-ready" },
  bill_requested: { label: "Bill Req.", cls: "fl-bill" },
  cleaning: { label: "Cleaning", cls: "fl-clean" },
};
const DEFAULT_REASONS = ["Customer changed mind", "Wrong item entered", "Kitchen out of stock / 86", "Duplicate ticket", "Long wait / service issue", "Quality issue / remake", "Manager comp / VIP", "Other (specify)"];
const DEFAULT_MODS = ["No onion", "Extra spicy", "Less sugar", "No ice", "Well done", "Medium rare", "Allergy", "Takeaway box"];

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

let es = null, lastTick = "";
function liveStream() {
  if (!window.EventSource || es) return;
  es = new EventSource("/api/stream?role=cashier");
  es.addEventListener("tick", e => { const k = e.data; if (k === lastTick) return; const first = lastTick === ""; lastTick = k; if (!first) { window.__lastPush = Date.now(); liveRefresh(); } });
  es.addEventListener("bye", () => {}); es.onerror = () => { if (es.readyState === 2) { es = null; setTimeout(liveStream, 3000); } };
}

/* ---- Shift Management Modals ---- */
function openShiftModal() {
  const floatInp = h("input", { type: "number", inputmode: "decimal", min: 0, value: "0", placeholder: "Opening cash float in ETB" });
  return dlg({
    title: "Open Cashier Shift",
    desc: "Count the physical cash drawer float with a supervisor before taking payments.",
    icon: "💵", ok: "Open Shift",
    body: h("div", { class: "ops-stack" }, h("label", null, "Opening Cash Float (ETB)"), floatInp),
    valid: () => Number(floatInp.value) >= 0,
    onOk: async () => { await api("POST", "/shifts/open", { opening_cash: Number(floatInp.value || 0) }); await grid(); },
  });
}

function cashMovementModal(shiftId) {
  const typeSel = h("select", null,
    h("option", { value: "cash_out" }, "Cash Out (Petty cash / Expense)"),
    h("option", { value: "cash_in" }, "Cash In (Add float / Change)"),
    h("option", { value: "tip_payout" }, "Tip Payout (Cash tip to waiter)")
  );
  const amtInp = h("input", { type: "number", inputmode: "decimal", min: 1, placeholder: "Amount in ETB" });
  const rInp = h("input", { type: "text", maxlength: 160, placeholder: "Reason (required, e.g. Bought ice / Abebe tip payout)" });
  return dlg({
    title: "Cash Drawer Movement",
    desc: "All cash in/out and tip payouts are logged and reconciled in the Z-Report.",
    icon: "⇄", ok: "Record Movement",
    body: h("div", { class: "ops-stack" }, h("label", null, "Type"), typeSel, h("label", null, "Amount (ETB)"), amtInp, h("label", null, "Reason"), rInp),
    valid: () => Number(amtInp.value) > 0 && rInp.value.trim().length > 0,
    onOk: async () => { await api("POST", "/shifts/" + shiftId + "/movement", { type: typeSel.value, amount: Number(amtInp.value), reason: rInp.value.trim() }); await grid(); },
  });
}

function closeShiftModal(sh) {
  const cntInp = h("input", { type: "number", inputmode: "decimal", min: 0, placeholder: "Blind cash count in drawer (ETB)" });
  const notes = h("textarea", { rows: 2, maxlength: 400, placeholder: "Optional handover notes / variance explanation…" });
  return dlg({
    title: "Close Shift #" + sh.shift_id + " & Z-Report",
    desc: "Blind count: count all physical cash in the drawer BEFORE viewing expected cash.",
    icon: "🧾", ok: "Close Shift & Print Z-Report",
    body: h("div", { class: "ops-stack" },
      h("label", null, "Counted Cash in Drawer (ETB)"), cntInp,
      h("label", null, "Shift Notes (optional)"), notes
    ),
    valid: () => cntInp.value !== "" && Number(cntInp.value) >= 0,
    onOk: async () => {
      const r = await api("POST", "/shifts/" + sh.shift_id + "/close", { counted_cash: Number(cntInp.value), notes: notes.value.trim() });
      await grid();
      setTimeout(() => showZReport(r.zreport), 180);
    },
  });
}

function showZReport(z) {
  const ps = z.payment_summary || {};
  const el = h("div", { class: "ops-zreport" },
    h("h3", null, "BARKOT CAFE — " + (z.status === "closed" ? "Z-Report" : "X-Report") + " (Shift #" + z.shift_id + ")"),
    h("p", { class: "hint" }, "Cashier: " + z.cashier_name + (z.closed_at ? " · Closed: " + new Date(z.closed_at).toLocaleString("en-GB", { timeZone: "Africa/Addis_Ababa" }) : "")),
    h("div", { class: "dlg-sum" },
      h("div", null, h("span", null, "Bills Closed"), h("b", null, z.bills_count)),
      h("div", null, h("span", null, "Total Sales (excl. tips)"), h("b", null, fmtMoney(z.total_sales) + " ETB")),
      h("div", null, h("span", null, "Total Tips"), h("b", { class: "ops-accent" }, fmtMoney(z.total_tips) + " ETB")),
      h("div", null, h("span", null, "Discounts"), h("span", null, fmtMoney(z.total_discounts) + " ETB")),
      h("div", null, h("span", null, "Voids / Refunds"), h("span", null, fmtMoney(z.total_voids) + " / " + fmtMoney(z.total_refunds) + " ETB"))
    ),
    h("h4", null, "Cash Reconciliation"),
    h("div", { class: "dlg-sum" },
      h("div", null, h("span", null, "Opening Float"), h("span", null, fmtMoney(z.opening_cash))),
      h("div", null, h("span", null, "Cash Collected (Sales+Tips)"), h("span", null, "+" + fmtMoney(z.cash_collected))),
      h("div", null, h("span", null, "Cash In / Out / Tips Paid"), h("span", null, "+" + fmtMoney(z.cash_in) + " / -" + fmtMoney(z.cash_out) + " / -" + fmtMoney(z.tip_payout))),
      h("div", null, h("b", null, "Expected Cash"), h("b", null, fmtMoney(z.expected_cash) + " ETB")),
      z.counted_cash != null ? h("div", null, h("b", null, "Counted Cash"), h("b", null, fmtMoney(z.counted_cash) + " ETB")) : null,
      z.cash_variance != null ? h("div", null, h("b", null, "Over / Short"), h("b", { class: z.cash_variance === 0 ? "" : "ops-danger" }, (z.cash_variance > 0 ? "+" : "") + fmtMoney(z.cash_variance) + " ETB")) : null
    ),
    h("h4", null, "By Payment Method"),
    h("div", { class: "dlg-sum" }, Object.entries(ps).map(([k, v]) => h("div", null, h("span", null, mLabel(k === "mobile_money" ? "mobile money" : k)), h("b", null, fmtMoney(v) + " ETB"))))
  );
  document.body.classList.add("rcpt-open");
  dlg({ title: (z.status === "closed" ? "Z-Report" : "X-Report") + " #" + z.shift_id, icon: "🧾", body: h("div", { class: "rcpt-wrap" }, el), ok: "Print", cancel: "Close", onOk: async () => { window.print(); return true; } })
    .then(() => document.body.classList.remove("rcpt-open"));
}

async function openSopModal() {
  const r = await api("GET", "/sop");
  return dlg({
    title: "Operations SOP Quick Reference",
    icon: "📘", cancel: false, ok: "Close",
    body: h("div", { class: "ops-stack" }, (r.sop || []).map(s =>
      h("div", { class: "ops-tl-item" },
        h("b", null, s.code + " · " + s.title),
        h("ul", { class: "ops-sop-steps" }, (s.steps || []).map(x => h("li", null, x)))
      )
    )),
  });
}

async function markClean(tableLabel, ev) {
  ev.stopPropagation();
  try { await api("POST", "/tables/" + encodeURIComponent(tableLabel) + "/status", { status: "available" }); grid(); }
  catch (e) { flash($("#err"), e.message); }
}

async function grid() {
  CUR = null; CO_SHEET = false; VIEW = "grid"; const [st, sh] = await Promise.all([api("GET", "/state"), api("GET", "/shift").catch(() => null)]); ST = st; const err = h("div", { id: "err" }), cur = ST.settings.currency;
  const busy = ST.tables.filter(t => !t.free), owed = busy.reduce((a, t) => a + t.total, 0);
  const openShift = ST.open_shift;

  const shiftMenuModal = () => dlg({
    title: "Shift #" + openShift.shift_id,
    desc: "Expected cash: " + fmtMoney(openShift.expected_cash) + " " + cur + " · Tips: " + fmtMoney(openShift.total_tips) + " " + cur,
    icon: "◷", cancel: "Close", ok: "Cash In / Out",
    onOk: async () => { cashMovementModal(openShift.shift_id); return true; },
    body: h("div", { class: "ops-stack" },
      h("div", { class: "dlg-sum" },
        h("div", null, h("span", null, "Opening Float"), h("b", null, fmtMoney(openShift.opening_cash) + " " + cur)),
        h("div", null, h("span", null, "Expected Cash"), h("b", null, fmtMoney(openShift.expected_cash) + " " + cur)),
        h("div", null, h("span", null, "Tips Collected"), h("b", null, fmtMoney(openShift.total_tips) + " " + cur))
      ),
      h("button", { type: "button", class: "btn grey block", onclick: () => closeShiftModal(openShift) }, "Close Shift / Z-Report")
    )
  });

  const shiftBanner = openShift
    ? h("div", { class: "ops-shift-bar" },
        h("div", { class: "ops-shift-info" },
          h("span", { class: "ops-pill ok" }, "SHIFT #" + openShift.shift_id + " OPEN"),
          h("span", { class: "ops-shift-long" }, "Float: " + fmtMoney(openShift.opening_cash) + " · Expected Cash: "),
          h("b", null, fmtMoney(openShift.expected_cash) + " " + cur),
          h("span", { class: "ops-shift-long" }, " · Tips: "),
          h("b", { class: "ops-accent ops-shift-long" }, fmtMoney(openShift.total_tips) + " " + cur)
        ),
        h("div", { class: "row ops-shift-acts" },
          h("button", { type: "button", class: "btn sm sec", onclick: () => cashMovementModal(openShift.shift_id) }, "Cash In / Out"),
          h("button", { type: "button", class: "btn sm grey", onclick: () => closeShiftModal(openShift) }, "Close Shift / Z-Report")
        ),
        h("button", { type: "button", class: "btn sm sec ops-shift-mbtn", onclick: shiftMenuModal }, "Manage ▾")
      )
    : h("div", { class: "ops-shift-bar closed" },
        h("div", { class: "ops-shift-info" }, h("span", { class: "ops-pill warn" }, "NO ACTIVE SHIFT"), h("span", { class: "ops-shift-long" }, "Open a shift with your cash float before settling bills.")),
        h("button", { type: "button", class: "btn sm", onclick: openShiftModal }, "Open Shift")
      );

  const strip = sh ? h("div", { class: "shift", "aria-label": "Your shift today" }, [["Your sales today", money(sh.total) + " " + cur], ["Bills closed", sh.bills], ["Avg bill", money(sh.avg)], ["Cash in hand", money(sh.cash)], ["Open tables", sh.open_tables], ["Your voids", sh.voids]].map(([k, v]) => h("div", null, h("b", null, v), h("span", null, k)))) : null;
  const ovStrip = (ST.overdue_ready && ST.overdue_ready.length)
    ? h("div", { class: "overdue-strip", role: "alert" },
        h("span", null, "⚠ OVERDUE READY TICKETS (" + ST.overdue_ready.length + ") — waiting > 3 min:"),
        h("div", { class: "items" }, ST.overdue_ready.map(t => h("span", { class: "overdue-chip" }, "T" + t.table_label + " · " + (t.station === "bar" ? "Bar" : "Kitchen") + (t.waiter_name ? " (" + t.waiter_name + ")" : ""))))
      )
    : null;

  const toggleDock = openState => {
    CO_SHEET = openState;
    const dock = document.querySelector(".cash-checkout");
    const back = document.querySelector(".c-sheet-back");
    const fab = document.getElementById("c-co-fab");
    if (dock) dock.classList.toggle("is-sheet-open", CO_SHEET);
    if (back) back.classList.toggle("open", CO_SHEET);
    if (fab) { fab.setAttribute("aria-expanded", String(CO_SHEET)); const cta = fab.querySelector(".c-fab-cta"); if (cta) cta.textContent = CO_SHEET ? "Hide ↓" : "Open ↑"; }
  };
  const checkoutDock = h("aside", { class: "panel cash-checkout" + (CO_SHEET ? " is-sheet-open" : ""), "aria-label": "Checkout summary" },
    h("div", { class: "c-sheet-grab", "aria-hidden": "true" }),
    h("div", { class: "cash-co-head" },
      h("div", { class: "row" }, h("h3", null, "Checkout"), h("span", { class: "ops-pill " + (busy.length ? "ok" : "") }, busy.length + " open")),
      h("button", { type: "button", class: "c-sheet-x", "aria-label": "Close checkout", onclick: () => toggleDock(false) }, "×")
    ),
    busy.length
      ? h("div", { class: "cash-open-list" }, busy.map(t =>
          h("button", { type: "button", class: "cash-open-row", onclick: () => show(t.order_id) },
            h("div", { class: "cash-open-meta" },
              h("b", null, "Table " + t.label + (t.ready_count > 0 ? " · READY" : "")),
              h("small", null, t.items + " item" + (t.items === 1 ? "" : "s") + (t.waiter ? " · " + t.waiter : ""))
            ),
            h("div", { class: "cash-open-amt num" },
              h("b", null, money(t.total) + " " + cur),
              h("small", null, "Open →")
            )
          )
        ))
      : h("div", { class: "cash-co-empty" },
          h("p", { class: "muted" }, "Select a table on the left to start an order and check out here.")
        ),
    h("div", { class: "cash-co-foot" },
      h("div", { class: "totrow grand num" }, h("span", null, "Open Balance"), h("span", null, money(owed) + " " + cur)),
      h("div", { class: "row" },
        h("button", { type: "button", class: "btn sec sm", onclick: recent }, "Recent receipts"),
        h("button", { type: "button", class: "btn grey sm", onclick: openSopModal }, "SOP Guide")
      )
    )
  );

  root.replaceChildren(...[ovStrip, shiftBanner, strip, err,
    h("div", { class: "split cash-pos cash-grid-shell" },
      h("div", { class: "cash-left" },
        h("div", { class: "row spread" },
          h("h2", null, "Live Floor Plan"),
          h("div", { class: "legend" },
            h("span", { class: "dot fl-avail" }), "Free " + (ST.tables.length - busy.length),
            h("span", { class: "dot fl-kds" }), "Open " + busy.length + " · " + money(owed) + " " + cur
          )
        ),
        h("div", { class: "tables" }, ST.tables.map(t => {
          const fm = FLOOR_META[t.floor_status || (t.free ? "available" : "occupied")] || FLOOR_META.occupied;
          return h("button", {
            class: "tbl " + fm.cls + (t.free ? "" : " open") + (t.ready_count > 0 ? " has-ready" : ""),
            onclick: () => t.free ? openTable(t.label) : show(t.order_id),
            "aria-label": "Table " + t.label + ", " + fm.label
          },
            h("span", { class: "tbl-badge " + fm.cls }, t.ready_count > 0 ? t.ready_count + " READY" : fm.label),
            h("small", null, t.is_split ? "Split Check" : "Table"),
            h("b", null, t.label),
            t.free
              ? [
                  t.floor_status === "cleaning"
                    ? h("span", { class: "tbl-clean-link", onclick: ev => markClean(t.label, ev) }, "Mark Clean ✓")
                    : h("span", { class: "st" }, "Available"),
                  t.seats || t.zone ? h("small", null, [t.seats ? t.seats + " seats" : null, t.zone].filter(Boolean).join(" · ")) : null
                ]
              : [
                  h("span", { class: "st" }, money(t.total) + " " + cur),
                  h("small", null, t.items + " item" + (t.items === 1 ? "" : "s") + (t.guest_count > 1 ? " · " + t.guest_count + "g" : "") + (t.waiter ? " · " + t.waiter : "")),
                  h("small", { class: "since", "data-since": t.opened_at }, "⏱ " + elapsed(t.opened_at))
                ]
          );
        })),
        h("p", { class: "row" },
          h("button", { type: "button", class: "btn grey sm", onclick: grid }, "Refresh Floor")
        )
      ),
      h("div", { class: "c-sheet-back" + (CO_SHEET ? " open" : ""), onclick: () => toggleDock(false) }),
      checkoutDock
    ),
    h("button", {
      type: "button", class: "c-fab-bar" + (busy.length ? " has-open" : ""), id: "c-co-fab",
      "aria-expanded": String(CO_SHEET),
      onclick: () => toggleDock(!CO_SHEET)
    },
      h("span", { class: "c-fab-left" },
        h("span", { class: "c-fab-badge num" }, String(busy.length)),
        h("span", { class: "c-fab-meta" },
          h("b", { class: "num" }, money(owed) + " " + cur),
          h("small", null, busy.length ? (busy.length + " open check" + (busy.length === 1 ? "" : "s")) : "Tap a table to start")
        )
      ),
      h("span", { class: "c-fab-cta" }, CO_SHEET ? "Hide ↓" : "Open Checks ↑")
    )
  ].filter(Boolean));
  tick();
}

function waiterSelect(cur) { return h("select", { id: "wsel", "aria-label": "Waiter" }, h("option", { value: "" }, "No waiter selected"), ST.waiters.map(w => h("option", { value: w.id, selected: String(cur) === String(w.id) }, w.name))); }
function openTable(label) {
  const ws = waiterSelect("");
  const gc = h("input", { type: "number", id: "gsel", min: 1, max: 50, value: "2" });
  return dlg({ title: "Open table " + label, desc: "Set guest count and optional waiter.", icon: "+", body: h("div", { class: "ops-stack" }, h("label", { for: "gsel" }, "Guest Count"), gc, h("label", { for: "wsel" }, "Waiter (optional)"), ws), ok: "Open table",
    onOk: async () => { try { const r = await api("POST", "/orders", { table: label, waiter_id: ws.value || null, guest_count: Number(gc.value || 1) }); show(r.id); } catch (e) { if (e.data && e.data.id) show(e.data.id); else throw e; } } });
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
  const lines = d.lines.map(l => h("div", { class: "line" + (l.voided ? " v" : "") },
    h("div", { class: "row" },
      h("div", null,
        h("b", null, nm(l)),
        l.comped ? h("span", { class: "ops-pill warn" }, "COMP") : null,
        gone(l) ? h("span", { class: "tag" }, "unavailable") : null,
        l.note ? h("div", { class: "ops-note-hi" }, "Note: " + l.note) : null,
        sentTag(l),
        l.voided ? h("div", null, "VOID: " + l.void_reason + (l.stock_disposition && l.stock_disposition !== "none" ? " [" + l.stock_disposition + "]" : "")) : null
      ),
      l.voided ? null : h("div", { class: "qty" },
        h("button", { type: "button", "aria-label": "Less", onclick: () => qty(l, l.qty - 1) }, "−"),
        (() => {
          const inp = h("input", {
            type: "number", class: "qty-inp num", min: "1", max: "99", value: String(l.qty),
            "aria-label": "Quantity for " + nm(l),
            disabled: !open
          });
          inp.addEventListener("change", () => {
            const val = parseInt(inp.value, 10);
            if (!Number.isFinite(val) || val < 0) { inp.value = String(l.qty); return; }
            if (val !== l.qty) qty(l, Math.min(99, val));
          });
          inp.addEventListener("keydown", ev => { if (ev.key === "Enter") { ev.preventDefault(); inp.blur(); } });
          return inp;
        })(),
        h("button", { type: "button", "aria-label": "More", onclick: () => qty(l, l.qty + 1) }, "+")
      ),
      h("b", { class: "num" }, l.comped ? "0" : money(l.line_total))
    ),
    l.voided ? null : h("div", { class: "row" },
      h("button", { type: "button", class: "btn grey sm", onclick: () => noteLine(l) }, "Note / Mod"),
      open ? ((l.sent_qty || 0) === 0
        ? h("button", { type: "button", class: "btn grey sm", onclick: () => qty(l, 0) }, "Remove")
        : h("button", { type: "button", class: "btn red sm", onclick: () => voidLine(l) }, "Void")) : null
    )
  ));
  const K = d.kitchen || { tickets: [], unsent: 0 };
  const ST_L = { new: "Waiting", preparing: "Preparing", ready: "READY", served: "Served", cancelled: "Cancelled" };
  const kbar = h("div", { class: "kbar" },
    SQ.get()[d.order.id] ? h("div", { class: "kwarn", role: "alert", id: "kwarn" }, h("b", null, "NOT SENT YET"), " — queued for retry. ", h("button", { class: "btn sm", type: "button", id: "retryk", onclick: () => sendKitchen(d.order.id) }, "Retry now")) : null,
    K.tickets.length ? h("div", { class: "ktix" }, K.tickets.map(t => h("span", { class: "kt " + t.status }, (t.batch_no > 1 ? "Add-on " + (t.batch_no - 1) : "Order") + ": " + ST_L[t.status]))) : null,
    h("div", { class: "kflex" }, kTimingView(K.timing)),
    open ? h("button", { class: "btn kbtn", id: "sendk", disabled: !K.unsent, onclick: sendKitchen }, K.unsent ? (K.tickets.length ? "Send " + K.unsent + " new item" + (K.unsent === 1 ? "" : "s") + " to kitchen / bar" : "Send to kitchen / bar") : (K.tickets.length ? "✔ All sent" : "Nothing to send")) : null
  );
  const T = d.totals;
  const tot = h("table", { class: "totals" },
    h("tr", null, h("td", null, "Subtotal"), h("td", { class: "n" }, money(T.subtotal))),
    Number(T.discount_amount || 0) > 0 ? h("tr", null, h("td", null, "Discount" + (o.discount_reason ? " (" + o.discount_reason + ")" : "")), h("td", { class: "n ops-danger" }, "−" + fmtMoney(T.discount_amount))) : null,
    T.service_pct ? h("tr", null, h("td", null, "Service charge " + T.service_pct + "%"), h("td", { class: "n" }, money(T.service))) : null,
    T.vat_pct ? h("tr", null, h("td", null, "VAT " + T.vat_pct + "%"), h("td", { class: "n" }, money(T.vat))) : null,
    h("tr", { class: "g" }, h("td", null, "TOTAL " + ST.settings.currency), h("td", { class: "n" }, fmtMoney(T.total))),
    Number(o.tip_amount || 0) > 0 ? h("tr", null, h("td", null, "Tip"), h("td", { class: "n ops-accent" }, fmtMoney(o.tip_amount))) : null
  );
  const isPostPrep = d.prep_state && !d.prep_state.pre_prep;
  root.replaceChildren(
    h("p", { class: "row spread" },
      h("button", { class: "btn grey", onclick: grid }, "← Floor Plan"),
      h("span", { class: "ops-pill " + (isPostPrep ? "warn" : "ok") }, isPostPrep ? "Post-Prep (Mgr PIN for voids)" : "Pre-Prep")
    ),
    h("h2", null, "Table " + o.table + " · " + (o.guest_count || 1) + " guest(s)" + (open ? "" : " — " + o.status)),
    err,
    h("div", { class: "split cash-pos" },
      h("div", { class: "panel cash-left cash-menu" },
        open
          ? [h("h3", null, "Add dishes"), term, secBtns, list]
          : [h("h3", null, "Bill Status: " + o.status.toUpperCase()), h("p", { class: "muted" }, "This order is closed. Review the itemized check on the right or print a receipt.")]
      ),
      h("div", { class: "c-sheet-back" + (CO_SHEET ? " open" : ""), onclick: () => { CO_SHEET = false; const d0 = document.querySelector(".cash-checkout"); const b0 = document.querySelector(".c-sheet-back"); if (d0) d0.classList.remove("is-sheet-open"); if (b0) b0.classList.remove("open"); const fb = document.getElementById("c-co-fab"); if (fb) { fb.setAttribute("aria-expanded", "false"); const c0 = fb.querySelector(".c-fab-cta"); if (c0) c0.textContent = "Checkout ↑"; } } }),
      h("aside", { class: "panel cash-checkout" + (CO_SHEET ? " is-sheet-open" : ""), "aria-label": "Order and Checkout" },
        h("div", { class: "c-sheet-grab", "aria-hidden": "true" }),
        h("div", { class: "cash-co-head" },
          h("div", { class: "row" }, h("h3", null, "Checkout · #" + o.id), h("span", { class: "ops-pill " + (open ? "ok" : "") }, open ? "Table " + o.table : o.status.toUpperCase())),
          h("button", { type: "button", class: "c-sheet-x", "aria-label": "Close checkout", onclick: () => { CO_SHEET = false; const d0 = document.querySelector(".cash-checkout"); const b0 = document.querySelector(".c-sheet-back"); if (d0) d0.classList.remove("is-sheet-open"); if (b0) b0.classList.remove("open"); const fb = document.getElementById("c-co-fab"); if (fb) { fb.setAttribute("aria-expanded", "false"); const c0 = fb.querySelector(".c-fab-cta"); if (c0) c0.textContent = "Checkout ↑"; } } }, "×")
        ),
        open ? h("div", null, h("label", { for: "wsel" }, "Waiter (optional)"), (() => { const s = waiterSelect(o.waiter_id); s.addEventListener("change", async () => { try { order(await api("POST", "/orders/" + o.id + "/waiter", { waiter_id: s.value || null })); } catch (e) { flash(err, e.message); } }); return s; })()) : h("p", null, "Waiter: " + (o.waiter_name || "—")),
        kbar, lines.length ? lines : h("p", null, "No items yet."), tot,
        h("div", { class: "row" },
          h("button", { class: "btn sec", onclick: () => bill(d) }, "Print bill"),
          open ? [
            h("button", { class: "btn", onclick: () => pay(d), disabled: !d.lines.some(l => !l.voided) }, ST.payment_mode === "manager" ? "Pay (manager)" : "Pay + Tip"),
            h("button", { class: "btn sec sm", onclick: () => discountModal(d) }, "Discount / Comp"),
            h("button", { class: "btn sec sm", onclick: () => splitModal(d) }, "Split Bill"),
            h("button", { class: "btn sec sm", onclick: () => reqBill(o) }, "Request Bill"),
            h("button", { class: "btn grey sm", onclick: () => moveT(o) }, "Transfer"),
            h("button", { class: "btn red sm", onclick: () => cancel(d) }, "Cancel Bill"),
          ] : null
        )
      )
    )
  );
  fill();
  if (open) {
    const cnt = d.lines.filter(l => !l.voided).reduce((a, l) => a + l.qty, 0);
    const uns = (d.kitchen && d.kitchen.unsent) || 0;
    root.append(h("button", {
      type: "button", class: "c-fab-bar noprint" + (uns > 0 ? " has-open" : ""), id: "c-co-fab",
      "aria-expanded": String(CO_SHEET),
      onclick: () => {
        CO_SHEET = !CO_SHEET;
        const d0 = document.querySelector(".cash-checkout"), b0 = document.querySelector(".c-sheet-back"), fb = document.getElementById("c-co-fab");
        if (d0) d0.classList.toggle("is-sheet-open", CO_SHEET);
        if (b0) b0.classList.toggle("open", CO_SHEET);
        if (fb) { fb.setAttribute("aria-expanded", String(CO_SHEET)); const c0 = fb.querySelector(".c-fab-cta"); if (c0) c0.textContent = CO_SHEET ? "Hide ↓" : "Checkout ↑"; }
      }
    },
      h("span", { class: "c-fab-left" },
        h("span", { class: "c-fab-badge num" }, String(cnt)),
        h("span", { class: "c-fab-meta" },
          h("b", { class: "num" }, fmtMoney(d.totals.total) + " " + ST.settings.currency),
          h("small", null, "Table " + o.table + (uns > 0 ? " · " + uns + " unsent" : " · Checkout"))
        )
      ),
      h("span", { class: "c-fab-cta" }, CO_SHEET ? "Hide ↓" : "Checkout ↑")
    ));
  }
}

const sentTag = l => { if (l.voided || l.kitchen === false) return null; const n = l.sent_qty || 0; return h("span", { class: "sent " + (n >= l.qty ? "ok" : n ? "part" : "no") }, n >= l.qty ? "✔ Sent" : n ? "Sent ×" + n + " · " + (l.qty - n) + " new" : "NOT SENT YET"); };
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
    if (retryable(e)) { window.__sendFailed = (window.__sendFailed || 0) + 1; if (here()) { order(CUR); flash($("#err"), "NOT SENT YET — queued for auto-retry."); } }
    else { const q2 = SQ.get(); delete q2[oid]; SQ.set(q2); if (here()) { flash($("#err"), e.message); try { order(await api("GET", "/orders/" + oid)); } catch {} } }
  } finally { sending = false; }
}
async function flushSendQueue() { if (!navigator.onLine || sending || VIEW === "login") return; for (const k of Object.keys(SQ.get())) { await sendKitchen(Number(k), true); } }
window.addEventListener("online", flushSendQueue); setInterval(flushSendQueue, 5000);

async function act(p, body) { try { order(await api("POST", "/orders/" + CUR.order.id + p, body)); } catch (e) { flash($("#err"), e.message); } }
const add = id => act("/lines", { item_id: id, qty: 1 });
const reasonList = () => (ST && ST.reason_codes) || DEFAULT_REASONS;
const modList = () => (ST && ST.quick_modifiers) || DEFAULT_MODS;

function buildReasonFields() {
  const sel = h("select", { "aria-label": "Reason code" }, reasonList().map(r => h("option", { value: r }, r)));
  const custom = h("input", { type: "text", maxlength: 160, placeholder: "Details (required if Other)" });
  return { el: h("div", { class: "ops-stack" }, h("label", null, "Reason Code"), sel, custom), value: () => sel.value === "Other (specify)" ? custom.value.trim() : (custom.value.trim() ? sel.value + ": " + custom.value.trim() : sel.value), valid: () => sel.value !== "Other (specify)" || custom.value.trim().length > 0 };
}

const qty = (l, n) => {
  const sentQty = Number(l.sent_qty || 0);
  // Before sending to Kitchen/Bar (or keeping >= sentQty): edit/remove immediately with NO notes/popup!
  if (n < 1) {
    if (sentQty === 0) return act("/line", { line_id: l.id, qty: 0 });
    return voidLine(l);
  }
  if (n < sentQty) {
    return askReason({ title: "Reduce sent quantity", desc: nm(l) + ": " + l.qty + " → " + n + " (" + sentQty + " already sent to kitchen/bar)", icon: "−", reasons: reasonList(), ok: "Reduce quantity" }).then(r => { if (r) return act("/line", { line_id: l.id, qty: n, reason: r }); });
  }
  return act("/line", { line_id: l.id, qty: n });
};

const noteLine = l => {
  const n = h("input", { type: "text", maxlength: 180, value: l.note || "", placeholder: "e.g. No onion, allergy alert, extra spicy", "aria-label": "Note" });
  const chips = h("div", { class: "ops-chip-row" }, modList().map(m => h("button", { type: "button", class: "ops-mod-chip", onclick: () => {
    const cur = n.value.trim();
    if (!cur.toLowerCase().includes(m.toLowerCase())) n.value = cur ? cur + ", " + m : m;
  } }, "+ " + m)));
  return dlg({ title: "Kitchen / Bar Note — " + nm(l), desc: "Tap a quick modifier or type custom instructions.", icon: "✎", body: h("div", { class: "ops-stack" }, chips, n), ok: "Save note" }).then(r => { if (r) act("/line", { line_id: l.id, note: n.value }); });
};

const voidLine = l => {
  const isPostPrep = CUR && CUR.prep_state && !CUR.prep_state.pre_prep && l.sent_qty > 0;
  const rf = buildReasonFields();
  const pin = h("input", { type: "password", inputmode: "numeric", maxlength: 6, autocomplete: "off", placeholder: "Manager/Admin PIN" });
  const disp = h("select", null,
    h("option", { value: "waste" }, "Waste (prep started — do NOT restock)"),
    h("option", { value: "restock" }, "Restock (untouched / unopened)")
  );
  return dlg({
    title: "Void " + nm(l) + "?",
    desc: isPostPrep ? "Post-prep item: Manager PIN and stock disposition are required." : "Pre-prep item: stock will be restocked automatically.",
    icon: "×", danger: true, ok: "Void Item",
    body: h("div", { class: "ops-stack" },
      h("div", { class: "dlg-sum" }, h("div", null, h("b", null, l.qty + " × " + nm(l)), h("span", null, money(l.line_total) + " " + ST.settings.currency))),
      rf.el,
      isPostPrep ? [h("label", null, "Stock Disposition"), disp, h("label", null, "Manager PIN (required)"), pin] : null
    ),
    valid: () => rf.valid() && (!isPostPrep || /^\d{4,6}$/.test(pin.value)),
    onOk: async () => {
      const r = await api("POST", "/orders/" + CUR.order.id + "/void-item", {
        line_id: l.id, reason: rf.value(),
        manager_pin: isPostPrep ? pin.value : undefined,
        stock_disposition: isPostPrep ? disp.value : undefined,
      });
      order(r);
    },
  });
};

function discountModal(d) {
  const tp = h("select", null, h("option", { value: "percent" }, "Percentage (%)"), h("option", { value: "fixed" }, "Fixed ETB"), h("option", { value: "comp" }, "100% Comp (Free)"));
  const val = h("input", { type: "number", min: 0, step: "0.5", value: "10" });
  const rf = buildReasonFields();
  const pinWrap = h("div", { class: "ops-stack hidden" });
  const pin = h("input", { type: "password", inputmode: "numeric", maxlength: 6, autocomplete: "off", placeholder: "Manager/Admin PIN" });
  pinWrap.append(h("label", null, "Manager PIN (required for >10% or Comp)"), pin);
  const chk = () => {
    val.disabled = tp.value === "comp";
    const sub = Number(d.totals.subtotal || 0);
    const over10 = tp.value === "comp" || (tp.value === "percent" && Number(val.value) > 10) || (tp.value === "fixed" && sub > 0 && (Number(val.value) / sub) * 100 > 10);
    pinWrap.classList.toggle("hidden", !over10);
  };
  tp.addEventListener("change", chk); val.addEventListener("input", chk); setTimeout(chk, 0);
  return dlg({
    title: "Discount / Comp — Table " + d.order.table,
    desc: "Discounts up to 10% are allowed with a reason. Over 10% or 100% Comp requires Manager PIN.",
    icon: "%", ok: "Apply",
    body: h("div", { class: "ops-stack" }, h("label", null, "Type"), tp, h("label", null, "Value"), val, rf.el, pinWrap),
    valid: () => rf.valid() && (pinWrap.classList.contains("hidden") || /^\d{4,6}$/.test(pin.value)),
    onOk: async () => {
      const r = await api("POST", "/orders/" + d.order.id + "/discount", {
        type: tp.value, value: Number(val.value || 0), reason: rf.value(),
        manager_pin: pinWrap.classList.contains("hidden") ? undefined : pin.value,
      });
      order(r);
    },
  });
}

function splitModal(d) {
  const active = d.lines.filter(l => !l.voided);
  let mode = "items";
  const pick = new Set();
  const waysInp = h("input", { type: "number", min: 2, max: 20, value: "2" });
  const evenOut = h("div", { class: "dlg-sum" });
  const calcEven = () => {
    const n = Math.max(2, Math.min(20, Number(waysInp.value || 2)));
    const tot = Number(d.totals.total || 0);
    const share = Math.floor((tot / n) * 100) / 100;
    const seat1 = Math.round((tot - share * (n - 1)) * 100) / 100;
    evenOut.replaceChildren(
      h("div", null, h("span", null, "Seat 1"), h("b", null, fmtMoney(seat1) + " " + ST.settings.currency)),
      h("div", null, h("span", null, "Seats 2–" + n + " (each)"), h("b", null, fmtMoney(share) + " " + ST.settings.currency))
    );
  };
  waysInp.addEventListener("input", calcEven); calcEven();

  const itemList = h("div", { class: "ops-stack" }, active.map(l => {
    const chk = h("input", { type: "checkbox" });
    chk.addEventListener("change", () => { chk.checked ? pick.add(l.id) : pick.delete(l.id); });
    return h("label", { class: "chk" }, chk, " " + l.qty + " × " + nm(l) + " (" + money(l.line_total) + ")");
  }));
  const itemsBox = h("div", { class: "ops-stack" }, h("p", { class: "hint" }, "Select items to move to a new linked sub-check:"), itemList);
  const evenBox = h("div", { class: "ops-stack hidden" }, h("label", null, "Number of Guests"), waysInp, evenOut);
  const btnItems = h("button", { type: "button", class: "btn sm", onclick: () => { mode = "items"; itemsBox.classList.remove("hidden"); evenBox.classList.add("hidden"); } }, "By Items");
  const btnEven = h("button", { type: "button", class: "btn sm grey", onclick: () => { mode = "even"; evenBox.classList.remove("hidden"); itemsBox.classList.add("hidden"); } }, "Evenly");

  return dlg({
    title: "Split Bill — Table " + d.order.table,
    icon: "⑂", ok: "Split Check",
    body: h("div", { class: "ops-stack" }, h("div", { class: "row" }, btnItems, btnEven), itemsBox, evenBox),
    valid: () => mode === "even" || (pick.size > 0 && pick.size < active.length),
    onOk: async () => {
      if (mode === "even") { calcEven(); return true; }
      const r = await api("POST", "/orders/" + d.order.id + "/split", { mode: "items", line_ids: [...pick] });
      flash($("#err"), "Split created: Table " + r.child_table + " (#" + r.child_order_id + ")", true);
      show(d.order.id);
    },
  });
}

async function reqBill(o) {
  try { await api("POST", "/orders/" + o.id + "/request-bill", {}); flash($("#err"), "Table " + o.table + " marked Bill Requested.", true); }
  catch (e) { flash($("#err"), e.message); }
}

const moveT = o => {
  let pick = ""; const grid = h("div", { class: "tpick" }), info = h("p", { class: "hint" }, "Pick an available table.");
  ST.tables.forEach(t => { if (t.label === o.table || t.inactive) return; const b = h("button", { type: "button", class: t.free ? "" : "occ", "aria-pressed": "false", onclick: () => { pick = t.label; grid.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", String(x === b))); info.textContent = t.free ? "Transfer to Table " + t.label + " (KDS updates live)." : "⚠ Table " + t.label + " is occupied."; } }, h("b", null, t.label), h("small", null, t.free ? "free" : "occupied")); grid.append(b); });
  return dlg({ title: "Transfer Table " + o.table, desc: "Choose destination table. Kitchen/Bar tickets update live.", icon: "⇄", body: h("div", null, grid, info), ok: "Transfer", valid: () => !!pick, onOk: async () => { order(await api("POST", "/orders/" + o.id + "/transfer-table", { table: pick })); } });
};

async function cancel(d) {
  const o = d.order, T = d.totals, n = d.lines.filter(l => !l.voided).length;
  const isPostPrep = d.prep_state && !d.prep_state.pre_prep;
  const rf = buildReasonFields();
  const pin = h("input", { type: "password", inputmode: "numeric", maxlength: 6, autocomplete: "off", placeholder: "Manager/Admin PIN" });
  const disp = h("select", null,
    h("option", { value: "waste" }, "Waste (started in kitchen — do NOT restock)"),
    h("option", { value: "restock" }, "Restock (untouched / unopened)")
  );
  return dlg({
    title: "Cancel Bill #" + o.id + " (Table " + o.table + ")?",
    desc: isPostPrep
      ? "⚠ Post-prep bill (" + d.prep_state.started_statuses.join(", ") + "): Manager PIN & stock disposition are REQUIRED."
      : "Pre-prep bill: ingredients will be restocked automatically.",
    danger: true, icon: "!", ok: "Cancel Bill",
    body: h("div", { class: "ops-stack" },
      h("div", { class: "dlg-sum" }, h("div", null, h("span", null, "Items"), h("b", null, n)), h("div", null, h("span", null, "Value"), h("b", null, money(T.total) + " " + ST.settings.currency))),
      rf.el,
      isPostPrep ? [h("label", null, "Stock Disposition"), disp, h("label", null, "Manager PIN (required)"), pin] : null
    ),
    valid: () => rf.valid() && (!isPostPrep || /^\d{4,6}$/.test(pin.value)),
    onOk: async () => {
      await api("POST", "/orders/" + o.id + "/cancel", {
        reason: rf.value(),
        manager_pin: isPostPrep ? pin.value : undefined,
        stock_disposition: isPostPrep ? disp.value : undefined,
      });
      grid();
    },
  });
}

function receipt(d) {
  const o = d.order, T = d.totals, c = d.cafe, paid = o.status === "paid";
  const dt = new Date(paid ? o.paid_at : Date.now()).toLocaleString("en-GB", { timeZone: "Africa/Addis_Ababa" });
  return h("div", { class: "rcpt" },
    h("img", { class: "lg", src: c.logo, alt: "" }), h("h4", null, c.name),
    c.address ? h("div", { class: "c" }, c.address) : null, c.phone ? h("div", { class: "c" }, c.phone) : null, h("hr"),
    h("div", null, paid ? "Receipt #" + o.receipt_no : "BILL (not paid)"),
    h("div", null, "Table: " + o.table + (o.guest_count > 1 ? " · Guests: " + o.guest_count : "")),
    h("div", null, dt + " (EAT)"),
    o.waiter_name ? h("div", null, "Waiter: " + o.waiter_name) : null,
    paid && o.paid_by ? h("div", null, "Collected by: " + o.paid_by) : null, h("hr"),
    h("table", null, d.lines.filter(l => !l.voided).map(l => h("tr", null, h("td", null, l.qty + " × " + nm(l) + (l.comped ? " [COMP]" : "") + (l.note ? " (" + l.note + ")" : "")), h("td", { class: "n" }, l.comped ? "0" : money(l.line_total))))), h("hr"),
    h("table", null,
      h("tr", null, h("td", null, "Subtotal"), h("td", { class: "n" }, money(T.subtotal))),
      Number(T.discount_amount || 0) > 0 ? h("tr", null, h("td", null, "Discount"), h("td", { class: "n" }, "−" + fmtMoney(T.discount_amount))) : null,
      T.service_pct ? h("tr", null, h("td", null, "Service " + T.service_pct + "%"), h("td", { class: "n" }, money(T.service))) : null,
      T.vat_pct ? h("tr", null, h("td", null, "VAT " + T.vat_pct + "%"), h("td", { class: "n" }, money(T.vat))) : null,
      h("tr", { class: "g" }, h("td", null, h("b", null, "BILL TOTAL " + c.currency)), h("td", { class: "n" }, h("b", null, fmtMoney(T.total)))),
      Number(o.tip_amount || 0) > 0 ? h("tr", null, h("td", null, "Tip" + (o.tip_waiter_name ? " (" + o.tip_waiter_name + ")" : "")), h("td", { class: "n" }, fmtMoney(o.tip_amount))) : null,
      Number(o.tip_amount || 0) > 0 ? h("tr", null, h("td", null, h("b", null, "TOTAL PAID")), h("td", { class: "n" }, h("b", null, fmtMoney(Number(T.total) + Number(o.tip_amount))))) : null
    ),
    paid ? [
      h("div", null, "Paid by: " + mLabel(o.payment_method || o.method)),
      Array.isArray(o.payment_breakdown) && o.payment_breakdown.length ? o.payment_breakdown.map(p => h("div", null, "  · " + mLabel(p.method) + ": " + fmtMoney(p.amount) + " " + c.currency)) : null,
      o.tendered != null ? h("div", null, "Tendered " + money(o.tendered) + " · Change " + money(o.change_given)) : null,
      Number(o.refund_amount || 0) > 0 ? h("div", null, "REFUNDED: −" + fmtMoney(o.refund_amount) + " " + c.currency) : null,
    ] : null,
    h("hr"), h("div", { class: "c" }, c.footer)
  );
}

function bill(d) {
  document.body.classList.add("rcpt-open");
  const p = dlg({ title: d.order.status === "paid" ? "Receipt #" + d.order.receipt_no : "Bill — table " + d.order.table, icon: "🧾", body: h("div", { class: "rcpt-wrap" }, receipt(d), d.kitchen ? kTimingView(d.kitchen.timing) : null), ok: "Print", cancel: "Close", onOk: async () => { window.print(); return true; } });
  p.then(() => document.body.classList.remove("rcpt-open"));
  return p;
}

function managerAuth(d) {
  const pin = h("input", { type: "password", inputmode: "numeric", maxlength: 6, autocomplete: "off", "aria-label": "Manager PIN", placeholder: "••••••" });
  return dlg({ title: "Manager takes payment", desc: "Enter admin PIN to authorise this payment.", icon: "🔑", body: h("div", null, h("label", null, "Manager PIN"), pin), ok: "Authorise", valid: () => /^\d{4,6}$/.test(pin.value),
    onOk: async () => { const r = await api("POST", "/manager-auth", { order_id: d.order.id, pin: pin.value }); pin.value = ""; return r.token; } });
}

function pay(d, mgrToken) {
  const T = d.totals, cur = ST.settings.currency, mgrOnly = ST.payment_mode === "manager" && !mgrToken;
  if (mgrOnly) return managerAuth(d).then(t => { if (t) pay(d, t); });

  let tipAmt = 0, activeTipBtn = "0";
  const tipCustom = h("input", { type: "number", inputmode: "decimal", min: 0, step: "1", value: "0", class: "hidden", placeholder: "Custom tip ETB" });
  const tipValLbl = h("b", { class: "ops-accent" }, "0 " + cur);
  const dueLbl = h("b", null, fmtMoney(T.total) + " " + cur);
  const payable = () => Math.round((Number(T.total) + tipAmt) * 100) / 100;

  const meth = h("select", { id: "pm", "aria-label": "Payment method" },
    ["cash", "telebirr", "cbe_birr", "card", "split"].map(x => h("option", { value: x }, mLabel(x)))
  );
  const ten = h("input", { id: "tend", type: "number", inputmode: "decimal", min: 0, value: T.total });
  const chg = h("b", null, "0");
  const cashrow = h("div", { id: "cashrow" }, h("label", { for: "tend" }, "Amount tendered"), ten, h("p", null, "Change: ", chg, " " + cur));

  // Split payment inputs
  const sp1M = h("select", null, ["cash", "telebirr", "cbe_birr", "card"].map(x => h("option", { value: x, selected: x === "cash" }, mLabel(x))));
  const sp1A = h("input", { type: "number", inputmode: "decimal", min: 0, value: String(Math.round(T.total / 2)) });
  const sp2M = h("select", null, ["cash", "telebirr", "cbe_birr", "card"].map(x => h("option", { value: x, selected: x === "telebirr" }, mLabel(x))));
  const sp2A = h("input", { type: "number", inputmode: "decimal", min: 0, value: String(T.total - Math.round(T.total / 2)) });
  const spRem = h("span", { class: "hint" });
  const splitBox = h("div", { class: "ops-stack hidden" },
    h("div", { class: "ops-split-row" }, sp1M, sp1A),
    h("div", { class: "ops-split-row" }, sp2M, sp2A),
    spRem
  );

  const upd = () => {
    const due = payable();
    tipValLbl.textContent = fmtMoney(tipAmt) + " " + cur;
    dueLbl.textContent = fmtMoney(due) + " " + cur;
    chg.textContent = fmtMoney(Math.max(0, Number(ten.value || 0) - due));
    cashrow.classList.toggle("hidden", meth.value !== "cash");
    splitBox.classList.toggle("hidden", meth.value !== "split");
    if (meth.value === "split") {
      const rem = Math.round((due - Number(sp1A.value || 0) - Number(sp2A.value || 0)) * 100) / 100;
      spRem.textContent = rem === 0 ? "✔ Split matches total due" : "Remaining to allocate: " + fmtMoney(rem) + " " + cur;
    }
  };

  const tipBtns = [["0", "No Tip"], ["5", "5%"], ["10", "10%"], ["15", "15%"], ["custom", "Custom"]].map(([k, lbl]) => {
    const btn = h("button", { type: "button", class: "ops-tip-btn" + (k === "0" ? " on" : ""), onclick: () => {
      activeTipBtn = k;
      tipRow.querySelectorAll(".ops-tip-btn").forEach(x => x.classList.toggle("on", x === btn));
      tipCustom.classList.toggle("hidden", k !== "custom");
      if (k === "custom") tipAmt = Math.max(0, Number(tipCustom.value || 0));
      else tipAmt = Math.round((Number(T.total) * Number(k) / 100) * 100) / 100;
      if (meth.value === "cash") ten.value = payable();
      upd();
    } }, lbl);
    return btn;
  });
  const tipRow = h("div", { class: "ops-tip-row" }, tipBtns);
  tipCustom.addEventListener("input", () => { if (activeTipBtn === "custom") { tipAmt = Math.max(0, Number(tipCustom.value || 0)); if (meth.value === "cash") ten.value = payable(); upd(); } });
  meth.addEventListener("change", () => { if (meth.value === "cash") ten.value = payable(); upd(); });
  ten.addEventListener("input", upd);
  sp1A.addEventListener("input", () => { sp2A.value = Math.max(0, Math.round((payable() - Number(sp1A.value || 0)) * 100) / 100); upd(); });
  sp2A.addEventListener("input", upd);

  const mgrBtn = mgrToken ? null : h("button", { type: "button", class: "btn sec sm", onclick: async e => { const t = await managerAuth(d); if (t) { e.target.closest(".dlg-back").querySelector(".dlg-actions .btn.grey").click(); setTimeout(() => pay(d, t), 250); } } }, "Manager takes payment");
  const body = h("div", { class: "ops-stack" },
    mgrToken ? h("p", { class: "msg okm" }, "✔ Manager authorised.") : null,
    h("div", { class: "dlg-sum" },
      h("div", null, h("span", null, "Bill Total"), h("b", null, fmtMoney(T.total) + " " + cur)),
      h("div", null, h("span", null, "Tip"), tipValLbl),
      h("div", null, h("b", null, "TOTAL DUE"), dueLbl)
    ),
    h("label", null, "Tip (Waiter: " + (d.order.waiter_name || "Counter") + ")"),
    tipRow, tipCustom,
    h("label", { for: "pm" }, "Payment Method"), meth, cashrow, splitBox,
    mgrBtn ? h("p", null, mgrBtn) : null
  );
  setTimeout(upd, 0);
  return dlg({
    title: "Checkout — Table " + d.order.table, icon: "$", body, ok: "Confirm Payment & Close",
    valid: () => {
      const due = payable();
      if (meth.value === "cash") return Number(ten.value) + 0.01 >= due;
      if (meth.value === "split") return Math.abs(Number(sp1A.value || 0) + Number(sp2A.value || 0) - due) <= 0.05 && Number(sp1A.value) > 0 && Number(sp2A.value) > 0;
      return true;
    },
    onOk: async () => {
      const payload = {
        payment_method: meth.value,
        method: meth.value,
        tip_amount: tipAmt,
        tendered: meth.value === "cash" ? Number(ten.value) : undefined,
        payment_breakdown: meth.value === "split" ? [{ method: sp1M.value, amount: Number(sp1A.value) }, { method: sp2M.value, amount: Number(sp2A.value) }] : undefined,
        manager_token: mgrToken || undefined,
      };
      const r = await api("POST", "/orders/" + d.order.id + "/pay", payload);
      CUR = r; order(r); setTimeout(() => bill(r), 250);
    },
  });
}

function refundFromReceipt(x) {
  const amt = h("input", { type: "number", inputmode: "decimal", min: 0.01, max: x.total, step: "0.01", value: x.total });
  const pin = h("input", { type: "password", inputmode: "numeric", maxlength: 6, autocomplete: "off", placeholder: "Manager/Admin PIN" });
  const restock = h("input", { type: "checkbox" });
  const rf = buildReasonFields();
  return dlg({
    title: "Refund Receipt #" + x.receipt_no, icon: "↩", danger: true, ok: "Issue Refund",
    body: h("div", { class: "ops-stack" }, h("label", null, "Refund Amount"), amt, rf.el, h("label", { class: "chk" }, restock, " Restock untouched items"), h("label", null, "Manager PIN (required)"), pin),
    valid: () => rf.valid() && Number(amt.value) > 0 && /^\d{4,6}$/.test(pin.value),
    onOk: async () => { await api("POST", "/orders/" + x.id + "/refund", { refund_amount: Number(amt.value), reason: rf.value(), restock: restock.checked, manager_pin: pin.value }); },
  });
}

async function recent() {
  const r = await api("GET", "/receipts");
  return dlg({
    title: "Recent receipts", icon: "🧾", cancel: false, ok: "Close",
    body: r.receipts.length ? h("table", null, r.receipts.map(x => h("tr", null,
      h("td", null, "#" + x.receipt_no), h("td", null, "T" + x.table_label), h("td", null, mLabel(x.method)),
      h("td", { class: "n" }, money(x.total)),
      h("td", { class: "row" },
        h("button", { class: "btn sm sec", type: "button", onclick: async e => { e.target.closest(".dlg-back").querySelector(".dlg-actions .btn").click(); bill(await api("GET", "/orders/" + x.id)); } }, "View"),
        h("button", { class: "btn sm danger", type: "button", onclick: async e => { e.target.closest(".dlg-back").querySelector(".dlg-actions .btn").click(); setTimeout(() => refundFromReceipt(x), 120); } }, "Refund")
      )
    ))) : h("p", null, "No receipts yet.")
  });
}

async function liveRefresh() {
  if (VIEW === "login") return;
  if (document.querySelector(".dlg-back")) return;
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
