// A small PDF from made-up statement pages (see fakeStatements.ts), to test the whole path a real file takes.
import type { Item } from './fakeStatements.ts';

const SIZE = 8, WIDTH = SIZE * 0.6; // Courier: every character is 0.6 of the size, so right edges are exact
export function pdf(pages: Item[][]): Uint8Array {
  const esc = (s: string) => s.replace(/[^\x20-\x7e]/g, '?').replace(/([\\()])/g, '\\$1');
  const objects: string[] = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>'];
  for (const [i, page] of pages.entries()) {
    const body = page.map(t => `BT /F1 ${SIZE} Tf 1 0 0 1 ${(t.right ? t.x - t.text.length * WIDTH : t.x).toFixed(2)} ${t.y} Tm (${esc(t.text)}) Tj ET`).join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
  }
  let out = '%PDF-1.4\n'; const at: number[] = [];
  objects.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map(a => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
