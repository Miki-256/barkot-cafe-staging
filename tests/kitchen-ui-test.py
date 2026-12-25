# Headless UI test: kitchen + cashier in two browser contexts against a LOCAL server. usage: kitchen-ui-test.py [baseUrl]
import sys, time, json
from playwright.sync_api import sync_playwright
B = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3100"
SH = "/workspace/barkot-cafe/screenshots/kitchen-"
errs = []; res = []
def ok(c, m): res.append((bool(c), m)); print(("PASS " if c else "FAIL ") + m)
with sync_playwright() as p:
    br = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    kc = br.new_context(viewport={"width": 1920, "height": 1080}, bypass_csp=True); cc = br.new_context(viewport={"width": 1100, "height": 900}, bypass_csp=True)
    k = kc.new_page(); c = cc.new_page()
    for pg, n in ((k, "kitchen"), (c, "cashier")):
        pg.on("console", lambda m, n=n: errs.append(n + ": " + m.text) if m.type == "error" else None)
        pg.on("pageerror", lambda e, n=n: errs.append(n + " pageerror: " + str(e)))
    k.goto(B + "/kitchen/"); k.fill("input[type=password]", "4321"); k.click("#kgo"); k.wait_for_selector("#board")
    k.wait_for_function("document.querySelector('#livet') && document.querySelector('#livet').textContent==='LIVE'", timeout=8000)
    ok(True, "kitchen PIN login + LIVE indicator"); ok("rgb" in k.eval_on_selector("#live i", "e=>getComputedStyle(e).backgroundColor"), "live dot styled")
    k.screenshot(path=SH + "tv-empty-1920.png")
    # cashier
    c.goto(B + "/cashier/"); c.wait_for_selector("#ln option[value='Cashier']", state='attached', timeout=8000); c.select_option("#ln", value="Cashier")
    c.fill("#lp", "1234"); c.click("#lgo"); c.wait_for_selector(".tbl")
    tbl = c.locator(".tbl:not(.open)").first; label = tbl.locator("b").inner_text(); tbl.click()
    c.wait_for_selector("text=Open table"); c.click("text=Open table >> nth=-1") if False else None
    c.get_by_role("button", name="Open table").last.click(); c.wait_for_selector("#plist .pitem")
    for nm in ("Cheese burger", "Tea"):
        c.fill("#psearch", nm); c.locator("#plist .pitem").first.click(); c.wait_for_timeout(250)
    c.fill("#psearch", "Cheese burger"); c.locator("#plist .pitem").first.click(); c.wait_for_timeout(250); c.fill("#psearch", "")
    ok(c.locator("#sendk").inner_text().startswith("Send"), "send button shows: " + c.locator("#sendk").inner_text())
    c.screenshot(path=SH + "cashier-before-send.png", full_page=True)
    t0 = time.time(); c.click("#sendk")
    k.wait_for_selector(".k-card.new[data-id]", timeout=8000); lat = (time.time() - t0) * 1000
    ok(lat < 2000, "send->kitchen render latency %.0f ms (incl. browser click+HTTP)" % lat)
    ok(k.locator(".k-card.new .k-table").first.inner_text().replace("TABLE", "").strip() == label, "ticket shows table " + label)
    k.wait_for_timeout(300); k.screenshot(path=SH + "tv-new-ticket-1920.png")
    c.wait_for_timeout(300); ok("sent" in c.locator(".kbar").inner_text().lower() or "Waiting" in c.locator(".kbar").inner_text(), "cashier shows Waiting chip"); ok(c.locator("#sendk").is_disabled(), "send disabled after send (resend guard)")
    c.screenshot(path=SH + "cashier-after-send.png", full_page=True)
    # add-on
    c.fill("#psearch", "Shiro"); c.locator("#plist .pitem").first.click(); c.wait_for_timeout(300); c.fill("#psearch", "")
    ok("1 new item" in c.locator("#sendk").inner_text(), "add-on button: " + c.locator("#sendk").inner_text()); c.click("#sendk")
    k.wait_for_function("document.querySelectorAll('.k-card.new').length>=2", timeout=5000); ok(k.locator(".k-badge.add").count() >= 1, "add-on ticket appears with ADD-ON badge")
    # kitchen taps preparing -> cashier updates without refresh
    t1 = time.time(); k.locator(".k-card.new button.prep").first.click()
    c.wait_for_function("document.querySelector('.kbar') && /Preparing/.test(document.querySelector('.kbar').innerText)", timeout=8000); ok(True, "kitchen Preparing pushed to cashier screen in %.0f ms (no refresh)" % ((time.time() - t1) * 1000))
    k.locator(".k-card.preparing button.rdy").first.click()
    c.wait_for_function("/READY/.test(document.querySelector('.kbar').innerText)", timeout=8000); ok(True, "kitchen Ready shown at cashier"); c.screenshot(path=SH + "cashier-ready-status.png", full_page=True)
    k.wait_for_timeout(300); k.screenshot(path=SH + "tv-board-1920.png")
    # reconnect: server max 6s in this test -> count reconnects, send during a gap
    r0 = k.evaluate("window.__reconnects||0"); k.wait_for_timeout(14000); r1 = k.evaluate("window.__reconnects||0"); ok(r1 - r0 >= 1, "EventSource auto-reconnected %d times in 14s (stream max 6s)" % (r1 - r0))
    ok(k.evaluate("document.querySelector('#livet').textContent") == "LIVE", "still LIVE after reconnects")
    # mobile + tablet
    m = br.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, bypass_csp=True).new_page(); m.goto(B + "/kitchen/"); m.fill("input[type=password]", "4321"); m.click("#kgo"); m.wait_for_selector(".k-card, .k-empty"); m.wait_for_timeout(500); m.screenshot(path=SH + "mobile-390.png")
    ok(m.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1"), "mobile no horizontal overflow")
    t = br.new_context(viewport={"width": 1024, "height": 768}, bypass_csp=True).new_page(); t.goto(B + "/kitchen/"); t.fill("input[type=password]", "4321"); t.click("#kgo"); t.wait_for_selector("#board"); t.wait_for_timeout(500); t.screenshot(path=SH + "tablet-1024.png")
    # wrong PIN, polling fallback when SSE blocked
    w = br.new_context().new_page(); w.goto(B + "/kitchen/"); w.fill("input[type=password]", "9999"); w.click("#kgo"); w.wait_for_selector(".err:not(:empty)"); ok(True, "wrong PIN rejected")
    pc = br.new_context(bypass_csp=True); pc.route("**/api/stream*", lambda r: r.abort()); pp = pc.new_page(); pp.goto(B + "/kitchen/"); pp.fill("input[type=password]", "4321"); pp.click("#kgo"); pp.wait_for_function("document.querySelector('#livet')&&/POLLING/.test(document.querySelector('#livet').textContent)", timeout=15000); ok(pp.locator(".k-card").count() >= 1, "polling fallback works when SSE blocked (shows tickets)")
    br.close()
bad = [e for e in errs if "stream" not in e.lower() and "ERR_" not in e and "401" not in e]
ok(not bad, "no console errors: " + json.dumps(bad[:5]))
print("PASSED %d / %d" % (sum(1 for r in res if r[0]), len(res))); sys.exit(0 if all(r[0] for r in res) else 1)
