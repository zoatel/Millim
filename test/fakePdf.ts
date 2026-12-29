// A small PDF from made-up statement pages (see fakeStatements.ts), to test the whole path a real file takes.
import type { Item } from './fakeStatements.ts';

export interface PdfOptions {
  /** the page stored sideways or upside down, with a note to turn it */ rotate?: 0 | 90 | 180 | 270;
  /** how the file cuts its text up */ split?: 'line' | 'word' | 'letter';
  /** the letters' codes left out, as some programs do: nothing can tell what they say */ scrambled?: boolean;
  /** a big pale word across the page */ watermark?: string;
}
const SIZE = 8, EACH = SIZE * 0.6, W = 612, H = 792; // every character is 0.6 of the size, so right edges are exact

/** Arabic is stored the way it looks on paper, from left to right, so each run of it is backwards (its numbers aren't). */
const visual = (s: string) => s.replace(/[\u0600-\u06FF]+(?:[ *]+[\u0600-\u06FF*]+)*/g, run => (/[ء-ي]/.test(run) ? [...run].reverse().join('').replace(/[٠-٩٬٫]+/g, n => [...n].reverse().join('')) : run));
const hex = (s: string) => `<${[...s].map(c => c.charCodeAt(0).toString(16).padStart(4, '0')).join('')}>`;

export function pdf(pages: Item[][], o: PdfOptions = {}): Uint8Array {
  const { rotate = 0 } = o, turned = rotate % 180 !== 0;
  const map = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapType 2 def 1 begincodespacerange <0000> <ffff> endcodespacerange '
    + `${Array.from({ length: 100 }, (_, i) => i * 256).filter(i => i < 0x0700).map(i => `1 beginbfrange <${i.toString(16).padStart(4, '0')}> <${(i + 255).toString(16).padStart(4, '0')}> <${i.toString(16).padStart(4, '0')}> endbfrange`).join(' ')} endcmap end end`;
  const objects: string[] = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${7 + i * 2} 0 R`).join(' ')}] >>`,
    `<< /Type /Font /Subtype /Type0 /BaseFont /Test /Encoding /Identity-H /DescendantFonts [4 0 R]${o.scrambled ? '' : ' /ToUnicode 6 0 R'} >>`,
    '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Test /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 600 /FontDescriptor 5 0 R >>',
    '<< /Type /FontDescriptor /FontName /Test /Flags 4 /FontBBox [0 -200 600 800] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >>',
    `<< /Length ${map.length} >>\nstream\n${map}\nendstream`];
  // from the page as it's read to the page as it's stored
  const turn = { 0: '1 0 0 1 0 0', 90: `0 1 -1 0 ${H} 0`, 180: `-1 0 0 -1 ${W} ${H}`, 270: `0 -1 1 0 0 ${W}` }[rotate];
  for (const [i, page] of pages.entries()) {
    const show = (s: string, x: number, y: number) => `BT /F1 ${SIZE} Tf 1 0 0 1 ${x.toFixed(2)} ${y} Tm ${hex(s)} Tj ET`;
    const body = [`q ${turn} cm`, ...(o.watermark ? [`BT /F1 60 Tf 0.7 0.7 -0.7 0.7 150 200 Tm ${hex(o.watermark)} Tj ET`] : []), ...page.flatMap(t => {
      const s = visual(t.text), x = t.right ? t.x - s.length * EACH : t.x;
      if (!o.split || o.split === 'line') return [show(s, x, t.y)];
      let at = 0;
      return (o.split === 'word' ? s.split(/(?= )/) : [...s]).map(w => { const out = show(w, x + at * EACH, t.y); at += w.length; return out; });
    }), 'Q'].join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /Rotate ${rotate} /MediaBox [0 0 ${turned ? `${H} ${W}` : `${W} ${H}`}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${8 + i * 2} 0 R >>`, `<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
  }
  let out = '%PDF-1.4\n'; const at: number[] = [];
  objects.forEach((x, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${x}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map(a => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
