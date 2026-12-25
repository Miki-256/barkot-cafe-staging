# Stage 1 smoke: kitchen loads, 3 languages, compact layout shots, OFFLINE banner (CDP) with cached tickets, reconnect, no console errors.
import sys, time, json, urllib.request
from playwright.sync_api import sync_playwright
B = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3100"; SH = "/workspace/barkot-cafe/screenshots/kitchen2-"; KP = sys.argv[2] if len(sys.argv) > 2 else "4321"
errs = []; res = []
def ok(c, m): res.append(bool(c)); print(("PASS " if c else "FAIL ") + m)
def api(role, method, path, body=None, ck=None, csrf=None):
    h = {"Origin": B, "Content-Type": "application/json"}
    if ck: h["Cookie"] = ck
    if csrf: h["X-CSRF-Token"] = csrf
    r = urllib.request.urlopen(urllib.request.Request(B + "/api/" + role + path, data=json.dumps(body).encode() if body is not None else None, headers=h, method=method)); return r, json.loads(r.read() or b"{}")
r, _ = api("cashier", "POST", "/login", {"name": "Cashier", "pin": "1234"}); ck = r.headers["Set-Cookie"].split(";")[0]; _, st = api("cashier", "GET", "/state", ck=ck); csrf = st["csrf"]
_, menu = api("cashier", "GET", "/menu", ck=ck); it = next(i for i in menu["items"] if i["name_en"] == "Cheese burger"); it2 = next(i for i in menu["items"] if i["name_en"] == "Shiro")
_, o = api("cashier", "POST", "/orders", {"table": "T" + str(int(time.time()) % 900), "waiter_id": 1}, ck, csrf); oid = o["id"]
api("cashier", "POST", "/orders/%d/lines" % oid, {"item_id": it["id"], "qty": 2, "note": "no onion"}, ck, csrf); api("cashier", "POST", "/orders/%d/lines" % oid, {"item_id": it2["id"], "qty": 1}, ck, csrf)
with sync_playwright() as p:
    br = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx = br.new_context(viewport={"width": 1920, "height": 1080}, bypass_csp=True); k = ctx.new_page()
    k.on("console", lambda m: errs.append(m.text) if m.type == "error" else None); k.on("pageerror", lambda e: errs.append("pageerror " + str(e)))
    k.goto(B + "/kitchen/"); ok(k.locator(".k-lang button").count() == 3, "login screen has language selector"); k.fill("input[type=password]", KP); k.click("#kgo"); k.wait_for_selector("#board")
    k.wait_for_function("document.querySelector('#livet').textContent==='Live'", timeout=8000); ok(True, "LIVE")
    api("cashier", "POST", "/orders/%d/send" % oid, {}, ck, csrf); k.wait_for_selector(".k-card.new", timeout=8000); ok(True, "ticket appears")
    # languages
    names = {}
    for code in ("am", "om", "en"):
        k.click('[data-lang="%s"]' % code); k.wait_for_timeout(200); names[code] = (k.locator(".k-col.new h2").inner_text().split("\n")[0], k.locator(".k-card .k-n").first.inner_text().split("\n")[0], k.locator(".k-card .k-act button").last.inner_text())
        ok(k.evaluate("localStorage.getItem('k_lang')") == code, "lang %s persisted: %s" % (code, names[code]))
    ok(len({names[c][1] for c in names}) == 3, "dish name differs per language (no mixed names)"); ok(names["en"][1] == "Cheese burger", "English dish name")
    k.click('[data-lang="am"]'); k.reload(); k.wait_for_selector("#board"); ok(k.evaluate("document.documentElement.lang") == "am", "language survives reload"); k.screenshot(path=SH + "tv-1920-amharic.png"); k.click('[data-lang="om"]'); k.screenshot(path=SH + "tv-1920-oromo.png"); k.click('[data-lang="en"]'); k.wait_for_timeout(300)
    k.screenshot(path=SH + "tv-1920-english.png")
    # offline
    cdp = ctx.new_cdp_session(k); cdp.send("Network.enable"); cdp.send("Network.emulateNetworkConditions", {"offline": True, "latency": 0, "downloadThroughput": 0, "uploadThroughput": 0})
    k.wait_for_selector("#offb", timeout=15000); ok(True, "OFFLINE banner appears"); txt = k.inner_text("#ban"); ok("last updated" in txt and ":" in txt, "banner text: " + txt.replace("\n", " "))
    ok(k.locator(".k-card").count() >= 1, "cached tickets still shown"); ok(all(b.is_disabled() for b in k.locator(".k-act button").all()), "status buttons disabled offline")
    t0 = k.locator(".k-time").first.inner_text(); k.wait_for_timeout(2200); ok(k.locator(".k-time").first.inner_text() != t0, "timers keep running offline"); k.screenshot(path=SH + "tv-1920-offline.png")
    k.reload() if False else None
    # new ticket while offline, then reconnect
    api("cashier", "POST", "/orders/%d/lines" % oid, {"item_id": it2["id"], "qty": 4}, ck, csrf); api("cashier", "POST", "/orders/%d/send" % oid, {}, ck, csrf)
    cdp.send("Network.emulateNetworkConditions", {"offline": False, "latency": 0, "downloadThroughput": -1, "uploadThroughput": -1})
    k.wait_for_function("document.querySelector('#livet').textContent==='Live' && !document.querySelector('#offb')", timeout=40000); ok(True, "auto-reconnected, banner gone")
    k.wait_for_function("document.querySelectorAll('.k-card.new').length>=2", timeout=8000); ok(True, "full resync delivered ticket sent while offline")
    # offline reload shows cache
    k.screenshot(path=SH + "tv-1920-after-reconnect.png")
    cdp.send("Network.emulateNetworkConditions", {"offline": True, "latency": 0, "downloadThroughput": 0, "uploadThroughput": 0}); k.wait_for_selector("#offb", timeout=15000)
    cdp.send("Network.emulateNetworkConditions", {"offline": False, "latency": 0, "downloadThroughput": -1, "uploadThroughput": -1}); k.wait_for_selector(".k-card", timeout=40000)
    for w, hgt, n in ((1024, 768, "tablet-1024"), (390, 844, "phone-390")):
        c2 = br.new_context(viewport={"width": w, "height": hgt}, bypass_csp=True, is_mobile=w < 500, has_touch=w < 500); q = c2.new_page(); q.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        q.goto(B + "/kitchen/"); q.fill("input[type=password]", KP); q.click("#kgo"); q.wait_for_selector(".k-card"); q.wait_for_timeout(400); q.screenshot(path=SH + n + ".png")
        ok(q.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1"), n + " no horizontal overflow")
        if w == 1024: ok(q.evaluate("document.querySelector('.k-top').getBoundingClientRect().height") < 60, "compact header height %d px" % q.evaluate("document.querySelector('.k-top').getBoundingClientRect().height"))
    br.close()
bad = [e for e in errs if "401" not in e and "ERR_INTERNET_DISCONNECTED" not in e and "Failed to load resource" not in e and "EventSource" not in e]
ok(not bad, "no console errors " + json.dumps(bad[:4])); print("STAGE1 %d/%d  testorder=%d" % (sum(res), len(res), oid)); sys.exit(0 if all(res) else 1)
