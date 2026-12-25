"""Menu QR tab (admin): redesigned poster + table cards, and that they PRINT (not blank).
Root cause guarded: tools.css `@media print{body *{visibility:hidden}.zrep,...}` and app.css `main.wrap>*:not(.modal){display:none!important}`
blanked the whole admin page for anything but the Z report. The tab now sets body.qr-print (+ qr-m-poster/qr-m-cards, html.qr-pg-*) and qrcards.css prints only the artwork.
LOCAL server + LOCAL test DB only (tests/local-server.js with LOCAL_DB; admin PIN 123456). Sets the local menu URL setting to the production URL so the QR text can be asserted, then restores it.
Run: /tmp/v/bin/python tests/menu-qr-print-test.py [http://localhost:3100]"""
import sys, json, subprocess, re, os
import cv2
from playwright.sync_api import sync_playwright
from pypdf import PdfReader
B = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:3100'
if not re.match(r'^http://(localhost|127\.0\.0\.1)(:\d+)?$', B): sys.exit('ABORTED: menu-qr-print-test only runs against a local server.')
OUT = '/workspace/barkot-cafe/print/pm-shots/'; os.makedirs(OUT, exist_ok=True)
URL = 'https://barkot-cafe.vercel.app'
P = F = 0
def ok(c, m):
    global P, F
    if c: P += 1
    else: F += 1; print('FAIL:', m)
def txt(path, page=None):
    a = ['pdftotext', '-layout'] + (['-f', str(page), '-l', str(page)] if page else []) + [path, '-']
    return subprocess.run(a, capture_output=True, text=True).stdout
def mm(path, i=0):
    bx = PdfReader(path).pages[i].mediabox; return float(bx.width) / 72 * 25.4, float(bx.height) / 72 * 25.4
def npages(path): return len(PdfReader(path).pages)
def images(path):
    r = subprocess.run(['pdfimages', '-list', path], capture_output=True, text=True).stdout.strip().split('\n')[2:]; return len(r)
def png(path, out, dpi=200, page=1):
    subprocess.run(['pdftoppm', '-png', '-r', str(dpi), '-f', str(page), '-l', str(page), '-singlefile', path, out]); return out + '.png'
def decode(img):
    v, _, _ = cv2.QRCodeDetector().detectAndDecode(img); return v
UI = ['Log out', 'Dishes', 'Sections', 'Print poster', 'Print table cards', 'Paper size', 'Add card', 'Add all tables', 'Menu QR poster', 'Cashiers']
def rects_overlap(a, b): return a['x'] < b['x'] + b['width'] - .5 and b['x'] < a['x'] + a['width'] - .5 and a['y'] < b['y'] + b['height'] - .5 and b['y'] < a['y'] + a['height'] - .5
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1100, 'height': 900}); pg = ctx.new_page(); errs = []; R = ctx.request
    pg.on('console', lambda m: errs.append(m.text) if m.type in ('error', 'warning') and '401' not in m.text else None); pg.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
    pg.add_init_script("window.__pc=0; window.print=function(){window.__pc++}")
    anon = b.new_context().request
    for u in ('/api/admin/qr.svg', '/api/admin/qr.svg?table=3', '/api/admin/qr.png'): ok(anon.get(B + u).status == 401, f'unauthenticated {u} -> 401')
    pg.goto(B + '/admin/'); pg.fill('#lp', '123456'); pg.click('#lgo'); pg.wait_for_selector('.tabs button')
    H = {'X-CSRF-Token': pg.evaluate("fetch('/api/admin/state').then(r=>r.json()).then(j=>j.csrf)"), 'Content-Type': 'application/json'}
    old = R.get(B + '/api/admin/settings').json().get('base_url', ''); R.put(B + '/api/admin/settings', data=json.dumps({'base_url': URL}), headers=H)
    try:
        for t in ('bad.label', 'a/b', 'x' * 30): ok(R.get(B + '/api/admin/qr.svg?table=' + t).status == 400, f'qr.svg rejects bad table label {t[:12]}')
        svg = R.get(B + '/api/admin/qr.svg?table=7'); ok(svg.status == 200 and 'image/svg+xml' in svg.headers['content-type'] and '#a94510' in svg.text(), 'qr.svg: SVG in brand orange #a94510')
        # ---- the bug: before any layout rule, the print media of this tab must NOT be blank
        pg.locator('.tabs button', has_text='Menu QR').click(); pg.wait_for_selector('.qp-qr img'); pg.wait_for_timeout(1500)
        ok(pg.evaluate("document.body.classList.contains('qr-print') && document.body.classList.contains('qr-m-poster')"), 'body.qr-print + qr-m-poster set while the tab is shown')
        ok(not pg.evaluate("[...document.images].some(i=>!i.complete||!i.naturalWidth)"), 'all images loaded (logo, photos, QR)')
        ok(pg.locator('.qp-ph').count() == 8 and pg.locator('.qp.poster .qp-logo').count() == 1, '8 dish photos + logo on the poster')
        srcs = pg.evaluate("[...document.querySelectorAll('.poster .qp-ph img')].map(i=>i.getAttribute('src'))"); ok(len(set(srcs)) == 8, f'8 distinct dish photos {srcs}')
        ok(not re.search(r'http', pg.locator('.poster').inner_text()), 'no URL/http text on the poster')
        # ---- screen
        pg.locator('.qx').screenshot(path=OUT + 'menu-qr-screen.png')
        for w in (360, 800):
            pg.set_viewport_size({'width': w, 'height': 900}); pg.wait_for_timeout(300)
            ok(pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"), f'no horizontal scroll at {w}px')
            if w == 360: pg.screenshot(path=OUT + 'menu-qr-screen-mobile.png', full_page=True)
        pg.set_viewport_size({'width': 1100, 'height': 900})
        # ---- layout: no text/QR collisions (screen geometry in design units)
        def geo(sel):
            return pg.evaluate("(s)=>{const o={};for(const [k,q] of Object.entries(s)){const e=document.querySelector(q);if(e){const r=e.getBoundingClientRect();o[k]={x:r.x,y:r.y,width:r.width,height:r.height}}}return o}", sel)
        g = geo({'name': '.poster .qp-name span', 'en': '.poster .qp-en span', 'am': '.poster .qp-am span', 'om': '.poster .qp-om span', 'qr': '.poster .qp-qr', 'logo': '.poster .qp-logo', 'div': '.poster .qp-div', 'poster': '.poster'})
        keys = ['name', 'en', 'am', 'om', 'qr', 'logo']
        ok(not any(rects_overlap(g[a], g[c]) for i, a in enumerate(keys) for c in keys[i + 1:]), f'poster: name/CTA lines/QR/logo do not overlap {g}')
        ok(all(g[k]['x'] >= g['poster']['x'] and g[k]['x'] + g[k]['width'] <= g['poster']['x'] + g['poster']['width'] + 1 for k in keys), 'poster: all items inside the poster')
        # ---- print: A5 poster
        def to_pdf(name, fmt_ignored=None):
            pg.emulate_media(media='print'); f = f'/tmp/{name}.pdf'; pg.pdf(path=f, prefer_css_page_size=True, print_background=True); pg.emulate_media(media='screen'); return f
        pa5 = to_pdf('qr-a5')
        T = txt(pa5); ok(npages(pa5) == 1, f'A5 poster: exactly 1 page ({npages(pa5)})')
        w, h = mm(pa5); ok(abs(w - 148) < 1.5 and abs(h - 210) < 1.5, f'A5 poster: page is A5 ({w:.1f}x{h:.1f} mm)')
        for e in (r'B\s*A\s*R\s*K\s*O\s*T\s*C\s*A\s*F\s*E', 'Scan to see our menu', 'ሜኑውን ለማየት ስካን ያድርጉ', 'Menyuu ilaaluuf koodii iskaan godhaa'): ok(re.search(e, T), f'A5 poster text has {e!r}')
        ok('http' not in T.lower() and 'vercel' not in T.lower(), 'A5 poster: no URL text in the PDF')
        for x in UI: ok(x not in T, f'A5 poster: no admin UI text {x!r}')
        ok(images(pa5) >= 9, f'A5 poster: logo + 8 photos embedded ({images(pa5)} images)')
        img = png(pa5, '/tmp/qr-a5-img'); v = decode(cv2.imread(img)); ok(v == URL + '/', f'A5 poster QR decodes to {URL}/ (got {v!r})')
        subprocess.run(['cp', pa5, OUT + 'menu-qr-print.pdf']); png(pa5, OUT + 'menu-qr-print', 110)
        # ---- print: A4 poster
        pg.select_option('select[aria-label="Poster size"]', 'a4'); pg.wait_for_timeout(600)
        pa4 = to_pdf('qr-a4'); w, h = mm(pa4); ok(npages(pa4) == 1 and abs(w - 210) < 1.5 and abs(h - 297) < 1.5, f'A4 poster: 1 page, A4 ({npages(pa4)} pages, {w:.1f}x{h:.1f})')
        ok('Scan to see our menu' in txt(pa4) and images(pa4) >= 9, 'A4 poster: text + images present')
        v = decode(cv2.imread(png(pa4, '/tmp/qr-a4-img'))); ok(v == URL + '/', f'A4 poster QR decodes ({v!r})')
        subprocess.run(['cp', pa4, OUT + 'menu-qr-print-a4.pdf']); png(pa4, OUT + 'menu-qr-print-a4', 80)
        # ---- Print button: waits for images, calls window.print once, mode classes right
        pg.select_option('select[aria-label="Poster size"]', 'a5'); pg.locator('.qx-ui .btn', has_text='Print poster').click(); pg.wait_for_timeout(700)
        ok(pg.evaluate('window.__pc') == 1, 'Print poster button calls window.print() once')
        ok(pg.evaluate("document.documentElement.classList.contains('qr-pg-a5')"), 'html.qr-pg-a5 selects the A5 @page')
        # ---- table cards
        pg.locator('.qx-seg', has_text='Table cards').click()
        ok(pg.evaluate("document.body.classList.contains('qr-m-cards') && document.documentElement.classList.contains('qr-pg-cards')"), 'cards mode classes set')
        for t in '123456': pg.fill('input[aria-label="Table label"]', t); pg.keyboard.press('Enter')
        pg.fill('input[aria-label="Table label"]', 'bad/label'); pg.keyboard.press('Enter'); ok(pg.locator('.tc-wrap').count() == 6 and pg.locator('.msg.err').count() >= 1, 'bad label rejected, 6 cards')
        pg.wait_for_timeout(1200); ok(not pg.evaluate("[...document.images].some(i=>!i.complete||!i.naturalWidth)"), 'cards: all images loaded')
        pg.screenshot(path=OUT + 'table-cards-screen.png', full_page=True)
        ok(pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"), 'cards: no horizontal scroll')
        gc = geo({'name': '.tcard .qp-name span', 'tt': '.tcard .tc-t b', 'small': '.tcard .tc-t small', 'qr': '.tcard .qp-qr', 'en': '.tcard .qp-en span', 'am': '.tcard .qp-am span', 'om': '.tcard .qp-om span', 'logo': '.tcard .qp-logo'})
        keys = ['name', 'tt', 'qr', 'en', 'am', 'om', 'logo']
        ok(not any(rects_overlap(gc[a], gc[c]) for i, a in enumerate(keys) for c in keys[i + 1:]), f'card: name/label/QR/CTA do not overlap {gc}')
        pc = to_pdf('qr-cards6'); ok(npages(pc) == 2, f'6 cards = 2 A4 pages ({npages(pc)})')
        for i in (0, 1): w, h = mm(pc, i); ok(abs(w - 210) < 1.5 and abs(h - 297) < 1.5, f'cards page {i+1} is A4')
        t1, t2 = txt(pc, 1), txt(pc, 2)
        ok(len(re.findall('Scan to see our menu', t1)) == 4 and len(re.findall('Scan to see our menu', t2)) == 2, 'page 1 has 4 cards, page 2 has 2 (no card split across pages)')
        ok(all(re.search(r'(^|\s)%s(\s|$)' % n, t1) for n in '1234') and all(re.search(r'(^|\s)%s(\s|$)' % n, t2) for n in '56'), 'table numbers 1-4 on page 1, 5-6 on page 2')
        ok('http' not in (t1 + t2).lower() and all(x not in t1 + t2 for x in UI), 'cards: no URL and no admin UI text')
        ok(images(pc) >= 8, f'cards: logo/photos embedded ({images(pc)})')
        for pgn in (1, 2):
            im = cv2.imread(png(pc, f'/tmp/qr-cards-p{pgn}', 200, pgn)); H_, W_ = im.shape[:2]; cw, ch = W_ // 2, int(H_ * 148 / 297)
            for k in range(4 if pgn == 1 else 2):
                r, c = divmod(k, 2); v = decode(im[r * ch:(r + 1) * ch, c * cw:(c + 1) * cw]); n = k + 1 + (pgn - 1) * 4
                ok(v == f'{URL}/?table={n}', f'card {n} QR decodes to {URL}/?table={n} (got {v!r})')
        subprocess.run(['cp', pc, OUT + 'table-cards-print.pdf']); png(pc, OUT + 'table-cards-print', 90, 1); subprocess.run(['cp', OUT + 'table-cards-print.png', OUT + 'table-cards-print-p1.png']); png(pc, OUT + 'table-cards-print-p2', 90, 2)
        # more cards (long labels) still flow cleanly: 8 cards = 2 full pages
        for t in ('12', 'Terrace-1'): pg.fill('input[aria-label="Table label"]', t); pg.keyboard.press('Enter')
        pc8 = to_pdf('qr-cards8'); ok(npages(pc8) == 2 and txt(pc8, 2).count('Scan to see our menu') == 4 and 'Terrace-1' in txt(pc8, 2), '8 cards (incl. long label) = 2 pages, 4 each')
        pg.locator('.qx-x').first.click(); ok(pg.locator('.tc-wrap').count() == 7, 'remove card works')
        # ---- Add all tables button reads the Tables list
        pg.locator('button', has_text='Clear').click(); pg.locator('button', has_text='Add all tables').click(); pg.wait_for_timeout(500); ok(pg.locator('.tc-wrap').count() >= 1, 'Add all tables adds one card per active table')
        # ---- leaving the tab clears the print mode; Z report + other tabs still print as before
        pg.locator('.tabs button', has_text='Reports').click(); pg.wait_for_timeout(500)
        ok(not pg.evaluate("document.body.className.includes('qr-') || document.documentElement.className.includes('qr-')"), 'leaving Menu QR clears qr-print classes')
        pg.locator('.tabs.pills button', has_text='Z report').click(); pg.wait_for_selector('.zrep'); pg.wait_for_timeout(500)
        zp = to_pdf('zrep'); zt = txt(zp); ok('END OF DAY REPORT' in zt and 'SALES BY SECTION' in zt and 'Log out' not in zt and 'Dishes' not in zt, f'Z report prints its content (was blank before: app.css hid its tab body) {zt[:60]!r}')
        ok(errs == [], f'console clean: {errs}')
    finally:
        R.put(B + '/api/admin/settings', data=json.dumps({'base_url': old}), headers=H)
    b.close()
print(f'{P} passed, {F} failed'); sys.exit(1 if F else 0)
