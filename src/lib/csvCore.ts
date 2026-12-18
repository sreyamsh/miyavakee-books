// RFC-4180 CSV reader/writer (no dependencies). Used by import and export.

const BOM = 0xfeff;

/**
 * Parse CSV text into rows of cells. Handles a UTF-8 BOM, CRLF / LF / CR line endings, quoted
 * cells containing commas, quotes ("") and newlines. Blank lines in the middle become [''];
 * blank lines at the end are dropped.
 */
export function parseCsv(text: string): string[][] {
  let s = String(text ?? '');
  if (s.length > 0 && s.charCodeAt(0) === BOM) s = s.slice(1);
  const rows: string[][] = [];
  const blank: boolean[] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let quoted = false;
  let rowStarted = false;
  const n = s.length;

  const endField = () => {
    row.push(field);
    field = '';
    quoted = false;
  };
  const endRow = () => {
    if (rowStarted || row.length > 0 || field !== '') {
      endField();
      rows.push(row);
      blank.push(false);
    } else {
      rows.push(['']);
      blank.push(true);
    }
    row = [];
    rowStarted = false;
  };

  for (let i = 0; i < n; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
      continue;
    }
    if (c === '"' && field === '' && !quoted) {
      inQuotes = true;
      quoted = true;
      rowStarted = true;
    } else if (c === ',') {
      rowStarted = true;
      endField();
    } else if (c === '\r' || c === '\n') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      endRow();
    } else {
      field += c;
      rowStarted = true;
    }
  }
  if (rowStarted || row.length > 0 || field !== '') endRow();

  while (rows.length > 0 && blank[rows.length - 1]) {
    rows.pop();
    blank.pop();
  }
  return rows;
}

const PLAIN_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const FORMULA_START = /^[=+\-@\t\r]/;

/** Stop spreadsheet formula injection: a leading = + - @ (or tab/CR) gets a single quote prefix. */
export function neutralizeCell(cell: string): string {
  return FORMULA_START.test(cell) && !PLAIN_NUMBER.test(cell) ? `'${cell}` : cell;
}

/** Undo neutralizeCell for text we exported ourselves ("'=x" -> "=x"). */
export function restoreCell(cell: string): string {
  return /^'[=+\-@]/.test(cell) ? cell.slice(1) : cell;
}

function quoteCell(cell: string): string {
  return /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

/**
 * Serialize rows to CSV: CRLF line endings, cells quoted only when needed, formula-looking
 * cells neutralized. A trailing CRLF ends the file.
 */
export function toCsv(rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>): string {
  let out = '';
  for (const row of rows) {
    if (row.length === 1 && (row[0] === '' || row[0] == null)) {
      out += '""\r\n';
      continue;
    }
    out += row.map((c) => quoteCell(neutralizeCell(c == null ? '' : String(c)))).join(',') + '\r\n';
  }
  return out;
}

// ---------- date helpers shared by import/export ----------

const p2 = (n: number) => String(n).padStart(2, '0');

/** Local time as 'YYYY-MM-DDTHH:mm:ss' (no zone, so it reads naturally in a spreadsheet). */
export function formatLocalIso(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}

/** Local date as 'YYYY-MM-DD'. */
export function formatLocalDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

/** Inverse of formatLocalIso (also accepts a space instead of T and a date alone); NaN if invalid. */
export function parseLocalIso(text: string): number {
  const t = String(text ?? '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(t);
  if (m) {
    const ms = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0)).getTime();
    return ms;
  }
  return Date.parse(t);
}
