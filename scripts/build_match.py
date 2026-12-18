"""Cross-list matching for scripts/build_data.py: which owned books does a wishlist record resemble?
Pure functions over records (title / author), no spreadsheet access."""
import collections, difflib, re  # noqa: E401
from build_text import normalize_text, phonetic_key

# ---------------------------------------------------------------- cross-list matching --

AUTHOR_STOP = frozenset('and by translated translator illustrated illustrator illustrations written edited '
                        'retold adapted dr mr mrs ms prof the of with tr ill ed at from pictures text'.split())
PART_SPLIT_RE = re.compile(r'\s*/\s*|\s+[-–—]\s+')


def strip_article(nt):
    for art in ('the ', 'a '):
        if nt.startswith(art) and len(nt) > len(art):
            return nt[len(art):]
    return nt


def author_tokens(a):
    return {t for t in phonetic_key(a).split() if len(t) > 1 and t not in AUTHOR_STOP}


def trigrams(s):
    p = ' ' + s + ' '
    return {p[i:i + 3] for i in range(len(p) - 2)}


def ratio(a, b):
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    return sm.ratio() if (sm.real_quick_ratio() >= 0.88 and sm.quick_ratio() >= 0.88) else 0.0


def prep(rec):
    """Pre-computed match keys: normalised / article-stripped / phonetic title, token list, trigrams, split parts."""
    nt, pt = normalize_text(rec['title']), phonetic_key(rec['title'])
    parts = [p for p in PART_SPLIT_RE.split(rec['title']) if p.strip()]
    return {'rec': rec, 'nt': nt, 'st': strip_article(nt), 'pt': pt, 'toks': pt.split(), 'tg': trigrams(pt),
            'parts': [(strip_article(normalize_text(p)), phonetic_key(p)) for p in parts] if len(parts) > 1 else [],
            'auth': author_tokens(rec['author'])}


def contains_seq(big, small):
    n = len(small)
    return n > 0 and any(big[i:i + n] == small for i in range(len(big) - n + 1))


def edit_le1(a, b):
    """True when a and b differ by at most one insertion, deletion, substitution or adjacent swap."""
    if a == b:
        return True
    if abs(len(a) - len(b)) > 1:
        return False
    if len(a) == len(b):
        d = [i for i in range(len(a)) if a[i] != b[i]]
        return len(d) == 1 or (len(d) == 2 and d[1] == d[0] + 1 and a[d[0]] == b[d[1]] and a[d[1]] == b[d[0]])
    s, l = (a, b) if len(a) < len(b) else (b, a)
    i = next((k for k in range(len(s)) if s[k] != l[k]), len(s))
    return s[i:] == l[i + 1:]


def authors_conflict(a, b):
    """Both sides name authors and share no author word (a single typo / swap still counts as shared)."""
    alike = lambda x, y: x == y or (min(len(x), len(y)) >= 4 and edit_le1(x, y))
    return bool(a and b) and not any(alike(x, y) for x in a for y in b)


VOLUME_RE = re.compile(r'\b(book|vol|volume|part|level|stage|grade|class|standard|std)\s*[-.]?\s*(\d+|ii|iii|iv|vi|vii|viii|ix|xi|xii|[a-f]\d)\b', re.I)


def volume_marks(title):
    """('book', 'iv'), ('level', 'a1'), ...: a different volume or reading level is a different book."""
    return {(m.group(1).lower(), m.group(2).lower()) for m in VOLUME_RE.finditer(title)}


def close_score(w, o, df):
    """Best 'close' similarity of wishlist prep w vs owned prep o -> (score, signal); (0, 'author-guard') if vetoed."""
    cands = []
    wt, ot = set(w['toks']), set(o['toks'])
    jac = len(wt & ot) / len(wt | ot) if (wt | ot) else 0.0
    if jac >= 0.75:
        cands.append((jac, 'jaccard'))
    r = ratio(w['pt'], o['pt'])
    if r >= 0.88:
        cands.append((r, 'ratio'))
    for big, small in ((w, o), (o, w)):
        # a whole title / title part of `small` (>=2 tokens, >=9 chars) sits inside `big` as a contiguous token run
        for ppt, min_toks in [(small['pt'], 2)] + [(p, 3) for _, p in small['parts']]:  # parts need 3 tokens ('for children' is not a title)
            ptoks = ppt.split()
            if len(ptoks) >= min_toks and len(ppt) >= 9 and len(big['toks']) > len(ptoks) and contains_seq(big['toks'], ptoks):
                cands.append((0.9, 'contained'))
        # a part of `big` ('A / B' or 'A - B') equals, or is alike to, the whole other title
        for pst, ppt in big['parts']:
            if pst == small['st']:
                cands.append((0.95, 'split-part'))
            elif len(ppt) >= 9 and ratio(ppt, small['pt']) >= 0.88:
                cands.append((min(ratio(ppt, small['pt']), 0.94), 'split-fuzzy'))
    if w['auth'] & o['auth'] and w['toks'] and o['toks']:  # same author + same distinctive first word ('Nasreen' ~ 'Nasreen's')
        a, b = w['toks'][0], o['toks'][0]
        related = a == b or ((a.startswith(b) or b.startswith(a)) and abs(len(a) - len(b)) <= 2)
        if min(len(a), len(b)) >= 5 and related and df[a] <= 5 and df[b] <= 5:
            cands.append((0.85, 'author+word'))
    if not cands:
        return 0.0, ''
    best, why = max(cands)
    if volume_marks(w['rec']['title']) != volume_marks(o['rec']['title']):
        return 0.0, 'volume-guard'
    if best < 0.95 and authors_conflict(w['auth'], o['auth']):
        return 0.0, 'author-guard'
    return min(best, 0.99), why


def compute_matches(wish, owned):
    """Fill wishlist[].ownedMatches (max 3, best first). Returns (n_any, n_exact, n_close, review lines, dropped lines)."""
    owned_p, wish_p = [prep(r) for r in owned], [prep(r) for r in wish]
    df = collections.Counter(t for p in owned_p + wish_p for t in set(p['toks']))
    exact_idx, stripped_idx, tri_idx, tok_idx, first_idx = (collections.defaultdict(list) for _ in range(5))
    for i, o in enumerate(owned_p):  # cheap blocking indexes: titles, trigrams, rare tokens, first-word stems
        exact_idx[o['nt']].append(i)
        stripped_idx[o['st']].append(i)
        for t in o['tg']:
            tri_idx[t].append(i)
        for t in set(o['toks']):
            tok_idx[t].append(i)
        if o['toks']:
            first_idx[o['toks'][0][:5]].append(i)
    n_exact = n_close = n_any = 0
    review, dropped = [], []
    for w in wish_p:
        w_rec = w['rec']
        found = {}  # owned index -> (kind, score, signal)
        for i in set(exact_idx.get(w['nt'], ())) | set(stripped_idx.get(w['st'], ())):
            if authors_conflict(w['auth'], owned_p[i]['auth']):  # same title, different named authors: a look-alike, not the same book
                found[i] = ('close', 0.9, 'title, other author')
            else:
                found[i] = ('exact', 1.0 if owned_p[i]['nt'] == w['nt'] else 0.98, 'title')
        shared = collections.Counter()
        for t in w['tg']:
            for i in tri_idx.get(t, ()):
                shared[i] += 1
        cand = {i for i, c in shared.items() if c >= 0.4 * min(len(w['tg']), len(owned_p[i]['tg']))}
        for t in set(w['toks']):
            if len(t) >= 4 and len(tok_idx.get(t, ())) <= 8:
                cand.update(tok_idx[t])
        if w['toks']:
            cand.update(first_idx.get(w['toks'][0][:5], ()))
        for i in sorted(cand - set(found)):
            sc, why = close_score(w, owned_p[i], df)
            if sc > 0:
                found[i] = ('close', round(sc, 3), why)
            elif why:
                o = owned_p[i]['rec']
                dropped.append('W %s %r by %r | O %s %r by %r' % (w_rec['id'], w_rec['title'][:60], w_rec['author'][:30], o['id'], o['title'][:40], o['author'][:30]))
        ranked = sorted(found.items(), key=lambda kv: (kv[1][0] != 'exact', -kv[1][1], kv[0]))[:3]
        w_rec['ownedMatches'] = [{'id': owned_p[i]['rec']['id'], 'kind': k, 'score': s} for i, (k, s, _) in ranked]
        n_any += bool(ranked)
        n_exact += any(k == 'exact' for _, (k, _, _) in ranked)
        for i, (k, s, why) in ranked:
            if k == 'close':
                n_close += 1
                o = owned_p[i]['rec']
                review.append('%.3f %-11s | W %s: %r by %r | O %s: %r by %r' % (
                    s, why, w_rec['id'], w_rec['title'][:70], w_rec['author'][:30], o['id'], o['title'][:50], o['author'][:30]))
    return n_any, n_exact, n_close, sorted(review, reverse=True), dropped
