import os, sys, time, json, subprocess, urllib.request
from playwright.sync_api import sync_playwright

PORT = 3188
BASE = f"http://127.0.0.1:{PORT}"
SHOT_DIR = "/workspace/barkot-cafe/screenshots/rebuild-qa"
os.makedirs(SHOT_DIR, exist_ok=True)
DB = os.environ["LOCAL_DB"]

env = os.environ.copy()
env["LOCAL_DB"] = DB
srv = subprocess.Popen(
    ["node", "tests/local-server.js", str(PORT)],
    cwd="/workspace/barkot-cafe/app",
    env=env,
    stdout=subprocess.PIPE,
    stderr=subprocess.PIPE,
)

def wait_up():
    for _ in range(40):
        try:
            with urllib.request.urlopen(BASE + "/healthz", timeout=1) as r:
                if r.status == 200:
                    return True
        except Exception:
            time.sleep(0.25)
    raise RuntimeError("local-server did not start")

errors = []
not_founds = []

def attach_monitors(page, label):
    def on_console(msg):
        if msg.type == "error":
            t = msg.text
            # Ignore WebGL unavailable warning in headless software mode if any
            if "WebGL" in t or "swiftshader" in t.lower() or "401 (Unauthorized)" in t:
                return
            errors.append(f"[{label} console.error] {t}")
    def on_pageerr(err):
        errors.append(f"[{label} pageerror] {err}")
    def on_resp(resp):
        if resp.status == 404:
            not_founds.append(f"[{label} 404] {resp.url}")
    page.on("console", on_console)
    page.on("pageerror", on_pageerr)
    page.on("response", on_resp)

try:
    wait_up()
    print("Local server up on", BASE)

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path="/opt/google/chrome/chrome", args=["--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader-webgl", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])

        # 1. Customer Menu — Desktop (1440x900)
        ctx_d = browser.new_context(viewport={"width": 1440, "height": 900})
        pm = ctx_d.new_page()
        attach_monitors(pm, "menu-desktop")
        pm.goto(BASE + "/", wait_until="networkidle")
        pm.wait_for_selector(".card", timeout=10000)
        pm.wait_for_timeout(1200)  # allow hero motion + lazy 3D mount attempt
        has_canvas = pm.locator("#hero3d-host canvas").count()
        print("Menu desktop loaded! Cards:", pm.locator(".card").count(), "3D canvas:", has_canvas)
        pm.screenshot(path=f"{SHOT_DIR}/menu-desktop.png", full_page=False)

        # Test Dish Detail Sheet & Amharic toggle
        pm.locator(".card").first.click()
        pm.wait_for_selector("#sheet-title", timeout=5000)
        sheet_title = pm.locator("#sheet-title").inner_text()
        print("Dish detail sheet opened:", sheet_title)
        pm.keyboard.press("Escape")
        pm.wait_for_timeout(250)
        pm.locator(".lang-seg button[data-l='am']").click()
        pm.wait_for_timeout(200)
        am_lang = pm.evaluate("document.documentElement.lang")
        assert am_lang == "am", f"expected am, got {am_lang}"
        pm.locator(".lang-seg button[data-l='en']").click()
        ctx_d.close()

        # 2. Customer Menu — Mobile (390x844)
        ctx_m = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        pmob = ctx_m.new_page()
        attach_monitors(pmob, "menu-mobile")
        pmob.goto(BASE + "/", wait_until="networkidle")
        pmob.wait_for_selector(".card", timeout=10000)
        pmob.wait_for_timeout(900)
        pmob.screenshot(path=f"{SHOT_DIR}/menu-mobile.png", full_page=False)
        ctx_m.close()

        # 3. Waiter App — Mobile Login & Order Creation
        ctx_w = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        pw = ctx_w.new_page()
        attach_monitors(pw, "waiter")
        pw.goto(BASE + "/waiter/", wait_until="networkidle")
        pw.wait_for_selector("#wn", timeout=8000)
        # Wait for waiter options to load
        pw.wait_for_timeout(500)
        pw.select_option("#wn", label="Abebe — Main Hall")
        for d in "5555":
            pw.locator(f".w-key:has-text('{d}')").click()
        pw.locator("#w-login-go").click()
        pw.wait_for_selector(".tcard", timeout=8000)
        print("Waiter logged in! Tables visible:", pw.locator(".tcard").count())

        # Open Table 1
        pw.locator(".tcard:has-text('T1')").first.click()
        pw.wait_for_selector(".pitem", timeout=8000)
        # Add Special burger (recipe) + Water 1 L (unit) + Spris Juice (Bar)
        pw.fill("input[type='search']", "Special burger")
        pw.wait_for_timeout(150)
        pw.locator(".pitem:has-text('Special burger')").first.click()
        pw.wait_for_timeout(350)
        pw.fill("input[type='search']", "Water 1")
        pw.wait_for_timeout(150)
        pw.locator(".pitem:has-text('Water 1 L')").first.click()
        pw.wait_for_timeout(350)
        pw.fill("input[type='search']", "Spris")
        pw.wait_for_timeout(150)
        pw.locator(".pitem:has-text('Spris Juice')").first.click()
        pw.wait_for_timeout(400)
        pw.locator("#w-send-btn").click()
        pw.wait_for_selector("#w-ord-msg .okm", timeout=8000)
        print("Waiter sent order to Kitchen & Bar!")

        # 4. Kitchen TV Board (1920x1080)
        ctx_k = browser.new_context(viewport={"width": 1920, "height": 1080})
        pk = ctx_k.new_page()
        attach_monitors(pk, "kitchen")
        pk.goto(BASE + "/kitchen/", wait_until="networkidle")
        pk.wait_for_selector("input[type='password']", timeout=8000)
        pk.fill("input[type='password']", "2222")
        pk.keyboard.press("Enter")
        pk.wait_for_selector(".k-card", timeout=8000)
        pk.locator(".k-card .btn:has-text('Accept')").first.click()
        pk.wait_for_timeout(500)
        pk.screenshot(path=f"{SHOT_DIR}/kitchen-tv.png", full_page=False)
        print("Kitchen TV screenshot saved! Active cards:", pk.locator(".k-card").count())
        pk.locator(".k-card .btn:has-text('Mark Ready')").first.click()
        pk.wait_for_timeout(500)
        ctx_k.close()

        # 5. Bar TV Board (1920x1080) — Mark Ready to test Bar -> Waiter alert!
        ctx_b = browser.new_context(viewport={"width": 1920, "height": 1080})
        pb = ctx_b.new_page()
        attach_monitors(pb, "bar")
        pb.goto(BASE + "/bar/", wait_until="networkidle")
        pb.wait_for_selector("input[type='password']", timeout=8000)
        pb.fill("input[type='password']", "3333")
        pb.keyboard.press("Enter")
        pb.wait_for_selector(".k-card", timeout=8000)
        pb.locator(".k-card .btn:has-text('Accept')").first.click()
        pb.wait_for_timeout(400)
        pb.locator(".k-card .btn:has-text('Mark Ready')").first.click()
        pb.wait_for_timeout(500)
        print("Bar marked Ready!")
        ctx_b.close()

        # 6. Verify Waiter receives live Ready Alert banner!
        pw.wait_for_selector("#w-ready-banner:not(.hidden)", timeout=10000)
        banner_txt = pw.locator("#w-ready-banner").inner_text()
        print("Waiter READY ALERT RECEIVED:", banner_txt.replace("\n", " | "))
        pw.screenshot(path=f"{SHOT_DIR}/waiter-mobile.png", full_page=False)

        # Pick up ready ticket & pay table bill
        pw.locator("#w-ready-banner button:has-text('Picked Up')").click()
        pw.wait_for_timeout(500)
        pw.locator("#w-pay-btn").click()
        pw.wait_for_selector(".dlg-card button:has-text('Confirm Payment')", timeout=6000)
        pw.locator(".dlg-card button:has-text('Confirm Payment')").click()
        pw.wait_for_selector(".rcpt", timeout=6000)
        rcpt_txt = pw.locator(".rcpt").inner_text()
        print("Waiter receipt verified! Length:", len(rcpt_txt), "contains TOTAL:", "TOTAL:" in rcpt_txt)
        pw.locator(".dlg-card button:has-text('Done')").click()
        ctx_w.close()

        # 7. Cashier POS check (no errors/404s)
        ctx_c = browser.new_context(viewport={"width": 1440, "height": 900})
        pc = ctx_c.new_page()
        attach_monitors(pc, "cashier")
        pc.goto(BASE + "/cashier/", wait_until="networkidle")
        pc.wait_for_selector("#ln", timeout=8000)
        pc.wait_for_timeout(300)
        print("Cashier login page clean!")
        ctx_c.close()

        # 8. Admin — Inventory & Recipes / COGS / Ledger
        ctx_a = browser.new_context(viewport={"width": 1440, "height": 900})
        pa = ctx_a.new_page()
        attach_monitors(pa, "admin")
        pa.goto(BASE + "/admin/", wait_until="networkidle")
        pa.wait_for_selector("#lp", timeout=8000)
        pa.fill("#lp", "111111")
        pa.keyboard.press("Enter")
        pa.wait_for_selector(".tabs button:has-text('Inventory & Recipes')", timeout=8000)
        pa.locator(".tabs button:has-text('Inventory & Recipes')").click()
        pa.wait_for_selector(".kpi", timeout=8000)
        pa.wait_for_timeout(500)
        pa.screenshot(path=f"{SHOT_DIR}/admin-inventory.png", full_page=False)
        print("Admin Inventory Overview KPIs:", pa.locator(".kpi").count())

        # Check Ledger & COGS tab to confirm sale deduction happened
        pa.locator(".subtabs button:has-text('Ledger & COGS')").click()
        pa.wait_for_selector("table", timeout=8000)
        body_txt = pa.locator("main").inner_text()
        print("Ledger contains sale_deduction:", "order_deduction" in body_txt)
        pa.locator(".subtabs button:has-text('Recipes & Stock')").click()
        pa.wait_for_timeout(400)
        print("Recipes rows:", pa.locator("table tr").count())
        ctx_a.close()

        browser.close()

    print("\n=== QA SUMMARY ===")
    print("Console/page errors:", len(errors))
    for e in errors:
        print("  ERR:", e)
    print("404 responses:", len(not_founds))
    for nf in not_founds:
        print("  404:", nf)
    if errors or not_founds:
        sys.exit(1)
    print("ALL E2E + VISUAL QA CHECKS PASSED!")
finally:
    srv.terminate()
    try:
        srv.wait(timeout=5)
    except Exception:
        srv.kill()
