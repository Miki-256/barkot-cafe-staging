"""Menu QR → Custom design (upload your own poster design). LOCAL server + LOCAL test DB only (tests/local-server.js with LOCAL_DB; admin PIN 123456).
Covers: API (401/403/413/415, clamping, delete), UI upload of PNG/JPG/WebP/GIF/BMP/SVG/PDF (multi-page picker), undecodable files rejected with a friendly message,
Replace + Layer modes, QR presets/size/plate/toggles, persistence across reload and a second browser, default poster unchanged after Remove, print-media PDF = 1 page (A5 + A4) with the design visible and the QR decodable.
Run: /tmp/v/bin/python tests/menu-qr-custom-test.py [http://localhost:3100]"""
import sys, json, subprocess, re, os, hashlib
import cv2, numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright
from pypdf import PdfReader
B = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:3100'
if not re.match(r'^http://(localhost|127\.0\.0\.1)(:\d+)?$', B): sys.exit('ABORTED: menu-qr-custom-test only runs against a local server.')
HERE = os.path.dirname(os.path.abspath(__file__)); FX = os.path.join(HERE, 'fixtures', 'qr-design') + '/'
OUT = '/workspace/barkot-cafe/print/pm-shots/'; os.makedirs(OUT, exist_ok=True)
URL = 'https://barkot-cafe.vercel.app'
P = F = 0
def ok(c, m):
    global P, F
    if c: P += 1
    else: F += 1; print('FAIL:', m)
def txt(path): return subprocess.run(['pdftotext', '-layout', path, '-'], capture_output=True, text=True).stdout
def npages(path): return len(PdfReader(path).pages)
def mm(path):
    bx = PdfReader(path).pages[0].mediabox; return float(bx.width) / 72 * 25.4, float(bx.height) / 72 * 25.4
def png(path, out, dpi=110): subprocess.run(['pdftoppm', '-png', '-r', str(dpi), '-singlefile', path, out]); return out + '.png'
def decode(img):
    v, _, _ = cv2.QRCodeDetector().detectAndDecode(img); return v
def sha(path): return hashlib.sha1(open(path, 'rb').read()).hexdigest()
UI = ['Log out', 'Dishes', 'Sections', 'Print poster', 'Paper size', 'Upload design', 'Remove', 'Custom design', 'Menu QR poster']
Image.open(FX + 'custom-design.png').convert('RGB').save('/tmp/custom-design.bmp')
Image.open(FX + 'custom-design.png').convert('RGB').save(OUT + 'custom-poster-sample-design.png')   # the generated sample design, kept with the screenshots
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1100, 'height': 1000}); pg = ctx.new_page(); errs = []; R = ctx.request; alerts = []
    pg.on('console', lambda m: errs.append(m.text) if m.type in ('error', 'warning') and '401' not in m.text else None); pg.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
    pg.on('dialog', lambda d: (alerts.append(d.message), d.dismiss()))
    pg.add_init_script("window.__pc=0; window.print=function(){window.__pc++}")
    # ---------- API: auth
    anon = b.new_context().request
    for meth, u in (('get', '/api/admin/qr-design'), ('put', '/api/admin/qr-design'), ('delete', '/api/admin/qr-design'), ('get', '/api/admin/qr-design-image'), ('put', '/api/admin/qr-design-image')):
        r = getattr(anon, meth)(B + u); ok(r.status == 401, f'unauthenticated {meth.upper()} {u} -> 401 (got {r.status})')
    pg.goto(B + '/admin/'); pg.fill('#lp', '123456'); pg.click('#lgo'); pg.wait_for_selector('.tabs button')
    csrf = pg.evaluate("fetch('/api/admin/state').then(r=>r.json()).then(j=>j.csrf)"); H = {'X-CSRF-Token': csrf}
    old = R.get(B + '/api/admin/settings').json().get('base_url', ''); R.put(B + '/api/admin/settings', data=json.dumps({'base_url': URL}), headers={**H, 'Content-Type': 'application/json'})
    R.delete(B + '/api/admin/qr-design', headers=H)
    try:
        d0 = R.get(B + '/api/admin/qr-design').json(); ok(d0['has_image'] is False and d0['settings']['mode'] == 'replace' and d0['max_bytes'] == 2097152, 'GET: no design yet, defaults + 2 MB cap reported')
        r = R.put(B + '/api/admin/qr-design-image', data=open(FX + 'custom-design.png', 'rb').read(), headers={'Content-Type': 'image/png'}); ok(r.status == 403, f'PUT image without CSRF -> 403 ({r.status})')
        png_b = open(FX + 'custom-design.png', 'rb').read(); gif_b = open(FX + 'custom-design.gif', 'rb').read(); svg_b = open(FX + 'custom-design.svg', 'rb').read(); webp_b = open(FX + 'custom-design.webp', 'rb').read()
        for ct, body, name in (('image/gif', gif_b, 'gif'), ('image/svg+xml', svg_b, 'svg'), ('image/webp', webp_b, 'webp'), ('application/pdf', b'%PDF-1.4 ' + b'0' * 50, 'pdf'), ('text/html', b'<script>alert(1)</script>', 'html')):
            r = R.put(B + '/api/admin/qr-design-image', data=body, headers={**H, 'Content-Type': ct}); ok(r.status in (400, 415), f'stored type {name} rejected ({r.status})')
        r = R.put(B + '/api/admin/qr-design-image', data=gif_b, headers={**H, 'Content-Type': 'image/png'}); ok(r.status in (400, 415), f'GIF bytes labelled PNG rejected ({r.status})')
        r = R.put(B + '/api/admin/qr-design-image', data=svg_b, headers={**H, 'Content-Type': 'image/jpeg'}); ok(r.status in (400, 415), f'SVG labelled JPEG rejected ({r.status})')
        big = png_b[:8] + b'\0' * (3 * 1024 * 1024); r = R.put(B + '/api/admin/qr-design-image', data=big, headers={**H, 'Content-Type': 'image/png'}); ok(r.status == 413, f'3 MB upload -> 413 ({r.status})')
        ok(R.get(B + '/api/admin/qr-design').json()['has_image'] is False, 'rejected uploads stored nothing')
        r = R.put(B + '/api/admin/qr-design-image', data=png_b, headers={**H, 'Content-Type': 'image/png'}); ok(r.status == 200, f'valid PNG stored ({r.status})')
        r = R.get(B + '/api/admin/qr-design-image'); ok(r.status == 200 and r.headers['content-type'] == 'image/png' and r.body()[:8] == png_b[:8] and 'no-store' in r.headers['cache-control'], 'image served via admin API as image/png, no-store')
        r = R.put(B + '/api/admin/qr-design', data=json.dumps({'settings': {'qr_size': 999, 'mode': 'evil', 'qr_pos': '<x>', 'overlay': -5, 'tint': 'red', 'show_logo': 'yes', 'fit': 'contain'}}), headers={**H, 'Content-Type': 'application/json'}); s = r.json()['settings']
        ok(s['qr_size'] == 70 and s['mode'] == 'replace' and s['qr_pos'] == 'bottom-center' and s['overlay'] == 0 and s['tint'] == 'cream' and s['show_logo'] is False and s['fit'] == 'contain', f'settings are clamped/whitelisted {s}')
        ok(R.delete(B + '/api/admin/qr-design', headers=H).status == 200 and R.get(B + '/api/admin/qr-design').json()['has_image'] is False and R.get(B + '/api/admin/qr-design-image').status == 404, 'DELETE removes the design')
        # ---------- UI: default poster (no custom design)
        pg.locator('.tabs button', has_text='Menu QR').click(); pg.wait_for_selector('.qd'); pg.wait_for_selector('.qp-qr img'); pg.wait_for_timeout(1200)
        ok(pg.locator('.qp-bg').count() == 0 and pg.locator('.poster.custom').count() == 0 and pg.locator('.qp-ph').count() == 8, 'default poster: no custom layer, 8 dish photos')
        ok(pg.locator('.qd-body').is_hidden() and 'Standard poster' in pg.locator('.qd .hint').inner_text(), 'controls hidden until a design is uploaded')
        def print_pdf(name):
            pg.emulate_media(media='print'); f = f'/tmp/{name}.pdf'; pg.pdf(path=f, prefer_css_page_size=True, print_background=True); pg.emulate_media(media='screen'); return f
        base = print_pdf('cd-base'); base_png = png(base, '/tmp/cd-base', 60)
        # ---------- UI: upload each kind of file
        def upload(path):
            pg.set_input_files('#qd-file', path); pg.wait_for_function if False else None
            pg.wait_for_selector('.qd-msg .msg', timeout=60000)
            for _ in range(120):
                t = pg.locator('.qd-msg').inner_text()
                if 'uploaded' in t or "can" in t and 'use' in t.lower() or 'Back' in t or 'large' in t or 'empty' in t or 'failed' in t.lower() or 'PDF' in t and 'can’t' in t: break
                pg.wait_for_timeout(250)
            return pg.locator('.qd-msg').inner_text()
        def served():
            r = R.get(B + '/api/admin/qr-design-image'); return r.status, r.headers.get('content-type'), len(r.body()), r.body()
        for name, path in (('PNG', FX + 'custom-design.png'), ('JPG', FX + 'custom-design.jpg'), ('WebP', FX + 'custom-design.webp'), ('GIF', FX + 'custom-design.gif'), ('BMP', '/tmp/custom-design.bmp'), ('SVG', FX + 'custom-design.svg')):
            m = upload(path); st, ct, n, body = served()
            ok('uploaded' in m and st == 200 and ct in ('image/jpeg', 'image/png') and n < 1.6 * 1024 * 1024, f'{name} upload converted + stored ({m!r}, {ct}, {n} bytes)')
            if name == 'SVG': ok(b'<script' not in body and b'<svg' not in body and not alerts, 'SVG stored only as a raster image; no script ran')
            ok(pg.evaluate("(()=>{const i=document.querySelector('.qp-bg');return !!i&&i.complete&&i.naturalWidth>0})()"), f'{name}: preview shows the design')
            pg.screenshot(path='/tmp/cd-last.png') if False else None
        # big photo-like image gets compressed under the cap
        big_im = Image.effect_noise((3400, 4800), 90).convert('RGB'); big_im.save('/tmp/noisy.png'); m = upload('/tmp/noisy.png'); st, ct, n, _ = served()
        ok('uploaded' in m and st == 200 and n <= 1.5 * 1024 * 1024 + 1000, f'large noisy image shrunk under the cap ({n} bytes, {m!r})')
        # PDF: 2 pages -> page picker
        m = upload(FX + 'sample-menu-bifold.pdf'); st, ct, n1, body1 = served()
        ok('uploaded' in m and 'PDF page 1 of 2' in m and ct == 'image/jpeg' and n1 < 1.6 * 1024 * 1024, f'PDF upload: page 1 rendered + stored ({m!r}, {n1} bytes)')
        ok(pg.locator('select[aria-label="PDF page"]').is_visible() and pg.locator('select[aria-label="PDF page"] option').count() == 2, 'PDF page picker shown for 2 pages')
        pg.select_option('select[aria-label="PDF page"]', '2')
        for _ in range(80):
            if 'page 2 of 2' in pg.locator('.qd-msg').inner_text(): break
            pg.wait_for_timeout(250)
        st, ct, n2, body2 = served(); ok('page 2 of 2' in pg.locator('.qd-msg').inner_text() and hashlib.sha1(body1).hexdigest() != hashlib.sha1(body2).hexdigest(), 'choosing PDF page 2 replaces the stored image with a different one')
        im = Image.open(__import__('io').BytesIO(body2)); ok(im.size[1] >= 1700 or im.size[0] >= 1700, f'PDF rendered at print resolution {im.size}')
        # undecodable files: friendly error, stored design unchanged
        keep = served()[3]
        for fname in ('not-a-picture.docx', 'notes.txt'):
            m = upload(FX + fname); ok('image' in m and 'PDF' in m and served()[3] == keep, f'{fname}: friendly error mentioning images/PDF, stored design untouched ({m[:70]!r})')
        open('/tmp/empty.png', 'wb').close(); m = upload('/tmp/empty.png'); ok('empty' in m, f'empty file rejected ({m!r})')
        open('/tmp/fake.png', 'wb').write(b'\x89PNG\r\n\x1a\n' + b'garbage' * 50); m = upload('/tmp/fake.png'); ok('image' in m and served()[3] == keep, f'corrupt PNG rejected ({m[:60]!r})')
        # ---------- modes: upload the PNG sample for the visual tests
        upload(FX + 'custom-design.png')
        ok(pg.locator('.qd-body').is_visible(), 'controls shown once a design exists')
        def set_range(key, v): pg.evaluate("([k,v])=>{const i=document.querySelector(`input[data-key=${k}]`);i.value=v;i.dispatchEvent(new Event('input',{bubbles:true}))}", [key, v])
        def qrbox(): return pg.evaluate("(()=>{const q=document.querySelector('.poster .qp-qr').getBoundingClientRect(),p=document.querySelector('.poster').getBoundingClientRect();return {x:(q.x-p.x)/p.width,y:(q.y-p.y)/p.height,w:q.width/p.width,h:q.height/p.height}})()")
        pg.locator('.qd-seg[data-key=mode] button[data-v=replace]').click(); pg.wait_for_timeout(200)
        ok(pg.locator('.poster.replace').count() == 1 and pg.locator('.qp-ph').count() == 0 and pg.locator('.qp-logo').count() == 0 and pg.locator('.qp-name').count() == 0 and pg.locator('.qp-en').count() == 0, 'Replace: standard content hidden (design supplies it)')
        want = {'top-left': (0, 0), 'top-center': (.5, 0), 'top-right': (1, 0), 'center-left': (0, .5), 'center': (.5, .5), 'center-right': (1, .5), 'bottom-left': (0, 1), 'bottom-center': (.5, 1), 'bottom-right': (1, 1)}
        for pos, (fx, fy) in want.items():
            pg.locator(f'.qd-p[data-v="{pos}"]').click(); pg.wait_for_timeout(120); q = qrbox(); cx, cy = q['x'] + q['w'] / 2, q['y'] + q['h'] / 2
            good = (abs(cx - .5) < .02 if fx == .5 else (cx < .35 if fx == 0 else cx > .65)) and (abs(cy - .5) < .02 if fy == .5 else (cy < .35 if fy == 0 else cy > .65)) and q['x'] >= 0 and q['y'] >= 0 and q['x'] + q['w'] <= 1.0001 and q['y'] + q['h'] <= 1.0001
            ok(good, f'QR preset {pos}: placed correctly and inside the sheet {q}')
        pg.locator('.qd-p[data-v="bottom-center"]').click(); set_range('qr_size', 20); a = qrbox()['w']; set_range('qr_size', 50); b2 = qrbox()['w']; ok(abs(a - .20) < .01 and abs(b2 - .50) < .01, f'QR size slider 20% -> {a:.2f}, 50% -> {b2:.2f}')
        set_range('qr_size', 34)
        for plate in ('white', 'none', 'cream'):
            pg.select_option('select[data-key=qr_plate]', plate); pg.wait_for_timeout(100)
            bgc = pg.evaluate("getComputedStyle(document.querySelector('.poster .qp-qr')).backgroundColor"); ok((plate == 'none') == (bgc == 'rgba(0, 0, 0, 0)'), f'plate {plate}: background {bgc}')
        for key, sel in (('show_logo', '.poster .qp-logo'), ('show_name', '.poster .qp-name'), ('show_scan', '.poster .qp-en')):
            pg.locator(f'input[data-key={key}]').check(); pg.wait_for_timeout(100); ok(pg.locator(sel).count() == 1, f'toggle {key} shows {sel}')
            pg.locator(f'input[data-key={key}]').uncheck(); pg.wait_for_timeout(100); ok(pg.locator(sel).count() == 0, f'toggle {key} off hides {sel}')
        pg.select_option('select[data-key=fit]', 'contain'); pg.wait_for_timeout(100); ok('contain' in pg.locator('.qp-bg').get_attribute('class'), 'fit: contain'); pg.select_option('select[data-key=fit]', 'cover')
        pg.wait_for_timeout(800)
        pg.locator('.qx').screenshot(path=OUT + 'custom-poster-editor-replace.png')
        # print Replace A5
        def check_print(name, size, expect_scan, shot=None):
            f = print_pdf(name); w, h = mm(f); T = txt(f)
            ok(npages(f) == 1, f'{name}: exactly 1 page ({npages(f)})')
            want_w, want_h = (148, 210) if size == 'a5' else (210, 297); ok(abs(w - want_w) < 1.5 and abs(h - want_h) < 1.5, f'{name}: page size {w:.1f}x{h:.1f}')
            for x in UI: ok(x not in T, f'{name}: no admin UI text {x!r}')
            ok(('Scan to see our menu' in T) == expect_scan, f'{name}: standard scan text present={expect_scan}')
            ok('http' not in T.lower(), f'{name}: no URL text')
            img = png(f, f'/tmp/{name}', 130); im = cv2.imread(img); v = decode(im); ok(v == URL + '/', f'{name}: QR decodes to {URL}/ (got {v!r})')
            rgb = np.array(Image.open(img).convert('RGB')).astype(int); orange = (((rgb[:, :, 0] > 235) & (rgb[:, :, 1] > 180) & (rgb[:, :, 1] < 228) & (rgb[:, :, 2] > 140) & (rgb[:, :, 2] < 205)) if 'layer' in name else ((rgb[:, :, 0] > 220) & (rgb[:, :, 1] > 120) & (rgb[:, :, 1] < 175) & (rgb[:, :, 2] > 50) & (rgb[:, :, 2] < 115))).mean()
            ok(orange > 0.04, f'{name}: the custom design is visible on the print ({orange:.1%} stripe-orange pixels)')
            if shot: subprocess.run(['cp', f, OUT + shot + '.pdf']); png(f, OUT + shot, 100)
            return f
        check_print('cdp-replace-a5', 'a5', False, 'custom-poster-replace-a5')
        pg.select_option('select[aria-label="Poster size"]', 'a4'); pg.wait_for_timeout(500); check_print('cdp-replace-a4', 'a4', False, 'custom-poster-replace-a4')
        pg.locator('input[data-key=show_scan]').check(); pg.wait_for_timeout(300); check_print('cdp-replace-scan', 'a4', True)
        pg.locator('input[data-key=show_scan]').uncheck(); pg.select_option('select[aria-label="Poster size"]', 'a5')
        pg.locator('.qx-ui .btn', has_text='Print poster').click(); pg.wait_for_timeout(700); ok(pg.evaluate('window.__pc') == 1, 'Print poster calls window.print() once with a custom design'); ok(pg.evaluate("[...document.querySelectorAll('.qx-poster img')].every(i=>i.complete&&i.naturalWidth>0)"), 'design + QR images are loaded when print starts')
        # ---------- Layer mode
        pg.locator('.qd-seg[data-key=mode] button[data-v=layer]').click(); pg.wait_for_timeout(300)
        ok(pg.locator('.poster.layer').count() == 1 and pg.locator('.qp-ov').count() == 1 and pg.locator('.qp-logo').count() == 1 and pg.locator('.qp-en').count() == 1 and pg.locator('.qp-ph').count() == 0, 'Layer: standard content on top, photo strip off by default')
        set_range('overlay', 70); ok(abs(float(pg.evaluate("getComputedStyle(document.querySelector('.qp-ov')).opacity")) - .7) < .01, 'Layer: fade slider sets overlay opacity 0.7')
        pg.select_option('select[data-key=tint]', 'white'); ok('tint-white' in pg.locator('.qp-ov').get_attribute('class'), 'Layer: fade colour')
        pg.locator('input[data-key=show_photos]').check(); pg.wait_for_timeout(200); ok(pg.locator('.qp-ph').count() == 8, 'Layer: dish photo strip can be switched on'); pg.locator('input[data-key=show_photos]').uncheck()
        set_range('overlay', 60); pg.select_option('select[data-key=tint]', 'cream'); pg.wait_for_timeout(800)
        pg.locator('.qx').screenshot(path=OUT + 'custom-poster-editor-layer.png')
        check_print('cdp-layer-a5', 'a5', True, 'custom-poster-layer-a5')
        pg.select_option('select[aria-label="Poster size"]', 'a4'); pg.wait_for_timeout(400); check_print('cdp-layer-a4', 'a4', True, 'custom-poster-layer-a4'); pg.select_option('select[aria-label="Poster size"]', 'a5')
        # ---------- persistence: reload + a second browser
        pg.wait_for_timeout(800); sv = R.get(B + '/api/admin/qr-design').json()['settings']
        ok(sv['mode'] == 'layer' and sv['overlay'] == 60 and sv['tint'] == 'cream' and sv['qr_pos'] == 'bottom-center' and sv['show_photos'] is False, f'settings saved on the server {sv}')
        pg.reload(); pg.wait_for_selector('.tabs button'); pg.locator('.tabs button', has_text='Menu QR').click(); pg.wait_for_selector('.qp-bg'); pg.wait_for_timeout(800)
        ok(pg.locator('.poster.layer').count() == 1 and pg.locator('.qd-seg[data-key=mode] button[data-v=layer]').get_attribute('aria-pressed') == 'true' and pg.locator('input[data-key=overlay]').input_value() == '60', 'after reload: custom design + mode + sliders restored')
        c2 = b.new_context(viewport={'width': 1000, 'height': 900}); p2 = c2.new_page(); p2.goto(B + '/admin/'); p2.fill('#lp', '123456'); p2.click('#lgo'); p2.wait_for_selector('.tabs button'); p2.locator('.tabs button', has_text='Menu QR').click(); p2.wait_for_selector('.poster.custom')
        ok(p2.locator('.poster.layer').count() == 1 and p2.evaluate("(()=>{const i=document.querySelector('.qp-bg');return i.complete&&i.naturalWidth>0})()"), 'another device/browser sees the same design'); c2.close()
        # ---------- leaving the tab clears print classes; table cards unchanged
        pg.locator('.qx-seg', has_text='Table cards').click(); ok(pg.locator('.qx-cards .qp-bg').count() == 0, 'table cards are unchanged (no custom background)')
        pg.locator('.qx-seg', has_text='Menu QR poster').click()
        # ---------- Remove -> default poster pixel-identical to before
        pg.locator('button', has_text='Remove (use standard poster)').click(); pg.wait_for_selector('.dlg-card'); pg.locator('.dlg-actions .btn', has_text='Remove design').click(); pg.wait_for_timeout(900)
        ok(pg.locator('.qp-bg').count() == 0 and pg.locator('.qp-ph').count() == 8 and R.get(B + '/api/admin/qr-design').json()['has_image'] is False and R.get(B + '/api/admin/qr-design-image').status == 404, 'Remove: design deleted on the server, standard poster back')
        after = print_pdf('cd-after'); ap = png(after, '/tmp/cd-after', 60)
        a1, a2 = np.array(Image.open(base_png)).astype(int), np.array(Image.open(ap)).astype(int); ok(a1.shape == a2.shape and np.abs(a1 - a2).mean() < 0.05, f'standard poster prints identically before/after ({np.abs(a1 - a2).mean():.4f})')
        ok(npages(after) == 1, 'standard poster still 1 page')
        ok(errs == [], f'console clean: {errs}')
    finally:
        R.delete(B + '/api/admin/qr-design', headers=H); R.put(B + '/api/admin/settings', data=json.dumps({'base_url': old}), headers={**H, 'Content-Type': 'application/json'})
    b.close()
print(f'{P} passed, {F} failed'); sys.exit(1 if F else 0)
