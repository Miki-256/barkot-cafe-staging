"use strict";
const S = { csrf: "" }, api = makeApi("/api/admin", S), root = $("#root");
let tab = "items", M = null, secFilter = 0, ADM_DRAWER = false;
const TABS = [["orders", "Orders Console"], ["shifts", "Shifts & Z-Reports"], ["items", "Dishes"], ["inventory", "Inventory & Recipes"], ["sections", "Sections"], ["tables", "Tables"], ["tips", "Tips & Performance"], ["audit", "Voids & Waste Audit"], ["cashiers", "Cashiers & waiters"], ["reports", "Reports"], ["sop", "Operations SOP"], ["qr", "Menu QR"], ["printmenu", "Print menu"], ["settings", "Settings"]];
async function boot() {
  try { S.csrf = (await api("GET", "/state")).csrf; } catch { return showLogin(); }
  $("#out").classList.remove("hidden"); view();
}
function showLogin() { window.QRX && QRX.clear(); document.body.classList.remove("zr-print"); $("#out").classList.add("hidden"); loginView(root, "Admin login", "/brand/logo-512.png", false, boot, "/api/admin"); }
$("#out").addEventListener("click", async () => { try { await api("POST", "/logout", {}); } catch {} S.csrf = ""; showLogin(); });
const ADM_GROUPS = [
  ["Operations", [["orders", "01", "Orders Console"], ["shifts", "02", "Shifts & Z-Reports"], ["items", "03", "Dishes"], ["inventory", "04", "Inventory & Recipes"], ["sections", "05", "Sections"], ["tables", "06", "Tables"]]],
  ["Team & Controls", [["tips", "07", "Tips & Performance"], ["audit", "08", "Voids & Waste Audit"], ["cashiers", "09", "Cashiers & waiters"], ["reports", "10", "Reports"], ["sop", "11", "Operations SOP"]]],
  ["Menu & Brand", [["qr", "12", "Menu QR"], ["printmenu", "13", "Print menu"], ["settings", "14", "Settings"]]]
];
async function view() {
  window.QRX && QRX.clear(); document.body.classList.remove("zr-print"); /* leaving/refreshing a tab: drop the print-mode classes (Menu QR, Z report) */
  const body = h("div"), err = h("div");
  const curIdx = TABS.findIndex(([k]) => k === tab);
  const curLabel = curIdx >= 0 ? TABS[curIdx][1] : "Studio";
  const setDrawer = on => {
    ADM_DRAWER = on;
    const sb = document.querySelector(".adm-sidebar"), bk = document.querySelector(".adm-drawer-back");
    if (sb) sb.classList.toggle("is-open", ADM_DRAWER);
    if (bk) bk.classList.toggle("open", ADM_DRAWER);
    document.body.classList.toggle("adm-drawer-lock", ADM_DRAWER);
  };
  const sidebar = h("aside", { class: "adm-sidebar noprint" + (ADM_DRAWER ? " is-open" : ""), "aria-label": "Admin navigation" },
    h("div", { class: "adm-drawer-head" },
      h("span", null, "Barkot Admin"),
      h("button", { type: "button", class: "adm-drawer-x", "aria-label": "Close menu", onclick: () => setDrawer(false) }, "×")
    ),
    ...ADM_GROUPS.map(([gName, itemsArr]) =>
      h("div", { class: "adm-nav-group", role: "tablist" },
        h("div", { class: "adm-nav-label" }, gName),
        ...itemsArr.map(([k, num, label]) =>
          h("button", { type: "button", class: "adm-nav-btn" + (tab === k ? " on" : ""), role: "tab", "aria-selected": String(tab === k), onclick: () => { tab = k; ADM_DRAWER = false; document.body.classList.remove("adm-drawer-lock"); view(); } },
            h("span", null, label),
            null
          )
        )
      )
    ),
    h("div", { class: "adm-sidebar-foot" },
      h("a", { href: "/" }, "Customer Menu ↗"),
      h("a", { href: "/waiter/" }, "Waiter App ↗"),
      h("a", { href: "/kitchen/" }, "Kitchen Board ↗"),
      h("a", { href: "/cashier/" }, "Cashier ↗")
    )
  );
  const mobileBar = h("div", { class: "adm-mbar noprint" },
    h("button", { type: "button", class: "adm-burger", id: "adm-burger", "aria-label": "Open admin menu", onclick: () => setDrawer(true) }, "☰"),
    h("b", { class: "adm-mtitle" }, curLabel)
  );
  const main = h("div", { class: "adm-main" },
    mobileBar,
    h("header", { class: "adm-page-head noprint" },
      h("h2", { class: "adm-page-title" }, curLabel),
      h("span", { class: "adm-page-sub" }, "Barkot Cafe Partner Dashboard")
    ),
    err, body
  );
  root.replaceChildren(h("div", { class: "adm-shell" },
    h("div", { class: "adm-drawer-back noprint" + (ADM_DRAWER ? " open" : ""), onclick: () => setDrawer(false) }),
    sidebar,
    main
  ));
  try { await ({ orders: (b, e) => window.OPS_UI.renderOrders(b, e, api), shifts: (b, e) => window.OPS_UI.renderShifts(b, e, api), tips: (b, e) => window.OPS_UI.renderTips(b, e, api), audit: (b, e) => window.OPS_UI.renderAudit(b, e, api), sop: (b, e) => window.OPS_UI.renderSop(b, e, api), items, inventory: (b, e) => window.INV_UI.render(b, e, api), sections, tables, settings, cashiers, reports, qr, printmenu })[tab](body, err); } catch (e) { if (e.status === 401) showLogin(); else flash(err, e.message); }
}
const field = (lbl, el) => h("div", null, h("label", null, lbl), el);
/* ---- dishes ---- */
/* "Position" row for edit forms: shows "3 of 12" and Move up / Move down; each click saves immediately via POST /reorder (also bumps the live-update version). */
function positionRow(ids0, id, name, payload) {
  let ids = ids0.slice(), moved = false; const msg = h("div"), lab = h("b", { "aria-live": "polite" }), up = h("button", { type: "button", class: "btn sm grey", "aria-label": "Move " + name + " up" }, "▲ Move up"), dn = h("button", { type: "button", class: "btn sm grey", "aria-label": "Move " + name + " down" }, "▼ Move down");
  const paint = () => { const i = ids.indexOf(id); lab.textContent = "Position " + (i + 1) + " of " + ids.length; up.disabled = i <= 0; dn.disabled = i < 0 || i >= ids.length - 1; };
  const go = async d => { const i = ids.indexOf(id), j = i + d; if (j < 0 || j >= ids.length) return; const o = ids.slice(); [o[i], o[j]] = [o[j], o[i]]; up.disabled = dn.disabled = true; try { await api("POST", "/reorder", Object.assign({ ids: o }, payload)); ids = o; moved = true; flash(msg, "Moved", true); } catch (e) { flash(msg, e.message); } paint(); };
  up.addEventListener("click", () => go(-1)); dn.addEventListener("click", () => go(1)); paint();
  const el = h("div", { class: "posrow" }, h("label", null, "Order in the menu"), h("div", { class: "row" }, lab, up, dn), msg); el.moved = () => moved; return el;
}
async function items(body, err) {
  M = await api("GET", "/menu");
  const secs = M.sections, sel = h("select", { "aria-label": "Filter by section" }, h("option", { value: 0 }, "All sections"), secs.map(s => h("option", { value: s.id, selected: s.id === secFilter }, s.name_en || s.name_om || s.name_am)));
  sel.addEventListener("change", () => { secFilter = Number(sel.value); view(); });
  body.append(h("div", { class: "row" }, sel, h("button", { class: "btn", onclick: () => edit(null) }, "+ Add dish")),
    h("div", { class: "panel dishes" }, h("table", null, h("tr", null, h("th", null, ""), h("th", null, "Dish (Oromo / Amharic / English)"), h("th", { class: "n" }, "ETB"), h("th", null, "On"), h("th", null, "Screen"), h("th", null, "")),
      M.items.filter(i => !secFilter || i.section_id === secFilter).map(i => h("tr", null,
        h("td", null, i.photo ? h("img", { class: "thumb", src: i.photo, alt: "" }) : h("div", { class: "thumb empty" }), i.photo_ai ? h("span", { class: "tag ai", title: "AI-generated photo — replace with a real photo when you can" }, "AI image") : null),
        h("td", null, [i.name_om, i.name_am, i.name_en].map((n, k) => h("div", { class: n ? "" : "tag" }, n || ["(no Oromo name)", "(no Amharic name)", "(no English name)"][k])), i.price_note ? h("div", { class: "tag" }, "check price: " + i.price_note) : null),
        h("td", { class: "n" }, money(i.price)),
        h("td", null, h("input", { type: "checkbox", checked: i.available, "aria-label": "Available", onchange: async e => { try { await api("PUT", "/items/" + i.id, { available: e.target.checked }); } catch (x) { flash(err, x.message); } } })),
        h("td", null, stationSel(i, err)),
        h("td", null, h("button", { class: "btn sm sec", onclick: () => edit(i) }, "Edit")))))));
}
/* per-dish Kitchen / Bar screen choice. Only affects lines added AFTER the change; open tickets keep their station. */
function stationSel(i, err) {
  const s = h("select", { class: "station-sel", "aria-label": "Screen for " + (i.name_en || i.name_om || i.name_am), title: "Which screen receives this dish" }, [["kitchen", "Kitchen"], ["bar", "Bar"]].map(([v, n]) => h("option", { value: v, selected: (i.station || "kitchen") === v }, n)));
  s.addEventListener("change", async () => { const prev = i.station || "kitchen"; try { await api("PUT", "/items/" + i.id, { station: s.value }); i.station = s.value; flash(err, "“" + (i.name_en || i.name_om || i.name_am) + "” now goes to the " + s.value + " screen (new orders only)", true); } catch (x) { s.value = prev; flash(err, x.message); } });
  return s;
}
function edit(i) {
  const f = { om: h("input", { value: i ? i.name_om : "", maxlength: 80 }), am: h("input", { value: i ? i.name_am : "", maxlength: 80 }), en: h("input", { value: i ? i.name_en : "", maxlength: 80 }),
    d: h("textarea", { maxlength: 300 }), p: h("input", { type: "number", min: 1, inputmode: "numeric", value: i ? i.price : "" }), s: h("select", null, M.sections.map(s => h("option", { value: s.id, selected: i && i.section_id === s.id }, s.name_en || s.name_om || s.name_am))),
    a: h("input", { type: "checkbox", checked: i ? i.available : true,  }), st: h("select", { "aria-label": "Screen" }, [["kitchen", "Kitchen screen"], ["bar", "Bar screen"]].map(([v, n]) => h("option", { value: v, selected: ((i && i.station) || "kitchen") === v }, n))) };
  f.d.value = i ? i.description_en : "";
  const pos = i ? positionRow(M.items.filter(x => x.section_id === i.section_id).map(x => x.id), i.id, i.name_en || i.name_om || i.name_am, { type: "items", section_id: i.section_id }) : null;
  const m = h("div", { class: "modal" }), err = h("div"), close = () => { m.remove(); view(); }; /* view() reloads the list so moves show */
  const prev = h("img", { class: "thumb", style: "width:160px;height:120px", alt: "Photo preview", src: i && i.photo || "" });
  const file = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp" });
  const photo = async (fn) => { try { await fn(); const d = (await api("GET", "/menu")).items.find(x => x.id === i.id); prev.src = d.photo || ""; flash(err, "Photo updated", true); } catch (e) { flash(err, e.message); } };
  file.addEventListener("change", () => { const fl = file.files[0]; if (!fl) return; if (fl.size > 4 * 1024 * 1024) return flash(err, "Photo must be 4 MB or smaller"); prev.src = URL.createObjectURL(fl); photo(async () => { const r = await api("POST", "/items/" + i.id + "/photo", undefined, fl); prev.src = r.photo; }); });
  m.append(h("div", null, h("h3", null, i ? "Edit dish" : "Add dish"), field("Section", f.s), field("Afaan Oromo name", f.om), field("Amharic name (አማርኛ)", f.am), field("English name", f.en), field("Ingredients (English, optional)", f.d),
    h("div", { class: "row" }, field("Price (ETB, whole birr)", f.p)), h("label", { class: "chk" }, f.a, " Available to customers"), field("Send orders to (new orders only; open tickets keep their screen)", f.st), i ? pos : null,
    i ? h("div", { class: "panel" }, h("b", null, "Photo"), h("div", null, prev), h("p", { class: "tag" }, i.has_upload ? (i.photo_ai ? "AI-generated photo (replace with a real one anytime)" : "Custom photo") : i.has_default ? "Default photo from the cafe menu" : "No photo — placeholder shown"), file,
      h("div", { class: "row" }, h("button", { class: "btn sm grey", onclick: () => photo(() => api("DELETE", "/items/" + i.id + "/photo")) }, "Remove photo"), h("button", { class: "btn sm grey", onclick: () => photo(() => api("POST", "/items/" + i.id + "/photo-restore", {})) }, "Restore default photo"))) : h("p", { class: "tag" }, "Save the dish first, then add a photo."), err,
    h("div", { class: "row" }, h("button", { class: "btn", onclick: async () => { const b = { name_om: f.om.value, name_am: f.am.value, name_en: f.en.value, description_en: f.d.value, price: f.p.value, section_id: f.s.value, available: f.a.checked, station: f.st.value }; try { await (i ? api("PUT", "/items/" + i.id, b) : api("POST", "/items", b)); close(); } catch (e) { flash(err, e.message); } } }, "Save"),
      i ? h("button", { class: "btn red", onclick: async () => { await dlg({ title: "Delete this dish?", desc: "Delete “" + (i.name_en || i.name_om || i.name_am) + "” permanently. Past bills keep their lines.", danger: true, ok: "Delete dish", onOk: async () => { await api("DELETE", "/items/" + i.id); close(); } }); } }, "Delete") : null, h("button", { class: "btn grey", onclick: close }, "Close"))));
  document.body.append(m);
}
/* ---- sections ---- */
async function sections(body, err) {
  const r = await api("GET", "/sections"), M = await api("GET", "/menu"), list = r.sections, cnt = id => M.items.filter(i => i.section_id === id).length;
  const edit = s => {
    const o = { om: h("input", { value: s.name_om, maxlength: 80 }), am: h("input", { value: s.name_am, maxlength: 80 }), en: h("input", { value: s.name_en, maxlength: 80 }), v: h("input", { type: "checkbox", checked: s.visible }), k: h("input", { type: "checkbox", checked: s.kitchen !== false }) }, nm = s.name_en || s.name_om || s.name_am;
    const pos = positionRow(list.map(x => x.id), s.id, nm, { type: "sections" });
    return dlg({ title: "Edit section", desc: "Names shown to customers in each language.", icon: "✎", ok: "Save", body: h("div", null, field("Afaan Oromo", o.om), field("አማርኛ", o.am), field("English", o.en), h("label", { class: "chk" }, o.v, " Visible on the customer menu"), h("p", { class: "hint" }, "Kitchen / Bar screen is now chosen per dish (Dishes tab)."), pos),
      onOk: async () => { await api("PUT", "/sections/" + s.id, { name_om: o.om.value, name_am: o.am.value, name_en: o.en.value, visible: o.v.checked, kitchen: o.k.checked }); } }).then(() => view());
  };
  const rows = list.map((s, idx) => { const n = cnt(s.id), nm = s.name_en || s.name_om || s.name_am;
    return h("div", { class: "panel sec-panel" }, h("div", { class: "row spread" }, h("div", null, h("b", { class: "tlabel" }, (idx + 1) + ". " + nm), h("div", { class: "hint" }, [s.name_om, s.name_am].filter(x => x && x !== nm).join(" · ") + (s.visible ? "" : "  (hidden)")  + "  ·  " + n + " dish" + (n === 1 ? "" : "es"))), h("div", { class: "row" },
      h("button", { class: "btn sm sec", onclick: () => edit(s) }, "Edit"),
      h("button", { class: "btn sm red", onclick: async () => {
        const others = list.filter(x => x.id !== s.id), tgt = h("select", { "aria-label": "Move dishes to" }, others.map(x => h("option", { value: x.id }, x.name_en || x.name_om || x.name_am)));
        await dlg({ title: n ? "Delete section with " + n + " dish" + (n === 1 ? "" : "es") + "?" : "Delete this section?", desc: n ? "“" + nm + "” has dishes. Move them to another section, then the section is deleted. Nothing is lost." : "Delete “" + nm + "”. This cannot be undone.", danger: true, ok: n ? "Move dishes & delete" : "Delete section", body: n ? h("div", null, h("label", null, "Move the dishes to"), tgt) : null,
          onOk: async () => { await api("DELETE", "/sections/" + s.id, n ? { move_to: Number(tgt.value) } : {}); view(); } }); } }, "Delete")))); });
  const n = { om: h("input"), am: h("input"), en: h("input") };
  body.append(...rows, h("div", { class: "panel" }, h("h3", null, "Add section"), h("div", { class: "row" }, field("Afaan Oromo", n.om), field("አማርኛ", n.am), field("English", n.en)), h("button", { class: "btn", onclick: async () => { try { await api("POST", "/sections", { name_om: n.om.value, name_am: n.am.value, name_en: n.en.value }); view(); } catch (e) { flash(err, e.message); } } }, "Add")));
}
/* ---- tables ---- */
async function tables(body, err) {
  const r = await api("GET", "/tables"), list = r.tables;
  const form = (t) => {
    const f = { label: h("input", { value: t ? t.label : "", maxlength: 20 }), seats: h("input", { type: "number", min: 1, inputmode: "numeric", value: t && t.seats != null ? t.seats : "" }), zone: h("input", { value: t ? t.zone : "", maxlength: 40, placeholder: "e.g. Terrace, Indoor, VIP" }), on: h("input", { type: "checkbox", checked: t ? t.active : true }) };
    return dlg({ title: t ? "Edit table " + t.label : "Add table", desc: t && t.open_order ? "This table has an open bill: it cannot be renamed or deactivated until the bill is closed." : "Labels appear on the cashier screen and on reports.", icon: "▦", body: h("div", null, field("Label", f.label), h("div", { class: "row" }, field("Seats (optional)", f.seats), field("Zone / area (optional)", f.zone)), t ? h("label", { class: "chk" }, f.on, " Active (selectable on the cashier screen)") : null, t ? positionRow(list.map(x => x.id), t.id, "table " + t.label, { type: "tables" }) : null), ok: t ? "Save table" : "Add table",
      onOk: async () => { const b = { label: f.label.value, seats: f.seats.value, zone: f.zone.value }; if (t) { b.active = f.on.checked; await api("PUT", "/tables/" + t.id, b); } else await api("POST", "/tables", b); } }).then(() => view());
  };
  const rows = list.map(t => h("div", { class: "panel tbl-row" + (t.active ? "" : " off") }, h("div", { class: "row spread" }, h("div", null, h("b", { class: "tlabel" }, "Table " + t.label), h("div", { class: "hint" }, [t.seats ? t.seats + " seats" : "seats not set", t.zone || null, t.active ? null : "inactive", t.open_order ? "open bill now" : null, t.history ? t.history + " past bill" + (t.history === 1 ? "" : "s") : null].filter(Boolean).join(" · "))),
    h("div", { class: "row" }, h("button", { class: "btn sm sec", onclick: () => form(t) }, "Edit"),
      h("button", { class: "btn sm red", onclick: async () => { await dlg({ title: t.history ? "Remove table " + t.label + "?" : "Delete table " + t.label + "?", desc: t.open_order ? "This table has an open bill. Close it first." : t.history ? "It has past bills, so it will be deactivated (hidden from the cashier) and history stays intact in reports." : "It has no bills. It will be deleted.", danger: true, ok: t.history ? "Deactivate" : "Delete", onOk: async () => { await api("DELETE", "/tables/" + t.id); view(); } }); } }, t.history ? "Remove" : "Delete")))));
  body.append(h("div", { class: "row" }, h("button", { class: "btn", onclick: () => form(null) }, "+ Add table"), h("span", { class: "hint" }, list.filter(t => t.active).length + " active of " + list.length + ". Use the arrows to set the order shown on the cashier screen.")), ...rows);
}
/* ---- settings ---- */
async function settings(body, err) {
  const s = await api("GET", "/settings");
  const f = { lang: h("select", null, [["am", "አማርኛ (Amharic)"], ["en", "English"], ["om", "Afaan Oromo"]].map(([v, t]) => h("option", { value: v, selected: s.default_lang === v }, t))), pmode: h("select", null, [["cashier", "Cashier collects payment (default)"], ["manager", "Manager only (cashier must use the manager PIN)"]].map(([v, t]) => h("option", { value: v, selected: (s.payment_mode || "cashier") === v }, t))), theme: h("select", null, [["light", "Light"], ["dark", "Dark"]].map(([v, t]) => h("option", { value: v, selected: (s.default_theme || "light") === v }, t))), name: h("input", { value: s.cafe_name }), addr: h("input", { value: s.address }), phone: h("input", { value: s.phone }), foot: h("input", { value: s.bill_footer }),
    svc: h("input", { type: "number", step: "0.01", min: 0, max: 100, value: s.service_pct }), vat: h("input", { type: "number", step: "0.01", min: 0, max: 100, value: s.vat_pct }), hide: h("input", { type: "checkbox", checked: s.hide_unavailable,  }), base: h("input", { value: s.base_url, placeholder: "https://…" }) };
  const file = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp" }), lg = h("img", { class: "thumb", style: "width:96px;height:96px;border-radius:50%", alt: "Current logo", src: $("#logo").src });
  const logoDo = async fn => { try { const r = await fn(); lg.src = r.logo + "?" + Date.now(); $("#logo").src = r.logo; flash(err, "Logo updated", true); } catch (e) { flash(err, e.message); } };
  file.addEventListener("change", () => { const fl = file.files[0]; if (fl) logoDo(() => api("POST", "/logo", undefined, fl)); });
  const pin = h("input", { type: "password", inputmode: "numeric", maxlength: 6, placeholder: "New 6-digit admin PIN" }), kpin = h("input", { type: "password", inputmode: "numeric", maxlength: 6, placeholder: "New kitchen PIN (4-6 digits)" }), bpin = h("input", { type: "password", inputmode: "numeric", maxlength: 6, placeholder: "New bar PIN (4-6 digits)" });
  body.append(h("div", { class: "panel" }, h("h3", null, "Customer menu"), field("Payment collection mode", f.pmode), field("Default language for customers", f.lang), field("Default theme (visitors can switch with the ☀/☾ button; their choice is remembered)", f.theme), h("label", { class: "chk" }, f.hide, " Hide unavailable dishes (otherwise they show as 'Unavailable')"), field("Menu web address (for the QR code; leave blank to use this site)", f.base)),
    h("div", { class: "panel" }, h("h3", null, "Bill"), field("Cafe name", f.name), field("Address", f.addr), field("Phone", f.phone), field("Bill footer", f.foot), h("div", { class: "row" }, field("Service charge % (0 = none)", f.svc), field("VAT % (0 = none)", f.vat)), field("Table labels (comma separated)", f.tables)),
    h("button", { class: "btn", onclick: async () => { try { await api("PUT", "/settings", { default_lang: f.lang.value, default_theme: f.theme.value, cafe_name: f.name.value, address: f.addr.value, phone: f.phone.value, bill_footer: f.foot.value, service_pct: Number(f.svc.value || 0), vat_pct: Number(f.vat.value || 0), payment_mode: f.pmode.value, hide_unavailable: f.hide.checked, base_url: f.base.value }); applyThemeDefault(f.theme.value); flash(err, "Settings saved", true); } catch (e) { flash(err, e.message); } } }, "Save settings"),
    h("div", { class: "panel" }, h("h3", null, "Logo"), lg, h("p", null, file), h("button", { class: "btn grey sm", onclick: () => logoDo(() => api("DELETE", "/logo")) }, "Reset to original logo")),
    h("div", { class: "panel" }, h("h3", null, "Kitchen screen PIN"), h("p", { class: "hint" }, "Used to open ", h("a", { href: "/kitchen/", target: "_blank", rel: "noopener" }, "/kitchen/"), " on the kitchen tablet or TV."), kpin, h("p", null, h("button", { class: "btn", onclick: async () => { try { await api("POST", "/kitchen-pin", { pin: kpin.value }); kpin.value = ""; flash(err, "Kitchen PIN changed", true); } catch (e) { flash(err, e.message); } } }, "Change kitchen PIN"))), h("div", { class: "panel" }, h("h3", null, "Bar screen PIN"), h("p", { class: "hint" }, "Used to open ", h("a", { href: "/bar/", target: "_blank", rel: "noopener" }, "/bar/"), " on the bar tablet or TV. The bar screen only shows dishes set to “Bar”."), bpin, h("p", null, h("button", { class: "btn", onclick: async () => { try { await api("POST", "/bar-pin", { pin: bpin.value }); bpin.value = ""; flash(err, "Bar PIN changed", true); } catch (e) { flash(err, e.message); } } }, "Change bar PIN"))), h("div", { class: "panel" }, h("h3", null, "Change admin PIN"), pin, h("p", null, h("button", { class: "btn", onclick: async () => { try { await api("POST", "/pin", { pin: pin.value }); pin.value = ""; flash(err, "Admin PIN changed", true); } catch (e) { flash(err, e.message); } } }, "Change PIN"))));
}
/* ---- cashiers & waiters ---- */
async function cashiers(body, err) {
  const [c, w] = await Promise.all([api("GET", "/cashiers"), api("GET", "/waiters")]);
  const nn = h("input", { placeholder: "Name" }), np = h("input", { type: "password", inputmode: "numeric", maxlength: 6, placeholder: "PIN (4-6 digits)" }), wn = h("input", { placeholder: "Waiter name" });
  body.append(h("div", { class: "panel" }, h("h3", null, "Cashiers"), c.cashiers.map(x => { const p = h("input", { type: "password", inputmode: "numeric", maxlength: 6, placeholder: "New PIN" }); return h("div", { class: "row line" }, h("b", null, x.name + (x.active ? "" : " (inactive)")), p,
    h("button", { class: "btn sm", onclick: async () => { try { await api("PUT", "/cashiers/" + x.id, { pin: p.value }); p.value = ""; flash(err, "PIN reset", true); } catch (e) { flash(err, e.message); } } }, "Reset PIN"),
    h("button", { class: "btn sm grey", onclick: async () => { await api("PUT", "/cashiers/" + x.id, { active: !x.active }); view(); } }, x.active ? "Deactivate" : "Activate")); }),
    h("div", { class: "row" }, nn, np, h("button", { class: "btn", onclick: async () => { try { await api("POST", "/cashiers", { name: nn.value, pin: np.value }); view(); } catch (e) { flash(err, e.message); } } }, "Add cashier"))),
    h("div", { class: "panel" }, h("h3", null, "Waiters (Mobile App & Floor)"), h("p", { class: "hint" }, "Set a 4–6 digit PIN to let waiters sign into /waiter/, receive live Kitchen & Bar Ready alerts, and optionally take table payments."),
      w.waiters.map(x => {
        const n = h("input", { value: x.name, style: "max-width:150px", "aria-label": "Waiter name" });
        const z = h("input", { value: x.zone || "", placeholder: "Zone", style: "max-width:120px", "aria-label": "Waiter zone" });
        const p = h("input", { type: "password", inputmode: "numeric", maxlength: 6, placeholder: x.has_pin ? "New PIN" : "Set PIN", style: "max-width:110px", "aria-label": "Waiter PIN" });
        const payCb = h("input", { type: "checkbox", checked: Boolean(x.can_take_payment) });
        return h("div", { class: "row line", style: "padding:10px 0;border-bottom:1px solid var(--line-soft)" },
          n, z, p,
          h("label", { class: "inline", style: "font-size:12.5px" }, payCb, "Take pay"),
          h("span", { class: "badge " + (x.has_pin ? "ok" : "warn") }, x.has_pin ? "PIN set" : "No PIN"),
          h("button", { class: "btn sm", onclick: async () => { try { const body = { name: n.value, zone: z.value, can_take_payment: payCb.checked }; if (p.value.trim()) body.pin = p.value.trim(); await api("PUT", "/waiters/" + x.id, body); p.value = ""; flash(err, "Waiter saved", true); view(); } catch (e) { flash(err, e.message); } } }, "Save"),
          h("button", { class: "btn sm grey", onclick: async () => { await api("PUT", "/waiters/" + x.id, { active: !x.active }); view(); } }, x.active ? "Deactivate" : "Activate")
        );
      }),
      (() => {
        const wz = h("input", { placeholder: "Zone (e.g. Terrace)", style: "max-width:160px" });
        const wp = h("input", { type: "password", inputmode: "numeric", maxlength: 6, placeholder: "PIN (4–6 digits)", style: "max-width:140px" });
        const wpay = h("input", { type: "checkbox", checked: true });
        return h("div", { class: "row", style: "margin-top:12px" }, wn, wz, wp, h("label", { class: "inline", style: "font-size:13px" }, wpay, "Can take payment"),
          h("button", { class: "btn", onclick: async () => { try { const body = { name: wn.value, zone: wz.value, can_take_payment: wpay.checked }; if (wp.value.trim()) body.pin = wp.value.trim(); await api("POST", "/waiters", body); view(); } catch (e) { flash(err, e.message); } } }, "+ Add waiter"));
      })()));
}
/* ---- reports (manager) ---- */
const NS = "http://www.w3.org/2000/svg";
function svg(tag, attrs, ...kids) { const e = document.createElementNS(NS, tag); for (const k in attrs || {}) e.setAttribute(k, attrs[k]); kids.forEach(c => e.append(c.nodeType ? c : document.createTextNode(c))); return e; }
function barChart(rows, xKey, label, empty) {
  if (!rows.length || !rows.some(r => r.revenue > 0)) return h("p", { class: "hint" }, empty || "No paid bills in this period.");
  const W = 640, H = 220, pl = 46, pb = 28, pt = 16, max = Math.max(...rows.map(d => d.revenue)), n = rows.length, step = (W - pl - 8) / n, bw = Math.min(40, step * .66);
  const el = svg("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": label });
  for (let k = 0; k <= 4; k++) { const y = pt + (H - pt - pb) * (1 - k / 4); el.append(svg("line", { x1: pl, x2: W - 6, y1: y, y2: y, stroke: "#DCCFBB", "stroke-width": 1 }), svg("text", { x: pl - 6, y: y + 4, "text-anchor": "end" }, money(Math.round(max * k / 4)))); }
  rows.forEach((d, i) => { const x = pl + step * i + (step - bw) / 2, hh = (H - pt - pb) * d.revenue / max, y = H - pb - hh;
    const g = svg("g", null, svg("title", null, `${d[xKey]}: ${money(d.revenue)} ETB, ${d.bills} bills`), svg("rect", { x, y, width: bw, height: Math.max(hh, d.revenue ? 1 : 0), fill: "#B4530F" }));
    if (n <= 14) g.append(svg("text", { x: x + bw / 2, y: y - 4, "text-anchor": "middle", class: "v" }, d.revenue ? money(d.revenue) : ""));
    el.append(g);
    if (n <= 24 || i % Math.ceil(n / 12) === 0) el.append(svg("text", { x: x + bw / 2, y: H - 10, "text-anchor": "middle" }, String(d[xKey]).length > 5 ? String(d[xKey]).slice(5) : String(d[xKey]))); });
  return el;
}
function hbars(rows, unit) { const max = Math.max(1, ...rows.map(r => r.v)); return rows.length ? rows.map(r => h("div", { class: "hbar" }, h("span", { title: r.name }, r.name), h("i", { style: "width:" + Math.max(2, Math.round(r.v / max * 100)) + "%" }), h("span", { class: "num" }, money(r.v) + (unit || "")))) : h("p", { class: "hint" }, "No data."); }
const eat = t => t ? new Date(t).toLocaleString("en-GB", { timeZone: "Africa/Addis_Ababa", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }) : "—";
const eatT = t => t ? new Date(t).toLocaleTimeString("en-GB", { timeZone: "Africa/Addis_Ababa", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }) : "—";
const eatFull = t => t ? new Date(t).toLocaleString("en-GB", { timeZone: "Africa/Addis_Ababa", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }) + " EAT" : "—";
const dname = l => [l.name_om, l.name_am, l.name_en].filter(Boolean).join(" / ");
const RP = { preset: "today", from: "", to: "", cashier: "", waiter: "", table: "", method: "", status: "", q: "", voids: false, page: 1, per: 25, sort: "ts", dir: "desc", sub: "overview" };
const day0 = (off) => new Date(Date.now() + 3 * 3600e3 - off * 86400e3).toISOString().slice(0, 10);
function presetRange() { const t = day0(0); return { today: [t, t], yesterday: [day0(1), day0(1)], "7d": [day0(6), t], "30d": [day0(29), t], month: [t.slice(0, 8) + "01", t] }[RP.preset]; }
function qs(extra) { const [f, t] = RP.preset === "custom" ? [RP.from, RP.to] : presetRange(); const p = new URLSearchParams({ from: f, to: t }); for (const k of ["cashier", "waiter", "table", "method", "status", "q"]) if (RP[k]) p.set(k, RP[k]); if (RP.voids) p.set("voids", "1"); for (const k in extra || {}) p.set(k, extra[k]); return p.toString(); }
async function download(path, name, err) { try { const t = await api("GET", path); const a = h("a", { href: URL.createObjectURL(new Blob([t], { type: "text/csv" })), download: name }); document.body.append(a); a.click(); a.remove(); } catch (e) { flash(err, e.message); } }
let REPB = null;
async function reports(body, err) {
  REPB = body;
  const F = await api("GET", "/report-filters"), out = h("div");
  const sel = (key, opts, allLabel) => { const e = h("select", { "aria-label": allLabel }, h("option", { value: "" }, allLabel), opts.map(o => h("option", { value: o.v, selected: RP[key] === o.v }, o.t))); e.addEventListener("change", () => { RP[key] = e.value; RP.page = 1; run(); }); return e; };
  const [df, dt] = RP.preset === "custom" ? [RP.from || day0(0), RP.to || day0(0)] : presetRange();
  const from = h("input", { type: "date", value: df, "aria-label": "From" }), to = h("input", { type: "date", value: dt, "aria-label": "To" });
  const custom = () => { RP.preset = "custom"; RP.from = from.value; RP.to = to.value; RP.page = 1; run(); };
  from.addEventListener("change", custom); to.addEventListener("change", custom);
  const presets = h("div", { class: "tabs pills" }, [["today", "Today"], ["yesterday", "Yesterday"], ["7d", "7 days"], ["30d", "30 days"], ["month", "This month"]].map(([k, t]) => h("button", { class: RP.preset === k ? "on" : "", onclick: () => { RP.preset = k; RP.page = 1; reports(body.replaceChildren() || body, err); } }, t)));
  const qi = h("input", { type: "search", placeholder: "Search receipt #, table, dish, note, person…", value: RP.q, "aria-label": "Search" }); let qt; qi.addEventListener("input", () => { clearTimeout(qt); qt = setTimeout(() => { RP.q = qi.value.trim(); RP.page = 1; run(); }, 350); });
  const vchk = h("input", { type: "checkbox", checked: RP.voids }); vchk.addEventListener("change", () => { RP.voids = vchk.checked; RP.page = 1; run(); });
  const subTabs = h("div", { class: "tabs pills" }, [["overview", "Overview"], ["daily", "Daily"], ["weekly", "Weekly"], ["zreport", "Z report"], ["ledger", "Transactions"], ["breakdowns", "Staff & tables"], ["dishes", "Dishes"], ["kitchen", "Kitchen speed"], ["voids", "Voids"]].map(([k, t]) => h("button", { class: RP.sub === k ? "on" : "", onclick: () => { RP.sub = k; reports(body.replaceChildren() || body, err); } }, t)));
  body.append(h("div", { class: "panel" }, presets, h("div", { class: "row" }, h("div", null, h("label", null, "From"), from), h("div", null, h("label", null, "To"), to)),
    h("div", { class: "row" }, sel("cashier", F.cashiers.map(x => ({ v: x, t: x })), "All cashiers"), sel("waiter", [{ v: "__none__", t: "(no waiter)" }].concat(F.waiters.map(x => ({ v: x, t: x }))), "All waiters"), sel("table", F.tables.map(x => ({ v: x, t: "Table " + x })), "All tables"), sel("method", F.methods.map(x => ({ v: x, t: x })), "All payment methods"), sel("status", F.statuses.map(x => ({ v: x, t: x === "cancelled" ? "cancelled (voided bill)" : x })), "All statuses")),
    h("div", { class: "row" }, qi, h("label", { class: "chk" }, vchk, " Only bills with voided lines")),
    h("div", { class: "row" }, h("button", { class: "btn sec", onclick: () => download("/ledger.csv?" + qs(), "barkot-ledger.csv", err) }, "Export ledger CSV"), h("button", { class: "btn sec", onclick: () => download("/lines.csv?" + qs(), "barkot-line-items.csv", err) }, "Export line items CSV"))),
    subTabs, out);
  async function run() { out.replaceChildren(h("p", { class: "hint" }, "Loading…")); try { await ({ overview, daily, weekly, zreport, ledger, breakdowns, dishes, kitchen: kitchenSpeed, voids: voidsView })[RP.sub](out, err); } catch (e) { out.replaceChildren(); flash(err, e.message); } }
  run();
}
const kpi = (v, t, sub) => h("div", { class: "kpi" }, h("b", null, v), h("span", null, t), sub ? h("small", { class: "hint" }, sub) : null);
const tbl = (title, rows, cols) => h("div", { class: "panel" }, h("h3", null, title), rows.length ? h("div", { class: "tscroll" }, h("table", null, h("tr", null, cols.map(([k, t], i) => h("th", { class: i ? "n" : "" }, t))), rows.map(r => h("tr", null, cols.map(([k], i) => h("td", { class: i ? "n" : "" }, typeof r[k] === "number" ? money(r[k]) : (r[k] == null ? "—" : r[k]))))))) : h("p", { class: "hint" }, "No data."));

const dayLabel = d => new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", timeZone: "UTC" });
const delta = (cur, prev) => { if (!prev) return cur ? h("span", { class: "dl up" }, "▲ new") : h("span", { class: "dl" }, "—"); const p = Math.round((cur - prev) / prev * 100); return h("span", { class: "dl " + (p > 0 ? "up" : p < 0 ? "down" : "") }, (p > 0 ? "▲ +" : p < 0 ? "▼ " : "= ") + p + "%"); };
const addDays = (d, n) => new Date(new Date(d + "T00:00:00Z").getTime() + n * 864e5).toISOString().slice(0, 10);
const RD = { day: null };
async function daily(out, err) {
  const today = day0(0); RD.day = RD.day || today; const from = addDays(RD.day, -29);
  const D = await api("GET", "/days?" + new URLSearchParams({ from, to: RD.day })), days = D.days, cur = days[days.length - 1], prev = days[days.length - 2];
  const dp = h("input", { type: "date", value: RD.day, max: today, "aria-label": "Pick a day" }); dp.addEventListener("change", () => { RD.day = dp.value || today; daily(out, err).catch(e => flash(err, e.message)); });
  const mm = x => Object.entries(x.methods).map(([k, v]) => k + " " + money(v.revenue)).join(" · ") || "—";
  out.replaceChildren(h("div", { class: "panel hero" }, h("div", { class: "row" }, h("div", null, h("small", { class: "hint" }, RD.day === today ? "Today" : "Selected day"), h("h2", { class: "big" }, money(cur.revenue) + " ETB"), h("p", { class: "hint" }, dayLabel(cur.day) + " · " + cur.bills + " bills · avg " + money(cur.avg_bill) + " · " + cur.items + " items · vs previous day ", delta(cur.revenue, prev && prev.revenue))), h("div", null, h("label", null, "Day"), dp))),
    h("div", { class: "kpis" }, kpi(money(cur.bills), "Bills"), kpi(money(cur.avg_bill), "Average bill"), kpi(money(cur.items), "Items sold"), kpi(cur.void_lines + " · " + money(cur.void_amount), "Voids · ETB"), kpi(cur.cancelled, "Cancelled bills")),
    h("div", { class: "panel" }, h("h3", null, "Last 30 days"), barChart(days.map(d => ({ d: d.day, revenue: d.revenue, bills: d.bills })), "d", "Revenue per day")),
    h("div", { class: "panel" }, h("h3", null, "Every day"), h("div", { class: "tscroll" }, h("table", null, h("tr", null, ["Day", "Bills", "ETB", "Avg", "Items", "Voids", "By payment method"].map((t, i) => h("th", { class: i && i < 6 ? "n" : "" }, t))),
      days.slice().reverse().map(d => h("tr", { class: d.day === RD.day ? "hl" : "" }, h("td", null, h("a", { href: "#", onclick: e => { e.preventDefault(); RD.day = d.day; daily(out, err); } }, dayLabel(d.day))), h("td", { class: "n" }, d.bills), h("td", { class: "n" }, money(d.revenue)), h("td", { class: "n" }, money(d.avg_bill)), h("td", { class: "n" }, d.items), h("td", { class: "n" }, d.void_lines ? d.void_lines + " (" + money(d.void_amount) + ")" : "0"), h("td", null, mm(d))))))),
    h("p", { class: "row" }, h("button", { class: "btn", onclick: () => { RP.sub = "zreport"; ZD.day = RD.day; reports(REPB.replaceChildren() || REPB, err); } }, "Open Z report for this day")));
}
async function weekly(out, err) {
  const today = day0(0), dow = (new Date(today + "T00:00:00Z").getUTCDay() + 6) % 7, mon = addDays(today, -dow), from = addDays(mon, -49);
  const D = await api("GET", "/days?" + new URLSearchParams({ from, to: today })), weeks = [];
  for (let i = 0; i < 8; i++) { const st = addDays(from, i * 7), ds = D.days.filter(d => d.day >= st && d.day <= addDays(st, 6)); const w = { start: st, end: addDays(st, 6), days: ds, bills: 0, revenue: 0, items: 0, void_amount: 0 }; ds.forEach(d => { w.bills += d.bills; w.revenue += d.revenue; w.items += d.items; w.void_amount += d.void_amount; }); w.avg = w.bills ? Math.round(w.revenue / w.bills) : 0; w.best = ds.reduce((b, d) => (d.revenue > (b ? b.revenue : 0) ? d : b), null); weeks.push(w); }
  const cur = weeks[7], prv = weeks[6], nm = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  out.replaceChildren(h("div", { class: "panel hero" }, h("small", { class: "hint" }, "This week (Mon–Sun) so far"), h("h2", { class: "big" }, money(cur.revenue) + " ETB"), h("p", { class: "hint" }, cur.bills + " bills · avg " + money(cur.avg) + " · vs last week (" + money(prv.revenue) + " ETB) ", delta(cur.revenue, prv.revenue), cur.best ? " · best day: " + dayLabel(cur.best.day) + " (" + money(cur.best.revenue) + ")" : "")),
    h("div", { class: "panel" }, h("h3", null, "This week vs last week, by weekday"), h("div", { class: "tscroll" }, h("table", null, h("tr", null, ["Day", "This week", "Last week", "Change"].map((t, i) => h("th", { class: i ? "n" : "" }, t))), nm.map((n, i) => { const a = cur.days.find(d => d.day === addDays(cur.start, i)), b = prv.days.find(d => d.day === addDays(prv.start, i)); return h("tr", null, h("td", null, n), h("td", { class: "n" }, a ? money(a.revenue) : "—"), h("td", { class: "n" }, b ? money(b.revenue) : "—"), h("td", { class: "n" }, delta(a ? a.revenue : 0, b ? b.revenue : 0))); })))),
    h("div", { class: "panel" }, h("h3", null, "Last 8 weeks"), barChart(weeks.map(w => ({ w: w.start, revenue: w.revenue, bills: w.bills })), "w", "Weekly revenue")),
    h("div", { class: "panel" }, h("div", { class: "tscroll" }, h("table", null, h("tr", null, ["Week (Mon–Sun)", "Bills", "ETB", "Avg bill", "Items", "Voids ETB", "vs prev", "Best day"].map((t, i) => h("th", { class: i && i < 7 ? "n" : "" }, t))), weeks.slice().reverse().map((w, i, a) => { const pv = weeks[weeks.length - 2 - i]; return h("tr", null, h("td", null, dayLabel(w.start) + " – " + dayLabel(w.end)), h("td", { class: "n" }, w.bills), h("td", { class: "n" }, money(w.revenue)), h("td", { class: "n" }, money(w.avg)), h("td", { class: "n" }, w.items), h("td", { class: "n" }, money(w.void_amount)), h("td", { class: "n" }, pv ? delta(w.revenue, pv.revenue) : "—"), h("td", null, w.best ? dayLabel(w.best.day) + " · " + money(w.best.revenue) : "—")); })))));
}
const ZD = { day: null, size: "w80" };
async function zreport(out, err) {
  document.body.classList.add("zr-print"); /* print CSS (tools.css) keeps the tab body visible; app.css hides every direct child of main.wrap when printing */
  const today = day0(0); ZD.day = ZD.day || today;
  const z = await api("GET", "/zreport?" + new URLSearchParams({ day: ZD.day })), dp = h("input", { type: "date", value: ZD.day, max: today, "aria-label": "Business day" }); dp.addEventListener("change", () => { ZD.day = dp.value || today; zreport(out, err).catch(e => flash(err, e.message)); });
  const r2 = (a, b, cls) => h("tr", { class: cls || "" }, h("td", null, a), h("td", { class: "n" }, b));
  const sec = (t, rows, cols) => rows.length ? [h("h4", null, t), h("table", null, rows.map(r => h("tr", null, cols.map((c, i) => h("td", { class: i ? "n" : "" }, typeof r[c] === "number" ? money(r[c]) : (r[c] == null ? "—" : r[c])))))) ] : null;
  const rep = h("div", { class: "zrep " + ZD.size, id: "zrep" }, h("h3", { class: "zc" }, z.cafe), z.address ? h("div", { class: "zc" }, z.address) : null, z.phone ? h("div", { class: "zc" }, z.phone) : null, h("h4", { class: "zc" }, "END OF DAY REPORT (Z)"), h("div", { class: "zc" }, "Business day: " + dayLabel(z.day) + " " + z.day + " (EAT)"),
    h("div", { class: "zc small" }, "First bill: " + eatT(z.first_bill_at) + " · Last bill: " + eatT(z.last_bill_at)), h("div", { class: "zc small" }, "Printed: " + eatFull(new Date().toISOString())), h("hr"),
    h("table", null, r2("Bills paid", z.bills + (z.first_receipt ? " (#" + z.first_receipt + "–#" + z.last_receipt + ")" : "")), r2("Gross sales", money(z.gross)), r2("Discounts", "− " + money(z.discount)), r2("Net sales", money(z.net_sales), "b"), r2("Service charge", money(z.service)), r2("VAT", money(z.vat)), r2("TOTAL COLLECTED (ETB)", money(z.total_collected), "b g"), r2("Average bill", money(z.avg_bill))), h("hr"),
    h("h4", null, "Payments by method"), h("table", null, z.methods.length ? z.methods.map(m => r2(m.name + " (" + m.bills + " bills)", money(m.amount))) : r2("—", "0"), r2("EXPECTED CASH IN DRAWER", money(z.expected_cash), "b g"), r2("  cash collected by cashiers", money(z.cash_by_cashier)), r2("  cash collected by manager", money(z.manager_collected.cash)), r2("Manager-collected (" + z.manager_collected.bills + " bills)", money(z.manager_collected.amount))), h("hr"),
    h("h4", null, "Voids & cancellations"), h("table", null, r2("Voided lines", z.voids.lines + " · " + money(z.voids.amount)), r2("Cancelled bills", z.voids.cancelled_bills + " · " + money(z.voids.cancelled_value)), z.voids.reasons.map(v => r2("  • " + v.reason + " ×" + v.n, money(v.amount)))), h("hr"),
    sec("Sales by section", z.sections, ["name", "qty", "amount"]), sec("Top dishes", z.top.slice(0, 10), ["name", "qty", "amount"]), sec("By cashier", z.cashiers, ["name", "bills", "amount"]), sec("By waiter", z.waiters, ["name", "bills", "amount"]),
    z.open_now.length ? h("div", { class: "zwarn" }, h("b", null, "⚠ " + z.open_now.length + " open / unpaid table(s) — " + money(z.open_value) + " ETB not yet in totals"), h("div", null, z.open_now.map(o => "Table " + o.table_label + " (" + money(o.value) + ", opened " + eatT(o.opened_at) + ")").join(" · "))) : h("div", { class: "zc small" }, "All tables closed."));
  const sz = h("select", { "aria-label": "Print size" }, h("option", { value: "w80", selected: ZD.size === "w80" }, "80 mm receipt"), h("option", { value: "a4", selected: ZD.size === "a4" }, "A4 page")); sz.addEventListener("change", () => { ZD.size = sz.value; rep.className = "zrep " + ZD.size; });
  out.replaceChildren(h("div", { class: "panel noprint" }, h("div", { class: "row" }, h("div", null, h("label", null, "Business day"), dp), h("div", null, h("label", null, "Print size"), sz), h("button", { class: "btn", onclick: () => window.print() }, "Print / Save PDF"), h("button", { class: "btn sec", onclick: () => download("/zreport.csv?day=" + ZD.day, "barkot-z-report-" + ZD.day + ".csv", err) }, "Z report CSV")),
    z.open_now.length ? h("div", { class: "msg err" }, z.open_now.length + " table(s) still open — close or cancel them before the final Z report.") : null), h("div", { class: "panel zwrap" }, rep));
}
async function overview(out) {
  const A = await api("GET", "/analytics?" + qs()), k = A.kpi;
  out.replaceChildren(h("div", { class: "kpis" }, kpi(money(k.revenue), "Revenue (ETB)", "paid bills"), kpi(money(k.bills), "Paid bills"), kpi(money(k.avg_bill), "Average bill"), kpi(money(k.items_sold), "Items sold"), kpi(k.void_lines + " · " + money(k.void_amount), "Voided lines · ETB"), kpi(k.cancelled_bills + " · " + money(k.cancelled_value), "Cancelled bills · ETB"), kpi(k.open_bills + " · " + money(k.open_value), "Open bills now · ETB")),
    h("div", { class: "panel" }, h("h3", null, "Revenue by day"), barChart(A.byDay.map(d => ({ day: d.day, revenue: d.revenue, bills: d.bills })), "day", "Revenue by day")),
    h("div", { class: "panel" }, h("h3", null, "Revenue by hour of day (EAT)"), barChart(A.byHour.map(d => ({ hr: String(d.hour).padStart(2, "0"), revenue: d.revenue, bills: d.bills })), "hr", "Revenue by hour")),
    h("div", { class: "panel" }, h("h3", null, "Totals"), h("table", null, [["Subtotal", k.subtotal], ["Service charge", k.service], ["VAT", k.vat], ["Discounts", k.discount], ["Total revenue", k.revenue]].map(([a, v]) => h("tr", null, h("td", null, a), h("td", { class: "n" }, money(v) + " ETB")))), h("p", { class: "hint" }, A.note)));
}
async function breakdowns(out) {
  const A = await api("GET", "/analytics?" + qs()), rb = [["name", ""], ["bills", "Bills"], ["revenue", "ETB"]];
  const c = (t, cols) => cols.map((x, i) => i ? x : [x[0], t]);
  out.replaceChildren(tbl("By cashier (who closed the bill)", A.byCashier, c("Cashier", rb)), tbl("Payments collected by (cashier vs manager)", A.byCollector.map(x => Object.assign({}, x, { role: x.role === "manager" ? "Manager (PIN)" : "Cashier" })), [["name", "Collected by"], ["role", "Role"], ["bills", "Bills"], ["revenue", "ETB"], ["cash", "of which cash"]]), tbl("By cashier (who entered the items)", A.byEntered, [["name", "Cashier"], ["bills", "Bills"], ["qty", "Items"], ["revenue", "ETB"]]), tbl("By waiter", A.byWaiter, c("Waiter", rb)), tbl("By table", A.byTable, c("Table", rb)),
    tbl("By payment method", A.byMethod, [["name", "Method"], ["bills", "Bills"], ["revenue", "ETB"], ["tendered", "Tendered"], ["change", "Change given"]]), tbl("By section", A.bySection, [["name", "Section"], ["qty", "Qty"], ["revenue", "ETB"]]), tbl("By day", A.byDay, [["day", "Day"], ["bills", "Bills"], ["revenue", "ETB"]]), tbl("By hour (EAT)", A.byHour.filter(x => x.bills), [["hour", "Hour"], ["bills", "Bills"], ["revenue", "ETB"]]));
}
async function dishes(out) {
  const A = await api("GET", "/analytics?" + qs());
  out.replaceChildren(h("div", { class: "panel" }, h("h3", null, "Top sellers (quantity)"), hbars(A.top.map(x => ({ name: x.name, v: x.qty })), " sold")), tbl("Top sellers — detail", A.top, [["name", "Dish"], ["qty", "Qty"], ["revenue", "ETB"]]),
    tbl("Slowest sellers (available dishes, fewest sold)", A.bottom, [["name", "Dish"], ["qty", "Qty"], ["revenue", "ETB"]]));
}
async function voidsView(out) {
  const V = await api("GET", "/voids?" + qs());
  out.replaceChildren(tbl("Voided / removed lines", V.lines.map(l => ({ when: eat(l.voided_at), bill: l.receipt_no ? "#" + l.receipt_no : "open #" + l.bill_id, table: l.table_label, dish: dname(l), qty: l.qty, amount: l.amount, reason: l.void_reason, by: l.voided_by || "—", added: eat(l.created_at) + (l.created_by ? " · " + l.created_by : "") })), [["when", "Voided at"], ["bill", "Bill"], ["table", "Table"], ["dish", "Dish"], ["qty", "Qty"], ["amount", "ETB"], ["reason", "Reason"], ["by", "Voided by"], ["added", "Line added"]]),
    tbl("Cancelled bills", V.cancelled.map(c => ({ when: eat(c.cancelled_at), bill: "#" + c.bill_id, table: c.table_label, waiter: c.waiter_name || "—", by: c.cancelled_by || "—", opened: eat(c.opened_at) + " · " + c.opened_by, value: c.value, reason: c.cancel_reason })), [["when", "Cancelled at"], ["bill", "Bill"], ["table", "Table"], ["waiter", "Waiter"], ["by", "Cancelled by"], ["opened", "Opened by"], ["value", "Value ETB"], ["reason", "Reason"]]),
    tbl("Quantity reductions (audit)", V.reductions.map(r => ({ when: eat(r.ts), bill: r.receipt_no ? "#" + r.receipt_no : "open #" + r.bill_id, table: r.table_label, who: r.actor, what: (r.detail.item || "") + ": " + r.detail.from + " → " + r.detail.to, reason: r.detail.reason || "" })), [["when", "When"], ["bill", "Bill"], ["table", "Table"], ["who", "By"], ["what", "Change"], ["reason", "Reason"]]),
    h("p", { class: "hint" }, V.note));
}
async function ledger(out, err) {
  const L = await api("GET", "/ledger?" + qs({ page: RP.page, per: RP.per, sort: RP.sort, dir: RP.dir }));
  const th = (k, t, n) => h("th", { class: n ? "n sortable" : "sortable", tabindex: 0, role: "button", "aria-sort": RP.sort === k ? (RP.dir === "asc" ? "ascending" : "descending") : "none", onclick: () => { if (RP.sort === k) RP.dir = RP.dir === "asc" ? "desc" : "asc"; else { RP.sort = k; RP.dir = "desc"; } RP.page = 1; ledger(out, err).catch(e => flash(err, e.message)); }, onkeydown: e => { if (e.key === "Enter") e.target.click(); } }, t + (RP.sort === k ? (RP.dir === "asc" ? " ▲" : " ▼") : ""));
  const stat = r => h("span", { class: "tag st-" + r.status }, r.status === "cancelled" ? "voided" : r.status);
  const rows = []; 
  L.rows.forEach(r => { const det = h("tr", { class: "detail hidden" }, h("td", { colspan: 10 }, "Loading…"));
    const tr = h("tr", { class: "brow", tabindex: 0, role: "button", "aria-expanded": "false", onclick: async () => { const open = det.classList.toggle("hidden") === false; tr.setAttribute("aria-expanded", String(open)); if (open && !det.dataset.loaded) { try { det.firstChild.replaceChildren(await billDetail(r.id)); det.dataset.loaded = "1"; } catch (e) { det.firstChild.textContent = e.message; } } }, onkeydown: e => { if (e.key === "Enter") tr.click(); } },
      h("td", null, eat(r.paid_at || r.cancelled_at || r.opened_at)), h("td", null, r.receipt_no ? "#" + r.receipt_no : "—"), h("td", null, r.table), h("td", null, (r.opened_by || "—") + (r.status === "paid" && r.paid_by && r.paid_by !== r.opened_by ? " → " + r.paid_by : "")), h("td", null, r.waiter || "—"), h("td", null, stat(r)), h("td", { class: "n" }, r.items + (r.void_lines ? " (−" + r.void_lines + " void)" : "")), h("td", { class: "kcell" + (r.kitchen && r.kitchen.slow ? " slowrow" : ""), title: kTimingText(r.kitchen) }, r.kitchen && r.kitchen.state !== "none" ? (r.kitchen.state === "served" ? "" : "⏳ ") + kMin(r.kitchen.total_min) + (r.kitchen.slow ? " ⚑" : "") : "—"), h("td", null, r.method || "—"), h("td", { class: "n" }, r.total != null ? money(r.total) : (r.status === "cancelled" ? "(" + money(r.value) + ")" : "≈ " + money(r.value))));
    rows.push(tr, det); });
  const pager = h("div", { class: "row" }, h("button", { class: "btn sm grey", disabled: L.page <= 1, onclick: () => { RP.page--; ledger(out, err); } }, "← Prev"), h("span", { class: "hint" }, `Page ${L.page} of ${L.pages} · ${money(L.total)} bills`), h("button", { class: "btn sm grey", disabled: L.page >= L.pages, onclick: () => { RP.page++; ledger(out, err); } }, "Next →"),
    (() => { const s = h("select", { "aria-label": "Rows per page" }, [10, 25, 50, 100].map(n => h("option", { value: n, selected: RP.per === n }, n + " per page"))); s.addEventListener("change", () => { RP.per = Number(s.value); RP.page = 1; ledger(out, err); }); return s; })());
  out.replaceChildren(h("div", { class: "panel" }, h("h3", null, "Bills ledger"), h("p", { class: "hint" }, "Tap a row for the full detail: every line with who added it and when, voids, service / VAT, payment. Times are EAT. Open bills show an estimated total (≈); voided bills show their value in brackets."),
    L.rows.length ? h("div", { class: "tscroll" }, h("table", { class: "ledger" }, h("tr", null, th("ts", "Time"), th("receipt", "Receipt"), th("table", "Table"), th("cashier", "Entered → collected"), th("waiter", "Waiter"), th("status", "Status"), th("items", "Items", true), h("th", { class: "n", title: "Order to served (first sent to last batch served); ⏳ = still in progress, ⚑ = slow" }, "Kitchen"), th("method", "Payment"), th("total", "ETB", true)), rows)) : h("p", null, "No bills match these filters."), pager));
}
async function billDetail(id) {
  const D = await api("GET", "/ledger/" + id), b = D.bill, kv = (k, v) => h("div", { class: "kv" }, h("span", null, k), h("b", null, v == null || v === "" ? "—" : v));
  return h("div", { class: "bdetail" },
    h("div", { class: "kvs" }, kv("Bill", (b.receipt_no ? "Receipt #" + b.receipt_no : "Open bill") + " · id " + b.id), kv("Table", b.table), kv("Status", b.status === "cancelled" ? "voided (cancelled)" : b.status), kv("Order entered by", b.opened_by), kv("Waiter", b.waiter || "(none)"),
      kv("Bill opened", eatFull(b.opened_at)), kv("First line entered", eatFull(b.first_line_at)), kv("Last line entered", eatFull(b.last_line_at)), kv("Payment collected", eatFull(b.paid_at) + (b.paid_by ? " by " + b.paid_by : "") + (b.collected_role === "manager" ? " (manager PIN)" : "")), b.status === "cancelled" ? kv("Cancelled", eatFull(b.cancelled_at) + (b.cancelled_by ? " by " + b.cancelled_by : "") + " — " + b.cancel_reason) : null),
    kTimingView(D.kitchen),
    h("div", { class: "tscroll" }, h("table", null, h("tr", null, ["Dish", "Qty", "Price", "Total", "Note", "Added (EAT)", "Added by", "Void"].map((t, i) => h("th", { class: [1, 2, 3].includes(i) ? "n" : "" }, t))),
      D.lines.map(l => h("tr", { class: l.voided ? "voidrow" : "" }, h("td", null, dname(l)), h("td", { class: "n" }, l.qty), h("td", { class: "n" }, money(l.unit_price)), h("td", { class: "n" }, money(l.line_total)), h("td", null, l.note || ""), h("td", null, eatT(l.created_at)), h("td", null, l.created_by || "—"),
        h("td", null, l.voided ? "VOID: " + (l.void_reason || "") + " — " + (l.voided_by || "?") + " " + eatT(l.voided_at) : ""))))),
    h("table", { class: "totals" }, [["Subtotal (live lines)", b.subtotal], b.discount ? ["Discount", -b.discount] : null, b.service_pct ? ["Service charge " + b.service_pct + "%", b.service] : null, b.vat_pct ? ["VAT " + b.vat_pct + "%", b.vat] : null].filter(Boolean).map(([a, v]) => h("tr", null, h("td", null, a), h("td", { class: "n" }, money(v)))),
      h("tr", { class: "g" }, h("td", null, b.provisional ? "Estimated total" : "Total"), h("td", { class: "n" }, b.total != null ? money(b.total) : "—"))),
    b.method ? h("p", null, "Payment: ", h("b", null, b.method), b.method === "cash" ? " · tendered " + money(b.tendered) + " · change " + money(b.change) : "") : null,
    D.audit.length ? h("details", null, h("summary", null, "Audit trail (" + D.audit.length + ")"), h("table", null, D.audit.map(a => h("tr", null, h("td", null, eatT(a.ts)), h("td", null, a.role + ": " + (a.actor || "")), h("td", null, a.action), h("td", null, JSON.stringify(a.detail)))))) : null);
}
/* ---- QR ---- */
async function qr(body) { await QRX.render(body, { api, settings: await api("GET", "/settings") }); } /* poster + table cards: public/admin/qrcards.js (+ qrcards.css) */
boot();

/* ---- Kitchen speed (Reports → Kitchen speed) ---- */
const KS = { sort: "sent", dir: "desc", dsort: "qty", ddir: "desc", slow: 15 };
async function kitchenSpeed(out, err) {
  const D = await api("GET", "/kitchen?" + qs({ slow: KS.slow })), S = D.summary, m = x => x == null ? "—" : kMin(x), mn = x => x == null ? "—" : String(x);
  if (!S.tickets) return out.replaceChildren(h("div", { class: "panel" }, h("h3", null, "Kitchen speed"), h("p", null, "No kitchen tickets in this period."), h("p", { class: "hint" }, "Tickets appear here once the cashier uses “Send to kitchen”. Older bills have no kitchen timing.")));
  const th = (st, k, label, n, key) => h("th", { class: (n ? "n " : "") + "sortable", tabindex: 0, role: "button", "aria-sort": st[key] === k ? (st[key + "dir"] === "asc" ? "ascending" : "descending") : "none", onclick: () => { if (st[key] === k) st[key + "dir"] = st[key + "dir"] === "asc" ? "desc" : "asc"; else { st[key] = k; st[key + "dir"] = "desc"; } kitchenSpeed(out, err).catch(e => flash(err, e.message)); }, onkeydown: e => { if (e.key === "Enter") e.target.click(); } }, label + (st[key] === k ? (st[key + "dir"] === "asc" ? " ▲" : " ▼") : ""));
  const cmp = (a, b, k, dir) => { const x = a[k], y = b[k]; const r = x == null ? (y == null ? 0 : 1) : y == null ? -1 : typeof x === "string" ? x.localeCompare(y) : x - y; return (dir === "asc" ? r : -r) || 0; };
  const OS = { sort: KS.sort, sortdir: KS.dir }; const orders = D.orders.slice().sort((a, b) => cmp(a, b, { sent: "sent_eat", order: "order_id", table: "table", waiter: "waiter", batches: "batches", items: "items", ready: "ready_min", served: "served_min" }[KS.sort] || "sent_eat", KS.dir));
  const DS = { dsort: KS.dsort, dsortdir: KS.ddir }, dk = { dish: "name_en", section: "section", qty: "qty", tickets: "tickets", ready: "avg_ready", median: "median_ready", served: "avg_served", slowest: "slowest_ready" };
  const dishes = D.dishes.slice().sort((a, b) => cmp(a, b, dk[KS.dsort] || "qty", KS.ddir));
  const sortSt = { sort: KS.sort, sortdir: KS.dir }, dst = { dsort: KS.dsort, dsortdir: KS.ddir };
  const h1 = (k, l, n) => th(sortSt, k, l, n, "sort"), h2 = (k, l, n) => th(dst, k, l, n, "dsort");
  const sl = h("input", { type: "number", min: 1, max: 240, value: KS.slow, "aria-label": "Slow threshold minutes", style: "width:5rem" }); sl.addEventListener("change", () => { KS.slow = Math.min(240, Math.max(1, Number(sl.value) || 15)); kitchenSpeed(out, err).catch(e => flash(err, e.message)); });
  const slowest = S.slowest ? "Table " + S.slowest.table + " · order " + S.slowest.order_id : "";
  const small = (title, rows, label) => h("div", { class: "panel" }, h("h3", null, title), h("div", { class: "tscroll" }, h("table", { class: "kspeed" }, h("tr", null, [label, "Tickets", "Avg ready", "Avg served", "Slow"].map((t, i) => h("th", { class: i ? "n" : "" }, t))), rows.map(r => h("tr", { class: r.slow ? "slowrow" : "" }, h("td", null, r.name), h("td", { class: "n" }, r.tickets), h("td", { class: "n" }, m(r.avg_ready)), h("td", { class: "n" }, m(r.avg_served)), h("td", { class: "n" }, r.slow))))));
  out.replaceChildren(
    h("div", { class: "panel" }, h("h3", null, "Kitchen speed"), h("p", { class: "hint" }, "Minutes from “Send to kitchen” to Ready / Served, by the period above (date of sending, EAT). Unfinished tickets are shown as in progress and left out of averages; cancelled tickets and voided items are excluded."),
      h("div", { class: "row" }, h("div", null, h("label", null, "Slow if over (min)"), sl), h("button", { class: "btn sec", onclick: () => download("/kitchen.csv?" + qs({ slow: KS.slow }), "barkot-kitchen-speed.csv", err) }, "Export CSV"))),
    h("div", { class: "kpis" }, kpi(m(S.sent_to_ready.avg), "Avg time to ready", "median " + m(S.sent_to_ready.median) + " · p90 " + m(S.sent_to_ready.p90)), kpi(m(S.sent_to_served.avg), "Avg time to served", S.served + " served · median " + m(S.sent_to_served.median) + " · p90 " + m(S.sent_to_served.p90)),
      kpi(S.within_target_pct == null ? "—" : S.within_target_pct + "%", "Within " + D.slow_minutes + " min", S.slow_count + " slow of " + S.finished + " finished"), kpi(S.slowest ? m(S.slowest.minutes) : "—", "Slowest ticket", slowest),
      kpi(m(S.sent_to_preparing.avg), "Avg wait to start", "preparing → ready " + m(S.preparing_to_ready.avg)), kpi(S.tickets, "Tickets", S.in_progress + " in progress" + (S.overdue_in_progress ? " (" + S.overdue_in_progress + " overdue)" : "") + (S.cancelled_excluded ? " · " + S.cancelled_excluded + " cancelled excluded" : ""))),
    h("div", { class: "panel kspeed" }, h("h3", null, "By order"), h("p", { class: "hint" }, "One row per bill. Minutes run from the first batch sent to the last batch ready / served (add-ons included)."), h("div", { class: "tscroll" }, h("table", { class: "kspeed" }, h("tr", null, h1("sent", "Sent (EAT)"), h1("order", "Order", true), h1("table", "Table"), h1("waiter", "Waiter"), h1("batches", "Batches", true), h1("items", "Items", true), h1("ready", "To ready", true), h1("served", "To served", true)),
      orders.map(o => h("tr", { class: o.slow || o.overdue ? "slowrow" : "" }, h("td", null, o.sent_eat), h("td", { class: "n" }, (o.receipt_no ? "#" + o.receipt_no + " · " : "") + o.order_id), h("td", null, o.table), h("td", null, o.waiter || "—"), h("td", { class: "n" }, o.batches), h("td", { class: "n" }, o.items),
        h("td", { class: "n" }, o.in_progress ? h("span", { class: "dim" }, "in progress " + m(o.elapsed_min)) : m(o.ready_min), o.slow ? h("span", { class: "flag" }, "SLOW") : o.overdue ? h("span", { class: "flag" }, "OVERDUE") : null), h("td", { class: "n" }, o.served_min != null ? m(o.served_min) : "—")))))),
    h("div", { class: "panel" }, h("h3", null, "By dish — ticket time"), h("p", { class: "hint" }, "Ticket time: dishes sent together share the batch time (a slow dish slows every dish on its ticket). Quantities are what was sent to the kitchen."), h("div", { class: "tscroll" }, h("table", { class: "kspeed" }, h("tr", null, h2("dish", "Dish"), h2("section", "Section"), h2("qty", "Qty", true), h2("tickets", "Tickets", true), h2("ready", "Avg ready", true), h2("median", "Median ready", true), h2("served", "Avg served", true), h2("slowest", "Slowest", true)),
      dishes.map(d => h("tr", { class: d.slow ? "slowrow" : "" }, h("td", null, dname(d)), h("td", null, d.section), h("td", { class: "n" }, d.qty), h("td", { class: "n" }, d.tickets), h("td", { class: "n" }, m(d.avg_ready)), h("td", { class: "n" }, m(d.median_ready)), h("td", { class: "n" }, m(d.avg_served)), h("td", { class: "n" }, m(d.slowest_ready))))))),
    h("div", { class: "kcols" }, small("By section", D.sections, "Section"), small("By waiter", D.waiters, "Waiter"), small("By hour (EAT)", D.hours, "Hour")));
}
