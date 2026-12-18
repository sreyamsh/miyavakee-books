// Date helpers for "Bought Today" vs "Bought at fair - <date>". Local calendar days, not 24 h windows.

export function localDayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** True when the purchase happened on the same local calendar day as `now`. */
export function isBoughtToday(purchase: { boughtAt: number }, now: number = Date.now()): boolean {
  if (!Number.isFinite(purchase.boughtAt)) return false;
  return localDayKey(purchase.boughtAt) === localDayKey(now);
}
