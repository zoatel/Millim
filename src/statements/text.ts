/** What both statement parsers need to read text a bank printed: digits, dates and amounts, in the ways banks write them. */
const INVISIBLE = /[\u00AD\u200B-\u200F\u202A-\u202E\u2066-\u2069\u061C\uFEFF]/g;
/** Without invisible marks, and with 0-9 for Arabic digits: ١٬٢٣٤٫٥٠ is 1,234.50. */
export const plainText = (s: string) => s.replace(INVISIBLE, '').replace(/\u00A0/g, ' ').replace(/[٠-٩۰-۹]/g, d => String(d.charCodeAt(0) & 15)).replace(/٫/g, '.').replace(/٬/g, ',');
export const linesOf = (raw: string) => plainText(raw).split(/\r?\n|\f/);

/** An amount in a sentence: 1,234.50. */
export const said = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const r2 = (n: number) => Math.round(n * 100) / 100;
export const dayAfter = (d: string, days = 1) => new Date(Date.parse(d) + days * 864e5).toISOString().slice(0, 10);

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** "Jul" or "July" → "07". */
export const monthNumber = (name: string) => { const i = MONTHS.indexOf(name.slice(0, 3).toLowerCase()); return i < 0 ? undefined : String(i + 1).padStart(2, '0'); };
/** A date, for use inside a bigger pattern; readDate() says whether it's a real one. */
export const DATE = String.raw`(?:\d{4}-\d{2}-\d{2}|\d{1,2}[-/. ]?[A-Za-z]{3,9}[-/. ]?(?:20)?\d{2}|\d{1,2}[-/.]\d{1,2}[-/.](?:20)?\d{2})(?![\w/])`;
/** 05JAN26 (CIB's), 05-Jan-2026, 05/01/2026 (Egypt writes the day first) or 2026-01-05 → 2026-01-05. */
export function readDate(s: string): string | undefined {
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s), y = m?.[1], mo = m?.[2], d = m?.[3];
  if (!m && (m = /^(\d{1,2})[-/. ]?([A-Za-z]{3,9}|[-/.]?\d{1,2})[-/. ]?(\d{4}|\d{2})$/.exec(s))) { d = m[1]; mo = /\d/.test(m[2]) ? m[2].replace(/\D/g, '') : monthNumber(m[2]); y = m[3]; }
  if (!y || !mo || !d) return undefined;
  const iso = `${y.length === 2 ? '20' : ''}${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`, t = Date.parse(iso);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === iso ? iso : undefined;   // 31 February isn't a date
}

/** An amount: 1,234.50 or .50, maybe negative, maybe followed by CR (yours), DR (owed to the bank) or a minus. */
export const AMOUNT = String.raw`-?(?:\d[\d,]*)?\.\d{2}`;
export const SIDE = String.raw`(?:\s?(CR|DR)\b|(-)(?![\w-]))?`;
export const num = (s: string) => Number(s.replace(/,/g, ''));
export const signed = (s: string, side?: string) => (side === 'DR' || side === '-' ? -Math.abs(num(s)) : num(s));
