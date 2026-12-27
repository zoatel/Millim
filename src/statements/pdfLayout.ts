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
export interface PdfItem { str: string; x: number; xEnd: number; y: number; dir?: string }

const ARABIC = /[\u0600-\u06FF]/;
/**
 * pdf.js hands back a mixed right-to-left item with its runs in right-to-left order:
 * "منى تجربة مثال :Name" for "Name: منى تجربة مثال". Put the runs back in reading order (left to
 * right for the line) and move punctuation that drifted to the front of a Latin word back behind it.
 */
export function fixRtl(s: string): string {
  if (!ARABIC.test(s) || !/[A-Za-z]/.test(s)) return s;
  const runs: { arabic: boolean; words: string[] }[] = [];
  for (const w of s.split(' ').filter(Boolean)) {
    const arabic = ARABIC.test(w);
    if (runs.length && runs[runs.length - 1].arabic === arabic) runs[runs.length - 1].words.push(w);
    else runs.push({ arabic, words: [w] });
  }
  return runs.reverse().map(r => r.arabic ? r.words.join(' ') : r.words.map(w => w.replace(/^([:\-.,]+)(.+)$/, '$2$1')).join(' ')).join(' ');
}

const NUMBER = /^-?[\d,]*\.\d{2}( ?(CR|DR))?$/;

/**
 * Some PDFs hand over a line word by word (a statement printed to a new PDF, for example). Words one space apart are
 * one piece of text again. An amount stays on its own, unless the text goes on right after it ("SHOP 12.50 STORE").
 */
function joinWords(line: PdfItem[]): PdfItem[] {
  const out: PdfItem[] = [];
  const near = (a?: PdfItem, b?: PdfItem) => {
    if (!a || !b || a.dir === 'rtl' || b.dir === 'rtl') return false;
    const letter = (a.xEnd - a.x + b.xEnd - b.x) / (a.str.length + b.str.length || 1), gap = b.x - a.xEnd;
    return gap > -0.3 * letter && gap < 1.3 * letter;
  };
  line.forEach((it, i) => {
    const last = out.at(-1);
    if (last && near(last, it) && (!NUMBER.test(it.str.trim()) || near(it, line[i + 1]))) {
      const space = it.x - last.xEnd > 0.15 * (it.xEnd - it.x) / (it.str.length || 1) ? ' ' : '';
      out[out.length - 1] = { ...last, str: last.str + space + it.str, xEnd: it.xEnd };
    } else out.push(it);
  });
  return out;
}

export function layoutPage(items: PdfItem[], { origin = 30, scale = 0.27, lineTolerance = 2 } = {}): string {
  const col = (x: number) => Math.max(0, Math.round((x - origin) * scale) + 1);
  // group into lines by baseline (PDF y grows upwards), top to bottom
  const sorted = items.filter(i => i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: PdfItem[][] = [];
  for (const it of sorted) {
    const line = lines.find(l => Math.abs(l[0].y - it.y) <= lineTolerance);
    if (line) line.push(it); else lines.push([it]);
  }
  return lines.map(line => {
    let out = '';
    for (const it of joinWords(line.sort((a, b) => a.x - b.x))) {
      const s = (it.dir === 'rtl' ? fixRtl(it.str) : it.str).replace(/\s+/g, ' ').trim();
      let start = NUMBER.test(s) ? col(it.xEnd) - s.length : col(it.x);
      if (start < out.length + (out ? 1 : 0)) start = out.length + (out ? 1 : 0);
      out = out.padEnd(start) + s;
    }
    return out;
  }).join('\n');
}

/** pdf.js text content → PdfItems (works with the browser and the Node build of pdf.js). */
export function toItems(content: { items: unknown[] }): PdfItem[] {
  return (content.items as { str?: string; transform?: number[]; width?: number; dir?: string }[])
    .filter(i => typeof i.str === 'string' && i.transform)
    .map(i => ({ str: i.str!, x: i.transform![4], xEnd: i.transform![4] + (i.width ?? 0), y: i.transform![5], dir: i.dir }));
}
