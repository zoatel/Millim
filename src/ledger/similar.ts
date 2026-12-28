/**
 * Places that may be one place, to ask about. Never merged without an answer: names that differ only in numbers and
 * punctuation are already one place (tidyName); this is for what letters alone can't settle.
 *  - cut short: "Test Bakery" and "Test Bak" (the bank cuts long names)
 *  - branches:  "Corner Bakery Maadi", "Corner Bakery Dokki"
 */
import { norm } from './rules.ts';

export interface PlaceLike { name: string; category: string; count: number; rule?: { label: string } | null }
export interface SamePlace { key: string; label: string; places: string[]; pattern: string }

// a first word that many different places share
const COMMON = new Set(['ABOU', 'ABU', 'ALEX', 'AWLAD', 'BAKERY', 'BANK', 'CAFE', 'CAIRO', 'CENTER', 'CENTRE', 'CLINIC', 'COFFEE', 'EGYPT', 'EGYPTIAN', 'GARAGE', 'GRAND', 'GREEN', 'HOTEL', 'HOUSE', 'KOSHARY', 'MARKET',
  'MISR', 'MODERN', 'NATIONAL', 'NILE', 'PHARMACY', 'PIZZA', 'RESTAURANT', 'ROYAL', 'SAINT', 'SCHOOL', 'SHOP', 'STAR', 'STORE', 'SUPER', 'SUPERMARKET', 'UNIVERSITY', 'WORLD', 'GOLDEN', 'HAPPY', 'FRESH', 'CORNER']);

export function samePlaces(places: PlaceLike[], apart: string[] = []): SamePlace[] {
  const said = new Set(apart), list = places.map(p => ({ ...p, n: norm(p.name) })).filter(p => p.n.length >= 4);
  type P = (typeof list)[number];
  // places that look alike, joined into groups: one question each
  const group = new Map<P, Set<P>>(list.map(p => [p, new Set([p])]));
  const join = (a: P, b: P) => { const x = group.get(a)!, y = group.get(b)!; if (x !== y) for (const p of y) { x.add(p); group.set(p, x); } };

  // branches: three places with the same first word, or two with the same first two
  const start = new Map<string, P[]>();
  for (const p of list) {
    const w = p.name.toUpperCase().split(/[\s\-]+/).filter(x => norm(x)), one = norm(w[0]), two = norm(w.slice(0, 2).join(''));
    if (w.length > 1 && one.length >= 4 && !COMMON.has(one)) start.set(`1${one}`, [...(start.get(`1${one}`) ?? []), p]);
    if (w.length > 2 && two.length >= 8) start.set(`2${two}`, [...(start.get(`2${two}`) ?? []), p]);
  }
  for (const [k, ps] of start) if (ps.length >= (k[0] === '1' ? 3 : 2)) for (const p of ps) join(ps[0], p);
  // cut short: one name is the beginning of the other
  for (const a of list) if (a.n.length >= 6) for (const b of list) if (b.n.length > a.n.length && b.n.startsWith(a.n)) join(a, b);

  const out: (SamePlace & { count: number })[] = [];
  for (const set of new Set(group.values())) {
    const g = [...set].sort((a, b) => b.count - a.count);
    if (g.length < 2) continue;
    // places that already count as different things are different, and so are two that you named yourself
    if (new Set(g.map(p => p.category).filter(c => c && c !== 'Uncategorized')).size > 1 || g.filter(p => p.rule).length > 1) continue;
    const short = g.reduce((a, b) => (b.n.length < a.n.length ? b : a));
    let shared = short.n; while (!g.every(p => p.n.startsWith(shared))) shared = shared.slice(0, -1);
    const key = `${shared}*${g.length > 2 ? '' : g.map(p => p.n).sort().join('|')}`;
    if (said.has(key) || shared.length < 4) continue;
    const cut = g.every(p => p.n.startsWith(short.n)), words = g[0].name.split(/[\s\-]+/);
    let n = 1; while (n < words.length && g.every(p => p.n.startsWith(norm(words.slice(0, n + 1).join(''))))) n++;
    out.push({ key, label: g.find(p => p.rule)?.name ?? (cut ? g[0].name : words.slice(0, n).join(' ')), places: g.map(p => p.name), pattern: `${shared}*`, count: g.reduce((t, p) => t + p.count, 0) });
  }
  return out.sort((a, b) => b.count - a.count).map(({ count: _, ...s }) => s);
}
