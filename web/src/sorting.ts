// Sorting a whole history of places at once: the AI is asked about twenty at a time, side by side, then once about which of
// them are the same shop, and everything is saved together. What counts as an answer is decided in src/categorize/ai.ts.
import { api, type Place, type PlaceList, type SamePlace } from './api.ts';
import { asItem, AT_ONCE, COMPARED, joinedItems, sortedItems, textOf, toName, toSort, type Item, type Join, type Sorted } from '../../src/categorize/ai.ts';
import { norm } from '../../src/ledger/rules.ts';
import { config } from '../../src/config.ts';

export type Off = 'limit' | 'away';
export interface Step { done: number; total: number; latest: { name: string; category: string }[] }
/** Names that may be one place. `no`: the AI was asked, and didn't say so. */
export interface Same extends SamePlace { no?: boolean }
export interface Result { sorted: number; same: Same[]; asked: boolean; off?: Off }     // asked: the AI compared the names
export const unsorted = (d?: PlaceList) => (d?.places ?? []).filter(toSort).length;
/** New places, and the ones whose name was never cleaned. */
export const toDo = (d?: PlaceList) => unsorted(d) + (config().sorting.ai ? (d?.places ?? []).filter(toName).length : 0);

const key = (names: string[]) => `ai:${names.map(norm).sort().join('|')}`.slice(0, 200);
/** Sorts what isn't sorted yet (`names`: and cleans the names that never were), and finds places that are one. Nothing is lost when it's left half way: it starts again where nothing was saved. */
export async function sortPlaces(list: PlaceList, onStep: (s: Step) => void, names = config().sorting.ai): Promise<Result> {
  const open = (p: Place) => toSort(p) || (names && toName(p)), todo = [...list.places.filter(toSort), ...list.places.filter(p => names && toName(p))], answers = new Map<string, Sorted>(), parts: Place[][] = [];
  for (let i = 0; i < todo.length; i += AT_ONCE) parts.push(todo.slice(i, i + AT_ONCE));
  let done = 0, off: Off | undefined, latest: Step['latest'] = [];
  const ask = async (part: Place[]) => {
    const r = await api<{ answers: (Sorted | null)[]; off?: Off }>('places/ask', { body: { texts: part.map(textOf) }, asks: true }).catch(() => ({ answers: [], off: 'away' as const }));
    if (r.off) off = r.off;
    r.answers.forEach((a, i) => { if (a) answers.set(part[i].name, a); });
    done += part.length;
    latest = [...part.flatMap((p, i) => (r.answers[i]?.category ? [{ name: r.answers[i]!.name ?? p.name, category: r.answers[i]!.category! }] : [])).slice(0, 4), ...latest].slice(0, 4);
    onStep({ done, total: todo.length, latest });
  };
  // a few at a time: more at once wait for each other anyway
  const queue = [...parts]; await Promise.all(Array.from({ length: 8 }, async () => { for (let p = queue.shift(); p; p = queue.shift()) await ask(p); }));
  if (off !== 'limit') { off = undefined; const again = parts.filter(p => p.every(x => !answers.has(x.name))); done -= again.flat().length; await Promise.all(again.map(ask)); }   // the ones that got no answer, once more

  let items = sortedItems(todo, answers), asked = false; const same: Same[] = [];
  const others = list.places.filter(p => !open(p)), all: Item[] = [...items, ...others.map(asItem)].slice(0, COMPARED);
  const fixed = (i: number) => { if (items[i]?.of) return true; const r = i >= items.length ? others[i - items.length].rule : null; return !!r && !r.by; };
  if (all.length > 1 && !(off && !items.length)) {
    const { joins, off: none } = await api<{ joins: Join[]; off?: Off }>('places/same', { body: { places: all.map((x, i) => ({ name: x.label, category: x.category ?? 'Uncategorized', ...(fixed(i) ? { fixed: true } : {}) })) }, asks: true }).catch(() => ({ joins: [], off: 'away' as const }));
    asked = !none && config().sorting.ai;
    for (const j of joins) if (j.ask) { const names = j.places.map(i => all[i].label), k = key(names); if (!list.apart?.includes(k)) same.push({ key: k, label: j.label, places: names, pattern: '' }); }
    items = joinedItems(items, all, joins);
  }
  if (items.length) await api('places/sorted', { body: { items } });
  return { sorted: items.filter(x => x.category).length, same, asked, ...(off ? { off } : {}) };
}

let busy = false;
/** The same, for a few new places, while the app is open: nobody has to ask for it. */
export async function sortQuietly(): Promise<void> {
  if (busy || document.hidden) return;
  busy = true;
  try { const d = await api<PlaceList>('places'), all = toDo(d), few = all <= AT_ONCE * 2, n = few ? all : unsorted(d); if (n && n <= AT_ONCE * 2) { const r = await sortPlaces(d, () => {}, few); if (r.sorted) dispatchEvent(new Event('millim:refresh')); } } catch { /* the server does it within the hour */ } finally { busy = false; }
}
