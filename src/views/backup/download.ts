// Saving, sharing and reading files in the browser. Everything works offline: the file is made in
// memory (Blob) and handed to the browser; nothing is uploaded anywhere.

import { formatLocalDate } from '../../lib/csv';

/** 'fair-haul' + 'csv' -> 'fair-haul-2026-12-18.csv' (the user's local date). */
export function datedFilename(base: string, ext: string, now: number = Date.now()): string {
  return `${base}-${formatLocalDate(now)}.${ext}`;
}

export const CSV_MIME = 'text/csv';
export const JSON_MIME = 'application/json';

/** U+FEFF written first in a file tells Excel the text is UTF-8. */
const UTF8_BOM = String.fromCharCode(0xfeff);

/** A File holding `text`. CSV gets a UTF-8 byte-order mark so Excel reads non-English letters right. */
export function makeTextFile(text: string, name: string, mime: string): File {
  const body = mime === CSV_MIME ? `${UTF8_BOM}${text}` : text;
  return new File([body], name, { type: `${mime};charset=utf-8` });
}

/** Hands the file to the browser's download (an invisible link click). */
export function saveFile(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  // give the browser time to start reading the blob before it is released
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** True when this browser can open its share sheet with a file of this type (iPhone, Android Chrome). */
export function canShareFiles(mime: string): boolean {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false;
    const probe = new File([''], mime === CSV_MIME ? 'probe.csv' : 'probe.json', { type: mime });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

export type ShareResult = 'shared' | 'cancelled' | 'failed';

/** Opens the share sheet (Files, AirDrop, mail, ...). Must be called straight from a tap. */
export async function shareFile(file: File, title: string): Promise<ShareResult> {
  try {
    await navigator.share({ files: [file], title });
    return 'shared';
  } catch (e) {
    return e instanceof DOMException && e.name === 'AbortError' ? 'cancelled' : 'failed';
  }
}

/** Text of a picked file (Blob.text() where there is one, FileReader on older WebViews). */
export function readFileText(file: Blob): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result ?? ''));
    fr.onerror = () => reject(fr.error ?? new Error('Could not read the file'));
    fr.readAsText(file);
  });
}

/** '3.4 MB', '812 KB'. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${(bytes / 1073741824).toFixed(1)} GB`;
}
