/* BARKOT CAFE — Admin Operations Control Center (v10)
   Manager Orders Console, Shifts & Z-Reports, Tips & Staff Performance,
   Voids/Refunds/Waste Audit, and Built-in A-to-Z Operations SOP Guide.
   Strict CSP safe: zero inline scripts or HTML event handlers. */
"use strict";
(function () {
  const esc = s => String(s == null ? "" : s);
  const fmtMoney = n => Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const fmtDt = t => t ? new Date(t).toLocaleString("en-GB", { timeZone: "Africa/Addis_Ababa", dateStyle: "short", timeStyle: "short" }) : "—";
  const todayEat = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  const mLabel = m => ({
    cash: "Cash", telebirr: "Telebirr", cbe_birr: "CBE Birr",
    card: "Card / POS", split: "Split", "mobile money": "Mobile Money",
    mobile_money: "Mobile Money", other: "Other",
  }[String(m || "").toLowerCase()] || (m || "—"));

  const statusPill = (text, kind) => h("span", { class: "ops-pill " + (kind || "neutral") }, text);
  const orderBadge = o => {
    if (Number(o.refund_amount || 0) > 0) return statusPill("Refunded", "danger");
    if (o.status === "paid") return statusPill("Paid", "ok");
    if (o.status === "cancelled") return statusPill("Cancelled", "danger");
    if (o.kds_statuses && o.kds_statuses.includes("ready")) return statusPill("Ready", "copper");
    if (o.kds_statuses && o.kds_statuses.includes("preparing")) return statusPill("Preparing", "warn");
    return statusPill("Open", "info");
  };
  const actionLabel = a => ({
    created: "Order Opened",
    sent_to_kds: "Sent to Kitchen/Bar",
    item_voided: "Item Voided",
    order_canceled: "Order Cancelled",
    manager_override: "Manager Override",
    discount_applied: "Discount Applied",
    comp_applied: "Comp Applied",
    tip_added: "Tip Added",
    table_transferred: "Table Transferred",
    bill_split: "Bill Split",
    paid: "Payment Settled",
    refunded: "Refund Issued",
    shift_opened: "Shift Opened",
    shift_closed: "Shift Closed",
    cash_movement: "Cash Drawer Move",
    bill_requested: "Bill Requested",
    table_cleaned: "Table Cleaned",
  }[a] || a);

  const REASONS = [
    "Customer changed mind",
    "Wrong item entered",
    "Kitchen out of stock / 86",
    "Duplicate ticket",
    "Long wait / service issue",
    "Quality issue / remake",
    "Manager comp / VIP",
    "Other (specify)",
  ];

  function reasonPicker(defaultReason) {
    const sel = h("select", { "aria-label": "Reason code" },
      REASONS.map(r => h("option", { value: r, selected: r === defaultReason }, r))
    );
    const custom = h("input", { type: "text", maxlength: 160, placeholder: "Specify details (required for Other)…" });
    const wrap = h("div", { class: "ops-stack" }, h("label", null, "Reason Code"), sel, custom);
    return {
      el: wrap,
      value: () => {
        const s = sel.value, c = custom.value.trim();
        if (s === "Other (specify)") return c;
        return c ? s + ": " + c : s;
      },
      valid: () => sel.value !== "Other (specify)" || custom.value.trim().length > 0,
    };
  }

  /* ---- 1. Manager Orders Console ---- */
  async function renderOrders(body, err, api) {
    const state = { status: "", method: "", q: "", from: "", to: "" };
    const statusSel = h("select", { "aria-label": "Filter status" },
      [["", "All Statuses"], ["open", "Open"], ["preparing", "Preparing"], ["ready", "Ready"], ["paid", "Paid"], ["cancelled", "Cancelled"], ["refunded", "Refunded"]]
        .map(([v, l]) => h("option", { value: v }, l))
    );
    const methSel = h("select", { "aria-label": "Filter payment method" },
      [["", "All Methods"], ["cash", "Cash"], ["telebirr", "Telebirr"], ["cbe_birr", "CBE Birr"], ["card", "Card / POS"], ["split", "Split"]]
        .map(([v, l]) => h("option", { value: v }, l))
    );
    const qInp = h("input", { type: "search", placeholder: "Search #id, receipt, table, waiter…", class: "ops-search" });
    const fromInp = h("input", { type: "date", "aria-label": "From date" });
    const toInp = h("input", { type: "date", "aria-label": "To date" });
    const listWrap = h("div");
    const kpiWrap = h("div", { class: "ops-kpis" });

    async function load() {
      err.replaceChildren();
      const qs = new URLSearchParams();
      if (state.status) qs.set("status", state.status);
      if (state.method) qs.set("method", state.method);
      if (state.q) qs.set("q", state.q);
      if (state.from) qs.set("from", state.from);
      if (state.to) qs.set("to", state.to);
      try {
        const res = await api("GET", "/orders?" + qs.toString());
        const rows = res.orders || [];
        const paid = rows.filter(o => o.status === "paid");
        const sales = paid.reduce((a, o) => a + Number(o.total || 0), 0);
        const tips = paid.reduce((a, o) => a + Number(o.tip_amount || 0), 0);
        const openN = rows.filter(o => o.status === "open").length;
        const cancN = rows.filter(o => o.status === "cancelled").length;
        const refSum = rows.reduce((a, o) => a + Number(o.refund_amount || 0), 0);
        kpiWrap.replaceChildren(
          h("div", { class: "ops-kpi" }, h("span", null, "Orders Shown"), h("b", null, rows.length)),
          h("div", { class: "ops-kpi" }, h("span", null, "Open Bills"), h("b", null, openN)),
          h("div", { class: "ops-kpi" }, h("span", null, "Paid Sales"), h("b", null, fmtMoney(sales) + " ETB")),
          h("div", { class: "ops-kpi" }, h("span", null, "Tips Collected"), h("b", { class: "ops-accent" }, fmtMoney(tips) + " ETB")),
          h("div", { class: "ops-kpi" }, h("span", null, "Cancelled / Refunds"), h("b", null, cancN + " · " + fmtMoney(refSum) + " ETB"))
        );

        if (!rows.length) {
          listWrap.replaceChildren(h("div", { class: "panel c" }, h("p", { class: "hint" }, "No orders match these filters.")));
          return;
        }
        listWrap.replaceChildren(
          h("div", { class: "panel ops-table-wrap" },
            h("table", { class: "ops-table" },
              h("thead", null, h("tr", null,
                h("th", null, "Order"), h("th", null, "Table"), h("th", null, "Status"),
                h("th", null, "Waiter"), h("th", null, "Items"), h("th", { class: "n" }, "Total"),
                h("th", { class: "n" }, "Tip"), h("th", null, "Payment"), h("th", null, "Time (EAT)"), h("th", null, "")
              )),
              h("tbody", null, rows.map(o =>
                h("tr", { class: "ops-row-click", onclick: () => inspectOrder(o.id, api, err, load) },
                  h("td", null, h("b", null, "#" + o.id), o.receipt_no ? h("div", { class: "hint" }, "Rcpt #" + o.receipt_no) : null),
                  h("td", null, h("b", null, "T" + o.table), o.guest_count > 1 ? h("div", { class: "hint" }, o.guest_count + " guests") : null),
                  h("td", null, orderBadge(o), o.void_count > 0 ? h("span", { class: "tag" }, o.void_count + " void") : null),
                  h("td", null, o.waiter_name || "—"),
                  h("td", null, o.item_count),
                  h("td", { class: "n" }, h("b", null, fmtMoney(o.total))),
                  h("td", { class: "n" }, o.tip_amount > 0 ? h("span", { class: "ops-accent" }, fmtMoney(o.tip_amount)) : "—"),
                  h("td", null, o.payment_method ? mLabel(o.payment_method) : "—"),
                  h("td", { class: "hint" }, fmtDt(o.paid_at || o.cancelled_at || o.opened_at)),
                  h("td", null, h("button", { type: "button", class: "btn sm sec", onclick: ev => { ev.stopPropagation(); inspectOrder(o.id, api, err, load); } }, "Inspect"))
                )
              ))
            )
          )
        );
      } catch (e) { flash(err, e.message); }
    }

    const applyBtn = h("button", { type: "button", class: "btn sm", onclick: () => {
      state.status = statusSel.value; state.method = methSel.value; state.q = qInp.value.trim();
      state.from = fromInp.value; state.to = toInp.value; load();
    } }, "Filter");
    const resetBtn = h("button", { type: "button", class: "btn sm grey", onclick: () => {
      statusSel.value = methSel.value = qInp.value = fromInp.value = toInp.value = "";
      state.status = state.method = state.q = state.from = state.to = ""; load();
    } }, "Reset");
    statusSel.addEventListener("change", () => { state.status = statusSel.value; load(); });
    methSel.addEventListener("change", () => { state.method = methSel.value; load(); });
    qInp.addEventListener("keydown", e => { if (e.key === "Enter") { state.q = qInp.value.trim(); load(); } });

    body.replaceChildren(
      kpiWrap,
      h("div", { class: "panel ops-filters" }, qInp, statusSel, methSel, fromInp, toInp, applyBtn, resetBtn),
      listWrap
    );
    await load();
  }

  async function inspectOrder(orderId, api, err, onChanged) {
    let d;
    try { d = await api("GET", "/orders/" + orderId); }
    catch (e) { return flash(err, e.message); }
    const o = d.order, T = d.totals, cur = d.cafe.currency || "ETB";

    const closeModal = btnEl => { const back = btnEl.closest(".dlg-back"); if (back) back.querySelector(".dlg-actions .btn").click(); };

    const doCancel = async ev => {
      closeModal(ev.target);
      const rp = reasonPicker("Customer changed mind");
      const disp = h("select", { "aria-label": "Stock disposition" },
        h("option", { value: "waste" }, "Waste (started in kitchen — do NOT restock)"),
        h("option", { value: "restock" }, "Restock (untouched/unopened — return stock)")
      );
      const ok = await dlg({
        title: "Cancel Order #" + o.id + " (Table " + o.table + ")",
        desc: d.prep_state && !d.prep_state.pre_prep
          ? "Post-prep order (" + d.prep_state.started_statuses.join(", ") + "). Manager override is recorded in the audit log."
          : "Pre-prep order. Ingredients will be restocked automatically.",
        icon: "!", danger: true, ok: "Confirm Cancel",
        body: h("div", { class: "ops-stack" }, rp.el, d.prep_state && !d.prep_state.pre_prep ? h("div", null, h("label", null, "Stock Disposition"), disp) : null),
        valid: () => rp.valid(),
        onOk: async () => api("POST", "/orders/" + o.id + "/cancel", { reason: rp.value(), stock_disposition: disp.value }),
      });
      if (ok) { flash(err, "Order #" + o.id + " cancelled.", true); onChanged(); }
    };

    const doDiscount = async ev => {
      closeModal(ev.target);
      const tp = h("select", null,
        h("option", { value: "percent" }, "Percentage (%)"),
        h("option", { value: "fixed" }, "Fixed Amount (" + cur + ")"),
        h("option", { value: "comp" }, "100% Comp (Free)")
      );
      const val = h("input", { type: "number", min: 0, value: "10", step: "0.5" });
      const rp = reasonPicker("Manager comp / VIP");
      tp.addEventListener("change", () => { val.disabled = tp.value === "comp"; });
      const ok = await dlg({
        title: "Discount / Comp Order #" + o.id,
        icon: "%", ok: "Apply Discount",
        body: h("div", { class: "ops-stack" }, h("label", null, "Discount Type"), tp, h("label", null, "Value"), val, rp.el),
        valid: () => rp.valid() && (tp.value === "comp" || Number(val.value) >= 0),
        onOk: async () => api("POST", "/orders/" + o.id + "/discount", { type: tp.value, value: Number(val.value || 0), reason: rp.value() }),
      });
      if (ok) { flash(err, "Discount applied to #" + o.id, true); onChanged(); inspectOrder(o.id, api, err, onChanged); }
    };

    const doRefund = async ev => {
      closeModal(ev.target);
      const maxRef = Math.max(0, Math.round((Number(T.total || 0) + Number(o.tip_amount || 0) - Number(o.refund_amount || 0)) * 100) / 100);
      const amt = h("input", { type: "number", min: 0.01, max: maxRef, step: "0.01", value: maxRef });
      const restockChk = h("input", { type: "checkbox" });
      const rp = reasonPicker("Quality issue / remake");
      const ok = await dlg({
        title: "Refund Order #" + o.id,
        desc: "Max refundable: " + fmtMoney(maxRef) + " " + cur + ". Logged to audit trail & adjusts shift cash.",
        icon: "↩", danger: true, ok: "Issue Refund",
        body: h("div", { class: "ops-stack" },
          h("label", null, "Refund Amount (" + cur + ")"), amt,
          rp.el,
          h("label", { class: "chk" }, restockChk, " Return untouched items to inventory")
        ),
        valid: () => rp.valid() && Number(amt.value) > 0 && Number(amt.value) <= maxRef,
        onOk: async () => api("POST", "/orders/" + o.id + "/refund", { refund_amount: Number(amt.value), reason: rp.value(), restock: restockChk.checked }),
      });
      if (ok) { flash(err, "Refund issued on #" + o.id, true); onChanged(); inspectOrder(o.id, api, err, onChanged); }
    };

    const doTransfer = async ev => {
      closeModal(ev.target);
      const tInp = h("input", { type: "text", placeholder: "New table label (e.g. 5)", maxlength: 20 });
      const ok = await dlg({
        title: "Transfer Table — Order #" + o.id,
        desc: "Currently on Table " + o.table + ". Kitchen/Bar KDS updates live.",
        icon: "⇄", ok: "Transfer",
        body: h("div", { class: "ops-stack" }, h("label", null, "Destination Table"), tInp),
        valid: () => tInp.value.trim().length > 0,
        onOk: async () => api("POST", "/orders/" + o.id + "/transfer-table", { table: tInp.value.trim() }),
      });
      if (ok) { flash(err, "Order #" + o.id + " transferred.", true); onChanged(); inspectOrder(o.id, api, err, onChanged); }
    };

    const doPrintReceipt = () => {
      const pre = h("pre", { class: "rcpt" }, d.receipt_text || "No receipt");
      document.body.classList.add("rcpt-open");
      dlg({ title: "Receipt #" + (o.receipt_no || o.id), icon: "🧾", body: h("div", { class: "rcpt-wrap" }, pre), ok: "Print", cancel: "Close", onOk: async () => { window.print(); return true; } })
        .then(() => document.body.classList.remove("rcpt-open"));
    };

    const voidSingleItem = async (line, ev) => {
      closeModal(ev.target);
      const rp = reasonPicker("Quality issue / remake");
      const disp = h("select", null,
        h("option", { value: "waste" }, "Waste (do NOT restock)"),
        h("option", { value: "restock" }, "Restock (untouched)")
      );
      const ok = await dlg({
        title: "Void Item: " + (line.name_en || line.name_om),
        icon: "×", danger: true, ok: "Void Item",
        body: h("div", { class: "ops-stack" }, rp.el, h("label", null, "Stock Disposition"), disp),
        valid: () => rp.valid(),
        onOk: async () => api("POST", "/orders/" + o.id + "/void-item", { line_id: line.id, reason: rp.value(), stock_disposition: disp.value }),
      });
      if (ok) { flash(err, "Item voided.", true); onChanged(); inspectOrder(o.id, api, err, onChanged); }
    };

    const splitNote = Array.isArray(o.payment_breakdown) && o.payment_breakdown.length
      ? " (" + o.payment_breakdown.map(p => mLabel(p.method) + ": " + fmtMoney(p.amount)).join(" + ") + ")"
      : "";

    const bodyEl = h("div", { class: "ops-inspector" },
      h("div", { class: "kvs" },
        h("div", { class: "kv" }, h("span", null, "Status"), h("b", null, o.status.toUpperCase() + (o.refund_amount > 0 ? " (REFUNDED)" : ""))),
        h("div", { class: "kv" }, h("span", null, "Table / Guests"), h("b", null, "T" + o.table + " · " + (o.guest_count || 1) + " guest(s)")),
        h("div", { class: "kv" }, h("span", null, "Waiter"), h("b", null, o.waiter_name || "—")),
        h("div", { class: "kv" }, h("span", null, "Payment"), h("b", null, (o.payment_method ? mLabel(o.payment_method) : "Unpaid") + splitNote))
      ),
      h("div", { class: "row ops-actions-row" },
        o.status === "open" ? h("button", { type: "button", class: "btn sm sec", onclick: doDiscount }, "Discount / Comp") : null,
        o.status === "open" ? h("button", { type: "button", class: "btn sm sec", onclick: doTransfer }, "Transfer Table") : null,
        o.status === "open" ? h("button", { type: "button", class: "btn sm danger", onclick: doCancel }, "Cancel Order") : null,
        o.status === "paid" && Number(o.refund_amount || 0) < Number(T.total || 0) + Number(o.tip_amount || 0)
          ? h("button", { type: "button", class: "btn sm danger", onclick: doRefund }, "Issue Refund") : null,
        h("button", { type: "button", class: "btn sm grey", onclick: doPrintReceipt }, "Print Receipt")
      ),
      h("h4", null, "Order Items"),
      h("div", { class: "ops-lines" }, d.lines.map(l =>
        h("div", { class: "ops-line" + (l.voided ? " void" : "") },
          h("div", null,
            h("b", null, l.qty + " × " + (l.name_en || l.name_om)),
            l.comped ? h("span", { class: "ops-pill warn" }, "COMP") : null,
            l.voided ? h("span", { class: "ops-pill danger" }, "VOID · " + (l.stock_disposition || "none")) : null,
            l.note ? h("div", { class: "hint" }, "Note: " + l.note) : null,
            l.void_reason ? h("div", { class: "hint" }, "Void reason: " + l.void_reason + (l.approved_by ? " (by " + l.approved_by + ")" : "")) : null
          ),
          h("div", { class: "row" },
            h("b", null, l.comped ? "0" : fmtMoney(l.line_total)),
            o.status === "open" && !l.voided ? h("button", { type: "button", class: "btn sm danger", onclick: ev => voidSingleItem(l, ev) }, "Void") : null
          )
        )
      )),
      h("div", { class: "dlg-sum ops-fin" },
        h("div", null, h("span", null, "Subtotal"), h("span", null, fmtMoney(T.subtotal) + " " + cur)),
        Number(T.discount_amount || 0) > 0 ? h("div", null, h("span", null, "Discount" + (o.discount_reason ? " (" + o.discount_reason + ")" : "")), h("span", null, "-" + fmtMoney(T.discount_amount) + " " + cur)) : null,
        Number(T.service || 0) > 0 ? h("div", null, h("span", null, "Service (" + T.service_pct + "%)"), h("span", null, fmtMoney(T.service) + " " + cur)) : null,
        Number(T.vat || 0) > 0 ? h("div", null, h("span", null, "VAT (" + T.vat_pct + "%)"), h("span", null, fmtMoney(T.vat) + " " + cur)) : null,
        h("div", null, h("b", null, "Bill Total"), h("b", null, fmtMoney(T.total) + " " + cur)),
        Number(o.tip_amount || 0) > 0 ? h("div", null, h("span", null, "Tip (" + (o.tip_waiter_name || "Waiter") + ")"), h("b", { class: "ops-accent" }, fmtMoney(o.tip_amount) + " " + cur)) : null,
        Number(o.refund_amount || 0) > 0 ? h("div", null, h("span", null, "Refunded (" + (o.refund_reason || "") + ")"), h("b", { class: "ops-danger" }, "-" + fmtMoney(o.refund_amount) + " " + cur)) : null
      ),
      h("h4", null, "Audit Timeline"),
      (d.audit_logs && d.audit_logs.length)
        ? h("div", { class: "ops-timeline" }, d.audit_logs.map(ev =>
            h("div", { class: "ops-tl-item" },
              h("div", { class: "ops-tl-head" }, h("b", null, actionLabel(ev.action)), h("span", { class: "hint" }, fmtDt(ev.created_at))),
              h("div", { class: "hint" },
                esc(ev.actor_name || ev.actor_role),
                ev.approved_by ? " · Approved by " + ev.approved_by : "",
                ev.reason ? " · " + ev.reason : "",
                ev.amount_delta ? " · " + (ev.amount_delta > 0 ? "+" : "") + fmtMoney(ev.amount_delta) + " " + cur : ""
              )
            )
          ))
        : h("p", { class: "hint" }, "No audit events recorded yet for this order.")
    );

    dlg({ title: "Order #" + o.id + (o.receipt_no ? " · Receipt #" + o.receipt_no : ""), icon: "📋", body: bodyEl, ok: "Close", cancel: false });
  }

  /* ---- 2. Shifts & Z-Reports ---- */
  async function renderShifts(body, err, api) {
    try {
      const res = await api("GET", "/shifts");
      const open = res.open_shift, shifts = res.shifts || [];
      const openCard = open
        ? h("div", { class: "panel ops-shift-active" },
            h("div", { class: "adm-toolbar" },
              h("div", null, statusPill("OPEN SHIFT #" + open.shift_id, "ok"), h("h3", null, open.cashier_name + " · Opened " + fmtDt(open.opened_at))),
              h("button", { type: "button", class: "btn sm sec", onclick: () => viewZReport(open.shift_id, api, err) }, "Live X-Report")
            ),
            h("div", { class: "ops-kpis" },
              h("div", { class: "ops-kpi" }, h("span", null, "Opening Float"), h("b", null, fmtMoney(open.opening_cash) + " ETB")),
              h("div", { class: "ops-kpi" }, h("span", null, "Expected Cash"), h("b", null, fmtMoney(open.expected_cash) + " ETB")),
              h("div", { class: "ops-kpi" }, h("span", null, "Total Sales"), h("b", null, fmtMoney(open.total_sales) + " ETB")),
              h("div", { class: "ops-kpi" }, h("span", null, "Total Tips"), h("b", { class: "ops-accent" }, fmtMoney(open.total_tips) + " ETB")),
              h("div", { class: "ops-kpi" }, h("span", null, "Bills Closed"), h("b", null, open.bills_count))
            )
          )
        : h("div", { class: "panel" }, h("p", { class: "hint" }, "No active shift right now. Open a shift from Cashier POS (/cashier/)."));

      const hist = shifts.length
        ? h("div", { class: "panel ops-table-wrap" },
            h("table", { class: "ops-table" },
              h("thead", null, h("tr", null,
                h("th", null, "Shift"), h("th", null, "Cashier"), h("th", null, "Status"),
                h("th", null, "Opened"), h("th", null, "Closed"),
                h("th", { class: "n" }, "Sales"), h("th", { class: "n" }, "Tips"),
                h("th", { class: "n" }, "Expected"), h("th", { class: "n" }, "Counted"),
                h("th", { class: "n" }, "Variance"), h("th", null, "")
              )),
              h("tbody", null, shifts.map(sh => {
                const v = sh.cash_variance == null ? null : Number(sh.cash_variance);
                return h("tr", null,
                  h("td", null, h("b", null, "#" + sh.id)),
                  h("td", null, sh.cashier_name),
                  h("td", null, statusPill(sh.status.toUpperCase(), sh.status === "open" ? "ok" : "neutral")),
                  h("td", { class: "hint" }, fmtDt(sh.opened_at)),
                  h("td", { class: "hint" }, fmtDt(sh.closed_at)),
                  h("td", { class: "n" }, fmtMoney(sh.total_sales)),
                  h("td", { class: "n" }, fmtMoney(sh.total_tips)),
                  h("td", { class: "n" }, fmtMoney(sh.expected_cash)),
                  h("td", { class: "n" }, sh.counted_cash == null ? "—" : fmtMoney(sh.counted_cash)),
                  h("td", { class: "n" }, v == null ? "—" : statusPill((v > 0 ? "+" : "") + fmtMoney(v), v === 0 ? "ok" : Math.abs(v) <= 50 ? "warn" : "danger")),
                  h("td", null, h("button", { type: "button", class: "btn sm sec", onclick: () => viewZReport(sh.id, api, err) }, "Z-Report"))
                );
              }))
            )
          )
        : h("div", { class: "panel" }, h("p", { class: "hint" }, "No shifts recorded yet."));

      body.replaceChildren(openCard, hist);
    } catch (e) { flash(err, e.message); }
  }

  async function viewZReport(shiftId, api, err) {
    try {
      const r = await api("GET", "/shifts/" + shiftId + "/zreport");
      const z = r.zreport;
      const ps = z.payment_summary || {};
      const reportEl = h("div", { class: "ops-zreport" },
        h("h3", null, "BARKOT CAFE — " + (z.status === "closed" ? "Z-Report" : "X-Report") + " (Shift #" + z.shift_id + ")"),
        h("p", { class: "hint" }, "Cashier: " + z.cashier_name + " · Opened: " + fmtDt(z.opened_at) + (z.closed_at ? " · Closed: " + fmtDt(z.closed_at) : "")),
        h("div", { class: "dlg-sum" },
          h("div", null, h("span", null, "Bills Closed"), h("b", null, z.bills_count)),
          h("div", null, h("span", null, "Total Sales (excl. tips)"), h("b", null, fmtMoney(z.total_sales) + " ETB")),
          h("div", null, h("span", null, "Total Tips"), h("b", { class: "ops-accent" }, fmtMoney(z.total_tips) + " ETB")),
          h("div", null, h("span", null, "Total Discounts"), h("span", null, fmtMoney(z.total_discounts) + " ETB")),
          h("div", null, h("span", null, "Voids (" + (z.voids_count || 0) + ")"), h("span", null, fmtMoney(z.total_voids) + " ETB")),
          h("div", null, h("span", null, "Refunds"), h("span", null, fmtMoney(z.total_refunds) + " ETB")),
          h("div", null, h("span", null, "Est. Kitchen Waste"), h("span", null, fmtMoney(z.total_waste_est) + " ETB"))
        ),
        h("h4", null, "Cash Drawer Reconciliation"),
        h("div", { class: "dlg-sum" },
          h("div", null, h("span", null, "Opening Float"), h("span", null, fmtMoney(z.opening_cash) + " ETB")),
          h("div", null, h("span", null, "Cash Sales + Cash Tips"), h("span", null, "+" + fmtMoney(z.cash_collected) + " ETB")),
          h("div", null, h("span", null, "Cash In"), h("span", null, "+" + fmtMoney(z.cash_in) + " ETB")),
          h("div", null, h("span", null, "Cash Out / Petty Cash"), h("span", null, "-" + fmtMoney(z.cash_out) + " ETB")),
          h("div", null, h("span", null, "Tip Payouts"), h("span", null, "-" + fmtMoney(z.tip_payout) + " ETB")),
          h("div", null, h("span", null, "Cash Refunds"), h("span", null, "-" + fmtMoney(z.cash_refunds) + " ETB")),
          h("div", null, h("b", null, "Expected Cash"), h("b", null, fmtMoney(z.expected_cash) + " ETB")),
          z.counted_cash != null ? h("div", null, h("b", null, "Counted Cash"), h("b", null, fmtMoney(z.counted_cash) + " ETB")) : null,
          z.cash_variance != null ? h("div", null, h("b", null, "Over / Short Variance"), h("b", { class: z.cash_variance === 0 ? "" : "ops-danger" }, (z.cash_variance > 0 ? "+" : "") + fmtMoney(z.cash_variance) + " ETB")) : null
        ),
        h("h4", null, "Payments by Method"),
        h("div", { class: "dlg-sum" }, Object.entries(ps).map(([k, v]) =>
          h("div", null, h("span", null, mLabel(k)), h("b", null, fmtMoney(v) + " ETB"))
        )),
        z.tips_by_waiter && z.tips_by_waiter.length
          ? [h("h4", null, "Tips by Waiter"), h("div", { class: "dlg-sum" }, z.tips_by_waiter.map(w => h("div", null, h("span", null, w.waiter_name + " (" + w.orders + " orders)"), h("b", { class: "ops-accent" }, fmtMoney(w.tips) + " ETB"))))]
          : null,
        z.notes ? h("p", { class: "hint" }, "Notes: " + z.notes) : null
      );
      document.body.classList.add("rcpt-open");
      dlg({ title: (z.status === "closed" ? "Z-Report" : "X-Report") + " #" + z.shift_id, icon: "🧾", body: h("div", { class: "rcpt-wrap" }, reportEl), ok: "Print", cancel: "Close", onOk: async () => { window.print(); return true; } })
        .then(() => document.body.classList.remove("rcpt-open"));
    } catch (e) { flash(err, e.message); }
  }

  /* ---- 3. Tips & Staff Performance ---- */
  async function renderTips(body, err, api) {
    const t = todayEat();
    const fromInp = h("input", { type: "date", value: t.slice(0, 8) + "01" });
    const toInp = h("input", { type: "date", value: t });
    const out = h("div");
    async function load() {
      try {
        const res = await api("GET", "/ops/tips?from=" + fromInp.value + "&to=" + toInp.value);
        const rows = res.waiters || [];
        const totalTips = rows.reduce((a, r) => a + r.total_tips, 0);
        const totalSales = rows.reduce((a, r) => a + r.total_sales, 0);
        const totalOrders = rows.reduce((a, r) => a + r.orders_served, 0);
        out.replaceChildren(
          h("div", { class: "ops-kpis" },
            h("div", { class: "ops-kpi" }, h("span", null, "Orders Served"), h("b", null, totalOrders)),
            h("div", { class: "ops-kpi" }, h("span", null, "Total Waiter Sales"), h("b", null, fmtMoney(totalSales) + " ETB")),
            h("div", { class: "ops-kpi" }, h("span", null, "Total Tips Earned"), h("b", { class: "ops-accent" }, fmtMoney(totalTips) + " ETB"))
          ),
          h("div", { class: "panel ops-table-wrap" },
            rows.length ? h("table", { class: "ops-table" },
              h("thead", null, h("tr", null,
                h("th", null, "Waiter"), h("th", { class: "n" }, "Orders"), h("th", { class: "n" }, "Sales (ETB)"),
                h("th", { class: "n" }, "Avg Check"), h("th", { class: "n" }, "Tips Earned"), h("th", { class: "n" }, "Discounts"),
                h("th", { class: "n" }, "Voids"), h("th", { class: "n" }, "Cancels")
              )),
              h("tbody", null, rows.map(w => h("tr", null,
                h("td", null, h("b", null, w.waiter_name)),
                h("td", { class: "n" }, w.orders_served),
                h("td", { class: "n" }, fmtMoney(w.total_sales)),
                h("td", { class: "n" }, fmtMoney(w.avg_check)),
                h("td", { class: "n" }, h("b", { class: "ops-accent" }, fmtMoney(w.total_tips))),
                h("td", { class: "n" }, fmtMoney(w.total_discounts)),
                h("td", { class: "n" }, w.voids_count),
                h("td", { class: "n" }, w.cancels_count)
              )))
            ) : h("p", { class: "hint" }, "No waiter activity in this date range.")
          )
        );
      } catch (e) { flash(err, e.message); }
    }
    body.replaceChildren(
      h("div", { class: "panel ops-filters" }, h("label", null, "From"), fromInp, h("label", null, "To"), toInp, h("button", { type: "button", class: "btn sm", onclick: load }, "Apply")),
      out
    );
    await load();
  }

  /* ---- 4. Voids, Refunds & Waste Audit ---- */
  async function renderAudit(body, err, api) {
    const t = todayEat();
    const fromInp = h("input", { type: "date", value: t.slice(0, 8) + "01" });
    const toInp = h("input", { type: "date", value: t });
    const out = h("div");
    async function load() {
      try {
        const res = await api("GET", "/ops/loss-prevention?from=" + fromInp.value + "&to=" + toInp.value);
        const tot = res.totals || {};
        out.replaceChildren(
          h("div", { class: "ops-kpis" },
            h("div", { class: "ops-kpi" }, h("span", null, "Item Voids"), h("b", null, fmtMoney(tot.voids) + " ETB")),
            h("div", { class: "ops-kpi" }, h("span", null, "Cancelled Orders"), h("b", null, fmtMoney(tot.cancels) + " ETB")),
            h("div", { class: "ops-kpi" }, h("span", null, "Discounts & Comps"), h("b", null, fmtMoney((tot.discounts || 0) + (tot.comps || 0)) + " ETB")),
            h("div", { class: "ops-kpi" }, h("span", null, "Refunds"), h("b", { class: "ops-danger" }, fmtMoney(tot.refunds) + " ETB")),
            h("div", { class: "ops-kpi" }, h("span", null, "Est. Kitchen Waste"), h("b", { class: "ops-warn" }, fmtMoney(tot.waste_est) + " ETB"))
          ),
          h("div", { class: "panel ops-table-wrap" },
            h("h3", null, "Loss Prevention & Manager Override Log"),
            (res.events || []).length ? h("table", { class: "ops-table" },
              h("thead", null, h("tr", null,
                h("th", null, "Time (EAT)"), h("th", null, "Order"), h("th", null, "Action"),
                h("th", null, "Actor"), h("th", null, "Approved By"), h("th", null, "Reason"), h("th", { class: "n" }, "Impact")
              )),
              h("tbody", null, res.events.map(ev => h("tr", null,
                h("td", { class: "hint" }, fmtDt(ev.created_at)),
                h("td", null, ev.order_id ? "#" + ev.order_id : "—"),
                h("td", null, statusPill(actionLabel(ev.action), ev.action === "refunded" || ev.action === "order_canceled" ? "danger" : "warn")),
                h("td", null, esc(ev.actor_name || ev.actor_role)),
                h("td", null, ev.approved_by || "—"),
                h("td", null, ev.reason || "—"),
                h("td", { class: "n" }, fmtMoney(ev.amount_delta))
              )))
            ) : h("p", { class: "hint" }, "No void, cancel, discount, or refund events in this period.")
          ),
          h("div", { class: "panel ops-table-wrap" },
            h("h3", null, "Kitchen & Bar Waste Cost Log"),
            (res.waste_movements || []).length ? h("table", { class: "ops-table" },
              h("thead", null, h("tr", null, h("th", null, "Time"), h("th", null, "Ingredient"), h("th", null, "Actor"), h("th", null, "Details"))),
              h("tbody", null, res.waste_movements.map(w => h("tr", null,
                h("td", { class: "hint" }, fmtDt(w.created_at)),
                h("td", null, h("b", null, w.ingredient_name)),
                h("td", null, w.actor_name || w.actor_role),
                h("td", null, w.reason)
              )))
            ) : h("p", { class: "hint" }, "No waste movements recorded in this period.")
          )
        );
      } catch (e) { flash(err, e.message); }
    }
    body.replaceChildren(
      h("div", { class: "panel ops-filters" }, h("label", null, "From"), fromInp, h("label", null, "To"), toInp, h("button", { type: "button", class: "btn sm", onclick: load }, "Apply")),
      out
    );
    await load();
  }

  /* ---- 5. Built-in A-to-Z Operations SOP Guide ---- */
  async function renderSop(body, err, api) {
    try {
      const res = await api("GET", "/ops/sop");
      const sections = res.sop || [];
      body.replaceChildren(
        h("div", { class: "panel" },
          h("div", { class: "adm-toolbar" },
            h("div", null, h("h3", null, "Barkot Cafe Commercial Operations SOP (A to Z)"), h("p", { class: "hint" }, "Standardized on Odoo POS Restaurant / Toast / Square operational controls.")),
            h("button", { type: "button", class: "btn sm sec noprint", onclick: () => window.print() }, "Print SOP Manual")
          ),
          h("div", { class: "ops-sop-matrix" },
            h("h4", null, "Authorization Matrix"),
            h("table", { class: "ops-table" },
              h("thead", null, h("tr", null, h("th", null, "Action"), h("th", null, "Waiter"), h("th", null, "Cashier"), h("th", null, "Manager / Admin PIN"), h("th", null, "Inventory Rule"))),
              h("tbody", null,
                h("tr", null, h("td", null, h("b", null, "Cancel / Void (Pre-Prep)")), h("td", null, "Allowed + Reason"), h("td", null, "Allowed + Reason"), h("td", null, "Not required"), h("td", null, "Auto-restock (void_return)")),
                h("tr", null, h("td", null, h("b", null, "Cancel / Void (Post-Prep)")), h("td", null, "Blocked"), h("td", null, "Blocked"), h("td", null, statusPill("PIN Required", "danger")), h("td", null, "Explicit Waste or Restock")),
                h("tr", null, h("td", null, h("b", null, "Discount ≤ 10%")), h("td", null, "—"), h("td", null, "Allowed + Reason"), h("td", null, "Not required"), h("td", null, "Logged")),
                h("tr", null, h("td", null, h("b", null, "Discount > 10% / 100% Comp")), h("td", null, "Blocked"), h("td", null, "Blocked"), h("td", null, statusPill("PIN Required", "danger")), h("td", null, "Logged + Override")),
                h("tr", null, h("td", null, h("b", null, "Post-Payment Refund")), h("td", null, "Blocked"), h("td", null, "Blocked"), h("td", null, statusPill("PIN Required", "danger")), h("td", null, "Optional Restock + Shift Adj."))
              )
            )
          )
        ),
        h("div", { class: "ops-sop-grid" }, sections.map(s =>
          h("div", { class: "panel ops-sop-card" },
            h("div", { class: "ops-sop-head" }, statusPill(s.code, "copper"), h("span", { class: "hint" }, "Owner: " + s.owner)),
            h("h3", null, s.title),
            h("ol", { class: "ops-sop-steps" }, (s.steps || []).map(st => h("li", null, st)))
          )
        )),
        h("div", { class: "panel" },
          h("h4", null, "Standard Reason Codes"),
          h("div", { class: "ops-chip-row" }, (res.reason_codes || []).map(c => h("span", { class: "ops-pill neutral" }, c))),
          h("h4", { class: "ops-mt" }, "Quick Kitchen/Bar Modifiers"),
          h("div", { class: "ops-chip-row" }, (res.quick_modifiers || []).map(c => h("span", { class: "ops-pill info" }, c)))
        )
      );
    } catch (e) { flash(err, e.message); }
  }

  window.OPS_UI = { renderOrders, renderShifts, renderTips, renderAudit, renderSop, viewZReport };
})();
