"""Text rules shared by the build scripts (and mirrored in src/lib/normalize.ts): normalisation, phonetic key,
display clean-up, language / publisher / author placeholder rules."""
import re, unicodedata  # noqa: E401

# mirrors LANGUAGE_ALIASES in src/lib/normalize.ts ('picture book' = the register's wordless picture books: no language)
LANG_MAP = {'telugu': 'Telugu', 'english': 'English', 'american english': 'English', 'british english': 'English',
            'indian english': 'English', 'bilingual': 'Bilingual', 'biling': 'Bilingual', 'multi': 'Multi',
            'multilingual': 'Multi', 'multiple': 'Multi', 'other': 'Other', 'picture book': 'Other'}
# one spelling for a publisher that appears under two names across the tabs (mirrors PUBLISHER_CANON in normalize.ts)
PUBLISHER_CANON = {'tulika': 'Tulika publishers', 'national book trust': 'National Book Trust, India'}
# placeholders typed instead of an author (mirrors JUNK_AUTHORS in normalize.ts); matched on normalize_text()
JUNK_AUTHORS = frozenset(['unknown', 'unknown author', 'na', 'n a', 'nill', 'nil', 'anonymous', 'different authors',
                          '10 and above', 'not given', 'no', 'none'])

# ---------------------------------------------------------------- text normalisation (SPEC) --

def normalize_text(s):
    """NFKD, drop combining marks, lowercase, '&'->' and ', drop apostrophes, non letter/digit -> space."""
    s = unicodedata.normalize('NFKD', s)
    s = ''.join(c for c in s if not unicodedata.category(c).startswith('M')).lower()
    s = s.replace('&', ' and ').replace("'", '').replace('’', '').replace('‘', '')
    s = ''.join(c if unicodedata.category(c)[0] in 'LN' else ' ' for c in s)
    return ' '.join(s.split())


_PHONETIC_STEPS = [('sh', 's'), ('ch', 'c'), ('th', 't'), ('dh', 'd'), ('bh', 'b'), ('kh', 'k'),
                   ('gh', 'g'), ('jh', 'j'), ('ph', 'f'), ('w', 'v'), ('q', 'k'), ('x', 'ks'),
                   ('z', 's'), ('c', 'k'), ('aa', 'a'), ('ee', 'i'), ('ii', 'i'), ('oo', 'u'),
                   ('uu', 'u')]
_RUN_RE = re.compile(r'([^\W\d_])\1+')  # a run of one repeated LETTER (digits are never collapsed)


def phonetic_key(s):
    """normalize_text, ordered replacements (digraphs, w/q/x/z/c, long vowels), then collapse letter runs."""
    t = normalize_text(s)
    for a, b in _PHONETIC_STEPS:
        t = t.replace(a, b)
    return _RUN_RE.sub(r'\1', t)


# ---------------------------------------------------------------- display clean-up --

SMALL_WORDS = frozenset('a an the and but or nor for of in on at to by as vs'.split())
UPPER_KEEP = frozenset('TV DIY DNA USA UK UN UAE ABC ADP NBT CD DVD HB II III IV VI VII VIII IX XI XII'.split())


def _wordch(c):
    return unicodedata.category(c)[0] in 'LNM'


_WORD_RE = re.compile(r"[^\W_]+(?:['’][^\W_]+)*")


def _shouting(word):
    """An all-caps word of 3+ letters that is not an acronym we keep and has no digit."""
    letters = [c for c in word if c.isalpha()]
    return len(letters) >= 3 and word.isupper() and word not in UPPER_KEEP and not any(c.isdigit() for c in word)


def recase_shouting_words(s):
    """Mixed-case string with two or more SHOUTED words ('NASREEN'S SECRET SCHOOL Nasreenka ...'): title-case just those words."""
    words = [m for m in _WORD_RE.finditer(s) if _shouting(m.group())]
    if len(words) < 2:
        return s
    out, last = [], 0
    for m in words:
        out.append(s[last:m.start()])
        out.append(m.group()[0] + m.group()[1:].lower())
        last = m.end()
    out.append(s[last:])
    return ''.join(out)


def smart_title_case(s):
    """Title-case an all-lowercase or mostly (>70%) uppercase string; in a mixed-case string only 2+ SHOUTED words are re-cased."""
    cased = [c for c in s if c.isupper() or c.islower()]
    n, up = len(cased), sum(1 for c in cased if c.isupper())
    if n == 0:
        return s
    if up != 0 and up / n <= 0.7:
        return recase_shouting_words(s)
    upper_mode = up > 0
    out, i, at_start, L = [], 0, True, len(s)
    while i < L:
        c = s[i]
        if not _wordch(c):
            out.append(c)
            if c in ':;/?!([' or (c in '-–—' and 0 < i < L - 1 and s[i - 1] == ' ' and s[i + 1] == ' '):
                at_start = True
            i += 1
            continue
        j = i + 1
        while j < L and (_wordch(s[j]) or (s[j] in "'’" and j + 1 < L and s[j + 1].isalpha())):
            j += 1
        word, low = s[i:j], s[i:j].lower()
        has_digit = any(ch.isdigit() for ch in word)
        if upper_mode and (word in UPPER_KEEP or (has_digit and any(ch.isalpha() for ch in word))):
            out.append(word)
        elif j - i == 1 and word.isalpha() and j < L and s[j] == '.':  # initial such as "V." / "a.p.j."
            out.append(word.upper())
        elif not at_start and low in SMALL_WORDS:
            out.append(low)
        elif word[0].isalpha():
            out.append(word[0].title() + low[1:])
        else:
            out.append(low)
        at_start = False
        i = j
    return ''.join(out)


def clean_display(value, author=False):
    s = cell_text(value)
    if author:
        s = re.sub(r'\s*[\r\n]+\s*', '; ', s.strip())
    s = ' '.join(s.split())
    if author:
        s = s.strip('; ')
        if normalize_text(s) in JUNK_AUTHORS:
            return ''
    return smart_title_case(s)


def cell_text(v):
    if v is None:
        return ''
    if isinstance(v, float) and v == int(v):
        return str(int(v))
    return str(v)


def norm_language(raw, fallback):
    """Mirrors normalizeLanguage: '1. Telugu' -> Telugu, '3. Biling - T/E' / 'bil-tel/eng' -> Bilingual."""
    s = re.sub(r'^\s*\d+\s*[.)]\s*', '', cell_text(raw))
    s = ' '.join(s.split()).lower()
    if not s:
        return fallback
    if s in LANG_MAP:
        return LANG_MAP[s]
    if s.startswith('bil'):
        return 'Bilingual'
    if s.startswith('multi'):
        return 'Multi'
    return re.sub(r'(^|[\s-])([^\W\d_])', lambda m: m.group(1) + m.group(2).upper(), s)
