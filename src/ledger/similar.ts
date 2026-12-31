/**
 * Places that may be one place, to ask about. Never merged without an answer: names that differ only in numbers and
 * punctuation are already one place (tidyName); this is for what letters alone can't settle.
 *  - cut short: "Test Bakery" and "Test Bak" (the bank cuts long names)
 *  - branches:  "Corner Bakery Maadi", "Corner Bakery Dokki"
 *  - spelling:  "Koshary El Test", "Kushari Altest"
 * Different kinds of places ("Rose Pharmacy", "Rose Cafe") and different chains are never asked about.
 */
import { beforeArea, isArea, isChain, soundsLike, tidyName, wasCut, wordsOf } from '../categorize/merchants.ts';
import { otherKind, suggestCategory } from '../categorize/suggest.ts';
import { norm } from './rules.ts';

export interface PlaceLike { name: string; category: string; count: number; rule?: { label: string; amount?: number; exact?: boolean; by?: 'ai' } | null; names?: string[]; raw?: string[] } // names, raw: as the bank writes it
export interface SamePlace { key: string; label: string; places: string[]; pattern: string }

// a first word that many different places share
const COMMON = new Set(['ABOU', 'ABU', 'ALEX', 'AWLAD', 'BAKERY', 'BANK', 'CAFE', 'CAIRO', 'CENTER', 'CENTRE', 'CLINIC', 'COFFEE', 'EGYPT', 'EGYPTIAN', 'GARAGE', 'GRAND', 'GREEN', 'HOTEL', 'HOUSE', 'KOSHARY', 'MARKET',
  'MISR', 'MODERN', 'NATIONAL', 'NILE', 'PHARMACY', 'PIZZA', 'RESTAURANT', 'ROYAL', 'SAINT', 'SCHOOL', 'SHOP', 'STAR', 'STORE', 'SUPER', 'SUPERMARKET', 'UNIVERSITY', 'WORLD', 'GOLDEN', 'HAPPY', 'FRESH', 'CORNER',
  'EL', 'AL', 'THE', 'NEW', 'BEIT', 'DAR', 'OM', 'OMM', 'IBN', 'CITY', 'BLUE', 'RED', 'BLACK', 'WHITE', 'BEST', 'FIRST', 'LITTLE', 'MR', 'DR', 'MINI', 'HYPER', 'COMPANY', 'GROUP', 'FOOD', 'HOME', 'LE', 'LA']);
/** Words that say only what kind of place it is: "Super Market Maadi" and "Super Market Dokki" are nobody's branches. */
const onlyKind = (w: string) => /^(?:SUPER|MINI|HYPER|SHOP|STORES?|CENT(?:ER|RE)|HOUSE|EL|AL|THE|NEW|COMPANY|GROUP)$/.test(w) || isArea(w) || !!suggestCategory(w) || otherKind(w);
/** Enough of a name to be somebody's: one word of its own, or two that aren't only the kind of place. */
const telling = (w: string[]) => (w.filter(x => !/^(?:EL|AL|THE|\p{L})$/u.test(x)).length > 1 ? !w.every(onlyKind) : w.some(x => x.length > 2 && !COMMON.has(x) && !onlyKind(x)));

interface Spelling { p: P; n: string; w: string[]; cut?: 'word' | 'space' | 'no' | '?' }
interface P extends PlaceLike { n: string; kind?: string; is: Spelling[] }

const kindOf = (p: P) => (p.kind ??= otherKind(p.name) ? 'other' : suggestCategory(p.name) ?? ''); // slow: only for names that look alike
/** Did the bank cut this name? Only known when its own text is. */
const cutOf = (s: Spelling) => (s.cut ??= ((cuts = (s.p.raw ?? []).filter(r => norm(r).includes(s.n)).map(wasCut)) => cuts.find(Boolean) || (cuts.length ? 'no' : '?'))());
const sameKind = (a: P, b: P) => (a.category === b.category || [a, b].some(x => !x.category || x.category === 'Uncategorized')) && (!kindOf(a) || !kindOf(b) || kindOf(a) === kindOf(b));

export function samePlaces(places: PlaceLike[], apart: string[] = []): SamePlace[] {
  const said = new Set(apart), own = new Set(places.map(p => norm(p.name)));
  const list = places.map((p): P => {
    const x: P = { ...p, n: norm(p.name), is: [] };
    // a place you named is also known by the bank's names for it, unless you named only some of the payments there
    for (const name of new Set([p.name, ...(p.rule && !p.rule.amount && !p.rule.exact ? (p.names ?? []).map(tidyName) : [])])) {
      const n = norm(name);
      if (n.length >= 4 && (name === p.name || !own.has(n)) && !x.is.some(s => s.n === n)) x.is.push({ p: x, n, w: wordsOf(name).filter(w => /\p{L}/u.test(w)) });
    }
    return x;
  });
  const all = list.flatMap(p => p.is).sort((a, b) => (a.n < b.n ? -1 : a.n > b.n ? 1 : 0));
  // places that look alike, joined into groups: one question each
  const group = new Map<P, Set<P>>(list.map(p => [p, new Set([p])])), by = new Map<P, Spelling>(), branches = new Set<P>();
  const join = (a: Spelling, b: Spelling, branch = false) => {
    if (a.p === b.p || !sameKind(a.p, b.p)) return;
    for (const s of [a, b]) { if (!by.has(s.p)) by.set(s.p, s); if (branch) branches.add(s.p); }
    const x = group.get(a.p)!, y = group.get(b.p)!; if (x !== y) for (const p of y) { x.add(p); group.set(p, x); }
  };
  const alike = (key: (s: Spelling) => string | undefined, fits: (a: Spelling, b: Spelling) => boolean, branch: boolean) => {
    const seen = new Map<string, Spelling[]>();
    for (const s of all) { const k = key(s); if (k) seen.set(k, [...(seen.get(k) ?? []), s]); }
    for (const ss of seen.values()) for (const s of ss.slice(1)) if (fits(ss[0], s)) join(ss[0], s, branch);
  };

  // branches: the same words, then an area. A name of its own can be one of them ("Zanzi", "Zanzi Maadi").
  const stem = new Map(all.map(s => [s, beforeArea(s.w)]));
  const stems = new Set([...stem.values()].flatMap(w => (w && telling(w) ? [norm(w.join(''))] : [])));
  alike(s => { const n = norm((stem.get(s) ?? s.w).join('')); return stems.has(n) ? n : undefined; }, () => true, true);
  // or the same first two words, when what follows doesn't say it's another kind of place
  alike(s => (s.w.length > 2 && s.w[0].length + s.w[1].length >= 8 ? s.w[0] + s.w[1] : undefined),
    (a, b) => telling(a.w.slice(0, 2)) && !a.w.slice(0, 2).some(w => COMMON.has(w) || onlyKind(w)) && kindOf(a.p) === kindOf(b.p) && !isChain(a.p.name) && !isChain(b.p.name), true);
  // the same sound, spelled another way
  alike(s => { const x = soundsLike(s.w); return x.length >= 6 ? x : undefined; }, (a, b) => telling(a.w) && !(isChain(a.p.name) && isChain(b.p.name)), false);

  // cut short: one name is the beginning of the other
  all.forEach((a, i) => {
    if (a.n.length < 5 || !all[i + 1]?.n.startsWith(a.n) || isChain(a.p.name)) return;
    const longer: Spelling[] = [], cut = cutOf(a);
    if (cut === 'no' || (cut === '?' && a.n.length < 6)) return;
    for (let k = i + 1; all[k]?.n.startsWith(a.n); k++) {
      const b = all[k]; if (b.n === a.n || b.p === a.p || !sameKind(a.p, b.p)) continue;
      const whole = b.w.slice(0, a.w.length).join('') === a.w.join(''); // it ends where a word ends: only the beginning of a name if there's enough of it
      if (whole ? telling(a.w) && (cut !== '?' || a.w.length > 1) : cut === 'word' || (cut === '?' && (a.w.length > 1 || a.n.length > 7))) longer.push(b);
    }
    // it could be several different places: nobody can tell from this name
    if (new Set(longer.map(b => group.get(b.p))).size === 1 || longer.every(b => b.n.startsWith(longer[0].n))) for (const b of longer) join(a, b);
  });

  const out: (SamePlace & { count: number })[] = [];
  for (const set of new Set(group.values())) {
    const g = [...set].sort((a, b) => b.count - a.count);
    if (g.length < 2) continue;
    // places that already count as different things are different, and so are two that you named yourself
    if (new Set(g.map(p => p.category).filter(c => c && c !== 'Uncategorized')).size > 1 || new Set(g.map(kindOf).filter(Boolean)).size > 1 || g.filter(p => p.rule && !p.rule.by).length > 1) continue;
    const letters = g.map(p => by.get(p)!.n), size = (p: P) => (cutOf(by.get(p)!) === 'word' ? 0 : 100) + by.get(p)!.n.length, long = g.reduce((a, b) => (size(b) > size(a) ? b : a)); // the longest name that's whole
    let shared = letters[0]; while (!letters.every(n => n.startsWith(shared))) shared = shared.slice(0, -1);
    const key = (g.length > 2 && shared.length >= 4 ? `${shared}*` : `${shared}*${g.map(p => p.n).sort().join('|')}`).slice(0, 200);
    if (said.has(key) || said.has(`${shared}*`)) continue;
    const words = by.get(g[0])!.w, first = g[0].name.split(/[\s\-]+/).filter(x => norm(x));
    let n = 0; while (n < words.length && letters.every(l => l.startsWith(norm(words.slice(0, n + 1).join(''))))) n++;
    const branch = g.some(p => branches.has(p)) && n > 0;
    // later spellings are caught by how the names begin, unless that's too little or would take in another place
    const wide = shared.length >= 5 && !all.some(s => s.n.startsWith(shared) && !set.has(s.p));
    out.push({ key, label: g.find(p => p.rule && !p.rule.by)?.name ?? (branch ? first.slice(0, n).join(' ') : letters.every(l => l.startsWith(shared) && letters.includes(shared)) ? long.name : g[0].name), places: g.map(p => p.name),
      pattern: wide ? `${shared}*` : letters[0], count: g.reduce((t, p) => t + p.count, 0) });
  }
  return out.sort((a, b) => b.count - a.count).map(({ count: _, ...s }) => s);
}
