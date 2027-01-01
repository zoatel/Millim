// "Who are these people?" Names from your transfers: who they probably are, all in one list to confirm, then a question for
// the ones who only ever sent you money. What a friend sends you is paying you back, so it lowers your spending; from anyone
// else it's income. Used by the setup, People and Review. The guessing is in src/ledger/who.ts; names never leave your Millim.
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Briefcase, Check, HandCoins, Landmark, Users } from 'lucide-preact';
import { api, type ApiError, type People, type Person, type Relation } from './api.ts';
import { cairoToday, cur, onDay, whole } from './format.ts';
import { ActBar, Avatar, Empty, ErrorLine, Progress, SkeletonRows, TickRow, toast, useApi } from './ui.tsx';
import { whoIsWho, type Someone } from '../../src/ledger/who.ts';
import { nameLetters } from '../../src/ledger/rules.ts';

export const MY_ACCOUNT = 'My other account';

/** Everyone you haven't said anything about, with a guess or to be asked. */
const worked = new WeakMap<People, ReturnType<typeof whoIsWho>>();   // once for each answer of the server, not for each time a screen is drawn
export function strangers(d?: People): ReturnType<typeof whoIsWho> {
  if (!d) return { guesses: [], ask: [] };
  let s = worked.get(d);
  if (!s) worked.set(d, s = whoIsWho(d.unknown, d.people, { me: d.me, skipped: d.skipped, seen: [...d.people.flatMap(p => p.names), ...d.unknown] }));
  return s;
}
/** For the notices that lead here: a guess to confirm, or someone who sent you money more than once. */
export const toMeet = (d?: People) => { const s = strangers(d); return s.guesses.length + s.ask.filter(p => p.inCount > 1).length; };
export const toMeetWords = (n: number) => (n === 1 ? 'Who is this new person?' : `Who are these ${n} people?`);

// ---- saving, without making anyone wait: one at a time, in order ----
type Rule = { label: string; as: Relation; match: string[]; category?: string; tags?: string[]; previousLabel?: string };
type Change = { people: (Rule | { into: string; match: string[] })[]; remove?: string[]; skip?: string[]; ask?: string[] };
const jobs: Change[] = [];
let running: Promise<void> | null = null;
export const peopleSaved = () => running ?? (jobs.length ? run() : Promise.resolve());
function run(): Promise<void> {
  return (running ??= (async () => {
    try {
      while (jobs.length) {
        try { await api('people', { body: jobs[0] }); } catch (e) { if ((e as ApiError).status === 400) jobs.shift(); throw e; }   // refused for good: it doesn't hold up the rest
        jobs.shift();
      }
    } finally { running = null; }
    dispatchEvent(new Event('millim:refresh'));
  })());
}
const attempt = (): void => { run().catch((e: ApiError) => toast(e.status ? e.message : "Couldn't save. Check your connection.", jobs.length ? { name: 'Try again', run: attempt } : undefined)); };
const queue = (c: Change) => { jobs.push(c); attempt(); };

const GROUPS: { id: string; title: string; about: string; has: (p: Someone) => boolean }[] = [
  { id: 'own', title: 'You', about: "Moving money to your own account isn't spending.", has: p => p.as === 'own' && !p.known },
  { id: 'family', title: 'Family', about: 'Their names continue like yours.', has: p => p.as === 'family' && !p.known },
  { id: 'friend', title: 'Friends', about: 'What they send you lowers your spending.', has: p => p.as === 'friend' && !p.known },
  { id: 'known', title: 'People you already have', about: 'The bank wrote their name another way.', has: p => !!p.known },
];
const transfers = (n: number) => `${n} ${n === 1 ? 'transfer' : 'transfers'}`;
const facts = (p: Someone) => [p.inCount ? `Sent you ${whole(p.in)}` : '', p.outCount ? `you sent ${whole(p.out)}` : ''].filter(Boolean).join(', ').replace(/^y/, 'Y');
const FEW = 8;
const round = (hue: number, icon: ComponentChildren) => <span class="ic" style={{ '--h': hue } as Record<string, number>}>{icon}</span>;
/** What someone who sent you money can be, and what that means for the numbers. */
const ANSWERS: { as: Relation; name: string; means: string; hue: number; icon: typeof Users }[] = [
  { as: 'friend', name: 'A friend', means: 'Paying me back, so I spent less', hue: 125, icon: HandCoins },
  { as: 'family', name: 'Family', means: 'Money from home', hue: 14, icon: Users },
  { as: 'own', name: 'Me, from another bank', means: 'Only moved, so it counts as nothing', hue: 190, icon: Landmark },
  { as: 'other', name: 'Someone else', means: 'It counts as income', hue: 152, icon: Briefcase },
];

export function Meet({ onDone, done }: { onDone: () => void; done: string }) {
  const { data, error, loading, reload } = useApi<People>('people');
  // the list is taken once: answers change it here, not the reloads in between
  const [list, setList] = useState<{ guesses: Someone[]; ask: Someone[]; people: Person[] } | null>(null);
  useEffect(() => { if (data && !loading && !list) setList({ ...strangers(data), people: data.people }); }, [data, loading]);
  if (!list) return error ? <ErrorLine error={error} retry={reload} /> : <section class="card"><SkeletonRows n={4} /></section>;
  return <Known key="list" {...list} onDone={onDone} done={done} />;
}

function Known({ guesses, ask, people, onDone, done }: { guesses: Someone[]; ask: Someone[]; people: Person[]; onDone: () => void; done: string }) {
  const [asking, setAsking] = useState(!guesses.length);
  const [on, setOn] = useState(() => new Set(guesses)), flip = (p: Someone) => { const next = new Set(on); if (!next.delete(p)) next.add(p); setOn(next); };
  const [left, setLeft] = useState(ask), [count, setCount] = useState(0), [rest, setRest] = useState(false);
  const labels = useRef(new Set(people.map(p => p.label)));
  const box = useRef<HTMLDivElement>(null), shown = useRef(0), tooSoon = () => performance.now() - shown.current < 350;   // the second half of a double tap isn't an answer

  /** A name nobody else here has: two people can be called the same. */
  const nameFor = (p: Someone, as: Relation) => {
    const name = as === 'own' ? MY_ACCOUNT : p.call; let label = name;
    for (let n = 2; labels.current.has(label); n++) label = `${name} ${n}`;
    labels.current.add(label); return label;
  };
  const save = () => {
    const yes = guesses.filter(p => on.has(p)), no = guesses.filter(p => !on.has(p)), known = yes.filter(p => p.known), before = people.filter(x => known.some(p => p.known === x.label));
    // all your own accounts are one: it's always you
    const mine = yes.filter(p => p.as === 'own' && !p.known), made: Rule[] = yes.filter(p => !p.known && p.as !== 'own').map(p => ({ label: nameFor(p, p.as!), as: p.as!, match: p.names }));
    if (mine.length) made.unshift({ label: nameFor(mine[0], 'own'), as: 'own', match: mine.flatMap(p => p.names) });
    if (yes.length) {
      queue({ people: [...made, ...known.map(p => ({ into: p.known!, match: p.names }))] });
      toast(`${yes.length === 1 ? '1 person' : `${yes.length} people`} saved`, { name: 'Undo', run: () => {
        queue({ remove: made.map(m => m.label), people: before.map(({ label, as, match, category, tags }) => ({ previousLabel: label, label, as, match, tags, ...(category ? { category } : {}) })) });
        made.forEach(m => labels.current.delete(m.label)); setLeft(ask); setAsking(false); scrollTo(0, 0);
      } });
    }
    setLeft([...no.filter(p => p.inCount || p.as !== 'friend'), ...ask]); setAsking(true); shown.current = performance.now(); scrollTo(0, 0);
  };

  const first = useMemo(() => new Set([...guesses, ...ask.slice(0, FEW)]), [guesses, ask]);
  const p = left.find(x => rest || first.has(x)), total = left.filter(x => rest || first.has(x)).length;
  const answer = (as: Relation | null) => {
    if (!p || tooSoon()) return;
    const one = p, label = as && nameFor(one, as);
    queue(label ? { people: [{ label, as, match: one.names }] } : { people: [], skip: one.names });
    setLeft(left.filter(x => x !== one)); setCount(count + 1);
    toast(label ? `${one.call}: ${WORDS[as]}` : "Skipped. Millim won't ask again.", { name: 'Undo', run: () => {
      queue(label ? { people: [], remove: [label] } : { people: [], ask: one.names });
      if (label) labels.current.delete(label); setLeft(now => [one, ...now.filter(x => x !== one)]); setCount(n => n - 1);
    } });
  };
  // the button that was pressed is gone with its card: the keyboard and a screen reader go on with the next one
  const at = asking ? p?.name ?? '' : 'list', was = useRef(at);
  useEffect(() => { if (at !== was.current) { was.current = at; shown.current = performance.now(); if (document.activeElement === document.body) box.current?.querySelector<HTMLElement>('.card')?.focus({ preventScroll: true }); } }, [at]);

  const leave = () => { if (!jobs.length) document.querySelector('.toast')?.remove(); peopleSaved().catch(() => {}); onDone(); };
  return (
    <div class="name-places" ref={box}>
      {!asking ? <>
        <p class="lead-in">Untick anyone who isn't right. Past transfers change too.</p>
        {GROUPS.map(g => { const some = guesses.filter(g.has); return some.length > 0 && <section key={g.id} class="card" tabIndex={-1} aria-label={g.title}>
          <div class="look-top"><h2>{g.title}</h2><p class="sub">{g.about}</p></div>
          <ul class="rows">{some.map(x => <TickRow key={x.name} on={on.has(x)} onFlip={() => flip(x)} lead={x.as === 'own' ? round(190, <Landmark size={18} strokeWidth={1.8} aria-hidden="true" />) : <Avatar name={x.call} size={36} />}
            name={x.as === 'own' ? MY_ACCOUNT : x.call} sub={x.known && nameLetters(x.known) !== nameLetters(x.call) ? <>Same as <bdi>{x.known}</bdi></> : x.as === 'own' ? `In your name. ${facts(x)}` : facts(x)} />)}</ul></section>; })}
        <ActBar><button class="btn ghost" onClick={leave}>Not now</button><button class="btn primary" onClick={save}>{on.size ? `Save ${on.size === 1 ? '1 person' : `${on.size} people`}` : 'None of them'}</button></ActBar></>
      : p ? <>
        <Progress at={count + 1} of={count + total} />
        <section class="card one ask" key={p.name} tabIndex={-1} aria-label={p.call}>
          <div class="entry-top"><Avatar name={p.call} size={56} /><h2 dir="auto">{p.call}</h2>
            {p.inCount + p.outCount === 1 ? <p class="sub num">Sent you {whole(p.in)} {cur()}, {onDay(p.last.slice(0, 10), cairoToday())}</p> : <>
            <p class="sub num">Sent you {whole(p.in)} {cur()}{p.inCount > 1 && ` in ${transfers(p.inCount)}`}{p.outCount > 0 && `, you sent ${whole(p.out)}`}</p>
            <p class="sub">Last {onDay(p.last.slice(0, 10), cairoToday())}</p></>}</div>
          <div role="group" aria-label="Who is this?"><h3 class="sheet-h">Who is this?</h3>
            <ul class="rows">{ANSWERS.map(a => <li key={a.as}><button class="tx" onClick={() => answer(a.as)}>{round(a.hue, <a.icon size={18} strokeWidth={1.8} aria-hidden="true" />)}
              <span class="tx-main"><span class="name">{a.name}</span><span class="sub">{a.means}</span></span></button></li>)}</ul></div>
        </section>
        <ActBar><button class="btn ghost" onClick={leave}>Finish later</button><button class="btn" onClick={() => answer(null)}>Skip</button></ActBar></>
      : <><section class="card" tabIndex={-1}><Empty icon={<Check size={26} aria-hidden="true" />} hue={152} title={left.length ? 'The main ones are done' : 'All done'}>
          {left.length ? `${left.length === 1 ? 'One person' : `${left.length} people`} sent you less. They can wait.` : 'Millim asks when someone new sends you money.'}</Empty>
          {left.length > 0 && <button class="btn full" onClick={() => setRest(true)}>Name those too</button>}</section>
        <ActBar><button class="btn primary" onClick={leave}>{done}</button></ActBar></>}
    </div>
  );
}
const WORDS: Record<Relation, string> = { friend: 'a friend', family: 'family', own: 'your own account', wallet: 'your wallet', other: 'income' };
