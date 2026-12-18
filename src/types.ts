// Shared contract for every module. Do not change shapes without updating all consumers.

export type Source = 'owned' | 'wishlist' | 'fair_addition';

/** Age codes used in the Books of Miyavakee sheets. C = comics. */
export type AgeCode = 'B' | 'K' | 'M' | 'T' | 'A' | 'C';

export type BookFormat =
  | 'picture_book'
  | 'chapter_book'
  | 'activity_book'
  | 'wordless_book'
  | 'board_book'
  | 'poetry'
  | 'graphic_novel'
  | 'tactile_book'
  | 'comics';

/** Normalized language. 'Multi' = more than two languages. */
export type Language = 'English' | 'Telugu' | 'Bilingual' | 'Multi' | 'Other';

export interface OwnedMatch {
  /** id of the owned CatalogRecord this record resembles */
  id: string;
  /** exact = normalized titles equal; close = fuzzy / contained / transliteration variant */
  kind: 'exact' | 'close';
  /** 0..1, higher = more similar */
  score: number;
}

export interface CatalogRecord {
  /** 'owned:<tab>:<row>' | 'wishlist:<srNo>' | 'owned:user:<uuid>' | 'fair:<uuid>' */
  id: string;
  source: Source;
  title: string;
  author: string;
  illustrator: string;
  publisher: string;
  language: Language | string;
  /** wishlist only; '' when unknown */
  bookFormat: BookFormat | '';
  /** free-text genre / book type (the 'new' tab's Book Type). '' when none */
  genre: string;
  ageGroups: AgeCode[];
  /** owned: number of copies (default 1). wishlist: 0 */
  copyCount: number;
  /** spreadsheet note such as 'hard bound', 'magazine' */
  note: string;
  /** where the row came from: 'Telugu' | 'English' | 'new' | 'Books to buy' | 'user' | 'fair' */
  origin: string;
  /** wishlist rows merged into this record (>= 1) */
  dupCount: number;
  /** wishlist Sr No values merged into this record */
  srNos: number[];
  /** build-time cross-list overlap for wishlist records, best first, max 3 */
  ownedMatches: OwnedMatch[];
}

/** One thing bought during a fair. recordId null = unlisted purchase. */
export interface FairPurchase {
  id: string;
  recordId: string | null;
  title: string;
  author: string;
  publisher: string;
  language: string;
  stall: string;
  price: string;
  /** epoch ms */
  boughtAt: number;
  unlisted: boolean;
}

export interface UnlistedDraft {
  title: string;
  author?: string;
  publisher?: string;
  language?: string;
  stall?: string;
  price?: string;
}

export interface LibraryDraft {
  title: string;
  author?: string;
  illustrator?: string;
  publisher?: string;
  language?: string;
  ageGroups?: AgeCode[];
  copyCount?: number;
  note?: string;
}

// ---------- search ----------

export type MatchedField = 'title' | 'author' | 'publisher' | 'language' | 'multi';

export interface SearchHit {
  record: CatalogRecord;
  /** 0..1, higher = better */
  score: number;
  matchedField: MatchedField;
}

export interface BoughtHit {
  purchase: FairPurchase;
  /** present when the purchase links to a catalog record */
  record: CatalogRecord | null;
  score: number;
}

export interface CheckResult {
  query: string;
  /** owned library hits, best first */
  owned: SearchHit[];
  /** fair purchases matching the query (wishlist items marked bought + unlisted) */
  bought: BoughtHit[];
  /** wishlist hits NOT yet bought */
  wishlist: SearchHit[];
}

export interface SearchIndex {
  records: CatalogRecord[];
  byId: Map<string, CatalogRecord>;
}

// ---------- import / export ----------

export type ImportKind = 'library' | 'wishlist' | 'fair';

export interface ImportResult {
  kind: ImportKind;
  records: CatalogRecord[];
  /** fair kind only */
  purchases: FairPurchase[];
  skipped: number;
  warnings: string[];
  /** worksheet name when read from an .xlsx workbook */
  sheetName?: string;
}

export interface ImportSummary {
  added: number;
  updated: number;
  skipped: number;
  warnings: string[];
}

// ---------- seed file shape (src/data/catalog.json) ----------

export interface CatalogSeed {
  generatedAt: string;
  sources: Record<string, number>;
  records: CatalogRecord[];
}
