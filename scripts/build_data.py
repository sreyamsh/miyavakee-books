#!/usr/bin/env python3
"""Build src/data/catalog.json (CatalogSeed, src/types.ts) from Books of miyavakee.xlsx (owned) and Books to buy.xlsx
(wishlist + cross-list ownedMatches); also refreshes tests/fixtures/phonetic_cases.json. Python 3.9 + openpyxl only.
Run: python3 scripts/build_data.py   (npm run data)"""
import collections, datetime, json, os, re  # noqa: E401
import openpyxl
from build_match import author_tokens, compute_matches
from build_text import (JUNK_AUTHORS, LANG_MAP, PUBLISHER_CANON, UPPER_KEEP, cell_text, clean_display, norm_language,  # noqa: F401
                        normalize_text, phonetic_key)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OWNED_XLSX = os.path.join(ROOT, 'Books of miyavakee.xlsx')
WISH_XLSX = os.path.join(ROOT, 'Books to buy.xlsx')
OUT_JSON = os.path.join(ROOT, 'src', 'data', 'catalog.json')
OUT_FIXTURE = os.path.join(ROOT, 'tests', 'fixtures', 'phonetic_cases.json')

AGE_CODES = ['B', 'K', 'M', 'T', 'A', 'C']  # canonical output order (youngest -> oldest, comics last)
BOOK_FORMATS = {'picture_book', 'chapter_book', 'activity_book', 'wordless_book', 'board_book',
                'poetry', 'graphic_novel', 'tactile_book', 'comics'}
# Owner decision: Sheet3 (an accession register, Sno, Book Name, No = copies, ISBN, ...) stays OUT of the seed.
# To include it later add ('Sheet3', 'sheet3') here; the Backup importer can already read that tab on demand.
OWNED_TABS = [('Telugu', 'telugu'), ('English', 'english'), ('new', 'new')]
LEGEND_RE = re.compile(r'^(legend|age\s*group|\d+\s*-\s*\d+\s*yrs?|\d+\+|adults?|comics?)$', re.I)
COPIES_RE = re.compile(r'(\d+)\s*cop\w*', re.I)


def parse_ages(raw, where):
    toks = [t for t in re.split(r'[\s,/;&+]+', cell_text(raw).strip().upper()) if t]
    LOG['ages'].extend('%s: ignored unknown age code %r (cell %r)' % (where, t, cell_text(raw)) for t in toks if t not in AGE_CODES)
    return [c for c in AGE_CODES if c in toks]


# ---------------------------------------------------------------- readers --

def read_rows(ws, min_row=2, width=15):
    for idx, row in enumerate(ws.iter_rows(min_row=min_row, values_only=True), start=min_row):
        row = list(row) + [None] * width
        yield idx, row[:width]


def blank_record(rid, source, origin, title):
    return {'id': rid, 'source': source, 'title': title, 'author': '', 'illustrator': '', 'publisher': '',
            'language': '', 'bookFormat': '', 'genre': '', 'ageGroups': [], 'copyCount': 1, 'note': '',
            'origin': origin, 'dupCount': 1, 'srNos': [], 'ownedMatches': []}


def parse_note(raw, where):
    """Column H of the Telugu / English tabs -> (copies, note). Legend cells return None."""
    text = ' '.join(cell_text(raw).split())
    if not text:
        return 1, ''
    if LEGEND_RE.match(text):
        LOG['legend'].append('%s: %r' % (where, text))
        return None
    m = COPIES_RE.search(text)
    if not m:
        return 1, text
    rest = COPIES_RE.sub('', text, count=1)
    return max(1, int(m.group(1))), re.sub(r'^[\s,;:()+-]+|[\s,;:()+-]+$', '', rest)


LOG = collections.defaultdict(list)  # report sections: legend, merges, skipped, notes, ages, variants
SKIPPED = collections.Counter()  # rows without a title, per tab


def read_owned():
    wb = openpyxl.load_workbook(OWNED_XLSX, read_only=True, data_only=True)
    recs, pub_variants = [], collections.defaultdict(collections.Counter)
    for tab, key in OWNED_TABS:
        ws = wb[tab]
        for row_no, r in read_rows(ws):
            where = '%s!%d' % (tab, row_no)
            if tab == 'Sheet3':  # register: Sno, Book Name, No, ISBN, Author, Illustrator, Publisher, Language, Genre, ...
                title_raw, author_raw, genre_raw = r[1], r[4], r[8]
                lang_raw, illu, pub, ages_raw, note_h = r[7], r[5], r[6], None, None
            elif tab == 'new':
                title_raw, author_raw, genre_raw = r[0], r[1], r[2]
                lang_raw, illu, pub, ages_raw, note_h = (None,) * 5
            else:
                title_raw, author_raw, genre_raw = r[2], r[3], None
                lang_raw, illu, pub, ages_raw, note_h = r[1], r[4], r[5], r[6], r[7]
            if tab in ('Telugu', 'English') and cell_text(r[8]).strip():  # col I is only used by the legend block
                LOG['legend'].append('%s: %r' % (where + ':I', cell_text(r[8])))
            title = clean_display(title_raw)
            if not title:
                SKIPPED[tab] += 1
                if any(cell_text(v).strip() for v in (author_raw, genre_raw, illu, pub, ages_raw)):
                    LOG['skipped'].append('%s: no title but has data %r' % (where, [cell_text(v) for v in r[:7]]))
                continue
            copies, note = (parse_note(note_h, where + ':H') or (1, '')) if tab in ('Telugu', 'English') else (1, '')
            if tab == 'Sheet3':  # the 'No' column counts copies; REMARKS is workflow status ('completed'), not a note
                no = cell_text(r[2]).strip()
                copies = max(1, int(float(no))) if re.fullmatch(r'\d+(\.0+)?', no) else 1
            rec = blank_record('owned:%s:%d' % (key, row_no), 'owned', tab, title)
            rec['author'] = clean_display(author_raw, author=True)
            rec['illustrator'] = clean_display(illu, author=True)
            fallback = 'English' if tab == 'English' else 'Telugu'
            rec['language'] = 'Telugu' if tab == 'new' else norm_language(lang_raw, fallback)
            rec['genre'] = clean_display(genre_raw)
            rec['ageGroups'] = ['A'] if tab == 'new' else parse_ages(ages_raw, where)  # 'new' = adult Telugu literature
            rec['copyCount'], rec['note'] = copies, note
            raw_pub = ' '.join(cell_text(pub).split())
            if raw_pub:
                pub_variants[raw_pub.lower()][raw_pub] += 1
            rec['_pub'] = raw_pub.lower()
            recs.append(rec)
    wb.close()
    # publisher display names: most frequent variant that has an uppercase letter, else title-cased
    display = {}
    for k, variants in pub_variants.items():
        cased = [(-n, v) for v, n in variants.items() if any(ch.isupper() for ch in v)]
        display[k] = PUBLISHER_CANON.get(k) or clean_display(sorted(cased)[0][1] if cased else sorted(variants)[0])
    for rec in recs:
        rec['publisher'] = display.get(rec.pop('_pub'), '')
    return recs, display


TRANSLATOR_RE = re.compile(r'[;,]?\s*translated by\b.*$', re.I)


def merge_owned(recs):
    """Same tab, normalised title AND author (a 'translated by ...' tail does not count) -> one record, copies summed, first id kept."""
    by_key, out = {}, []
    for rec in recs:
        k = (rec['origin'], normalize_text(rec['title']) or rec['title'].lower(), normalize_text(TRANSLATOR_RE.sub('', rec['author'])))
        first = by_key.get(k)
        if first is None:
            by_key[k] = rec
            out.append(rec)
            continue
        first['copyCount'] += rec['copyCount']
        for f in ('illustrator', 'publisher', 'genre', 'note'):
            if not first[f] and rec[f]:
                first[f] = rec[f]
        first['ageGroups'] = [c for c in AGE_CODES if c in first['ageGroups'] + rec['ageGroups']]
        warn = '' if first['language'] == rec['language'] else '  [LANGUAGE DIFFERS: %s vs %s]' % (first['language'], rec['language'])
        LOG['merges'].append('owned %s merged into %s: %r by %r -> copies=%d%s' % (
            rec['id'], first['id'], first['title'], first['author'], first['copyCount'], warn))
    return out


def read_wishlist():
    wb = openpyxl.load_workbook(WISH_XLSX, read_only=True, data_only=True)
    ws = wb['catalogue-english']
    groups, order, rows_read = {}, [], 0
    for row_no, r in read_rows(ws, width=6):
        sr_raw, title_raw, author_raw, fmt_raw, lang_raw = r[0], r[1], r[2], r[4], r[5]
        title = clean_display(title_raw)
        if not title or not cell_text(sr_raw).replace('.', '', 1).isdigit():
            SKIPPED['catalogue-english'] += 1
            LOG['skipped'].append('catalogue-english!%d: no title or unusable Sr No %r' % (row_no, sr_raw))
            continue
        sr = int(float(sr_raw))
        rows_read += 1
        author = clean_display(author_raw, author=True)
        fmt = cell_text(fmt_raw).strip().lower()
        if fmt and fmt not in BOOK_FORMATS:
            LOG['skipped'].append('catalogue-english!%d: unknown book_format %r ignored' % (row_no, fmt))
            fmt = ''
        lang = norm_language(lang_raw, 'English')
        key = (normalize_text(title) or title.lower(), normalize_text(author))
        g = groups.get(key)
        if g is None:
            rec = blank_record('wishlist:%d' % sr, 'wishlist', 'Books to buy', title)
            rec.update(author=author, language=lang, bookFormat=fmt, copyCount=0, srNos=[sr])
            groups[key] = rec
            order.append(rec)
        else:
            g['srNos'].append(sr)
            g['dupCount'] += 1
            if not g['bookFormat'] and fmt:
                g['bookFormat'] = fmt
            elif fmt and g['bookFormat'] != fmt:
                LOG['notes'].append('wishlist format conflict for %r: %s vs %s (kept first)' % (title, g['bookFormat'], fmt))
    wb.close()
    return merge_author_variants(order), rows_read


def merge_author_variants(order):
    """Second pass: same normalised title and an author written another way ('Ruth Krauss' / 'Krauss, Ruth',
    'Elwyn Brooks White' / 'E. B. White') is one book. A record with no author joins only when the title has
    exactly one authored record. Mirrors mergeAuthorVariants in src/lib/csvImport.ts."""
    groups, out = collections.OrderedDict(), []
    for rec in order:
        groups.setdefault(normalize_text(rec['title']) or rec['title'].lower(), []).append(rec)

    def absorb(first, other):
        first['srNos'] = sorted(first['srNos'] + other['srNos'])
        first['dupCount'] += other['dupCount']
        for f in ('bookFormat', 'author'):
            if not first[f] and other[f]:
                first[f] = other[f]
        LOG['variants'].append('wishlist %s merged into %s: %r by %r / %r' % (other['id'], first['id'], first['title'][:50], first['author'][:30], other['author'][:30]))

    for recs in groups.values():
        kept = []
        for rec in recs:
            toks = author_tokens(rec['author'])
            home = None
            if toks:
                home = next((k for k in kept if k[1] and (toks <= k[1] or k[1] <= toks)), None)
            if home is None:
                kept.append([rec, toks])
            else:
                absorb(home[0], rec)
                home[1] = home[1] | toks
        authored = [k for k in kept if k[1]]
        final = []
        for rec, toks in kept:
            if not toks and len(authored) == 1:
                absorb(authored[0][0], rec)
            else:
                final.append(rec)
        out.extend(final)
    out.sort(key=lambda r: r['srNos'][0])
    return out


# ---------------------------------------------------------------- fixture --

FIXTURE_INPUTS = [  # typos, Telugu transliteration, apostrophes, ampersands, accents, digits, non-Latin scripts, odd whitespace
    'The Circus Ship', 'The Cricus Ship', "Nasreen's Secret School", 'Nasreen’s Secret School', "NASREEN'S PATTHASHALA", 'patthashala',
    'pathasala', 'Pathashala', 'Bhale Bathu', 'bhale batu', 'Nene buddigane unta', 'Dhairyam ante', 'Kshemamga intiki', 'Peddayyaka',
    'Thingaribucchi', 'Shiva tandavam', 'Pothan Bhagavatam', 'Pothana bhagavatham', 'Andhra mahabhartham', 'Mahabharatham', 'Mahabharata',
    'Rahasya Bharatham lo naa adhyatmika anveshana', 'Tom & Jerry', 'Tom and Jerry', 'Black Beauty', 'Beauty & the Beast', 'AT&T', 'R&D',
    'Sonam’s scary night', "Children's Book Trust", 'Childrens Book Trust', 'Café Crème Brûlée', 'Niño Wrestles the World', 'Hervé Tullet',
    'Erich Kästner', 'Mahāśvetā Debī', 'Mallī ā rahī hai!', 'Aḍavilō cāralu', 'Raṅgannā', 'Disney clássicos ilustrados: cinderela',
    'Grimms’ Fairy Tales', 'ﬁne ﬂour', 'ＡＢＣ １２３', 'Ⅻ o’clock', 'Carmen and the House That Gaudí Built', 'ఇక్రు శాలెయ మొదలి దినం',
    'ಇಕ್ರು ಶಾಲೆಯ ಮೊದಲ ದಿನ', 'বারীন রায়ের বাঁশি', 'पीटर खरगोश की कहानी', 'The Tale of Peter Rabbit / पीटर खरगोश की कहानी', '페이퍼북+Tape',
    'ユネスコ・アジア文化センター', '10', '440GV10E', 'Book 2', '100 Books', '1000 and 1 nights', "3 GRANDPA'A STORIES",
    'Babies in My Heart Dil Main Baccha Hai ji', 'Babies in my heart / manasu doche pillalu', 'Our World - Hamari Duniya',
    '  Hello,   World!!  ', 'line one\nline two\ttabbed', '', '   ', '---', "o'clock", 'x-ray', 'zebra xylophone', 'queen quiz', 'wheel wonder',
    'school chart', 'chandrasekharendra saraswathi', 'bhoomi koottami', 'keerthi sooryudu', 'goooood noooon', 'aaaa bb ccc', 'Schaaf',
    'Phantom Khan Ghost Jhoola', 'Bhim Dhaba Gharana', 'Wow! What a Quick Fox', 'raaja raani', 'Vishwaambhara', 'Miülük', 'İstanbul',
    'STRAßE', 'ex-libris ²', 'Muñoz & Sons (Pvt.) Ltd.',
]


# ---------------------------------------------------------------- main --

def main():
    owned_rows, pub_display = read_owned()
    owned = merge_owned(owned_rows)
    wish, wish_rows = read_wishlist()
    n_any, n_exact, n_close, review, dropped = compute_matches(wish, owned)

    tab_order = {t: i for i, (t, _) in enumerate(OWNED_TABS)}
    owned.sort(key=lambda r: (tab_order[r['origin']], int(r['id'].rsplit(':', 1)[1])))
    wish.sort(key=lambda r: r['srNos'][0])
    records = owned + wish
    assert len({r['id'] for r in records}) == len(records), 'duplicate ids'

    stamp = max(os.path.getmtime(OWNED_XLSX), os.path.getmtime(WISH_XLSX))  # deterministic for the same inputs
    sources = {'owned': len(owned), 'wishlist': len(wish), 'wishlistRows': wish_rows, 'Books to buy': len(wish)}
    sources.update({tab: sum(1 for r in owned if r['origin'] == tab) for tab, _ in OWNED_TABS})
    seed = {'generatedAt': datetime.datetime.fromtimestamp(stamp, datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
            'sources': sources, 'records': records}
    os.makedirs(os.path.dirname(OUT_JSON), exist_ok=True)
    with open(OUT_JSON, 'w', encoding='utf-8') as fh:
        json.dump(seed, fh, ensure_ascii=False, separators=(',', ':'))
    cases = [[x, normalize_text(x), phonetic_key(x)] for x in FIXTURE_INPUTS]
    os.makedirs(os.path.dirname(OUT_FIXTURE), exist_ok=True)
    with open(OUT_FIXTURE, 'w', encoding='utf-8') as fh:
        fh.write('[\n' + ',\n'.join(json.dumps(c, ensure_ascii=False) for c in cases) + '\n]\n')

    def show(title, lines, limit=None):
        print('%s: %d' % (title, len(lines)))
        for line in lines[:limit]:
            print('    ' + line)

    print('== build report ==')
    print('owned rows kept: %d -> %d records after merging identical title+author rows' % (len(owned_rows), len(owned)))
    for tab, _ in OWNED_TABS:
        print('  %-8s %4d records (rows without a title skipped: %d)' % (tab, sources[tab], SKIPPED[tab]))
    show('legend cells ignored (never parsed as notes)', LOG['legend'])
    show('owned merges', LOG['merges'])
    show('rows needing a look', LOG['skipped'])
    show('age-code issues', LOG['ages'])
    show('wishlist rows merged into an earlier row with a different book_format (kept first)', LOG['notes'], 5)
    show('wishlist records merged: same title, author written another way', LOG['variants'])
    print('publishers: %d distinct display names' % len(set(pub_display.values())))
    print('wishlist rows: %d -> %d records (%d rows merged away; %d records have dupCount>1)' % (
        wish_rows, len(wish), wish_rows - len(wish), sum(1 for r in wish if r['dupCount'] > 1)))
    print('formats:', dict(collections.Counter(r['bookFormat'] or '(blank)' for r in wish)))
    print('languages:', dict(collections.Counter(r['language'] for r in wish)))
    print('cross-list: %d wishlist records have >=1 match (%d with an exact match); %d close matches kept' % (n_any, n_exact, n_close))
    show('close matches kept, best first', review)
    show('title-similar pairs vetoed by the author / volume guard', dropped)
    print('wrote %s (%.0f KB, %d records), %s (%d cases)' % (
        os.path.relpath(OUT_JSON, ROOT), os.path.getsize(OUT_JSON) / 1024, len(records), os.path.relpath(OUT_FIXTURE, ROOT), len(cases)))


if __name__ == '__main__':
    main()
