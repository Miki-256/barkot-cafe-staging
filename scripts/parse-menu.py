#!/usr/bin/env python3
"""Parse the Barkot Cafe Word menu (document.xml) -> data/menu.parsed.json (+ downscaled photos in data/photos).
Names are copied exactly as typed in the doc (no translation). Usage: parse-menu.py <unzipped-docx-dir>"""
import re, json, html, sys, os
from PIL import Image
D = sys.argv[1]
OUT = os.path.join(os.path.dirname(__file__), '..', 'data')
x = open(f'{D}/word/document.xml', encoding='utf8').read()
rels = open(f'{D}/word/_rels/document.xml.rels').read()
rid = {}
for m in re.finditer(r'<Relationship [^>]*>', rels):
    t = m.group(0); a = re.search(r'Id="(rId\d+)"', t); b = re.search(r'Target="(media/[^"]+)"', t)
    if a and b: rid[a.group(1)] = b.group(1)
paras = re.findall(r'<w:p[ >].*?</w:p>', x[x.index('<w:body>'):], flags=re.S)
def text(p):
    p = p.replace('<w:tab/>', '\t')
    parts = re.findall(r'<w:t[^>]*>([^<]*)</w:t>|(\t)', p)
    return html.unescape(''.join(a or b for a, b in parts)).replace('\xa0', ' ')
P = [(i, text(p).strip(), [rid[r] for r in re.findall(r'r:embed="(rId\d+)"', p)]) for i, p in enumerate(paras)]
ETH = re.compile(r'[\u1200-\u137F]')
def clean_tail(s): return re.sub(r'[\s.,…]+$', '', s).strip()
def price_of(s):
    m = re.search(r'(\d+)\s*$', s.replace('\t', ' ').strip())
    return (int(m.group(1)), s.strip()[:m.start()]) if m else (None, s)
def parse_item(line):
    price, rest = price_of(line)
    rest = re.sub(r'[\s.…,]+$', '', rest.replace('\t', ' '))
    # english = last (...) group, else text after last '/'
    en = ''; head = rest
    m = re.search(r'\(([^()]*)\)?\s*$', rest)
    if m and ETH.search(rest[:m.start()]) or (m and '/' in rest[:m.start()]):
        en = m.group(1); head = rest[:m.start()]
    elif '/' in rest and not re.search(r'\(', rest):
        head, en = rest.rsplit('/', 1)
    # fix "Lemon ………Tea" style
    en = re.sub(r'\s*[….]{2,}\s*', ' ', en).strip()
    cut = [i for i in (head.find('/'), (ETH.search(head).start() if ETH.search(head) else -1)) if i >= 0]
    i = min(cut) if cut else len(head)
    om = clean_tail(head[:i]).strip()
    am = clean_tail(head[i:].lstrip('/ ').strip()) if i < len(head) else ''
    # Ethiopic part may end with "/" (cake lines): strip
    am = am.rstrip('/ ').strip()
    return dict(name_om=om, name_am=am, name_en=en.strip(), price=price)
def paren_desc(s):
    s = s.strip().replace('\t', ' ')
    if not (s.startswith('(') or s.startswith('\xa0(')): return None
    s = s.strip().lstrip('(')
    s = re.sub(r'\)\s*$', '', s)
    s = re.sub(r'[\s,.]+$', '', s)
    return re.sub(r'\s+', ' ', s).strip()

SECTIONS = [  # (first para idx, om, am, en, doc heading text)
 (4, 'Bargaarii', 'በርገር', 'Burger'),
 (26, 'Saandiwiichii', 'ሳንዱች', 'Sandwich'),
 (47, 'Piizaa', 'ፒዛ', 'Pizza'),
 (72, 'keekii', 'ኬክ', 'Cake'),
 (87, 'Bishaanif Dhgaati Lallafaa', 'ውሃእና ለስላሳ መጠጦች', 'Water and soft drinks'),
 (97, 'Dabalata', 'ጭማሪ', 'Add-ons'),
 (109, 'Juusii', 'ጁስ', 'Juice'),
 (132, 'Ciree', 'ቁርስ', 'Breakfast'),
 (146, 'NyaataSoomaa', 'የፍስክ ምግብ', 'Meat foods'),
 (167, 'NyaataHinSoomamnee', 'የፆም ምግብ', 'Fasting foods'),
 (186, "DhugaatiHo'aa", 'ትኩስነገር', 'Hot drinks'),
]
slug = ['burger','sandwich','pizza','cake','drinks','addons','juice','breakfast','meat','fasting','hot']
def sec_of(i):
    k = 0
    for j, s in enumerate(SECTIONS):
        if i >= s[0]: k = j
    return k
items = []; notes = []
skip = set(range(0, 5)) | {26, 47, 72, 87, 88, 97, 109, 132, 146, 147, 167, 168, 169, 186}
ADDONS = {  # two-column lines parsed by hand (doc has two items per line)
 99: [('Chiizii', 'ቺዝ', 'cheese', 180, ''), ('Bargarii fi Piizaa', 'የበርገር/የፒዛ', 'Takeaway container - burger/pizza', 50, 'en')],
 100: [('Mayoonizi', 'ማዮናይዝ', 'Mayonnaise', 100, ''), ("WaanHo’aa", 'የትኩስነገር', 'Takeaway container - hot thing', 20, 'en')],
 101: [('Damma', 'ማር', 'honey', 70, ''), ('kanJuusii', 'የጁስቴካዌ', 'Takeaway container - juice', 20, 'en')],
 102: [('Daabboo', 'ዳቦ', 'Bread', 50, '')],
 104: [('Biddeen', 'እንጀራ', 'Enjera', 50, '')],
}
imgs = {}
for idx, (i, t, im) in enumerate(P):
    if im: imgs[i] = im
last = None
for pos, (i, t, im) in enumerate(P):
    if i in skip or not t or t in ('…',) : continue
    k = sec_of(i)
    if i in ADDONS:
        for om, am, en, pr, flag in ADDONS[i]:
            items.append(dict(section=slug[k], name_om=om, name_am=am, name_en=en, description_en='', price=pr, doc_para=i))
            if flag: notes.append(f"Add-on '{om}': English label '{en}' is NOT in the doc (taken from the brief's wording); check it.")
        last = items[-1]; continue
    if t.startswith('(') and last is not None and last['doc_para'] == P[pos-1][0] or (t.startswith('(') and last is not None and not last['description_en'] and P[pos-1][0] == last['doc_para']):
        d = paren_desc(t)
        if d: last['description_en'] = d; continue
    if re.search(r'\d+\s*$', t.replace('\t', ' ')) and ('.' in t or '…' in t or '/' in t):
        it = parse_item(t); it.update(section=slug[k], description_en='', doc_para=i)
        items.append(it); last = it; continue
    if t.startswith('(') or t.startswith('\xa0('):
        # description on a later paragraph than the item (tegabino etc.)
        d = paren_desc(t)
        if d and last is not None and not last['description_en'] and last['doc_para'] >= i - 3: last['description_en'] = d; continue
    # item line without price on same para? (Faxiraa etc. handled above) 
    notes.append(f'Unparsed paragraph {i}: {t!r}')
# tegabino/shiro etc.: "(Tegabino)" is the English name inside a separate paragraph
fix = {}
for it in items:
    if it['section'] == 'fasting' and not it['name_am'] and ETH.search(it['name_en'] or '') and it['description_en']:
        # doc line is 'Om/Amharic ..price' and the English name sits in the next '(..)' paragraph
        it['name_am'] = it['name_en']; it['name_en'] = it['description_en']; it['description_en'] = ''
    if it['section'] == 'fasting' and it['name_en'] and it['description_en'] and it['name_om'] in ('Paastaasugoon',):
        pass
# fasting items (name has no (en) in the same line): en is the following "(Tegabino)" paragraph. Pasta items: '(Pasta by sauce)' is en too.
sections = []
for j, s in enumerate(SECTIONS):
    sections.append(dict(slug=slug[j], name_om=s[1], name_am=s[2], name_en=s[3], sort=(j+1)*10))
# torta 2kg: doc price 360, owner instruction: 3600 (doc typo)
for it in items:
    if it['name_om'] == 'Tortaa 2kg':
        it['price_doc'] = it['price']; it['price'] = 3600
        it['price_note'] = 'Doc printed 360 (typo); set to 3600 on owner instruction. Please confirm.'
# --- photos: confident matches only (by content + position) ---
MATCH = {  # media file -> list of (name_om)
 'image1.jpeg': ['Bargaarii Ispeshalii Baarkoot'], 'image4.jpeg': ['Saandiwiichii kilebii'], 'image5.jpeg': ['Chiipsii'],
 'image7.jpeg': ['PiizaaKuduraa'], 'image8.jpeg': ['ChiisPiizaaKuduraan'], 'image9.jpeg': ['Doonaatii', 'Bonboliinoo'],
 'image12.jpeg': ['Tortaa 1kg', 'Tortaa', 'Tortaa 2kg'], 'image13.jpeg': ['Baqilaavaa'], 'image14.jpeg': ['Lallaafaa'],
 'image21.jpeg': ['Xibsii'], 'image24.jpeg': ['Tagaabinoo'], 'image27.jpeg': ['Shayii'],
 'image28.jpeg': ['Makaayitoo'],
}
os.makedirs(f'{OUT}/photos', exist_ok=True)
photo_of = {}
for f, names in MATCH.items():
    src = f'{D}/word/media/{f}'
    im = Image.open(src).convert('RGB')
    if im.width > 800: im = im.resize((800, round(im.height*800/im.width)), Image.LANCZOS)
    out = 'd-' + f.split('.')[0] + '.jpg'
    im.save(f'{OUT}/photos/{out}', 'JPEG', quality=80, optimize=True, progressive=True)
    for n in names: photo_of.setdefault(n, []).append(out)
matched = 0
for it in items:
    p = photo_of.get(it['name_om'])
    it['photo'] = p[0] if p else ''
    matched += bool(p)
for it in items:
    it.pop('doc_para', None)
    for k in ('name_om','name_am','name_en'):
        if not it[k]: notes.append(f"Missing {k} for item '{it['name_om'] or it['name_en'] or it['name_am']}' ({it['section']}).")
    if it['price'] is None: notes.append(f"No price for {it['name_om']}")
for j, it in enumerate(items): it['sort'] = 10 * (j + 1)
json.dump(dict(currency='ETB', sections=sections, items=items), open(f'{OUT}/menu.parsed.json', 'w', encoding='utf8'), ensure_ascii=False, indent=1)
open(f'{OUT}/parse-notes.raw.txt', 'w').write('\n'.join(notes))
print(len(sections), 'sections', len(items), 'items', matched, 'items with photo'); print('\n'.join(notes))
