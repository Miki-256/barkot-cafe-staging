/* BARKOT CAFE — Commercial Admin Inventory, Recipes/BOM, Purchases, Stock Counts, Ledger & COGS */
"use strict";

(function () {
  let SUB = "overview";
  const SUBTABS = [
    ["overview", "Overview"],
    ["ingredients", "Ingredients"],
    ["recipes", "Recipes & Stock"],
    ["purchases", "Purchases"],
    ["adjust", "Waste & Count"],
    ["suppliers", "Suppliers"],
    ["ledger", "Ledger & COGS"],
  ];
  const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const r4 = n => Math.round((Number(n) || 0) * 10000) / 10000;
  const fmtEtb = n => Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

  async function renderInventory(root, err, api) {
    const subNav = h("div", { class: "subtabs", role: "tablist" },
      SUBTABS.map(([k, lbl]) => h("button", {
        type: "button",
        class: SUB === k ? "on" : "",
        "aria-selected": String(SUB === k),
        onclick: () => { SUB = k; renderInventory(root, err, api); }
      }, lbl))
    );
    const body = h("div");
    root.replaceChildren(subNav, body);
    const fn = { overview, ingredients, recipes, purchases, adjust, suppliers, ledger }[SUB];
    try { await fn(body, err, api); }
    catch (e) { flash(err, e.message || "Error loading inventory"); }
  }

  /* ---- 1. Overview & Low-Stock Alerts ---- */
  async function overview(body, err, api) {
    const [ov, cogs] = await Promise.all([
      api("GET", "/inventory/overview"),
      api("GET", "/inventory/reports/cogs"),
    ]);
    const avgM = cogs.avg_gross_margin_pct != null ? cogs.avg_gross_margin_pct + "%" : "—";
    body.replaceChildren(
      h("div", { class: "kpis" },
        h("div", { class: "kpi" }, h("div", { class: "kl" }, "Stock Valuation"), h("div", { class: "kpi-val num" }, fmtEtb(ov.stock_value) + " ETB"), h("div", { class: "ks" }, ov.ingredients_count + " active ingredients")),
        h("div", { class: "kpi " + (ov.low_ingredients.length ? "warn" : "ok") }, h("div", { class: "kl" }, "Low Stock Alerts"), h("div", { class: "kpi-val num" }, ov.low_ingredients.length), h("div", { class: "ks" }, ov.low_ingredients.length ? "Needs reorder soon" : "All stock healthy")),
        h("div", { class: "kpi " + (ov.auto_86d_dishes.length ? "danger" : "ok") }, h("div", { class: "kl" }, "Auto-86'd Dishes"), h("div", { class: "kpi-val num" }, ov.auto_86d_dishes.length), h("div", { class: "ks" }, ov.tracked_dishes_count + " dishes tracked")),
        h("div", { class: "kpi ok" }, h("div", { class: "kl" }, "Avg Gross Margin"), h("div", { class: "kpi-val num" }, avgM), h("div", { class: "ks" }, "Across recipe/unit dishes")),
        h("div", { class: "kpi warn" }, h("div", { class: "kl" }, "30-Day Waste"), h("div", { class: "kpi-val num" }, fmtEtb(ov.waste_30d.cost) + " ETB"), h("div", { class: "ks" }, ov.waste_30d.events + " logged events"))
      ),
      h("div", { class: "grid2" },
        h("div", { class: "panel" },
          h("div", { class: "row between", style: "margin-bottom:10px" },
            h("h3", null, "Low-Stock Ingredients"),
            h("button", { class: "btn sm", onclick: () => { SUB = "purchases"; renderInventory(body.parentElement, err, api); } }, "+ Receive Purchase")
          ),
          ov.low_ingredients.length
            ? h("div", { class: "tscroll" }, h("table", null,
                h("tr", null, h("th", null, "Ingredient"), h("th", { class: "n" }, "On Hand"), h("th", { class: "n" }, "Min Stock")),
                ov.low_ingredients.map(i => h("tr", { class: "lowrow" },
                  h("td", null, h("b", null, i.name)),
                  h("td", { class: "n" }, r4(i.current_stock) + " " + i.base_unit),
                  h("td", { class: "n" }, r4(i.min_stock) + " " + i.base_unit)
                ))
              ))
            : h("p", { class: "hint" }, "Every ingredient is above its minimum stock threshold.")
        ),
        h("div", { class: "panel" },
          h("div", { class: "row between", style: "margin-bottom:10px" },
            h("h3", null, "Dishes Auto-86'd / Low"),
            h("button", { class: "btn sm sec", onclick: () => { SUB = "recipes"; renderInventory(body.parentElement, err, api); } }, "Manage Recipes")
          ),
          (ov.auto_86d_dishes.length || ov.low_stock_dishes.length)
            ? h("div", { class: "tscroll" }, h("table", null,
                h("tr", null, h("th", null, "Dish"), h("th", null, "Status")),
                ov.auto_86d_dishes.map(d => h("tr", { class: "outrow" }, h("td", null, h("b", null, cleanDishName(d.name_en, "en"))), h("td", null, h("span", { class: "badge danger" }, "86'd · " + (d.limiting_ingredient || "Out"))))),
                ov.low_stock_dishes.map(d => h("tr", { class: "lowrow" }, h("td", null, cleanDishName(d.name_en, "en")), h("td", null, h("span", { class: "badge warn" }, d.available_portions + " portions left"))))
              ))
            : h("p", { class: "hint" }, "All tracked dishes have healthy available portions.")
        )
      )
    );
  }

  /* ---- 2. Ingredients CRUD ---- */
  async function ingredients(body, err, api) {
    const [ingRes, supRes] = await Promise.all([api("GET", "/inventory/ingredients"), api("GET", "/inventory/suppliers")]);
    const list = ingRes.ingredients || [], sups = supRes.suppliers || [];
    let q = "";
    const tblWrap = h("div");

    const openEdit = cur => {
      const fName = h("input", { value: cur ? cur.name : "", placeholder: "e.g. Espresso Coffee Beans" });
      const fCat = h("input", { value: cur ? cur.category : "General", placeholder: "Coffee / Dairy / Bakery / Produce" });
      const fBase = h("select", null, ["g", "ml", "pcs"].map(u => h("option", { value: u, selected: (cur ? cur.base_unit : "g") === u }, u)));
      const fPur = h("input", { value: cur ? cur.purchase_unit : "kg", placeholder: "kg / L / pack / tray" });
      const fConv = h("input", { type: "number", step: "any", value: cur ? cur.purchase_to_base : 1000 });
      const fStock = h("input", { type: "number", step: "any", value: cur ? cur.current_stock : 0, disabled: !!cur });
      const fMin = h("input", { type: "number", step: "any", value: cur ? cur.min_stock : 0 });
      const fCost = h("input", { type: "number", step: "any", value: cur ? cur.avg_unit_cost : 0 });
      const fSup = h("select", null, h("option", { value: "" }, "— No supplier —"), sups.map(s => h("option", { value: s.id, selected: cur && cur.supplier_id === s.id }, s.name)));
      const fSell = h("input", { type: "checkbox", checked: cur ? Boolean(cur.is_sellable_unit) : false });
      const fAct = h("input", { type: "checkbox", checked: cur ? Boolean(cur.active) : true });

      dlg({
        title: cur ? "Edit Ingredient" : "New Ingredient",
        wide: true,
        ok: cur ? "Save Changes" : "Create Ingredient",
        body: h("div", null,
          h("div", { class: "grid2" },
            h("div", null, h("label", null, "Ingredient Name"), fName),
            h("div", null, h("label", null, "Category"), fCat)
          ),
          h("div", { class: "grid3" },
            h("div", null, h("label", null, "Base Unit"), fBase),
            h("div", null, h("label", null, "Purchase Unit"), fPur),
            h("div", null, h("label", null, "Base units per Purchase unit"), fConv)
          ),
          h("div", { class: "grid3" },
            h("div", null, h("label", null, cur ? "Current Stock (use Adjust/Purchase)" : "Opening Stock (base unit)"), fStock),
            h("div", null, h("label", null, "Min Stock Alert"), fMin),
            h("div", null, h("label", null, "Avg Cost per Base Unit (ETB)"), fCost)
          ),
          h("div", { class: "grid2" },
            h("div", null, h("label", null, "Primary Supplier"), fSup),
            h("div", { style: "padding-top:26px;display:flex;gap:14px;flex-wrap:wrap" },
              h("label", { class: "inline" }, fSell, "Packaged sellable unit"),
              cur ? h("label", { class: "inline" }, fAct, "Active") : null
            )
          )
        ),
        onOk: async () => {
          const payload = {
            name: fName.value.trim(), category: fCat.value.trim() || "General",
            base_unit: fBase.value, purchase_unit: fPur.value.trim() || fBase.value,
            purchase_to_base: Number(fConv.value) || 1, min_stock: Number(fMin.value) || 0,
            avg_unit_cost: Number(fCost.value) || 0, supplier_id: fSup.value ? Number(fSup.value) : null,
            is_sellable_unit: fSell.checked, active: fAct.checked
          };
          if (!cur) payload.current_stock = Number(fStock.value) || 0;
          if (cur) await api("PUT", "/inventory/ingredients/" + cur.id, payload);
          else await api("POST", "/inventory/ingredients", payload);
          flash(err, cur ? "Ingredient updated" : "Ingredient created", true);
          ingredients(body, err, api);
        }
      });
    };

    const draw = () => {
      const term = q.trim().toLowerCase();
      const rows = list.filter(i => !term || [i.name, i.category, i.supplier_name].join(" ").toLowerCase().includes(term));
      tblWrap.replaceChildren(h("div", { class: "tscroll" }, h("table", null,
        h("tr", null, h("th", null, "Name"), h("th", null, "Category"), h("th", { class: "n" }, "On Hand"), h("th", { class: "n" }, "Min"), h("th", { class: "n" }, "Avg Cost / Unit"), h("th", { class: "n" }, "Value (ETB)"), h("th", null, "Supplier"), h("th", null, "")),
        rows.map(i => {
          const low = i.active && Number(i.current_stock) <= Number(i.min_stock);
          const val = r2(Math.max(0, Number(i.current_stock)) * Number(i.avg_unit_cost));
          return h("tr", { class: low ? "lowrow" : "" },
            h("td", null, h("b", null, i.name), i.is_sellable_unit ? h("span", { class: "badge copper", style: "margin-left:6px" }, "Unit") : null, !i.active ? h("span", { class: "badge", style: "margin-left:6px" }, "Inactive") : null),
            h("td", null, i.category || "—"),
            h("td", { class: "n" }, r4(i.current_stock) + " " + i.base_unit),
            h("td", { class: "n" }, r4(i.min_stock) + " " + i.base_unit),
            h("td", { class: "n" }, Number(i.avg_unit_cost || 0).toFixed(4) + "/" + i.base_unit),
            h("td", { class: "n" }, fmtEtb(val)),
            h("td", null, i.supplier_name || "—"),
            h("td", { class: "r" }, h("button", { class: "btn sm sec", onclick: () => openEdit(i) }, "Edit"))
          );
        })
      )));
    };
    body.replaceChildren(
      h("div", { class: "panel" },
        h("div", { class: "adm-toolbar" },
          h("h3", null, "Ingredients (" + list.length + ")"),
          h("div", { class: "row" },
            h("input", { type: "search", placeholder: "Search ingredients…", style: "max-width:240px", oninput: e => { q = e.target.value; draw(); } }),
            h("button", { class: "btn", onclick: () => openEdit(null) }, "+ Add Ingredient")
          )
        ),
        tblWrap
      )
    );
    draw();
  }

  /* ---- 3. Dish Recipes & Stock Control (BOM + COGS + Margin) ---- */
  async function recipes(body, err, api) {
    const [dRes, ingRes] = await Promise.all([api("GET", "/inventory/dishes"), api("GET", "/inventory/ingredients")]);
    const dishes = dRes.dishes || [], ings = (ingRes.ingredients || []).filter(x => x.active);
    let q = "", modeFilter = "all";
    const listWrap = h("div");

    const openRecipe = async d => {
      const detail = await api("GET", "/inventory/dishes/" + d.id + "/recipe");
      let mode = detail.track_mode || "none";
      let auto86 = Boolean(detail.auto_86);
      let lowTh = detail.low_stock_threshold != null ? detail.low_stock_threshold : 5;
      let stockIngId = detail.stock_ingredient_id || "";
      let lines = (detail.recipe || []).map(r => ({ ingredient_id: r.ingredient_id, qty_per_serving: r.qty_per_serving, waste_factor: r.waste_factor != null ? r.waste_factor : 0 }));

      const wrap = h("div");
      const paint = () => {
        const modeSel = h("select", { onchange: e => { mode = e.target.value; paint(); } },
          h("option", { value: "none", selected: mode === "none" }, "None (Unlimited)"),
          h("option", { value: "recipe", selected: mode === "recipe" }, "Recipe / BOM (Ingredients)"),
          h("option", { value: "unit", selected: mode === "unit" }, "Single Unit Stock (e.g. Bottle)")
        );
        const unitSel = h("select", { onchange: e => { stockIngId = e.target.value; paint(); } },
          h("option", { value: "" }, "Select sellable item…"),
          ings.map(i => h("option", { value: i.id, selected: String(stockIngId) === String(i.id) }, i.name + " (" + r4(i.current_stock) + " " + i.base_unit + ")"))
        );
        const autoCb = h("input", { type: "checkbox", checked: auto86, onchange: e => { auto86 = e.target.checked; } });
        const lowInp = h("input", { type: "number", min: 0, value: lowTh, oninput: e => { lowTh = Number(e.target.value) || 0; } });

        // Live client-side preview of COGS, Margin & Portions
        let estCost = 0, estPortions = null;
        if (mode === "unit" && stockIngId) {
          const ing = ings.find(x => String(x.id) === String(stockIngId));
          if (ing) { estCost = Number(ing.avg_unit_cost || 0); estPortions = Math.max(0, Math.floor(Number(ing.current_stock))); }
        } else if (mode === "recipe" && lines.length) {
          let minP = Infinity;
          for (const ln of lines) {
            const ing = ings.find(x => String(x.id) === String(ln.ingredient_id));
            if (!ing || !ln.qty_per_serving) continue;
            const eff = Number(ln.qty_per_serving) * (1 + Number(ln.waste_factor || 0));
            estCost += eff * Number(ing.avg_unit_cost || 0);
            minP = Math.min(minP, Math.max(0, Math.floor(Number(ing.current_stock) / eff)));
          }
          estPortions = isFinite(minP) ? minP : null;
        }
        const estMargin = detail.price > 0 && estCost > 0 ? r2(((detail.price - estCost) / detail.price) * 100) : null;

        wrap.replaceChildren(
          h("div", { class: "kpis", style: "margin-bottom:12px" },
            h("div", { class: "kpi" }, h("div", { class: "kl" }, "Menu Price"), h("div", { class: "kpi-val num" }, fmtEtb(detail.price) + " ETB")),
            h("div", { class: "kpi" }, h("div", { class: "kl" }, "Food Cost (COGS)"), h("div", { class: "kpi-val num" }, estCost > 0 ? fmtEtb(r2(estCost)) + " ETB" : "—")),
            h("div", { class: "kpi " + (estMargin != null && estMargin >= 60 ? "ok" : estMargin != null && estMargin < 40 ? "danger" : "warn") }, h("div", { class: "kl" }, "Gross Margin"), h("div", { class: "kpi-val num" }, estMargin != null ? estMargin + "%" : "—")),
            h("div", { class: "kpi" }, h("div", { class: "kl" }, "Available Portions"), h("div", { class: "kpi-val num" }, estPortions != null ? estPortions : "∞"))
          ),
          h("div", { class: "grid3" },
            h("div", null, h("label", null, "Stock Tracking Mode"), modeSel),
            h("div", null, h("label", null, "Low-Stock Threshold"), lowInp),
            h("div", { style: "padding-top:26px" }, h("label", { class: "inline" }, autoCb, "Auto-86 when out of stock"))
          ),
          mode === "unit" ? h("div", null, h("label", null, "Linked Unit Ingredient"), unitSel) : null,
          mode === "recipe" ? h("div", { style: "margin-top:12px" },
            h("div", { class: "row between", style: "margin-bottom:6px" },
              h("label", { style: "margin:0" }, "Recipe Lines (Qty per serving + Waste factor e.g. 0.05 = 5%)"),
              h("button", { type: "button", class: "btn sm sec", onclick: () => { if (!ings.length) return; lines.push({ ingredient_id: ings[0].id, qty_per_serving: 1, waste_factor: 0 }); paint(); } }, "+ Add Ingredient")
            ),
            lines.map((ln, idx) => {
              const selIng = ings.find(x => String(x.id) === String(ln.ingredient_id));
              const lineCost = selIng ? r2(Number(ln.qty_per_serving || 0) * (1 + Number(ln.waste_factor || 0)) * Number(selIng.avg_unit_cost || 0)) : 0;
              return h("div", { class: "rec-line" },
                h("select", { onchange: e => { ln.ingredient_id = Number(e.target.value); paint(); } },
                  ings.map(i => h("option", { value: i.id, selected: String(ln.ingredient_id) === String(i.id) }, i.name + " (" + i.base_unit + ")"))
                ),
                h("input", { type: "number", step: "any", min: 0, value: ln.qty_per_serving, placeholder: "Qty", onchange: e => { ln.qty_per_serving = Number(e.target.value) || 0; paint(); } }),
                h("input", { type: "number", step: "0.01", min: 0, max: 0.9, value: ln.waste_factor, placeholder: "Waste", onchange: e => { ln.waste_factor = Number(e.target.value) || 0; paint(); } }),
                h("span", { class: "num muted", style: "font-size:13px;text-align:right" }, fmtEtb(lineCost) + " ETB"),
                h("button", { type: "button", class: "btn sm ghost", onclick: () => { lines.splice(idx, 1); paint(); } }, "×")
              );
            })
          ) : null
        );
      };
      paint();

      dlg({
        title: "Recipe · " + cleanDishName(detail.name_en || d.name_en, "en"),
        wide: true,
        ok: "Save Recipe & Stock",
        body: wrap,
        onOk: async () => {
          const payload = {
            track_mode: mode,
            auto_86: auto86,
            low_stock_threshold: Number(lowTh) || 0,
            stock_ingredient_id: mode === "unit" && stockIngId ? Number(stockIngId) : null,
            recipe: mode === "recipe" ? lines.filter(l => l.ingredient_id && l.qty_per_serving > 0) : []
          };
          await api("PUT", "/inventory/dishes/" + d.id + "/recipe", payload);
          flash(err, "Recipe saved & live portions updated!", true);
          recipes(body, err, api);
        }
      });
    };

    const draw = () => {
      const term = q.trim().toLowerCase();
      const rows = dishes.filter(d => {
        if (modeFilter !== "all" && (d.track_mode || "none") !== modeFilter) return false;
        return !term || [d.name_en, d.name_om, d.name_am, d.section_en].join(" ").toLowerCase().includes(term);
      });
      listWrap.replaceChildren(h("div", { class: "tscroll" }, h("table", null,
        h("tr", null, h("th", null, "Dish"), h("th", null, "Section"), h("th", null, "Mode"), h("th", { class: "n" }, "Price"), h("th", { class: "n" }, "COGS"), h("th", { class: "n" }, "Margin"), h("th", { class: "n" }, "Portions"), h("th", null, "")),
        rows.map(d => {
          const mCls = d.gross_margin_pct == null ? "" : (d.gross_margin_pct >= 60 ? "ok" : d.gross_margin_pct >= 40 ? "warn" : "danger");
          const pBadge = d.track_mode === "none" ? h("span", { class: "badge" }, "∞") : (d.auto_86d ? h("span", { class: "badge danger" }, "0 (86'd)") : h("span", { class: "badge " + (d.low_stock ? "warn" : "ok") }, d.available_portions));
          return h("tr", null,
            h("td", null, h("b", null, cleanDishName(d.name_en || d.name_om, "en"))),
            h("td", null, d.section_en || "—"),
            h("td", null, h("span", { class: "badge " + (d.track_mode === "none" ? "" : "copper") }, d.track_mode || "none")),
            h("td", { class: "n" }, fmtEtb(d.price)),
            h("td", { class: "n" }, d.unit_cogs != null ? fmtEtb(d.unit_cogs) : "—"),
            h("td", { class: "n" }, d.gross_margin_pct != null ? h("span", { class: "badge " + mCls }, d.gross_margin_pct + "%") : "—"),
            h("td", { class: "n" }, pBadge),
            h("td", { class: "r" }, h("button", { class: "btn sm sec", onclick: () => openRecipe(d) }, "Edit Recipe"))
          );
        })
      )));
    };
    body.replaceChildren(h("div", { class: "panel" },
      h("div", { class: "adm-toolbar" },
        h("h3", null, "Dish Recipes & Live Stock (" + dishes.length + ")"),
        h("div", { class: "row" },
          h("select", { style: "max-width:150px", onchange: e => { modeFilter = e.target.value; draw(); } },
            h("option", { value: "all" }, "All modes"),
            h("option", { value: "recipe" }, "Recipe / BOM"),
            h("option", { value: "unit" }, "Unit Stock"),
            h("option", { value: "none" }, "Untracked")
          ),
          h("input", { type: "search", placeholder: "Search dishes…", style: "max-width:220px", oninput: e => { q = e.target.value; draw(); } })
        )
      ),
      listWrap
    ));
    draw();
  }

  /* ---- 4. Purchases / Restock ---- */
  async function purchases(body, err, api) {
    const [pRes, ingRes, supRes] = await Promise.all([api("GET", "/inventory/purchases"), api("GET", "/inventory/ingredients"), api("GET", "/inventory/suppliers")]);
    const list = pRes.purchases || [], ings = (ingRes.ingredients || []).filter(i => i.active), sups = supRes.suppliers || [];
    let supId = "", invRef = "", notes = "";
    let pLines = ings.length ? [{ ingredient_id: ings[0].id, purchase_qty: 1, line_total: 0 }] : [];
    const formBox = h("div");

    const drawForm = () => {
      formBox.replaceChildren(
        h("div", { class: "grid3" },
          h("div", null, h("label", null, "Supplier"), h("select", { onchange: e => { supId = e.target.value; } }, h("option", { value: "" }, "— Optional —"), sups.map(s => h("option", { value: s.id, selected: String(supId) === String(s.id) }, s.name)))),
          h("div", null, h("label", null, "Invoice / Ref #"), h("input", { value: invRef, placeholder: "INV-2026-001", oninput: e => { invRef = e.target.value; } })),
          h("div", null, h("label", null, "Notes"), h("input", { value: notes, placeholder: "Optional delivery note", oninput: e => { notes = e.target.value; } }))
        ),
        h("div", { style: "margin-top:10px" },
          h("div", { class: "row between", style: "margin-bottom:6px" },
            h("label", { style: "margin:0" }, "Purchase Lines (uses purchase unit conversion -> updates weighted avg cost)"),
            h("button", { type: "button", class: "btn sm sec", onclick: () => { if (ings.length) { pLines.push({ ingredient_id: ings[0].id, purchase_qty: 1, line_total: 0 }); drawForm(); } } }, "+ Line")
          ),
          pLines.map((ln, idx) => {
            const ing = ings.find(x => String(x.id) === String(ln.ingredient_id));
            return h("div", { class: "rec-line" },
              h("select", { onchange: e => { ln.ingredient_id = Number(e.target.value); drawForm(); } },
                ings.map(i => h("option", { value: i.id, selected: String(ln.ingredient_id) === String(i.id) }, i.name + " (1 " + i.purchase_unit + " = " + i.purchase_to_base + " " + i.base_unit + ")"))
              ),
              h("input", { type: "number", step: "any", min: 0, value: ln.purchase_qty, placeholder: "Qty", onchange: e => { ln.purchase_qty = Number(e.target.value) || 0; } }),
              h("input", { type: "number", step: "any", min: 0, value: ln.line_total, placeholder: "Total ETB", onchange: e => { ln.line_total = Number(e.target.value) || 0; } }),
              h("span", { class: "hint", style: "margin:0;text-align:right" }, ing ? ("+" + r4(ln.purchase_qty * ing.purchase_to_base) + " " + ing.base_unit) : ""),
              h("button", { type: "button", class: "btn sm ghost", onclick: () => { pLines.splice(idx, 1); drawForm(); } }, "×")
            );
          })
        ),
        h("p", { style: "margin-top:12px" }, h("button", { class: "btn", onclick: async () => {
          try {
            await api("POST", "/inventory/purchases", {
              supplier_id: supId ? Number(supId) : null, invoice_ref: invRef, notes,
              lines: pLines.filter(l => l.ingredient_id && l.purchase_qty > 0).map(l => ({ ingredient_id: l.ingredient_id, purchase_qty: l.purchase_qty, line_total: l.line_total }))
            });
            flash(err, "Purchase received! Stock & weighted avg costs updated.", true);
            purchases(body, err, api);
          } catch (e) { flash(err, e.message); }
        } }, "Receive Stock"))
      );
    };
    drawForm();

    body.replaceChildren(
      h("div", { class: "panel" }, h("h3", null, "Receive Supplier Purchase"), ings.length ? formBox : h("p", { class: "hint" }, "Add ingredients first before receiving purchases.")),
      h("div", { class: "panel" }, h("h3", null, "Recent Purchases"),
        list.length ? h("div", { class: "tscroll" }, h("table", null,
          h("tr", null, h("th", null, "#"), h("th", null, "Supplier"), h("th", null, "Ref"), h("th", null, "Lines"), h("th", { class: "n" }, "Total (ETB)")),
          list.map(p => h("tr", null,
            h("td", null, "#" + p.id),
            h("td", null, p.supplier_name || "—"),
            h("td", null, p.invoice_ref || "—"),
            h("td", null, (p.lines || []).map(l => l.purchase_qty + " " + l.purchase_unit + " " + l.ingredient_name).join(", ")),
            h("td", { class: "n" }, fmtEtb(p.total_cost))
          ))
        )) : h("p", { class: "hint" }, "No purchases recorded yet.")
      )
    );
  }

  /* ---- 5. Waste / Adjustments & Physical Stock Counts ---- */
  async function adjust(body, err, api) {
    const [ingRes, cntRes] = await Promise.all([api("GET", "/inventory/ingredients"), api("GET", "/inventory/stock-counts")]);
    const ings = (ingRes.ingredients || []).filter(i => i.active), counts = cntRes.counts || [];
    const aIng = h("select", null, ings.map(i => h("option", { value: i.id }, i.name + " (" + r4(i.current_stock) + " " + i.base_unit + ")")));
    const aType = h("select", null, h("option", { value: "waste" }, "Waste"), h("option", { value: "spoilage" }, "Spoilage"), h("option", { value: "manual_adjustment" }, "Manual Adjustment (+/-)"));
    const aQty = h("input", { type: "number", step: "any", placeholder: "e.g. -50 (negative for waste)" });
    const aWhy = h("input", { placeholder: "Reason (required)" });

    const cIng = h("select", null, ings.map(i => h("option", { value: i.id }, i.name + " (expected: " + r4(i.current_stock) + " " + i.base_unit + ")")));
    const cQty = h("input", { type: "number", step: "any", placeholder: "Physical counted stock" });
    const cWhy = h("input", { placeholder: "Count note (optional)" });
    const cVar = h("p", { class: "hint" }, "");
    const calcVar = () => {
      const ing = ings.find(x => String(x.id) === String(cIng.value));
      if (!ing || cQty.value === "") { cVar.textContent = ""; return; }
      const diff = r4((Number(cQty.value) || 0) - Number(ing.current_stock));
      cVar.textContent = "Expected: " + r4(ing.current_stock) + " " + ing.base_unit + " · Variance: " + (diff >= 0 ? "+" : "") + diff + " " + ing.base_unit;
    };
    cIng.addEventListener("change", calcVar); cQty.addEventListener("input", calcVar);

    body.replaceChildren(
      h("div", { class: "grid2" },
        h("div", { class: "panel" }, h("h3", null, "Log Waste / Adjustment"),
          h("label", null, "Ingredient"), aIng,
          h("label", null, "Type"), aType,
          h("label", null, "Quantity Delta (base unit)"), aQty,
          h("label", null, "Reason"), aWhy,
          h("p", { style: "margin-top:12px" }, h("button", { class: "btn warn", onclick: async () => {
            try {
              let delta = Number(aQty.value);
              if ((aType.value === "waste" || aType.value === "spoilage") && delta > 0) delta = -delta;
              await api("POST", "/inventory/adjust", { ingredient_id: Number(aIng.value), type: aType.value, qty_delta: delta, reason: aWhy.value.trim() });
              flash(err, "Adjustment recorded in ledger.", true);
              adjust(body, err, api);
            } catch (e) { flash(err, e.message); }
          } }, "Record Adjustment"))
        ),
        h("div", { class: "panel" }, h("h3", null, "Physical Stock Count"),
          h("label", null, "Ingredient"), cIng,
          h("label", null, "Actual Counted Stock (base unit)"), cQty,
          cVar,
          h("label", null, "Notes"), cWhy,
          h("p", { style: "margin-top:12px" }, h("button", { class: "btn ok", onclick: async () => {
            try {
              await api("POST", "/inventory/stock-counts", { ingredient_id: Number(cIng.value), counted_stock: Number(cQty.value), reason: cWhy.value.trim() || "Physical count" });
              flash(err, "Stock count saved & balance reconciled.", true);
              adjust(body, err, api);
            } catch (e) { flash(err, e.message); }
          } }, "Submit Count"))
        )
      ),
      h("div", { class: "panel" }, h("h3", null, "Recent Stock Counts"),
        counts.length ? h("div", { class: "tscroll" }, h("table", null,
          h("tr", null, h("th", null, "Ingredient"), h("th", { class: "n" }, "Expected"), h("th", { class: "n" }, "Counted"), h("th", { class: "n" }, "Variance"), h("th", null, "Reason")),
          counts.map(c => h("tr", null,
            h("td", null, h("b", null, c.ingredient_name)),
            h("td", { class: "n" }, c.expected_stock + " " + c.base_unit),
            h("td", { class: "n" }, c.counted_stock + " " + c.base_unit),
            h("td", { class: "n" }, h("span", { class: "badge " + (c.variance < 0 ? "danger" : c.variance > 0 ? "ok" : "") }, (c.variance > 0 ? "+" : "") + c.variance + " " + c.base_unit)),
            h("td", null, c.reason || "—")
          ))
        )) : h("p", { class: "hint" }, "No physical stock counts logged yet.")
      )
    );
  }

  /* ---- 6. Suppliers ---- */
  async function suppliers(body, err, api) {
    const list = (await api("GET", "/inventory/suppliers")).suppliers || [];
    const nm = h("input", { placeholder: "Supplier name" }), ph = h("input", { placeholder: "Phone" }), nt = h("input", { placeholder: "Notes" });
    body.replaceChildren(
      h("div", { class: "panel" },
        h("h3", null, "Add Supplier"),
        h("div", { class: "grid3" }, nm, ph, nt),
        h("p", { style: "margin-top:10px" }, h("button", { class: "btn", onclick: async () => {
          try { await api("POST", "/inventory/suppliers", { name: nm.value.trim(), phone: ph.value.trim(), notes: nt.value.trim() }); flash(err, "Supplier added", true); suppliers(body, err, api); }
          catch (e) { flash(err, e.message); }
        } }, "+ Add Supplier"))
      ),
      h("div", { class: "panel" },
        h("h3", null, "Suppliers (" + list.length + ")"),
        list.length ? h("div", { class: "tscroll" }, h("table", null,
          h("tr", null, h("th", null, "Name"), h("th", null, "Phone"), h("th", null, "Notes"), h("th", { class: "n" }, "Ingredients")),
          list.map(s => h("tr", null, h("td", null, h("b", null, s.name)), h("td", null, s.phone || "—"), h("td", null, s.notes || "—"), h("td", { class: "n" }, s.ingredient_count || 0)))
        )) : h("p", { class: "hint" }, "No suppliers yet.")
      )
    );
  }

  /* ---- 7. Ledger & COGS Report ---- */
  async function ledger(body, err, api) {
    const [ledRes, cogs] = await Promise.all([
      api("GET", "/inventory/ledger?limit=150"),
      api("GET", "/inventory/reports/cogs"),
    ]);
    const movs = ledRes.movements || [];
    const cats = Object.entries(cogs.valuation_by_category || {}).sort((a, b) => b[1] - a[1]);
    const maxCat = Math.max(1, ...cats.map(x => x[1]));
    const trackedDishes = (cogs.dishes || []).filter(d => d.track_mode !== "none");

    body.replaceChildren(
      h("div", { class: "grid2" },
        h("div", { class: "panel" },
          h("h3", null, "Stock Valuation by Category"),
          cats.length ? cats.map(([cat, val]) => h("div", { style: "margin-bottom:10px" },
            h("div", { class: "row between", style: "font-size:13.5px;margin-bottom:3px" }, h("b", null, cat), h("span", { class: "num" }, fmtEtb(val) + " ETB")),
            h("div", { class: "bar-meter" }, h("span", { style: "width:" + Math.max(3, Math.round((val / maxCat) * 100)) + "%" }))
          )) : h("p", { class: "hint" }, "No stock value recorded yet.")
        ),
        h("div", { class: "panel" },
          h("h3", null, "Dish Profitability (COGS & Margin)"),
          trackedDishes.length ? h("div", { class: "tscroll" }, h("table", null,
            h("tr", null, h("th", null, "Dish"), h("th", { class: "n" }, "Price"), h("th", { class: "n" }, "COGS"), h("th", { class: "n" }, "Margin")),
            trackedDishes.map(d => h("tr", null,
              h("td", null, cleanDishName(d.name_en, "en")),
              h("td", { class: "n" }, fmtEtb(d.price)),
              h("td", { class: "n" }, d.unit_cogs != null ? fmtEtb(d.unit_cogs) : "—"),
              h("td", { class: "n" }, d.gross_margin_pct != null ? h("span", { class: "badge " + (d.gross_margin_pct >= 60 ? "ok" : d.gross_margin_pct >= 40 ? "warn" : "danger") }, d.gross_margin_pct + "%") : "—")
            ))
          )) : h("p", { class: "hint" }, "Assign recipes or unit tracking to dishes to see margins.")
        )
      ),
      h("div", { class: "panel" },
        h("div", { class: "adm-toolbar" },
          h("h3", null, "Append-Only Movement Ledger (" + movs.length + ")"),
          h("a", { class: "btn sec sm", href: "/api/admin/inventory/ledger.csv" }, "Export CSV")
        ),
        movs.length ? h("div", { class: "tscroll" }, h("table", null,
          h("tr", null, h("th", null, "Time (EAT)"), h("th", null, "Ingredient"), h("th", null, "Type"), h("th", { class: "n" }, "Delta"), h("th", { class: "n" }, "Balance"), h("th", null, "Actor"), h("th", null, "Reason")),
          movs.map(m => h("tr", null,
            h("td", { class: "num", style: "white-space:nowrap;font-size:12.5px" }, m.at_eat),
            h("td", null, h("b", null, m.ingredient_name)),
            h("td", null, h("span", { class: "badge " + (m.qty_delta < 0 ? "warn" : "ok") }, m.type)),
            h("td", { class: "n" }, (m.qty_delta > 0 ? "+" : "") + m.qty_delta + " " + m.base_unit),
            h("td", { class: "n" }, m.balance_after + " " + m.base_unit),
            h("td", null, (m.actor_name || m.actor_role || "—")),
            h("td", { style: "font-size:12.5px" }, m.reason || "—")
          ))
        )) : h("p", { class: "hint" }, "No stock movements recorded yet.")
      )
    );
  }

  window.INV_UI = { render: renderInventory };
})();
