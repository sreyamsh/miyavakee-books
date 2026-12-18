// Shared types for the search engine modules.

import type Fuse from 'fuse.js/basic';
import type { CatalogRecord, MatchedField } from '../types';
import type { Doc } from './searchTokens';

/** Query-token slots (and scratch buffers) per engine: queries use at most this many words. */
export const MAX_SLOTS = 8;

export interface FuseDoc {
  i: number;
  title: string;
  author: string;
  pubLang: string;
}
export interface FuseDocPh {
  i: number;
  phTitle: string;
  phAuthor: string;
}

export interface Engine {
  recs: CatalogRecord[];
  docs: Doc[];
  vocab: string[];
  /** every distinct stored word (to tell a typo from a real word that is just not in a title) */
  vocabSet: Set<string>;
  vocabPh: string[];
  /** per vocab token: record*4+field entries */
  postings: Int32Array[];
  /** per query-token scratch buffers, reused between queries */
  any: Float32Array[];
  tit: Float32Array[];
  fld: Uint8Array[];
  fuse?: Fuse<FuseDoc>;
  fusePh?: Fuse<FuseDocPh>;
  fuseCache?: Map<string, RawHit[]>;
}

export interface RawHit {
  /** index into engine.recs */
  rec: number;
  score: number;
  field: MatchedField;
}
