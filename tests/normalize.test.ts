import { describe, expect, it } from 'vitest';
import cases from './fixtures/phonetic_cases.json';
import {
  cleanAuthor,
  cleanDisplay,
  normalizeLanguage,
  normalizeText,
  parseAgeCodes,
  phoneticKey,
  smartTitleCase,
  tokenize,
  unknownAgeTokens,
} from '../src/lib/normalize';

describe('normalizeText', () => {
  it('lowercases, drops accents, turns & into and, removes apostrophes', () => {
    expect(normalizeText("Nasreen's Secret School")).toBe('nasreens secret school');
    expect(normalizeText('Nasreen’s Secret School')).toBe('nasreens secret school');
    expect(normalizeText('‘quoted’')).toBe('quoted');
    expect(normalizeText('Tom & Jerry')).toBe('tom and jerry');
    expect(normalizeText('AT&T')).toBe('at and t');
    expect(normalizeText('Café Crème Brûlée')).toBe('cafe creme brulee');
  });

  it('turns every other symbol into a space and collapses whitespace', () => {
    expect(normalizeText('  Hello,   World!!  ')).toBe('hello world');
    expect(normalizeText('line one\nline two\ttabbed')).toBe('line one line two tabbed');
    expect(normalizeText('Habber- Jabber- Law : A Nonsense Adventure')).toBe('habber jabber law a nonsense adventure');
    expect(normalizeText('---')).toBe('');
    expect(normalizeText('   ')).toBe('');
    expect(normalizeText('')).toBe('');
  });

  it('keeps digits and compatibility-folds width / ligature forms', () => {
    expect(normalizeText('Book 2')).toBe('book 2');
    expect(normalizeText('ＡＢＣ １２３')).toBe('abc 123');
    expect(normalizeText('ﬁne ﬂour')).toBe('fine flour');
  });
});

describe('phoneticKey', () => {
  it('folds the transliteration variants that matter for Telugu in Latin letters', () => {
    const same = [
      ['patthashala', 'pathasala'],
      ['Pathashala', 'patasala'],
      ['Bhale Bathu', 'bale batu'],
      ['Thingaribucchi', 'tingaribuchi'],
      ['Peddayyaka', 'peddayaka'],
      ['Dhairyam ante', 'dairyam anthe'],
      ['Naa puttinaroju eppudu', 'na putinaroju epudu'],
      ['Veyyi padagalu', 'weyyi padagalu'],
      ['keerthi', 'kirti'],
      ['The Cricus Ship', 'the kricus sip'],
    ];
    for (const [a, b] of same) expect(phoneticKey(a), `${a} / ${b}`).toBe(phoneticKey(b));
  });

  it('applies the documented replacement order', () => {
    expect(phoneticKey('shchwx')).toBe('skvks');
    expect(phoneticKey('quiz')).toBe('kuis');
    expect(phoneticKey('ph')).toBe('f');
    expect(phoneticKey('hello')).toBe('helo');
    expect(phoneticKey('goood')).toBe('guod');
    expect(phoneticKey('aaaa')).toBe('a');
  });

  it('keeps word boundaries and digits', () => {
    expect(phoneticKey('Book 2')).toBe('buk 2');
    expect(phoneticKey('100 Books')).toBe('100 buks');
    expect(phoneticKey('')).toBe('');
  });

  it('agrees with the Python build script on every shared fixture case', () => {
    const list = cases as string[][];
    expect(list.length).toBeGreaterThan(50);
    for (const [input, norm, phon] of list) {
      expect(normalizeText(input), `normalizeText(${JSON.stringify(input)})`).toBe(norm);
      expect(phoneticKey(input), `phoneticKey(${JSON.stringify(input)})`).toBe(phon);
    }
  });
});

describe('tokenize', () => {
  it('splits on the normalized form', () => {
    expect(tokenize("Nasreen's Secret-School!")).toEqual(['nasreens', 'secret', 'school']);
    expect(tokenize('   ')).toEqual([]);
  });
});

describe('smartTitleCase', () => {
  it('recases all-lowercase strings and keeps small words down', () => {
    expect(smartTitleCase('nene buddigane unta')).toBe('Nene Buddigane Unta');
    expect(smartTitleCase('tales of tenali rama')).toBe('Tales of Tenali Rama');
    expect(smartTitleCase('the seed')).toBe('The Seed');
    expect(smartTitleCase('great rulers of india - panchantantra series')).toBe('Great Rulers of India - Panchantantra Series');
    expect(smartTitleCase('tales: a story')).toBe('Tales: A Story');
  });

  it('recases mostly-uppercase strings but leaves mixed case alone', () => {
    expect(smartTitleCase("NASREEN'S SECRET SCHOOL")).toBe("Nasreen's Secret School");
    expect(smartTitleCase('THE CIRCUS SHIP')).toBe('The Circus Ship');
    expect(smartTitleCase('The Cricus Ship')).toBe('The Cricus Ship');
    expect(smartTitleCase('iPad Tales')).toBe('iPad Tales');
    expect(smartTitleCase('David copperfild')).toBe('David copperfild');
    expect(smartTitleCase('Habber- Jabber- Law : A Nonsense Adventure')).toBe('Habber- Jabber- Law : A Nonsense Adventure');
  });

  it('re-cases two or more SHOUTED words inside a mixed-case string, nothing else', () => {
    expect(smartTitleCase("NASREEN'S SECRET SCHOOL Nasreenka Gopniya School")).toBe("Nasreen's Secret School Nasreenka Gopniya School");
    expect(smartTitleCase('ORIGAMI japnese paper folding ACTIVITY INSTRUCTION BOOK')).toBe('Origami japnese paper folding Activity Instruction Book');
    expect(smartTitleCase('NASA Book')).toBe('NASA Book'); // one shouted word is an acronym
    expect(smartTitleCase('The TV Show')).toBe('The TV Show');
    expect(smartTitleCase('USA TODAY Book Club')).toBe('USA TODAY Book Club'); // USA is kept, TODAY alone is one
    expect(smartTitleCase('R2D2 and C3PO tales ADVENTURES SERIES guide for kids')).toBe('R2D2 and C3PO tales Adventures Series guide for kids');
  });

  it('keeps initials and known acronyms', () => {
    expect(smartTitleCase('v. sutayev')).toBe('V. Sutayev');
    expect(smartTitleCase('THE DNA STORY')).toBe('The DNA Story');
  });

  it('returns strings without letters unchanged', () => {
    expect(smartTitleCase('1234')).toBe('1234');
    expect(smartTitleCase('')).toBe('');
  });
});

describe('cleanAuthor / cleanDisplay', () => {
  it('turns newlines into "; " and collapses spaces', () => {
    expect(cleanAuthor('leo tolstoy\ntranslated by k suresh')).toBe('leo tolstoy; translated by k suresh');
    expect(cleanAuthor('  a  b \r\n c  ')).toBe('a b; c');
    expect(cleanAuthor('x\n\n\ny')).toBe('x; y');
    expect(cleanAuthor('; x ;')).toBe('x');
    expect(cleanAuthor('')).toBe('');
  });

  it('cleanDisplay combines whitespace cleanup with smart casing', () => {
    expect(cleanDisplay('  nene   buddigane unta ')).toBe('Nene Buddigane Unta');
    expect(cleanDisplay('leo tolstoy\ntranslated by k suresh', { author: true })).toBe('Leo Tolstoy; Translated by K Suresh');
  });

  it('turns placeholder authors into no author at all', () => {
    for (const junk of ['Unknown', 'unknown author', 'NA', 'N/A', 'Nill', '10 & Above', 'Anonymous', 'Different Authors', 'not given', ' no ']) {
      expect(cleanDisplay(junk, { author: true }), junk).toBe('');
    }
    expect(cleanDisplay('Nancy Drew', { author: true })).toBe('Nancy Drew');
    expect(cleanDisplay('Unknown', {})).toBe('Unknown'); // a title called Unknown stays
  });
});

describe('parseAgeCodes', () => {
  it('reads single codes in any case', () => {
    expect(parseAgeCodes('K')).toEqual(['K']);
    expect(parseAgeCodes('k')).toEqual(['K']);
    expect(parseAgeCodes(' b ')).toEqual(['B']);
  });

  it('reads combinations, always in B K M T A C order', () => {
    expect(parseAgeCodes('K,M')).toEqual(['K', 'M']);
    expect(parseAgeCodes('T/M')).toEqual(['M', 'T']);
    expect(parseAgeCodes('B,K')).toEqual(['B', 'K']);
    expect(parseAgeCodes('M/T')).toEqual(['M', 'T']);
    expect(parseAgeCodes('K, M & T')).toEqual(['K', 'M', 'T']);
    expect(parseAgeCodes('K,K')).toEqual(['K']);
  });

  it('understands words and the legend wording', () => {
    expect(parseAgeCodes('Adult')).toEqual(['A']);
    expect(parseAgeCodes('Adults')).toEqual(['A']);
    expect(parseAgeCodes('Comic')).toEqual(['C']);
    expect(parseAgeCodes('B (babies)')).toEqual(['B']);
  });

  it('ignores what it cannot read and reports it', () => {
    expect(parseAgeCodes('10+')).toEqual([]);
    expect(unknownAgeTokens('10+')).toEqual(['10']);
    expect(unknownAgeTokens('K,M')).toEqual([]);
    expect(parseAgeCodes('')).toEqual([]);
    expect(parseAgeCodes('constructor')).toEqual([]);
  });
});

describe('normalizeLanguage (register sheet values)', () => {
  it('reads the numbered and abbreviated language cells', () => {
    expect(normalizeLanguage('1. Telugu')).toBe('Telugu');
    expect(normalizeLanguage('3. Biling - T/E')).toBe('Bilingual');
    expect(normalizeLanguage('bil-tel/eng')).toBe('Bilingual');
    expect(normalizeLanguage('6. Picture Book ')).toBe('Other');
  });
});

describe('normalizeLanguage', () => {
  it('maps the spellings found in the sheets', () => {
    expect(normalizeLanguage('Telugu')).toBe('Telugu');
    expect(normalizeLanguage('telugu ')).toBe('Telugu');
    expect(normalizeLanguage('English ')).toBe('English');
    expect(normalizeLanguage('American English')).toBe('English');
    expect(normalizeLanguage('Bilingual')).toBe('Bilingual');
    expect(normalizeLanguage('3. Biling - T/E')).toBe('Bilingual');
    expect(normalizeLanguage('Multi')).toBe('Multi');
    expect(normalizeLanguage('1. Telugu')).toBe('Telugu');
  });

  it('keeps unknown languages readable and blanks blank', () => {
    expect(normalizeLanguage('hindi')).toBe('Hindi');
    expect(normalizeLanguage('')).toBe('');
    expect(normalizeLanguage('   ')).toBe('');
    expect(normalizeLanguage('constructor')).toBe('Constructor');
  });
});
