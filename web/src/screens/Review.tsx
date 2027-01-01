// Review — "What still needs my decision?" One at a time: who or what it was, then on to the next.
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { Entry, People, Person, PlaceList } from '../api.ts';
import { about, canBeAll, choicesFor, clock, isAll, refresh, saveChange, sayWithUndo, useBefore } from '../change.ts';
import { accountShort, cairoToday, dayLabel } from '../format.ts';
import { Check, ChevronRight, HeartHandshake, Landmark, Store, UserRound } from 'lucide-preact';
import { Amount, Avatar, CatField, Empty, ErrorLine, SkeletonRows, Tile, useApi } from '../ui.tsx';
import { toName, toNameWords } from '../namePlaces.tsx';
import { MY_ACCOUNT, toMeet, toMeetWords } from '../meet.tsx';
import { toOwn } from '../../../src/ledger/rules.ts';
import { suggestCategory } from '../../../src/categorize/suggest.ts';

/** What a transfer to this person counts as. */
function categoryFor(p: Person | undefined): string {
  if (!p) return 'Sent via InstaPay';
  if (p.as === 'family') return 'Family';
  if (p.as === 'wallet') return p.category ?? 'Wallet top-ups';
  if (p.as === 'own') return 'Transfer';
  return 'Sent via InstaPay';
}

/** The payment itself, whatever place it has in the list by now. */
const key = (e: Entry) => `${e.date}|${e.amount}|${e.smsId ?? e.id}`;

export function Review({ onDone }: { onDone: () => void }) {
  const { data, error, loading, reload } = useApi<{ entries: Entry[] }>('review');
  const ppl = useApi<People>('people'), places = useApi<PlaceList>('places'), todo = toName(places.data ?? undefined), meet = toMeet(ppl.data ?? undefined);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [done, setDone] = useState<string[]>([]); // the next one shows at once, before the list has been read again
  const items = (data?.entries ?? []).filter(e => !done.includes(key(e))), left = items.filter(e => !skipped.includes(key(e)));
  const e = left[0] ?? items[0];
  const next = (e: Entry, undo?: () => Promise<unknown>) => {
    setDone(d => [...d, key(e)]); refresh(e.date); onDone(); scrollTo(0, 0);
    sayWithUndo('Saved', undo, () => { setDone(d => d.filter(x => x !== key(e))); setSkipped([]); refresh(e.date); });
  };

  return (
    <div class="screen narrow">
      <header class="title-row">
        <div><h1>Review</h1>{items.length > 0 && <p class="subline">{items.length === 1 ? 'One payment needs you.' : `${items.length} payments need you.`}</p>}</div>
        {items.length > 1 && <button class="btn" onClick={() => setSkipped(left.length > 1 ? [...skipped, key(e)] : [])}>Skip</button>}
      </header>
      {error && <ErrorLine error={error} retry={reload} />}
      {loading && !data && <section class="card"><SkeletonRows n={3} /></section>}
      {data && !items.length && <section class="card"><Empty icon={<Check size={26} aria-hidden="true" />} hue={152} title="All caught up">When Millim isn't sure what a payment was, it asks you here.</Empty></section>}
      {e && <article class="card review-card" key={key(e)}><ReviewItem entry={e} people={ppl.data?.people ?? (ppl.error ? [] : undefined)} onSaved={undo => next(e, undo)} /></article>}
      {/* older payments aren't asked about one by one: their places are */}
      {data && todo.fresh + todo.places > (e && !e.counterparty && e.category === 'Uncategorized' ? 1 : 0) && <a class="card notice" href="#/places/name"><span class="dot warn" /><span class="grow">{toNameWords(todo)}</span><ChevronRight size={18} aria-hidden="true" /></a>}
      {data && meet > 0 && <a class="card notice" href="#/people/meet"><span class="dot warn" /><span class="grow">{toMeetWords(meet)}</span><ChevronRight size={18} aria-hidden="true" /></a>}
    </div>
  );
}

/** One question: who a transfer was for, or what a payment was. Also in the payment's own sheet (payment.tsx). */
export function ReviewItem({ entry: e, people, onSaved }: { entry: Entry; people?: Person[]; onSaved: (undo?: () => Promise<unknown>) => void }) {
  const transfer = e.category === 'Sent via InstaPay', known = e.category !== 'Uncategorized' && !transfer;   // known: only whether it's right
  const guess = e.category === 'Uncategorized' && e.type === 'expense' ? suggestCategory(e.merchant, e.raw) : undefined;
  const [who, setWho] = useState('');
  const [category, setCategory] = useState(e.category !== 'Uncategorized' ? e.category : guess ?? '');
  const [label, setLabel] = useState(transfer ? '' : e.merchant);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [said, setSaid] = useState<boolean | null>(null);
  const to = category || e.category, changed = to !== e.category || (!!label.trim() && label.trim() !== e.merchant);
  const all = !transfer && isAll(e, to, said), before = useBefore(changed && all), note = about(e);

  const pickPerson = (name: string) => {
    setWho(name);
    const p = people?.find(x => x.label === name);
    if (p) { setCategory(categoryFor(p)); setLabel(p.as === 'own' ? toOwn(p.label) : p.as === 'wallet' ? `${p.label} top-up` : p.label); }
    else if (name === '__shop') { setCategory(''); setLabel(''); }
    else if (name === '__new') { setCategory('Sent via InstaPay'); setLabel(''); }
    else if (name === '__own') { setCategory('Transfer'); setLabel(toOwn(MY_ACCOUNT)); }
    else if (name === '__charity') { setCategory('Charity'); setLabel(''); }
  };

  const save = async (keep = false) => {
    setBusy(true); setErr(null);
    try { onSaved(await saveChange(e, keep ? { category: e.category } : { category: to, label, all }, before.current)); }
    catch (x) { setErr(String((x as Error).message)); setBusy(false); }
  };

  // the people you send to most, one tap each; everyone else is in the list
  const often = [...people ?? []].sort((a, b) => b.outCount - a.outCount || b.last.localeCompare(a.last)).slice(0, 5);
  const hasOwn = !!people?.some(p => p.as === 'own'), rest = (people ?? []).filter(p => !often.includes(p)), first = (p: Person) => p.label.split(' ')[0];
  const pick = (id: string, name: string, mark: ComponentChildren) => (
    <button type="button" key={id} class={`pick${who === id ? ' on' : ''}`} aria-pressed={who === id} onClick={() => pickPerson(id)}>{mark}<span><bdi>{name}</bdi></span></button>
  );
  const round = (hue: number, icon: ComponentChildren) => <span class="ic round" style={{ '--h': hue } as Record<string, number>}>{icon}</span>;

  return (
    <>
      <div class="entry-top">
        <Tile category={to} lg />
        <Amount value={e.amount} type={e.type} big />
        <p class="name"><bdi>{e.merchant}</bdi></p>
        <p class="sub">{dayLabel(e.date.slice(0, 10), cairoToday())}{clock(e) && `, ${clock(e)}`} · {accountShort(e.account)}</p>
        {note && <p class="sub">{note}</p>}
      </div>

      {transfer && <fieldset class="field"><legend>Who was it for?</legend>
        {people ? <div class="picks">
          {often.map(p => pick(p.label, often.some(o => o !== p && first(o) === first(p)) ? p.label : first(p), <Avatar name={p.label} size={44} />))}
          {pick('__shop', 'Shop or bill', round(212, <Store size={20} aria-hidden="true" />))}
          {pick('__charity', 'Charity', round(350, <HeartHandshake size={20} aria-hidden="true" />))}
          {!rest.length && often.length < 5 && !hasOwn && pick('__own', 'My other account', round(190, <Landmark size={20} aria-hidden="true" />))}
          {!rest.length && pick('__new', 'Someone else', round(268, <UserRound size={20} aria-hidden="true" />))}
        </div> : <SkeletonRows n={2} />}
        {rest.length > 0 && <select class="control" aria-label="Someone else" value={['__new', '__own'].includes(who) || rest.some(p => p.label === who) ? who : ''} onChange={x => pickPerson((x.target as HTMLSelectElement).value)}>
          <option value="">Someone else…</option>{rest.map(p => <option key={p.label} value={p.label}>{p.label}</option>)}{!hasOwn && <option value="__own">{MY_ACCOUNT}</option>}<option value="__new">Someone new…</option></select>}
      </fieldset>}

      {(!transfer || ['__shop', '__charity', '__new'].includes(who)) && (
        <label class="field"><span>{who === '__charity' ? 'Given to' : 'Name'}</span><input class="control" value={label} dir="auto" placeholder={who === '__charity' ? 'Resala, Food Bank, a mosque…' : who === '__new' ? 'Their name' : 'Shop or bill'} onInput={x => setLabel((x.target as HTMLInputElement).value)} /></label>
      )}
      {(!transfer || (who && who !== '__charity' && category !== 'Transfer')) && (
        <CatField key={who} label={transfer ? 'Counts as' : guess && category === guess ? 'Category, suggested from the name' : 'Category'} value={category} options={choicesFor(e)} onChange={setCategory} />
      )}
      {!transfer && changed && canBeAll(e, to) && (
        <label class="switch-row"><span><b>Every time from this place</b><span class="sub">{all ? 'Past and future ones change too.' : 'Only this one changes.'}</span></span>
          <input type="checkbox" role="switch" checked={all} onChange={x => setSaid((x.target as HTMLInputElement).checked)} /></label>
      )}
      {err && <p class="error-line" role="alert">{err}</p>}
      <div class="review-actions">
        <button class="btn primary full" disabled={busy || !category || (transfer && !who) || (who === '__new' && !label.trim())} onClick={() => save()}>{busy ? 'Saving…' : known && !changed ? "It's right" : 'Save'}</button>
        {!known && <button class="btn ghost full" disabled={busy} onClick={() => save(true)}>{transfer ? 'Leave it as a transfer' : 'Leave it without a category'}</button>}
      </div>
    </>
  );
}
