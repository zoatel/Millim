/**
 * Rebuild `pdftotext -layout`-style text from pdf.js text items, so the same statement parsers work
 * in the browser. Text is placed by its left edge, amounts by their right edge (so a column of
 * amounts lines up on its last digit), on a fixed character grid:
 *
 *   column = round((x − origin) × scale) + 1      origin 30pt, scale 0.27 char/pt
 *
 * Measured on CIB's statements (612pt pages): dates start at ~42pt → column 4; details at ~150pt →
 * 33; debit amounts end at ~424pt → 107; credit at ~486pt → 124; the balance at ~569pt → 147.
 * That lands each where cibDebit.ts expects it (debit ≤ 112, credit ≤ 140, balance beyond).
 */
import { plainText } from './text.ts';

export interface PdfItem { str: string; x: number; xEnd: number; y: number; dir?: string; size?: number }

const ARABIC = /[\u0600-\u06FF]/;
/**
 * pdf.js hands back a mixed right-to-left item with its runs in right-to-left order:
 * "منى تجربة مثال :Name" for "Name: منى تجربة مثال". Put the runs back in reading order (left to
 * right for the line) and move punctuation that drifted to the front of a Latin run back to its end (":Payer Name" is "Payer Name:").
 */
export function fixRtl(s: string): string {
  if (!ARABIC.test(s) || !/[A-Za-z]/.test(s)) return s;
  const runs: { arabic: boolean; words: string[] }[] = [];
  for (const w of s.split(' ').filter(Boolean)) {
    const arabic = ARABIC.test(w);
    if (runs.length && runs[runs.length - 1].arabic === arabic) runs[runs.length - 1].words.push(w);
    else runs.push({ arabic, words: [w] });
  }
  return runs.reverse().map(r => r.arabic ? r.words.join(' ') : r.words.join(' ').replace(/^([:\-.,]+)(.+)$/, '$2$1')).join(' ');
}

/** Arabic at the end of a text, and at the start of one. */
const ARABIC_END = /(?<![^ ])[\u0600-\u06FF][\u0600-\u06FF* ]*$/, ARABIC_START = /^[\u0600-\u06FF*]+(?: [\u0600-\u06FF*]+)*/;
/** Two pieces of a line, one after the other on paper. Arabic goes on to the left, so the piece on the right is read first. */
function follow(a: string, b: string, space: string): string {
  const end = a.search(ARABIC_END), start = ARABIC_START.exec(b)?.[0];
  return end < 0 || !start ? a + space + b : a.slice(0, end) + start + space + a.slice(end) + b.slice(start.length);
}

const NUMBER = /^-?[\d,]*\.\d{2}( ?(CR|DR))?$/;

/**
 * Some PDFs hand over a line word by word (a statement printed to a new PDF, for example). Words one space apart are
 * one piece of text again. An amount stays on its own, unless the text goes on right after it ("SHOP 12.50 STORE").
 */
function joinWords(line: PdfItem[]): PdfItem[] {
  const out: PdfItem[] = [];
  const near = (a?: PdfItem, b?: PdfItem) => {
    if (!a || !b) return false;
    const letter = (a.xEnd - a.x + b.xEnd - b.x) / (a.str.length + b.str.length || 1), gap = b.x - a.xEnd;
    return gap > -0.3 * letter && gap < 1.3 * letter;
  };
  line.forEach((it, i) => {
    const last = out.at(-1), next = line[i + 1];
    // two amounts side by side are two columns, however close: a balance in the millions nearly touches the one before it
    const column = NUMBER.test(it.str) && (NUMBER.test(last?.str ?? '') || !near(it, next) || /^(CR|DR)$/.test(next.str) || NUMBER.test(next.str));
    if (last && near(last, it) && !column) {
      const space = it.x - last.xEnd > 0.15 * (it.xEnd - it.x) / (it.str.length || 1) ? ' ' : '';
      out[out.length - 1] = { ...last, str: follow(last.str, it.str, space), xEnd: it.xEnd };
    } else out.push(it);
  });
  return out;
}

export function layoutPage(items: PdfItem[], { origin = 30, scale = 0.27, lineTolerance = 2 } = {}): string {
  const shown = items.filter(i => i.str.trim()).map(i => { const str = plainText(i.str).replace(/\s+/g, ' ').trim(); return { ...i, str: i.dir === 'rtl' ? fixRtl(str).replace(/^(CR|DR) (-?[\d,]*\.\d{2})$/, '$2 $1') : str }; });
  // the grid is made for the bank's print. A page shrunk or enlarged to fit another paper needs one to match its letters
  const sizes = shown.map(i => i.size ?? 0).filter(Boolean).sort((a, b) => a - b), size = sizes[sizes.length >> 1] ?? 0;
  if (size && (size < 6 || size > 10.5)) scale *= 7.15 / size;
  const col = (x: number) => Math.max(0, Math.round((x - origin) * scale) + 1);
  // group into lines by baseline (PDF y grows upwards), top to bottom; text of one line can sit a little higher or lower
  const sorted = shown.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: PdfItem[][] = [];
  for (const it of sorted) {
    const line = lines.findLast(l => Math.abs(l[0].y - it.y) <= Math.max(lineTolerance, 0.5 * Math.min(l[0].size ?? 0, it.size ?? 0)));
    if (line) line.push(it); else lines.push([it]);
  }
  return lines.map(line => {
    let out = '';
    const once = line.sort((a, b) => a.x - b.x).filter((it, i) => !line.slice(Math.max(0, i - 3), i).some(p => p.str === it.str && Math.abs(p.x - it.x) < 1 && Math.abs(p.y - it.y) < 1)); // bold made by printing twice
    for (const it of joinWords(once)) {
      const s = it.str;
      let start = NUMBER.test(s) ? col(it.xEnd) - s.length : col(it.x);
      if (start < out.length + (out ? 1 : 0)) start = out.length + (out ? 1 : 0);
      out = out.padEnd(start) + s;
    }
    return out;
  }).join('\n');
}

/**
 * pdf.js text content → PdfItems (works with the browser and the Node build of pdf.js). `view` is the page's viewport
 * transform: it turns a page that's stored sideways the right way up. Text that still runs up or down is a watermark
 * or a note in the margin, and is left out.
 */
export function toItems(content: { items: unknown[] }, view: number[] = [1, 0, 0, -1, 0, 0]): PdfItem[] {
  return (content.items as { str?: string; transform?: number[]; width?: number; dir?: string }[]).flatMap(i => {
    if (typeof i.str !== 'string' || !i.transform) return [];
    const [a, b, c, d, e, f] = i.transform, [va, vb, vc, vd, ve, vf] = view;
    const along = va * a + vc * b, across = vb * a + vd * b, x = va * e + vc * f + ve, y = vb * e + vd * f + vf, size = Math.hypot(c, d);
    if (Math.abs(across) > Math.abs(along) * 0.2 || along < 0) return [];
    // one code for a letter, however the font spells it: "ﬁ" is fi, and joined Arabic shapes are their letters
    const str = i.str.normalize('NFKC');
    return [{ str, x, xEnd: x + (i.width || str.length * size * 0.5), y: -y, dir: i.dir, size }];
  });
}
