// Small display helpers shared by every view: dates, bought labels, plurals, counts.

import { isBoughtToday } from '../state/dates';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '14 Dec' (the year is added only when it is not the current year: '14 Dec 2025'). */
export function formatDate(ts: number, now: number = Date.now()): string {
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const base = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === new Date(now).getFullYear() ? base : `${base} ${d.getFullYear()}`;
}

/** '3:42 pm' (local time). */
export function formatTime(ts: number): string {
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const h = d.getHours() % 12 || 12;
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${h}:${m} ${d.getHours() < 12 ? 'am' : 'pm'}`;
}

/** 'Bought Today' or 'Bought at fair - 14 Dec' (an earlier local calendar day). */
export function formatBoughtLabel(purchase: { boughtAt: number }, now: number = Date.now()): string {
  return isBoughtToday(purchase, now) ? 'Bought Today' : `Bought at fair - ${formatDate(purchase.boughtAt, now)}`;
}

/** The verdict wording for a purchase: 'Bought Today - In your bag' or 'Bought at fair - 14 Dec'. */
export function boughtVerdict(purchase: { boughtAt: number }, now: number = Date.now()): string {
  return isBoughtToday(purchase, now) ? 'Bought Today - In your bag' : formatBoughtLabel(purchase, now);
}

/** plural(1, 'book') -> '1 book'; plural(2, 'copy', 'copies') -> '2 copies'. */
export function plural(n: number, one: string, many: string = `${one}s`): string {
  return `${formatCount(n)} ${n === 1 ? one : many}`;
}

/** 2680 -> '2,680' */
export function formatCount(n: number): string {
  return Number.isFinite(n) ? n.toLocaleString('en-US') : '0';
}

/** Shorten long titles for toasts and aria labels. */
export function truncate(s: string, max = 42): string {
  const t = s.trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}
