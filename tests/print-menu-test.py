"""Print menu tests. LOCAL server + LOCAL test DB only (tests/local-server.js with LOCAL_DB; admin PIN 123456 from tests/print-menu-seed.js).
Run: /tmp/v/bin/python tests/print-menu-test.py [http://localhost:3100]"""
import sys, json, subprocess, re, os
from playwright.sync_api import sync_playwright
from pypdf import PdfReader
B = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:3100'
OUT = '/workspace/barkot-cafe/print/pm-shots/'; os.makedirs(OUT, exist_ok=True)
P = F = 0
def ok(c, m):
    global P, F
    if c: P += 1
    else: F += 1; print('FAIL:', m)
VATRE = r'V\s*A\s*T\s*1\s*5\s*%'
def pdftext(path, page=None):
    a = ['pdftotext', '-layout'] + (['-f', str(page), '-l', str(page)] if page else []) + [path, '-']
    return subprocess.run(a, capture_output=True, text=True).stdout
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 1000}); pg = ctx.new_page(); errs = []
    pg.on('console', lambda m: errs.append(m.text) if m.type in ('error', 'warning') and '401' not in m.text else None); pg.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
    # ---- auth: unauthenticated
    anon = b.new_context().request
    for meth in ('get', 'put', 'delete'):
        r = getattr(anon, meth)(B + '/api/admin/print-menu'); ok(r.status == 401, f'unauthenticated {meth.upper()} print-menu -> 401 (got {r.status})')
    r = anon.get(B + '/admin/bifold/print.html'); ok(r.status == 200 and 'common.js' in r.text(), 'print page shell is static; data needs login')
    pg.goto(B + '/admin/'); pg.fill('#lp', '123456'); pg.click('#lgo'); pg.wait_for_selector('.tabs button')
    csrf = pg.evaluate("fetch('/api/admin/state').then(r=>r.json()).then(j=>j.csrf)")
    H = {'X-CSRF-Token': csrf, 'Content-Type': 'application/json'}; R = ctx.request
    d = R.get(B + '/api/admin/print-menu').json(); ok(d['content'] is None and len(d['live']['items']) == 86 and len(d['live']['sections']) == 11, 'GET: no stored content yet, live 86 dishes/11 sections')
    r = R.put(B + '/api/admin/print-menu', data=json.dumps({'content': {'size': 5}}), headers=H); ok(r.status == 400, 'size out of range -> 400')
    r = R.put(B + '/api/admin/print-menu', data=json.dumps({'content': {'dish': {'abc': {'hide': True}}}}), headers=H); ok(r.status == 400, 'bad dish id -> 400')
    r = R.put(B + '/api/admin/print-menu', data=json.dumps({'content': {}}), headers={'Content-Type': 'application/json'}); ok(r.status == 403, 'PUT without CSRF -> 403')
    # ---- editor UI
    pg.locator('.tabs button', has_text='Print menu').click(); pg.wait_for_selector('.pm-sec'); pg.wait_for_timeout(1200)
    ok(pg.locator('.bf .vat').count() == 2, 'preview shows the VAT badge on both pages')
    ok(pg.locator('.bf .dish').count() == 86, f"preview has 86 dishes ({pg.locator('.bf .dish').count()})")
    ok(pg.locator('.pm-sec').count() == 11, '11 section cards')
    ok(pg.locator('.bf .qrcard img').count() == 1 and pg.locator('.bf .logo').count() == 1, 'logo + QR present')
    ok('Unsaved' not in pg.locator('.pm-state').inner_text(), 'starts clean')
    pg.screenshot(path=OUT + 'editor-top.png')
    # edit text fields + vat
    def setf(label, val): i = pg.get_by_label(label, exact=True); i.fill(val)
    setf('Footer text (both pages)', 'BARKOT CAFE · TEST FOOTER'); setf('Badge bold part', 'VAT 15% INCL')
    pg.wait_for_timeout(500); ok('Unsaved' in pg.locator('.pm-state').inner_text(), 'dirty flag shows')
    ok(pg.locator('.bf .foot').first.inner_text() == 'BARKOT CAFE · TEST FOOTER' and 'VAT 15% INCL' in pg.locator('.bf .vat').nth(1).inner_text() and 'VAT 15% INCL' in pg.locator('.bf .vat').nth(0).inner_text(), 'footer + VAT text updated on both pages in preview')
    # dish override: first dish of first section
    pg.locator('.pm-sec').first.locator('summary').click()
    row = pg.locator('.pm-sec').first.locator('.pm-dish').first
    orig = row.locator('.pm-en').input_value(); row.locator('.pm-en').fill('Override Name'); row.locator('.pm-price').fill('999'); pg.wait_for_timeout(500)
    ok('Override Name' in pg.locator('.bf .page.l .dish .n').first.inner_text() and pg.locator('.bf .page.l .dish .p').first.inner_text() == '999', 'dish override shows in preview')
    ok(row.locator('.pm-badge').is_visible() and row.get_by_text('Reset to dish value').is_visible(), 'override badge + reset button visible')
    # hide 2nd dish
    row2 = pg.locator('.pm-sec').first.locator('.pm-dish').nth(1); n2 = row2.locator('.pm-en').input_value(); row2.get_by_label('Print this dish').uncheck(); pg.wait_for_timeout(400)
    ok(pg.locator('.bf .dish').count() == 85, 'hidden dish removed from preview')
    # reorder: move dish 3 up (dish 1 stays) -> check order
    pg.locator('.pm-sec').first.locator('.pm-dish').nth(2).get_by_label('Move up').click(); pg.wait_for_timeout(400)
    # move section 1 to right page
    pg.locator('.pm-sec').first.get_by_text('Move to right page').click(); pg.wait_for_timeout(500)
    ok(pg.locator('.bf .page.r .sec').count() == 6 and pg.locator('.bf .page.l .sec').count() == 5, 'section moved to right page (5|6)')
    pg.screenshot(path=OUT + 'editor-edited.png', full_page=False)
    pg.locator('#pmsave').click(); pg.wait_for_timeout(800)
    ok('All changes saved' in pg.locator('.pm-state').inner_text(), 'saved state shown')
    stored = R.get(B + '/api/admin/print-menu').json()['content']
    ok(stored and stored['footer'].endswith('TEST FOOTER') and stored['vat']['strong'] == 'VAT 15% INCL', 'DB has saved text')
    items = R.get(B + '/api/admin/menu').json()['items']
    first = [i for i in items if i['name_en'] == orig][0]
    ok(stored['dish'][str(first['id'])]['price'] == '999' and any(v.get('hide') for v in stored['dish'].values()) and stored['pages'] and len(stored['pages']['right']) == 6, 'overrides/hide/pages stored (only print data)')
    ok(first['price'] != 999 and first['name_en'] == orig, 'app dish untouched by print override')
    # reload -> persisted
    pg.reload(); pg.locator('.tabs button', has_text='Print menu').click(); pg.wait_for_selector('.pm-sec'); pg.wait_for_timeout(1000)
    ok(pg.get_by_label('Footer text (both pages)', exact=True).input_value().endswith('TEST FOOTER'), 'footer persisted after reload')
    ok(pg.locator('.bf .page.r .sec').count() == 6 and pg.locator('.bf .dish').count() == 85, 'layout + hide persisted after reload')
    # ---- sync tests via the admin dishes API
    sec = [s for s in R.get(B + '/api/admin/menu').json()['sections']][1]  # a section on left page
    r = R.post(B + '/api/admin/items', data=json.dumps({'section_id': sec['id'], 'name_en': 'ZZ Sync Dish', 'name_om': 'ZZ om', 'name_am': 'ዝዝ', 'description_en': 'sync desc', 'price': 123}), headers=H); ok(r.status in (200, 201), 'create dish via dishes API ' + r.text()[:150]); nid = r.json().get('id') or r.json().get('item', {}).get('id')
    if not nid: nid = [i for i in R.get(B + '/api/admin/menu').json()['items'] if i['name_en'] == 'ZZ Sync Dish'][0]['id']
    pg.locator('#pmrefresh').click(); pg.wait_for_timeout(900)
    ok(pg.locator('.bf .dish', has_text='ZZ Sync Dish').count() == 1 and pg.locator('.bf .dish', has_text='ZZ Sync Dish').inner_text().count('123') == 1, 'new dish appears in preview after refresh')
    ok(pg.locator('.pm-dish .pm-en').evaluate_all("els=>els.some(e=>e.value==='ZZ Sync Dish')"), 'new dish listed in editor')
    R.put(B + f'/api/admin/items/{nid}', data=json.dumps({'name_en': 'ZZ Sync Dish2', 'price': 150}), headers=H)
    pg.locator('#pmrefresh').click(); pg.wait_for_timeout(900)
    t = pg.locator('.bf .dish', has_text='ZZ Sync Dish2'); ok(t.count() == 1 and '150' in t.inner_text(), 'edited name/price flows through')
    # an overridden dish keeps override while live changes; live dish edit of overridden field reflected in reset
    R.put(B + f"/api/admin/items/{first['id']}", data=json.dumps({'price': 777}), headers=H)
    pg.locator('#pmrefresh').click(); pg.wait_for_timeout(900)
    ok(pg.locator('.bf .page.r .dish .p').first.inner_text() == '999', 'override still wins over live price')
    pg.locator('.pm-sec').nth(5).locator('summary').click() if False else None
    # open the section card that holds the override dish and click reset
    card = pg.locator('.pm-sec', has=pg.locator('.pm-dish .pm-ovr')).first; card.locator('summary').click() if not card.get_attribute('open') is not None else None
    card.get_by_text('Reset to dish value').first.click(); pg.wait_for_timeout(500)
    ok(any(x == '777' for x in pg.locator('.bf .dish .p').all_inner_texts()) and 'Override Name' not in pg.locator('.bf').inner_text(), 'reset to dish value restores live name+price (777)')
    # print.html reflects live (saved content + live dishes) -> save then print page
    pg.locator('#pmsave').click(); pg.wait_for_timeout(600)
    R.delete(B + f'/api/admin/items/{nid}', headers=H)
    pr = ctx.new_page(); pr.goto(B + '/admin/bifold/print.html?fmt=a3&noprint=1'); pr.wait_for_selector('html[data-ready="1"]', state='attached', timeout=20000)
    ok(pr.locator('.bf .dish', has_text='ZZ Sync Dish').count() == 0, 'deleted dish gone from print output (no manual step)')
    ok(pr.locator('.bf .dish').count() == 85, f"print output dish count 85 = 86 - 1 hidden ({pr.locator('.bf .dish').count()})")
    ok(pr.evaluate("document.documentElement.dataset.overflow") == '1', 'print page flags overflow when the right page is overloaded (6 sections moved there)')
    # save the print version wanted for the deliverable: no overrides but keep test footer? reset to clean default for output checks below
    R.delete(B + '/api/admin/print-menu', headers=H)
    pr.goto(B + '/admin/bifold/print.html?fmt=a3&noprint=1'); pr.wait_for_selector('html[data-ready="1"]', state='attached'); pr.wait_for_timeout(500)
    ok(pr.locator('.bf .dish').count() == 86, 'after reset: all 86 dishes in print output'); ok(pr.evaluate("document.documentElement.dataset.overflow") == '0', 'default layout: no overflow')
    pr.pdf(path='/tmp/pm-a3.pdf', prefer_css_page_size=True, print_background=True)
    rd = PdfReader('/tmp/pm-a3.pdf'); w, h = float(rd.pages[0].mediabox.width), float(rd.pages[0].mediabox.height)
    ok(len(rd.pages) == 1 and abs(w - 1190.55) < 3 and abs(h - 841.89) < 3, f'A3 output = 1 page A3 landscape ({len(rd.pages)} pages, {w:.0f}x{h:.0f}pt)')
    tx = pdftext('/tmp/pm-a3.pdf'); ok(len(re.findall(VATRE, tx)) == 2, 'A3: VAT badge twice'); ok(not re.search('vercel|http', tx, re.I), 'A3: no url text')
    pr.goto(B + '/admin/bifold/print.html?fmt=a4&noprint=1'); pr.wait_for_selector('html[data-ready="1"]', state='attached'); pr.wait_for_timeout(500)
    pr.pdf(path='/tmp/pm-a4.pdf', prefer_css_page_size=True, print_background=True)
    rd = PdfReader('/tmp/pm-a4.pdf'); ok(len(rd.pages) == 2 and all(abs(float(x.mediabox.width) - 595.3) < 3 and abs(float(x.mediabox.height) - 841.9) < 3 for x in rd.pages), f'A4 output = exactly 2 A4 portrait pages ({len(rd.pages)})')
    for k in (1, 2): ok(len(re.findall(VATRE, pdftext('/tmp/pm-a4.pdf', k))) == 1, f'A4 page {k} has the VAT badge')
    ok('Burger' in pdftext('/tmp/pm-a4.pdf', 1) and 'Hot drinks' in pdftext('/tmp/pm-a4.pdf', 2), 'A4 page1=left sections, page2=right sections')
    ok(not re.search('vercel|http', pdftext('/tmp/pm-a4.pdf'), re.I), 'A4: no url text')
    # ---- third option "Same as my PDF (2 pages)" (fmt=a4b): must be layout-identical to the existing A4 2-page output; fmt=a4h is only an alias of it
    import numpy as np; from PIL import Image
    def a4pdf(fmt, path):
        pr.goto(B + f'/admin/bifold/print.html?fmt={fmt}&noprint=1'); pr.wait_for_selector('html[data-ready="1"]', state='attached'); pr.wait_for_timeout(500)
        pr.pdf(path=path, prefer_css_page_size=True, print_background=True); return pr.evaluate("document.querySelectorAll('.bf .dish').length")
    n_a4 = a4pdf('a4', '/tmp/pm-a4.pdf'); n_b = a4pdf('a4b', '/tmp/pm-a4b.pdf'); n_h = a4pdf('a4h', '/tmp/pm-a4h.pdf')
    ra, rb, rh = (PdfReader(f) for f in ('/tmp/pm-a4.pdf', '/tmp/pm-a4b.pdf', '/tmp/pm-a4h.pdf'))
    ok(len(rb.pages) == 2 and len(rh.pages) == 2 and n_b == 86 and n_h == 86, f'a4b / a4h alias: 2 pages, 86 dishes ({len(rb.pages)}, {len(rh.pages)}, {n_b})')
    ok(all(abs(float(x.mediabox.width) - float(y.mediabox.width)) < .01 and abs(float(x.mediabox.height) - float(y.mediabox.height)) < .01 for x, y in zip(ra.pages, rb.pages)), 'a4b page size identical to A4 output')
    for k in (1, 2): ok(len(re.findall(VATRE, pdftext('/tmp/pm-a4b.pdf', k))) == 1, f'a4b page {k} has the VAT badge')
    ok(pdftext('/tmp/pm-a4.pdf') == pdftext('/tmp/pm-a4b.pdf'), 'a4b text layer identical to A4 output')
    for k in (1, 2):
        for f in ('a4', 'a4b'): subprocess.run(['pdftoppm', '-r', '100', '-f', str(k), '-l', str(k), '-png', '-singlefile', f'/tmp/pm-{f}.pdf', f'/tmp/cmp-{f}-{k}'])
        A = np.array(Image.open(f'/tmp/cmp-a4-{k}.png').convert('L')).astype(int); Bm = np.array(Image.open(f'/tmp/cmp-a4b-{k}.png').convert('L')).astype(int)
        print(f'PIXEL DIFF a4 vs a4b page {k}: mean {abs(A - Bm).mean():.4f}, max {abs(A - Bm).max()}'); ok(abs(A - Bm).max() == 0, f'page {k}: a4b pixel-identical to A4 output')
    ok(not re.search('vercel|http', pdftext('/tmp/pm-a4b.pdf'), re.I), 'a4b: no url text')
    pr.goto(B + '/admin/bifold/print.html?fmt=a3&noprint=1'); pr.wait_for_selector('html[data-ready="1"]', state='attached'); pr.pdf(path='/tmp/pm-a3b.pdf', prefer_css_page_size=True, print_background=True); ok(len(PdfReader('/tmp/pm-a3b.pdf').pages) == 1, 'A3 still 1 page')
    pr.close()
    # editor: three options, existing two untouched, new one with its own note; a4b preview shows both pages with VAT + sync
    pg.reload(); pg.locator('.tabs button', has_text='Print menu').click(); pg.wait_for_selector('.pm-sec'); pg.wait_for_timeout(800)
    opts = pg.locator('#pmfmt option').all_inner_texts(); ok(opts == ['A3 landscape – 1 page (bi-fold spread)', 'A4 portrait – 2 pages (left, then right)', 'Same as my PDF (2 pages)'], 'format options: ' + str(opts))
    NOTE = 'xpath=ancestor::div[contains(@class,"pm-bar")]/following-sibling::div[1]'
    pg.select_option('#pmfmt', 'a4'); pg.wait_for_timeout(400); n1 = pg.locator('#pmfmt').locator(NOTE).inner_text(); ok('page 1 = left half, page 2 = right half' in n1, 'existing A4 note unchanged')
    pg.select_option('#pmfmt', 'a4b'); pg.wait_for_timeout(800); n2 = pg.locator('#pmfmt').locator(NOTE).inner_text(); ok('two full pages' in n2 and 'identical' in n2, 'a4b note: ' + n2[:90])
    ok(pg.locator('.bf .vat').count() == 2 and pg.locator('.bf .dish').count() == 86, 'a4b preview: 2 VAT badges, 86 dishes')
    pg.screenshot(path=OUT + 'editor-a4b.png')
    R.post(B + '/api/admin/items', data=json.dumps({'section_id': sec['id'], 'name_en': 'ZZ B Dish', 'name_om': 'x', 'name_am': 'y', 'price': 11}), headers=H); pg.locator('#pmrefresh').click(); pg.wait_for_timeout(1200)
    ok(pg.locator('.bf .dish', has_text='ZZ B Dish').count() == 1, 'dish sync flows into the a4b preview')
    for it in R.get(B + '/api/admin/menu').json()['items']:
        if it['name_en'] == 'ZZ B Dish': R.delete(B + f"/api/admin/items/{it['id']}", headers=H)
    pg.select_option('#pmfmt', 'a3')
    # overflow warning in editor
    pg.reload(); pg.locator('.tabs button', has_text='Print menu').click(); pg.wait_for_selector('.pm-sec'); pg.wait_for_timeout(800)
    pg.get_by_label('Text size', exact=True).fill('1.4'); pg.wait_for_timeout(1500)
    ok(pg.locator('.msg.err').count() == 1 and 'cut off' in pg.locator('.msg.err').inner_text(), 'overflow warning shown at text size 1.4')
    pg.screenshot(path=OUT + 'editor-overflow-warning.png')
    pg.get_by_label('Text size', exact=True).fill('0.95'); pg.wait_for_timeout(1500)
    ok(pg.locator('.msg.err').count() == 0, 'warning clears at 0.95')
    ok(not errs, 'no console errors/CSP violations: ' + str(errs[:3]))
    b.close()
print(f'pass {P} fail {F}'); sys.exit(1 if F else 0)
