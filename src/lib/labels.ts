import type { AgeCode, BookFormat } from '../types';

export const AGE_LABELS: Record<AgeCode, string> = {
  B: 'Babies 1–4',
  K: 'Kids 4–8',
  M: 'Middle 8–12',
  T: 'Teen 12+',
  A: 'Adults',
  C: 'Comics',
};

export const AGE_SHORT: Record<AgeCode, string> = {
  B: 'Babies',
  K: 'Kids',
  M: 'Middle',
  T: 'Teen',
  A: 'Adults',
  C: 'Comics',
};

export const FORMAT_LABELS: Record<BookFormat, string> = {
  picture_book: 'Picture Book',
  chapter_book: 'Chapter Book',
  activity_book: 'Activity Book',
  wordless_book: 'Wordless',
  board_book: 'Board Book',
  poetry: 'Poetry',
  graphic_novel: 'Graphic Novel',
  tactile_book: 'Tactile',
  comics: 'Comics',
};

export function formatLabel(f: string): string {
  return (FORMAT_LABELS as Record<string, string>)[f] ?? f.replace(/_/g, ' ');
}
