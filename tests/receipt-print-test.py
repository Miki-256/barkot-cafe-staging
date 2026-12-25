"""Regression test: the receipt pop-up (pay -> receipt, Recent receipts -> View, open bill -> Show / print bill) must PRINT.
Root cause it guards: tools.css `@media print{body *{visibility:hidden}.zrep,...}` (Z report) also applies to the cashier page and blanked the receipt.
LOCAL server + LOCAL test DB only (tests/local-server.js with LOCAL_DB; admin PIN 123456). Refuses any non-localhost URL (never pays bills on prod).
Run: /tmp/v/bin/python tests/receipt-print-test.py [http://localhost:3100]"""
import sys, json, subprocess, re, os
from playwright.sync_api import sync_playwright
from pypdf import PdfReader
B = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:3100'
if not re.match(r'^http://(localhost|127\.0\.0\.1)(:\d+)?$', B): sys.exit('ABORTED: receipt-print-test only runs against a local server (it pays bills).')
OUT = '/workspace/barkot-cafe/print/pm-shots/'; os.makedirs(OUT, exist_ok=True)
P = F = 0
def ok(c, m):
    global P, F
    if c: P += 1
    else: F += 1; print('FAIL:', m)
def txt(path): return subprocess.run(['pdftotext', '-layout', path, '-'], capture_output=True, text=True).stdout
def pages(path): return len(PdfReader(path).pages)
def size_mm(path):
    bx = PdfReader(path).pages[0].mediabox; return float(bx.width) / 72 * 25.4, float(bx.height) / 72 * 25.4
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 420, 'height': 900}); pg = ctx.new_page(); errs = []
    pg.on('console', lambda m: errs.append(m.text) if m.type in ('error', 'warning') and '401' not in m.text else None); pg.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
    # ---- seed through the admin API (local DB only)
    pg.goto(B + '/admin/'); pg.fill('#lp', '123456'); pg.click('#lgo'); pg.wait_for_selector('.tabs button')
    ac = pg.evaluate("fetch('/api/admin/state').then(r=>r.json()).then(j=>j.csrf)"); AH = {'X-CSRF-Token': ac, 'Content-Type': 'application/json'}; R = ctx.request
    R.put(B + '/api/admin/settings', data=json.dumps({'vat_pct': 15, 'service_pct': 10}), headers=AH)
    R.post(B + '/api/admin/cashiers', data=json.dumps({'name': 'Cashier', 'pin': '4413'}), headers=AH)
    for t in ('T1', 'T9'): R.post(B + '/api/admin/tables', data=json.dumps({'label': t}), headers=AH)
    # ---- cashier: build a bill
    pg.goto(B + '/cashier/'); pg.wait_for_selector('#ln option[value=Cashier]', state='attached'); pg.select_option('#ln', 'Cashier'); pg.fill('#lp', '4413'); pg.click('#lgo'); pg.wait_for_selector('.tbl')
    csrf = pg.evaluate("fetch('/api/cashier/state').then(r=>r.json()).then(j=>j.csrf)"); H = {'X-CSRF-Token': csrf, 'Content-Type': 'application/json'}
    label = None
    for tb in R.get(B + '/api/cashier/state').json()['tables']:
        if tb['free']: label = tb['label']; break
    oid = R.post(B + '/api/cashier/orders', data=json.dumps({'table': label}), headers=H).json()['id']
    items = R.get(B + '/api/cashier/menu').json()['items'][:3]
    for i, it in enumerate(items): R.post(B + f'/api/cashier/orders/{oid}/lines', data=json.dumps({'item_id': it['id'], 'qty': i + 1}), headers=H)
    pg.reload(); pg.wait_for_selector('.tbl.open'); pg.locator('.tbl.open', has_text=label).first.click(); pg.wait_for_timeout(500)
    pg.add_init_script("window.__printCalls=0; window.print=function(){window.__printCalls++}")  # applies to later navigations; also set now
    pg.evaluate("() => { window.__printCalls = 0; window.print = function () { window.__printCalls++ }; }")

    def printed(name, expect, forbid=('Close', 'Print', 'Confirm', 'Cashier login', 'Log out', 'Show / print bill', 'Move table', 'Cancel bill', 'Pay table')):
        """emulate print media -> PDF at A4 and at 80mm; assert only the receipt is on it"""
        pg.emulate_media(media='print')
        a4 = f'/tmp/rcpt-{name}-a4.pdf'; t80 = f'/tmp/rcpt-{name}-80.pdf'
        pg.pdf(path=a4, format='A4', print_background=True)
        pg.pdf(path=t80, width='80mm', height='400mm', print_background=True, margin={'top': '3mm', 'bottom': '3mm', 'left': '3mm', 'right': '3mm'})
        pg.emulate_media(media='screen')
        for lab, f in (('A4', a4), ('80mm', t80)):
            T = txt(f); ok(T.strip() != '', f'{name}/{lab}: PDF is not blank'); ok(pages(f) == 1, f'{name}/{lab}: 1 page (got {pages(f)})')
            for e in expect: ok(re.search(e, T), f'{name}/{lab}: PDF has {e!r}')
            for x in forbid: ok(x not in T, f'{name}/{lab}: PDF must not contain UI text {x!r}')
        return a4, t80
    # ---- 1. open bill: Show / print bill (unpaid receipt)
    pg.locator('button', has_text='Show / print bill').click(); pg.wait_for_selector('.rcpt')
    ok(pg.evaluate("document.body.classList.contains('rcpt-open')"), 'body.rcpt-open set while the bill dialog is open')
    ok(pg.evaluate("getComputedStyle(document.querySelector('main.wrap')).display") != 'none', 'screen: main page is still shown (only print hides it)')
    printed('openbill', [r'BILL \(not paid\)', r'Subtotal', r'VAT\s*15%', r'TOTAL\s*ETB', r'1 × ', r'2 × ', r'3 × '])
    pg.locator('.dlg-actions .btn', has_text='Print').click(); pg.wait_for_timeout(400)
    ok(pg.evaluate('window.__printCalls') == 1, 'Print button calls window.print() exactly once (open bill)')
    ok(not pg.evaluate("document.body.classList.contains('rcpt-open')") and pg.locator('.dlg-back').count() == 0, 'dialog closed + rcpt-open cleared after Print')
    # ---- 2. pay -> receipt pop-up (the reported bug)
    pg.locator('button.btn', has_text=re.compile(r'^Pay')).first.click(); pg.wait_for_selector('.dlg-card')
    pg.locator('.dlg-actions .btn', has_text='Confirm payment').click(); pg.wait_for_selector('.rcpt', timeout=8000); pg.wait_for_timeout(700)
    ok(pg.locator('.dlg-title, .dlg-head h3').first.inner_text().startswith('Receipt #'), 'pay opens the Receipt # pop-up')
    a4, t80 = printed('paid', [r'Receipt #\d+', r'Subtotal', r'Service charge 10%', r'VAT\s*15%', r'TOTAL\s*ETB', r'Paid by: cash', r'Thank you', r'1 × ', r'2 × ', r'3 × '])
    # print-only checks on the DOM: nothing but the receipt is visible in print media
    pg.emulate_media(media='print')
    vis = pg.evaluate("""() => { const bad = []; for (const e of document.querySelectorAll('body *')) { const cs = getComputedStyle(e); if (e.getClientRects().length > 0 && cs.visibility === 'visible' && e.children.length === 0 && (e.textContent || '').trim() && !e.closest('.rcpt')) bad.push(e.tagName + '.' + e.className + ':' + e.textContent.trim().slice(0, 30)); } return bad; }""")
    ok(vis == [], f'print media: no visible text outside .rcpt: {vis}')
    ok(pg.evaluate("getComputedStyle(document.querySelector('.rcpt')).visibility") == 'visible', 'print media: .rcpt visible')
    w = pg.evaluate("document.querySelector('.rcpt').getBoundingClientRect().width"); ok(w > 0, f'receipt has width in print ({w})')
    pg.emulate_media(media='screen')
    w80 = size_mm(t80); ok(abs(w80[0] - 80) < 1, f'80mm PDF page width ~80mm ({w80[0]:.1f})')
    ok(abs(size_mm(a4)[0] - 210) < 2, f'A4 PDF width ~210mm ({size_mm(a4)[0]:.1f})')
    subprocess.run(['cp', a4, OUT + 'receipt-print-test.pdf']); subprocess.run(['cp', t80, OUT + 'receipt-print-test-80mm.pdf'])
    subprocess.run(['pdftoppm', '-png', '-r', '110', '-singlefile', a4, OUT + 'receipt-print-test']); subprocess.run(['pdftoppm', '-png', '-r', '150', '-singlefile', t80, OUT + 'receipt-print-test-80mm'])
    pg.screenshot(path=OUT + 'receipt-popup-screen.png')
    pg.locator('.dlg-actions .btn', has_text='Print').click(); pg.wait_for_timeout(400)
    ok(pg.evaluate('window.__printCalls') == 2, 'Print button calls window.print() (paid receipt pop-up)')
    ok(pg.locator('.dlg-back').count() == 0 and not pg.evaluate("document.body.classList.contains('rcpt-open')"), 'pop-up closed + class cleared')
    # ---- 3. Recent receipts -> View -> print
    pg.reload(); pg.wait_for_selector('.tbl'); pg.locator('button', has_text='Recent receipts').first.click(); pg.wait_for_selector('.dlg-card table'); pg.locator('.dlg-card button', has_text='View').first.click(); pg.wait_for_selector('.rcpt')
    printed('recent', [r'Receipt #\d+', r'TOTAL\s*ETB', r'VAT\s*15%'])
    pg.locator('.dlg-actions .btn', has_text='Print').click(); pg.wait_for_timeout(400)
    ok(pg.evaluate('window.__printCalls') == 1, 'Recent receipts -> View -> Print calls window.print()')
    # ---- 4. Close (no print) also clears the class; Z-report print rule is still present for the admin
    pg.locator('button', has_text='Recent receipts').first.click(); pg.wait_for_selector('.dlg-card table'); pg.locator('.dlg-card button', has_text='View').first.click(); pg.wait_for_selector('.rcpt')
    pg.wait_for_timeout(400); pg.locator('.dlg-actions .btn.grey', has_text='Close').click(); pg.wait_for_timeout(400); ok(not pg.evaluate("document.body.classList.contains('rcpt-open')"), 'Close clears rcpt-open')
    css = open(os.path.join(os.path.dirname(__file__), '..', 'public', 'tools.css')).read(); ok('.zrep,.zrep *{visibility:visible}' in css, 'Z-report print rule untouched')
    ok(errs == [], f'console clean: {errs}')
    b.close()
print(f'{P} passed, {F} failed'); sys.exit(1 if F else 0)
