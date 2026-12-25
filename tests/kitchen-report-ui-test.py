# Headless UI check of Reports -> Kitchen speed, bill detail timing (admin) and cashier bill view. LOCAL server + LOCAL_DB only.
import sys, json, os, subprocess
from playwright.sync_api import sync_playwright
B = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3100"; SH = "/workspace/barkot-cafe/screenshots/kitchen-speed-"
errs = []; res = []
def ok(c, m): res.append(bool(c)); print(("PASS " if c else "FAIL ") + m)
seed = subprocess.run(["node", "/tmp/seed_ks.js"], capture_output=True, text=True, env=dict(os.environ)); oid = int(seed.stdout.strip().split()[-1]); print("seeded order", oid)
with sync_playwright() as p:
    br = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"]); ctx = br.new_context(viewport={"width": 1280, "height": 1000}, bypass_csp=True); a = ctx.new_page()
    a.on("console", lambda m: errs.append(m.text) if m.type == "error" else None); a.on("pageerror", lambda e: errs.append(str(e)))
    a.goto(B + "/admin/"); a.fill("input[type=password]", "123456"); a.keyboard.press("Enter"); a.wait_for_selector("text=Reports"); a.get_by_role("button", name="Reports").first.click()
    a.get_by_role("button", name="Kitchen speed").click(); a.wait_for_selector("text=By dish"); ok(True, "Reports → Kitchen speed opens")
    t = a.inner_text("body"); tl = t.lower(); ok("avg time to ready" in tl and "within 15 min" in tl and "slowest ticket" in tl, "KPI cards present"); ok("ticket time" in t.lower() and "share the batch time" in t, "per-dish label states ticket time")
    ok(a.locator("tr.slowrow").count() >= 1 and "SLOW" in t, "slow rows flagged")
    a.get_by_role("button", name="Qty").first.click() if False else None
    a.locator("th.sortable", has_text="Qty").last.click(); a.wait_for_selector("text=By dish"); ok(a.locator("th[aria-sort=descending], th[aria-sort=ascending]").count() >= 2, "sortable headers")
    a.screenshot(path=SH + "report-1280.png", full_page=True)
    a.get_by_role("button", name="Transactions").click(); a.wait_for_selector(".brow"); ok("kitchen" in a.inner_text(".ledger").lower(), "ledger has Kitchen column"); a.locator(".brow").first.click(); a.wait_for_selector(".ktime"); ok("Order to served" in a.inner_text(".bdetail") or "In progress" in a.inner_text(".bdetail"), "bill detail shows kitchen timing: " + a.inner_text(".ktime").replace("\n", " | ")[:140]); a.screenshot(path=SH + "ledger-bill-detail.png", full_page=True)
    a.get_by_role("button", name="Kitchen speed").click() if False else None
    # empty state
    a.get_by_role("button", name="Dishes").first.click() if False else None
    a.get_by_role("button", name="Kitchen speed").click(); a.wait_for_selector("text=By dish")
    a.get_by_role("button", name="Yesterday").click(); a.get_by_role("button", name="Kitchen speed").click(); a.wait_for_selector("text=No kitchen tickets in this period"); ok(True, "friendly empty state"); a.screenshot(path=SH + "empty-state.png")
    c = br.new_context(viewport={"width": 1100, "height": 900}, bypass_csp=True).new_page(); c.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    c.goto(B + "/cashier/"); c.wait_for_selector("#ln option[value='Cashier']", state="attached"); c.select_option("#ln", value="Cashier"); c.fill("#lp", "1234"); c.click("#lgo"); c.wait_for_selector(".tbl.open"); c.locator(".tbl.open").first.click(); c.wait_for_selector(".ktime")
    ok("Sent" in c.inner_text(".ktime"), "cashier open bill shows timing: " + c.inner_text(".ktime").replace("\n", " | ")[:150]); c.screenshot(path=SH + "cashier-bill.png", full_page=True)
    br.close()
bad = [e for e in errs if "Failed to load resource" not in e and "401" not in e]; ok(not bad, "no console errors " + json.dumps(bad[:4])); print("UI %d/%d" % (sum(res), len(res))); sys.exit(0 if all(res) else 1)
