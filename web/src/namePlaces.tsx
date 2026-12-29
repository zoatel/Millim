// "What are these places?" The ones paid most, one at a time: one tap on a category names every payment there, past
// and future. Used by the setup, the Places screen and Review. Answers are saved in the background, in order.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Check, Store } from 'lucide-preact';
import { api, type ApiError, type Place, type PlaceList } from './api.ts';
import { cairoToday, cur, onDay, SHORT, wholeSigned } from './format.ts';
import { Empty, ErrorLine, SkeletonRows, Tile, toast, useApi } from './ui.tsx';
import { CATEGORY_CHOICES } from './categories.ts';
import { suggestCategory } from '../../src/categorize/suggest.ts';

export const PLACE_CATEGORIES = CATEGORY_CHOICES.filter(c => !['Sent via InstaPay', 'Family', 'Wallet top-ups', 'Paid back by friends', 'Household'].includes(c));
const CHOICES = PLACE_CATEGORIES.filter(c => !['Uncategorized', 'Cash', 'Bank Fees'].includes(c));

// ---- saving, without making anyone wait ----
type Change = { previousLabel?: string; label: string; names: string[]; category?: string; patterns?: string[] };
type Job = { save: Change } | { remove: string } | { apart: string };
const jobs: Job[] = [];
let running: Promise<void> | null = null;
/** Everything answered so far is on the server. Choices made while a save is on its way go together in the next one. */
export const placesSaved = () => running ?? (jobs.length ? run() : Promise.resolve());
function run(): Promise<void> {
  return (running ??= (async () => {
    try {
      while (jobs.length) {
        const saves = jobs.findIndex(j => !('save' in j)), batch = jobs.slice(0, saves === 0 ? 1 : saves < 0 ? 50 : Math.min(saves, 50)), first = batch[0];
        try {
          if ('save' in first) await api('places', { body: { places: batch.map(j => (j as { save: Change }).save) } });
          else if ('remove' in first) await api(`places?label=${encodeURIComponent(first.remove)}`, { method: 'DELETE' }).catch(e => { if (e.status !== 404) throw e; });
          else await api('places/apart', { body: { key: first.apart } });
        } catch (e) { if ((e as ApiError).status === 400) jobs.splice(0, batch.length); throw e; } // refused for good: it doesn't hold up the rest
        jobs.splice(0, batch.length);
      }
    } finally { running = null; }
    dispatchEvent(new Event('millim:refresh'));
  })());
}
const attempt = (): void => { run().catch((e: ApiError) => toast(e.status ? e.message : "Couldn't save. Check your connection.", jobs.length ? { name: 'Try again', run: attempt } : undefined)); };
const queue = (...js: Job[]) => { jobs.push(...js); attempt(); };

interface Card { name: string; names: string[]; count: number; spent: number; last: string; raw: string[]; patterns?: string[]; label?: string }
const asCard = (p: Place): Card => ({ name: p.name, names: p.rule?.match ?? p.names, count: p.count, spent: p.spent, last: p.last, raw: p.raw, patterns: p.rule?.patterns, label: p.rule?.label });
const times = (n: number) => (n === 1 ? 'Once' : `${n} times`);

/** How many places still need something, for the notices that lead here. */
export const toName = (d?: PlaceList) => ({ places: (d?.places ?? []).filter(p => p.category === 'Uncategorized').length, same: d?.same?.length ?? 0 });

export function NamePlaces({ onDone, done }: { onDone: () => void; done: string }) {
  const { data, error, loading, reload } = useApi<PlaceList>('places');
  // the list is taken once: answers change it here, not the reloads in between
  const [first, setFirst] = useState<PlaceList | null>(null);
  if (data && !first) setFirst(data);
  return first ? <Cards list={first} onDone={onDone} done={done} />
    : error ? <ErrorLine error={error} retry={reload} /> : loading ? <section class="card"><SkeletonRows n={4} /></section> : null;
}

function Cards({ list, onDone, done }: { list: PlaceList; onDone: () => void; done: string }) {
  const total = list.places.reduce((t, p) => t + p.count, 0);
  const [cards, setCards] = useState<Card[]>(() => list.places.filter(p => p.category === 'Uncategorized').map(asCard).sort((a, b) => b.count - a.count || b.spent - a.spent));
  const [same, setSame] = useState(() => (list.same ?? []));
  const [skipped, setSkipped] = useState<string[]>([]);
  const [rest, setRest] = useState(false); // also the ones paid once
  const [label, setLabel] = useState<string | null>(null);
  const left = cards.filter(c => !skipped.includes(c.name)), often = left.filter(c => c.count > 1);
  const q = same[0], c = rest || often.length ? (often[0] ?? left[0]) : undefined;
  const missing = cards.reduce((t, x) => t + x.count, 0), share = total ? Math.round(100 * (total - missing) / total) : 100;
  const find = useMemo(() => new Map(list.places.map(p => [p.name, p])), [list]);

  // the next one appears under the finger: the second half of a double tap isn't an answer to it
  const shown = useRef(0), tooSoon = () => performance.now() - shown.current < 350;
  const answer = (yes: boolean) => {
    if (tooSoon()) return;
    setSame(same.slice(1));
    const back = () => setSame(now => [q, ...now.filter(x => x !== q)]);
    if (!yes) { queue({ apart: q.key }); toast('Kept as different places', { name: 'Undo', run: back }); return; }
    const group = q.places.map(n => find.get(n)!).filter(Boolean), known = group.find(p => p.category !== 'Uncategorized')?.category;
    const one: Card = { name: q.label, names: [...new Set(group.flatMap(p => p.rule?.match ?? p.names))], count: group.reduce((t, p) => t + p.count, 0), spent: group.reduce((t, p) => t + p.spent, 0), last: group.map(p => p.last).sort().at(-1) ?? '',
      raw: group.flatMap(p => p.raw), patterns: [...new Set([...group.flatMap(p => p.rule?.patterns ?? []), q.pattern])], label: q.label };
    const rule = group.find(p => p.rule)?.rule;
    queue({ save: { previousLabel: rule?.label, label: one.name, names: one.names, patterns: one.patterns, ...(known ? { category: known } : {}) } });
    const others = cards.filter(x => !q.places.includes(x.name));
    setCards(known ? others : [...others, one].sort((a, b) => b.count - a.count || b.spent - a.spent));
    toast(`${one.name}: one place`, { name: 'Undo', run: () => {
      queue({ remove: one.name }, ...(rule ? [{ save: { label: rule.label, names: rule.match, patterns: rule.patterns ?? [], ...(rule.category ? { category: rule.category } : {}) } }] : []));
      setCards(cards); back();
    } });
  };
  const choose = (category: string) => {
    if (!c || tooSoon()) return;
    const name = label?.trim() || c.name;
    queue({ save: { previousLabel: c.label, label: name, names: c.names, category, ...(c.patterns ? { patterns: c.patterns } : {}) } });
    setCards(cards.filter(x => x !== c)); setLabel(null);
    toast(`${name}: ${SHORT[category] ?? category}`, { name: 'Undo', run: () => { queue({ remove: name }); setCards(now => [c, ...now.filter(x => x.name !== c.name)]); } });
  };

  // the button that was pressed is gone with its card: the keyboard and a screen reader go on with the next one
  const box = useRef<HTMLDivElement>(null), at = q?.key ?? c?.name ?? '', was = useRef(at);
  useEffect(() => { if (at !== was.current) { was.current = at; shown.current = performance.now(); if (document.activeElement === document.body) box.current?.querySelector<HTMLElement>('.card')?.focus({ preventScroll: true }); } }, [at]);

  const guess = c && suggestCategory(c.name, ...c.raw);
  return (
    <div class="name-places" ref={box}>
      {total > 0 && <div class="share"><p class="sub"><b class="num">{share}%</b> of your payments have a category</p><span class="bar"><i style={{ width: `${share}%` }} /></span></div>}
      {q ? (
        <section class="card one" key={q.key} tabIndex={-1} aria-label="Are these the same place?">
          <h2>Are these the same place?</h2>
          <ul class="name-list">{q.places.map(n => <li key={n}><span class="t" dir="auto">{n}</span><span class="sub">{times(find.get(n)?.count ?? 1)}</span></li>)}</ul>
          <div class="stack"><button class="btn primary full" onClick={() => answer(true)}>Yes, one place</button><button class="btn ghost full" onClick={() => answer(false)}>No, they're different</button></div>
        </section>
      ) : c ? (
        <section class="card one" key={c.name} tabIndex={-1} aria-label={c.name}>
          <div class="entry-top"><span class="ic lg plain"><Store size={24} aria-hidden="true" /></span>
            <input class="place-name" dir="auto" maxLength={80} aria-label="Name" value={label ?? c.name} onInput={e => setLabel((e.target as HTMLInputElement).value)} enterKeyHint="done" onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
            <p class="sub num">{c.count === 1 && c.last ? `Once, ${onDay(c.last.slice(0, 10), cairoToday())}` : times(c.count)} · {wholeSigned(c.spent)} {cur()}</p></div>
          {guess && <button class="btn primary full" onClick={() => choose(guess)}>Yes, it's {SHORT[guess] ?? guess}</button>}
          <div class="picks cats" role="group" aria-label="What does it count as?">{CHOICES.filter(x => x !== guess).map(x => (
            <button type="button" key={x} class="pick" onClick={() => choose(x)}><Tile category={x} /><span>{SHORT[x] ?? x}</span></button>))}</div>
          <button class="btn ghost full" onClick={() => { if (tooSoon()) return; setSkipped([...skipped, c.name]); setLabel(null); }}>I'm not sure, skip it</button>
        </section>
      ) : (
        <section class="card" tabIndex={-1}><Empty icon={<Check size={26} aria-hidden="true" />} hue={152} title={left.length ? 'The main ones are done' : 'All done'}>
          {left.length ? `${left.length === 1 ? 'One more place was' : `${left.length} more places were`} paid only once.` : skipped.length ? 'You can name the ones you skipped later, in Places.' : 'Every place has a category.'}</Empty>
          {left.length > 0 && <button class="btn full" onClick={() => setRest(true)}>Name those too</button>}</section>
      )}
      <button class={`btn full${q || c ? '' : ' primary'}`} onClick={() => { if (!jobs.length) document.querySelector('.toast')?.remove(); placesSaved().catch(() => {}); onDone(); }}>{done}</button>
    </div>
  );
}
