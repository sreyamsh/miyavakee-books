// Faceted filtering shared by the Wishlist and Library views. Pure functions, no React.
//
// A facet is one filter group (format, language, ...). Each facet has a list of selected values;
// an empty selection means "no filter". An item passes when it passes every facet.
// countFacets() gives each option the count it WOULD have if tapped: the number of items that
// pass every OTHER facet and carry that option. That is what the mono numbers beside options show.

export interface Facet<T> {
  id: string;
  /** the value or values of an item on this facet */
  values: (item: T) => string | readonly string[];
  /** custom pass test; the default is "nothing selected, or one of the item's values is selected" */
  passes?: (item: T, selected: readonly string[]) => boolean;
}

export type Selection = Readonly<Record<string, readonly string[]>>;
export type FacetCounts = Record<string, Map<string, number>>;

const NONE: readonly string[] = [];

export function passesFacet<T>(facet: Facet<T>, item: T, selection: Selection): boolean {
  const selected = selection[facet.id] ?? NONE;
  if (facet.passes) return facet.passes(item, selected);
  if (selected.length === 0) return true;
  const v = facet.values(item);
  return typeof v === 'string' ? selected.includes(v) : v.some((x) => selected.includes(x));
}

/** True when the item passes every facet (except `skip`, if given). */
export function matchesFacets<T>(facets: ReadonlyArray<Facet<T>>, item: T, selection: Selection, skip?: string): boolean {
  for (const f of facets) {
    if (f.id !== skip && !passesFacet(f, item, selection)) return false;
  }
  return true;
}

function add(map: Map<string, number>, value: string): void {
  map.set(value, (map.get(value) ?? 0) + 1);
}

function addValues<T>(map: Map<string, number>, facet: Facet<T>, item: T): void {
  const v = facet.values(item);
  if (typeof v === 'string') add(map, v);
  else for (const x of v) add(map, x);
}

/** Per facet: how many items each option would show if it were tapped. One pass over the items. */
export function countFacets<T>(items: ReadonlyArray<T>, facets: ReadonlyArray<Facet<T>>, selection: Selection): FacetCounts {
  const counts: FacetCounts = {};
  for (const f of facets) counts[f.id] = new Map();
  for (const item of items) {
    let failed = -1;
    let failures = 0;
    for (let i = 0; i < facets.length; i++) {
      if (!passesFacet(facets[i], item, selection)) {
        failures++;
        failed = i;
        if (failures > 1) break;
      }
    }
    if (failures > 1) continue;
    for (let i = 0; i < facets.length; i++) {
      if (failures === 0 || failed === i) addValues(counts[facets[i].id], facets[i], item);
    }
  }
  return counts;
}

/** Every value a facet takes across all items, with its total count. Options come from this, so none is empty. */
export function facetTotals<T>(items: ReadonlyArray<T>, facet: Facet<T>): Map<string, number> {
  const totals = new Map<string, number>();
  for (const item of items) addValues(totals, facet, item);
  return totals;
}

/** Number of facets that currently narrow the list. */
export function activeFacetCount(selection: Selection): number {
  let n = 0;
  for (const key of Object.keys(selection)) if ((selection[key]?.length ?? 0) > 0) n++;
  return n;
}

/** Selection with one facet changed (a new object; an empty list removes the facet). */
export function withFacet(selection: Selection, id: string, values: readonly string[]): Selection {
  const next: Record<string, readonly string[]> = { ...selection };
  if (values.length === 0) delete next[id];
  else next[id] = values;
  return next;
}
