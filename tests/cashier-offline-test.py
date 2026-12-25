# Cashier offline send: stays NOT SENT YET + warning + retry, queued, auto-sent once on reconnect; lost-response retry creates no duplicate. LOCAL server only.
import sys, time, json
from playwright.sync_api import sync_playwright
B = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3100"; SH = "/workspace/barkot-cafe/screenshots/kitchen2-"
errs = []; res = []
def ok(c, m): res.append(bool(c)); print(("PASS " if c else "FAIL ") + m)
with sync_playwright() as p:
    br = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    cc = br.new_context(viewport={"width": 1100, "height": 900}, bypass_csp=True); c = cc.new_page(); kc = br.new_context(viewport={"width": 1280, "height": 800}, bypass_csp=True); k = kc.new_page()
    for pg in (c, k): pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None); pg.on("pageerror", lambda e: errs.append(str(e)))
    k.goto(B + "/kitchen/"); k.fill("input[type=password]", "4321"); k.click("#kgo"); k.wait_for_selector("#board")
    c.goto(B + "/cashier/"); c.wait_for_selector("#ln option[value='Cashier']", state="attached"); c.select_option("#ln", value="Cashier"); c.fill("#lp", "1234"); c.click("#lgo"); c.wait_for_selector(".tbl")
    c.locator(".tbl:not(.open)").first.click(); c.get_by_role("button", name="Open table").last.click(); c.wait_for_selector("#plist .pitem")
    c.fill("#psearch", "Cheese burger"); c.locator("#plist .pitem").first.click(); c.wait_for_timeout(300); c.fill("#psearch", "")
    cdp = cc.new_cdp_session(c); cdp.send("Network.enable"); cdp.send("Network.emulateNetworkConditions", {"offline": True, "latency": 0, "downloadThroughput": 0, "uploadThroughput": 0})
    c.click("#sendk"); c.wait_for_selector("#kwarn", timeout=10000); w = c.inner_text("#kwarn"); ok("NOT SENT YET" in w and "Retry" in w, "offline send: warning + retry shown -> " + w.replace("\n", " ")[:90])
    ok("NOT SENT YET" in c.inner_text(".line"), "line tag says NOT SENT YET"); ok(not c.locator("#sendk").is_disabled(), "send button usable again (retry)")
    key1 = c.evaluate("Object.values(JSON.parse(localStorage.getItem('k_sendq')))[0]"); c.click("#retryk"); c.wait_for_selector("#kwarn"); key2 = c.evaluate("Object.values(JSON.parse(localStorage.getItem('k_sendq')))[0]"); ok(key1 == key2 and len(key1) >= 8, "retry reuses the same send key")
    c.screenshot(path=SH + "cashier-not-sent.png", full_page=True); ok(k.locator(".k-card").count() == 0, "kitchen has no ticket yet")
    cdp.send("Network.emulateNetworkConditions", {"offline": False, "latency": 0, "downloadThroughput": -1, "uploadThroughput": -1})
    k.wait_for_selector(".k-card.new", timeout=30000); ok(True, "auto-sent on reconnect; ticket reached kitchen"); c.wait_for_function("!document.querySelector('#kwarn')", timeout=10000); ok(True, "warning cleared, queue empty: " + str(c.evaluate("localStorage.getItem('k_sendq')")))
    c.wait_for_timeout(7000); ok(k.locator(".k-card").count() == 1, "exactly one ticket after queue flush cycles: %d" % k.locator(".k-card").count())
    # lost response: server processes the send but the browser never gets the answer
    c.fill("#psearch", "Shiro"); c.locator("#plist .pitem").first.click(); c.wait_for_timeout(300); c.fill("#psearch", "")
    def lose(route):
        route.fetch(); route.abort()
    c.route("**/orders/*/send", lose); c.click("#sendk"); c.wait_for_selector("#kwarn", timeout=10000); ok(True, "lost response shown as NOT SENT YET (client can't know)")
    c.unroute("**/orders/*/send"); k.wait_for_function("document.querySelectorAll('.k-card.new').length==2", timeout=10000); ok(True, "server did process it (ticket #2 on kitchen)")
    c.wait_for_function("!document.querySelector('#kwarn')", timeout=15000); c.wait_for_timeout(1500); ok(k.locator(".k-card").count() == 2, "auto-retry with same key created NO duplicate: %d tickets" % k.locator(".k-card").count())
    br.close()
bad = [e for e in errs if "Failed to load resource" not in e and "ERR_" not in e and "401" not in e]
ok(not bad, "no console errors " + json.dumps(bad[:4])); print("CASHIER OFFLINE %d/%d" % (sum(res), len(res))); sys.exit(0 if all(res) else 1)
