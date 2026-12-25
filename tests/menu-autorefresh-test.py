"""Menu QR auto-refresh test. LOCAL server + LOCAL test DB only. Run: LOCAL_DB=postgres://... /tmp/v/bin/python tests/menu-autorefresh-test.py [http://localhost:3100]"""
import sys, os, json, time, subprocess
from playwright.sync_api import sync_playwright
B = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:3100'
DB = os.environ['LOCAL_DB']; assert 'neon' not in DB and 'vercel' not in DB
P = F = 0
def ok(c, m):
    global P, F
    if c: P += 1
    else: F += 1; print('FAIL:', m)
def sql(q): return subprocess.run(['psql', DB, '-Atc', q], capture_output=True, text=True).stdout.strip()
iid = sql("SELECT id FROM items ORDER BY id LIMIT 1"); orig = sql(f"SELECT price FROM items WHERE id={iid}")
def pricetxt(pg): return pg.evaluate("id => { const e=document.querySelector('[data-item=\"'+id+'\"]'); return e? e.textContent : '' }", iid)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}); pg = ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        # 1. first load retries until the menu is reachable
        fails = {'n': 0}
        def flaky(route):
            if '/api/menu' in route.request.url and fails['n'] < 2: fails['n'] += 1; route.abort()
            else: route.continue_()
        pg.route('**/api/menu*', flaky); pg.goto(B + '/'); pg.wait_for_timeout(500)
        ok('Loading the menu' in pg.inner_text('#menu'), 'shows loading text while the first fetch fails')
        pg.wait_for_selector('#menu [data-item]', timeout=15000); ok(fails['n'] == 2, f'retried until success (aborted {fails["n"]})'); pg.unroute('**/api/menu*')
        ok(pg.evaluate("performance.getEntriesByType('resource').filter(r=>r.name.includes('/api/menu')).every(r=>r.name.includes('_='))"), 'menu fetches carry a cache-buster')
        t0 = pricetxt(pg); ok(str(int(float(orig))) in t0.replace(',', ''), 'initial price shown')
        newp = float(orig) + 7
        # 2. change the price directly in the DB WITHOUT bumping the version: only the safety nets can pick it up
        sql(f"UPDATE items SET price={newp} WHERE id={iid}"); pg.wait_for_timeout(6000)
        ok(str(int(newp)) not in pricetxt(pg).replace(',', ''), 'silent DB change not yet shown (no version bump, proves next steps do the work)')
        # 2a. back from background >30 s
        pg.evaluate("() => { const d=Date.now; window.__d=d; Object.defineProperty(document,'hidden',{configurable:true,get:()=>true}); document.dispatchEvent(new Event('visibilitychange')); Date.now=()=>d.call(Date)+31000; Object.defineProperty(document,'hidden',{configurable:true,get:()=>false}); document.dispatchEvent(new Event('visibilitychange')); }")
        pg.wait_for_timeout(2500); ok(str(int(newp)) in pricetxt(pg).replace(',', ''), 'returning from background (>30 s) pulls the new price')
        # 2b. bfcache restore
        newp2 = newp + 5; sql(f"UPDATE items SET price={newp2} WHERE id={iid}")
        pg.evaluate("() => { const e=new Event('pageshow'); e.persisted=true; window.dispatchEvent(e); }"); pg.wait_for_timeout(2500)
        ok(str(int(newp2)) in pricetxt(pg).replace(',', ''), 'back/forward-cache restore pulls the new price')
        # 2c. reconnect
        newp3 = newp2 + 5; sql(f"UPDATE items SET price={newp3} WHERE id={iid}")
        pg.evaluate("() => window.dispatchEvent(new Event('online'))"); pg.wait_for_timeout(2500)
        ok(str(int(newp3)) in pricetxt(pg).replace(',', ''), 'reconnecting to the internet pulls the new price')
        # 3. normal live path via admin API (version bump), no reload
        a = ctx.request; r = a.post(B + '/api/admin/login', data=json.dumps({'pin': '123456'}), headers={'Content-Type': 'application/json', 'Origin': B}); ok(r.status == 200, 'admin login')
        csrf = a.get(B + '/api/admin/state').json()['csrf']; pg.evaluate("window.__noreload=1")
        r = a.put(B + f'/api/admin/items/{iid}', data=json.dumps({'price': float(orig) + 11}), headers={'Content-Type': 'application/json', 'Origin': B, 'X-CSRF-Token': csrf}); ok(r.status == 200, f'admin price edit ({r.status})')
        t = time.time(); seen = False
        while time.time() - t < 12:
            if str(int(float(orig) + 11)) in pricetxt(pg).replace(',', ''): seen = True; break
            pg.wait_for_timeout(300)
        ok(seen, f'admin edit appears on the open menu without reload ({time.time()-t:.1f}s)'); ok(pg.evaluate("window.__noreload===1"), 'page was not reloaded')
        # 4. fresh scan (new page) sees the latest immediately
        pg2 = ctx.new_page(); pg2.goto(B + '/'); pg2.wait_for_selector('#menu [data-item]'); ok(str(int(float(orig) + 11)) in pricetxt(pg2).replace(',', ''), 'a fresh scan shows the latest price')
        ok(not errs, f'no page errors {errs}'); b.close()
finally:
    sql(f"UPDATE items SET price={orig} WHERE id={iid}")
print(f'PASS {P} FAIL {F}'); sys.exit(1 if F else 0)
