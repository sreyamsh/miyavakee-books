// Fuse.js typo net: weighted keys (title .55, author .25, publisher+language .20) plus
// phonetic title / author. Built lazily; only consulted when the token layers find nothing.

import Fuse from 'fuse.js/basic';
import type { FuseDoc, FuseDocPh, Engine, RawHit } from './searchTypes';
import type { QueryPlan } from './searchTokens';

const FUSE_OPTS = {
  includeScore: true,
  ignoreLocation: true,
  threshold: 0.26,
  minMatchCharLength: 3,
  shouldSort: true,
} as const;

/** Build the Fuse indexes now (they are otherwise built on first use). */
export function warmFuse(engine: Engine): void {
  if (engine.fuse) return;
  const items: FuseDoc[] = engine.docs.map((d, i) => ({ i, title: d.titleN, author: d.authorN, pubLang: d.pubLangN }));
  const itemsPh: FuseDocPh[] = engine.docs.map((d, i) => ({ i, phTitle: d.phTitle, phAuthor: d.phAuthor }));
  engine.fuse = new Fuse(items, {
    ...FUSE_OPTS,
    keys: [
      { name: 'title', weight: 0.55 },
      { name: 'author', weight: 0.25 },
      { name: 'pubLang', weight: 0.2 },
    ],
  });
  engine.fusePh = new Fuse(itemsPh, {
    ...FUSE_OPTS,
    keys: [
      { name: 'phTitle', weight: 0.55 },
      { name: 'phAuthor', weight: 0.25 },
    ],
  });
}

const FUSE_CACHE_CAP = 24;

export function fuseSearch(engine: Engine, plan: QueryPlan): RawHit[] {
  const cache = (engine.fuseCache ??= new Map<string, RawHit[]>());
  const hit = cache.get(plan.norm);
  if (hit) return hit;
  warmFuse(engine);
  const out = new Map<number, RawHit>();
  const add = (i: number, fuseScore: number) => {
    const s = 0.15 + 0.29 * Math.max(0, 1 - fuseScore / FUSE_OPTS.threshold);
    const old = out.get(i);
    if (!old || old.score < s) out.set(i, { rec: i, score: Math.min(0.44, s), field: 'multi' });
  };
  for (const r of engine.fuse!.search(plan.norm, { limit: 30 })) add(r.item.i, r.score ?? 1);
  for (const r of engine.fusePh!.search(plan.ph, { limit: 30 })) add(r.item.i, r.score ?? 1);
  const res = [...out.values()];
  if (cache.size >= FUSE_CACHE_CAP) cache.clear();
  cache.set(plan.norm, res);
  return res;
}
