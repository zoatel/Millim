// "What are these places?" Millim sorts them by itself (sorting.ts), you look the list over, and only what nobody could tell
// is asked, one at a time, the main ones first. Every answer counts for each payment there, past and future. Used by the
// setup, the Places screen and Review. Answers are saved in the background, in order.
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Check, ChevronRight, Pencil } from 'lucide-preact';
import { api, type ApiError, type Place, type PlaceList } from './api.ts';
import { cairoToday, cur, onDay, SHORT, wholeSigned } from './format.ts';
import { ActBar, CatPicks, Empty, ErrorLine, Progress, Rows, Sheet, SkeletonRows, TickRow, Tile, toast, useApi } from './ui.tsx';
import { CATEGORY_CHOICES } from './categories.ts';
import { suggestCategory } from '../../src/categorize/suggest.ts';
import { sortPlaces, toDo, unsorted, type Result, type Same, type Step } from './sorting.ts';

export const PLACE_CATEGORIES = CATEGORY_CHOICES.filter(c => !['Sent via InstaPay', 'Family', 'Wallet top-ups', 'Paid back by friends', 'Household'].includes(c));
const CHOICES = PLACE_CATEGORIES.filter(c => !['Uncategorized', 'Cash', 'Bank Fees'].includes(c));

// ---- saving, without making anyone wait ----
type Change = { previousLabel?: string; label: string; names: string[]; category?: string; patterns?: string[]; amount?: number; exact?: boolean };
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

interface Card { name: string; names: string[]; count: number; spent: number; last: string; raw: string[]; patterns?: string[]; label?: string; maybe?: string[] }
const asCard = (p: Place): Card => ({ name: p.name, names: p.rule?.match ?? p.names, count: p.count, spent: p.spent, last: p.last, raw: p.raw, patterns: p.rule?.patterns, label: p.rule?.label, maybe: p.rule?.maybe });
const times = (n: number) => (n === 1 ? 'Once' : `${n} times`);

/** What still needs something, for the notices that lead here: new places to sort, and the ones worth a question (paid more than once). */
export const toName = (d?: PlaceList) => ({ fresh: unsorted(d), places: (d?.places ?? []).filter(p => p.category === 'Uncategorized' && p.rule && p.count > 1).length, same: d?.same?.length ?? 0 });
export const toNameWords = (t: ReturnType<typeof toName>) => (t.fresh ? `Sort ${t.fresh} new ${t.fresh === 1 ? 'place' : 'places'}` : t.places ? `${t.places} ${t.places === 1 ? 'place needs' : 'places need'} a category` : 'Some names may be the same place');

/** `find`: also look for places that are the same, when nothing new is there to sort. */
export function NamePlaces({ onDone, done, find }: { onDone: () => void; done: string; find?: boolean }) {
  const { data, error, loading, reload } = useApi<PlaceList>('places');
  // the list is taken once: answers change it here, not the reloads in between
  const [list, setList] = useState<PlaceList | null>(null), [step, setStep] = useState<Step | null>(null);
  const [result, setResult] = useState<Result | null>(null), [asking, setAsking] = useState(false);
  const started = useRef(false);
  useEffect(() => {
    if (!data || started.current) return;
    started.current = true;
    const total = toDo(data);
    if (!total && !find) { setList(data); setAsking(true); return; }
    setStep({ done: 0, total, latest: [] });
    (async () => {
      const r = await sortPlaces(data, setStep), now = await api<PlaceList>('places'), has = new Set(now.places.map(p => p.name));
      // what the AI found, ticked, then what only looks alike by its letters
      const found = r.same.filter(q => q.places.every(n => has.has(n)));
      const count = new Map(now.places.map(p => [p.name, p.count])), often = (q: Same) => q.places.reduce((t, n) => t + (count.get(n) ?? 0), 0) > 2;
      setList({ ...now, same: [...found, ...now.same.filter(q => !found.some(f => q.places.every(n => f.places.includes(n)))).map((q): Same => ({ ...q, no: r.asked })).filter(q => !q.no || often(q))] });
      setResult(r); setStep(null); if (!r.sorted) setAsking(true);
      dispatchEvent(new Event('millim:refresh'));
    })().catch((e: ApiError) => { toast(e.message); setList(data); setStep(null); setAsking(true); });
  }, [data]);
  if (step) return <Sorting step={step} />;
  if (!list) return error ? <ErrorLine error={error} retry={reload} /> : loading ? <section class="card"><SkeletonRows n={4} /></section> : null;
  return asking ? <Cards list={list} off={result?.off} onDone={onDone} done={done} /> : <Look list={list} result={result!} onChange={setList} onAsk={() => { setAsking(true); scrollTo(0, 0); }} onDone={onDone} done={done} />;
}

/** While it works: how far it is, and the last few it sorted. */
function Sorting({ step }: { step: Step }) {
  const share = step.total ? Math.round(100 * step.done / step.total) : 100, joining = step.done >= step.total;
  return (
    <section class="card one sorting" aria-busy="true">
      <div><h2>{joining ? 'Putting names together' : `Sorting ${step.total} ${step.total === 1 ? 'place' : 'places'}`}</h2><p class="sub">{joining ? 'Different spellings and branches of one shop become one place.' : step.done ? `${step.done} done` : 'This takes about half a minute.'}</p></div>
      <span class={`bar${joining ? ' waiting' : ''}`} role="progressbar" aria-label="Sorting" aria-valuenow={joining ? undefined : share}><i style={{ width: `${Math.max(4, share)}%` }} /></span>
      {!step.latest.length && !joining ? <SkeletonRows n={4} /> : <ul class="rows latest" aria-hidden="true">{step.latest.map(x => <li key={x.name} class="tx"><Tile category={x.category} /><span class="tx-main"><span class="name" dir="auto">{x.name}</span><span class="sub">{SHORT[x.category] ?? x.category}</span></span></li>)}</ul>}
    </section>
  );
}

/** Everything that has a category, by category: one look instead of a question for each. */
function Look({ list, result, onChange, onAsk, onDone, done }: { list: PlaceList; result: Result; onChange: (l: PlaceList) => void; onAsk: () => void; onDone: () => void; done: string }) {
  const [open, setOpen] = useState<string | null>(null), [place, setPlace] = useState<Place | null>(null);
  const known = list.places.filter(p => p.category && p.category !== 'Uncategorized'), left = toAsk(list.places.filter(p => p.category === 'Uncategorized').map(asCard)).length + (list.same.length ? 1 : 0);
  const by = [...new Set(known.map(p => p.category))].map(category => { const places = known.filter(p => p.category === category).sort((a, b) => b.spent - a.spent); return { category, places, spent: places.reduce((t, p) => t + p.spent, 0) }; }).sort((a, b) => b.spent - a.spent);
  const move = (p: Place, category: string) => {
    queue({ save: { previousLabel: p.rule?.label, label: p.name, names: p.rule?.match ?? p.names, category } });
    onChange({ ...list, places: list.places.map(x => (x === p ? { ...x, category } : x)) }); setPlace(null);
    toast(`${p.name}: ${SHORT[category] ?? category}`, { name: 'Undo', run: () => { queue({ save: { previousLabel: p.name, label: p.name, names: p.rule?.match ?? p.names, category: p.category } }); onChange(list); } });
  };
  const inside = by.find(g => g.category === open);
  return (
    <div class="name-places">
      <section class="card">
        <div class="look-top"><h2>{known.length} of {list.places.length} places are sorted</h2><p class="sub">Tap a category to check what's in it.</p></div>
        <ul class="rows">{by.map(g => <li key={g.category}><button class="tx" onClick={() => setOpen(g.category)}><Tile category={g.category} />
          <span class="tx-main"><span class="name">{SHORT[g.category] ?? g.category}</span><span class="sub" dir="auto">{g.places.slice(0, 3).map(p => p.name).join(', ')}</span></span>
          <span class="sub num">{g.places.length}</span><ChevronRight size={18} class="faint" aria-hidden="true" /></button></li>)}</ul>
      </section>
      {result.off && <p class="note">{OFF[result.off]}</p>}
      <ActBar>{left > 0 ? <><button class="btn ghost" onClick={onDone}>Not now</button><button class="btn primary" onClick={onAsk}>{left === 1 ? 'Answer 1 question' : `Answer ${left} questions`}</button></>
        : <button class="btn primary" onClick={onDone}>{done}</button>}</ActBar>
      {inside && !place && <Sheet title={SHORT[inside.category] ?? inside.category} onClose={() => setOpen(null)}>
        <Rows items={inside.places} first={30} noun="places">{p => <li key={p.name}><button class="tx" onClick={() => setPlace(p)}><span class="tx-main"><span class="name" dir="auto">{p.name}</span><span class="sub">{times(p.count)}</span></span><span class="num w500">{wholeSigned(p.spent)}</span></button></li>}</Rows></Sheet>}
      {place && <Sheet title={place.name} onClose={() => setPlace(null)}>
        <p class="intro">{times(place.count)}, {wholeSigned(place.spent)} {cur()}.{place.raw[0] && <> The bank writes it <bdi>{place.raw[0]}</bdi>.</>}</p>
        <CatPicks label="Counts as" value={place.category} options={CHOICES} onPick={c => (c === place.category ? setPlace(null) : move(place, c))} /></Sheet>}
    </div>
  );
}
const OFF = { limit: "Today's free allowance for sorting is used up. Millim does the rest by itself tomorrow.", away: 'Some places had to wait. Millim sorts them by itself in the next hours.' };

/** Names that look like one place, all in one list: ticked when Millim is sure of it. */
function Together({ same, count, onDone, later }: { same: Same[]; count: (name: string) => number; onDone: (yes: Same[], no: Same[]) => void; later: ComponentChildren }) {
  const [on, setOn] = useState(() => new Set(same.filter(q => !q.no).map(q => q.key))), n = on.size;
  const flip = (k: string) => { const next = new Set(on); if (!next.delete(k)) next.add(k); setOn(next); };
  if (same.length === 1) return (
    <><section class="card one" tabIndex={-1} aria-label="Are these the same place?">
      <h2>Are these the same place?</h2>
      <ul class="name-list">{same[0].places.map(n => <li key={n}><span class="t" dir="auto">{n}</span><span class="sub">{times(count(n))}</span></li>)}</ul>
      <div class="stack"><button class="btn primary full" onClick={() => onDone(same, [])}>Yes, one place</button><button class="btn ghost full" onClick={() => onDone([], same)}>No, they're different</button></div>
    </section><ActBar>{later}</ActBar></>
  );
  return (
    <><section class="card one" tabIndex={-1} aria-label="Which of these are one place?">
      <div><h2>Which of these are one place?</h2><p class="sub">Tick the ones that are the same shop.</p></div>
      <ul class="rows">{same.map(q => <TickRow key={q.key} on={on.has(q.key)} onFlip={() => flip(q.key)} name={q.label} sub={`${q.places.join(', ')} · ${times(q.places.reduce((t, p) => t + count(p), 0))}`} />)}</ul>
    </section>
    <ActBar>{later}<button class="btn primary" onClick={() => onDone(same.filter(q => on.has(q.key)), same.filter(q => !on.has(q.key)))}>{n ? `Put ${n} together` : 'They\'re all different'}</button></ActBar></>
  );
}

/** What's worth a question: the places paid most often or most, a few at a time. The rest can wait in Places. */
const FEW = 8;
const byWeight = (a: Card, b: Card) => b.count - a.count || b.spent - a.spent;
const toAsk = (cards: Card[]) => { const often = cards.filter(c => c.count > 1).sort(byWeight); return (often.length ? often : [...cards].sort((a, b) => b.spent - a.spent)).slice(0, FEW); };

function Cards({ list, off, onDone, done }: { list: PlaceList; off?: Result['off']; onDone: () => void; done: string }) {
  const [cards, setCards] = useState<Card[]>(() => list.places.filter(p => p.category === 'Uncategorized').map(asCard).sort(byWeight));
  const [same, setSame] = useState<Same[]>(() => list.same ?? []);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [first] = useState(() => new Set(toAsk(cards).map(c => c.name)));
  const [rest, setRest] = useState(false); // also the ones that matter less
  const [label, setLabel] = useState<string | null>(null);   // the name while you change it
  const [count, setCount] = useState(0);                     // questions answered or skipped
  const left = cards.filter(c => !skipped.includes(c.name));
  const q = same.length > 0, c = left.find(x => rest || first.has(x.name));
  const more = left.filter(x => rest || first.has(x.name)).length + (q ? 1 : 0);
  const find = useMemo(() => new Map(list.places.map(p => [p.name, p])), [list]), pen = useRef<HTMLInputElement>(null), naming = label !== null;
  useLayoutEffect(() => { if (naming) pen.current?.focus(); }, [naming]);

  // the next one appears under the finger: the second half of a double tap isn't an answer to it
  const shown = useRef(0), tooSoon = () => performance.now() - shown.current < 350;
  /** The ticked ones become one place each, the others are kept apart: one tap for all of them. */
  const together = (yes: Same[], no: Same[]) => {
    if (tooSoon()) return;
    const made = yes.map(q => {
      const group = q.places.map(n => find.get(n)!).filter(Boolean), known = group.find(p => p.category !== 'Uncategorized')?.category;
      const one: Card = { name: q.label, names: [...new Set(group.flatMap(p => p.rule?.match ?? p.names))], count: group.reduce((t, p) => t + p.count, 0), spent: group.reduce((t, p) => t + p.spent, 0), last: group.map(p => p.last).sort().at(-1) ?? '',
        raw: group.flatMap(p => p.raw), patterns: [...new Set([...group.flatMap(p => p.rule?.patterns ?? []), q.pattern])].filter(Boolean), label: q.label };
      return { one, known, rules: group.flatMap(p => (p.rule ? [p.rule] : [])) };
    });
    queue(...made.map(({ one, known, rules }) => ({ save: { previousLabel: rules[0]?.label, label: one.name, names: one.names, patterns: one.patterns, ...(known ? { category: known } : {}) } })), ...no.map(q => ({ apart: q.key })));
    const names = new Set(yes.flatMap(q => q.places)), open = made.filter(m => !m.known).map(m => m.one);
    open.forEach(x => first.add(x.name)); setCards([...cards.filter(x => !names.has(x.name)), ...open].sort(byWeight)); setSame([]); setCount(n => n + 1);
    toast(yes.length ? `${yes.length === 1 ? made[0].one.name : `${yes.length} places`} put together` : 'Kept as different places', { name: 'Undo', run: () => {
      queue(...made.map(m => ({ remove: m.one.name })), ...made.flatMap(m => m.rules.map(({ label, match, patterns, category, amount, exact }) => ({ save: { label, names: match, patterns: patterns ?? [], ...(category ? { category } : {}), ...(amount ? { amount } : {}), ...(exact ? { exact } : {}) } }))));
      setCards(cards); setSame(same); setCount(n => n - 1);
    } });
  };
  const choose = (category: string) => {
    if (!c || tooSoon()) return;
    const name = label?.trim() || c.name;
    queue({ save: { previousLabel: c.label, label: name, names: c.names, category, ...(c.patterns ? { patterns: c.patterns } : {}) } });
    setCards(cards.filter(x => x !== c)); setLabel(null); setCount(n => n + 1);
    toast(`${name}: ${SHORT[category] ?? category}`, { name: 'Undo', run: () => { queue({ remove: name }); setCards(now => [c, ...now.filter(x => x.name !== c.name)]); setCount(n => n - 1); } });
  };

  const skip = () => { if (!c || tooSoon()) return; setSkipped([...skipped, c.name]); setLabel(null); setCount(n => n + 1); };
  const leave = () => { if (!jobs.length) document.querySelector('.toast')?.remove(); placesSaved().catch(() => {}); onDone(); };
  const later = <button class="btn ghost" onClick={leave}>Finish later</button>;

  // the button that was pressed is gone with its card: the keyboard and a screen reader go on with the next one
  const box = useRef<HTMLDivElement>(null), at = q ? 'same' : c?.name ?? '', was = useRef(at);
  useEffect(() => { if (at !== was.current) { was.current = at; shown.current = performance.now(); if (document.activeElement === document.body) box.current?.querySelector<HTMLElement>('.card')?.focus({ preventScroll: true }); } }, [at]);

  const guess = c && suggestCategory(c.name, ...c.raw), guesses = c?.maybe?.length ? c.maybe : guess ? [guess] : [];
  return (
    <div class="name-places" ref={box}>
      {(q || c) && <Progress at={count + 1} of={count + more} />}
      {q ? (
        <Together same={same} count={n => find.get(n)?.count ?? 1} onDone={together} later={later} />
      ) : c ? (
        <section class="card one ask" key={c.name} tabIndex={-1} aria-label={c.name}>
          <div class="entry-top">{label === null
            ? <h2 class="with-pen"><span dir="auto">{c.name}</span><button class="icon-btn" aria-label={`Change the name ${c.name}`} onClick={() => setLabel(c.name)}><Pencil size={16} aria-hidden="true" /></button></h2>
            : <input class="control place-name" dir="auto" maxLength={80} aria-label="Name" value={label} ref={pen} onInput={e => setLabel((e.target as HTMLInputElement).value)} enterKeyHint="done" onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />}
            <p class="sub num">{c.count === 1 && c.last ? `Once, ${onDay(c.last.slice(0, 10), cairoToday())}` : times(c.count)}, {wholeSigned(c.spent)} {cur()}</p></div>
          <div class="ask-what"><h3 class="sheet-h">What is it?</h3>
          {guesses.length > 0 && <div class="stack">{guesses.slice(0, 2).map((g, i) => <button key={g} class={`btn full${i || guesses.length > 1 ? '' : ' primary'}`} onClick={() => choose(g)}>{guesses.length > 1 ? '' : "Yes, it's "}{SHORT[g] ?? g}</button>)}</div>}
          <CatPicks label="What does it count as?" options={CHOICES.filter(x => !guesses.slice(0, 2).includes(x))} onPick={choose} /></div>
        </section>
      ) : (
        <section class="card" tabIndex={-1}><Empty icon={<Check size={26} aria-hidden="true" />} hue={152} title={left.length ? 'The main ones are done' : 'All done'}>
          {left.length ? `${left.length === 1 ? 'One small place is' : `${left.length} smaller places are`} left. They can wait.` : skipped.length ? 'You can name the ones you skipped later, in Places.' : 'Every place has a category.'}</Empty>
          {off && <p class="note">{OFF[off]}</p>}
          {left.length > 0 && <button class="btn full" onClick={() => setRest(true)}>Name those too</button>}</section>
      )}
      {!q && <ActBar>{c ? <>{later}<button class="btn" onClick={skip}>Skip</button></> : <button class="btn primary" onClick={leave}>{done}</button>}</ActBar>}
    </div>
  );
}
