// Review — "What still needs my decision?" One at a time: who or what it was, then on to the next.
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { api, type Entry, type People, type Person, type PlaceList } from '../api.ts';
import { readable, accountShort, cairoToday, dayLabel, time } from '../format.ts';
import { Check, ChevronRight, HeartHandshake, Store } from 'lucide-preact';
import { Amount, Avatar, CatField, Empty, ErrorLine, SkeletonRows, Tile, toast, useApi } from '../ui.tsx';
import { CATEGORY_CHOICES, INCOME_CHOICES, isPlace } from '../categories.ts';
import { placeNames } from './Activity.tsx';
import { toName } from '../namePlaces.tsx';
import { suggestCategory } from '../../../src/categorize/suggest.ts';

/** What a transfer to this person counts as. */
function categoryFor(p: Person | undefined): string {
  if (!p) return 'Sent via InstaPay';
  if (p.as === 'family') return 'Family';
  if (p.as === 'wallet') return p.category ?? 'Wallet top-ups';
  return 'Sent via InstaPay';
}

export function Review({ onDone }: { onDone: () => void }) {
  const { data, error, loading, reload } = useApi<{ entries: Entry[] }>('review');
  const ppl = useApi<People>('people'), places = useApi<PlaceList>('places'), todo = toName(places.data ?? undefined).places;
  const [skipped, setSkipped] = useState<string[]>([]);
  const [done, setDone] = useState<string[]>([]); // the next one shows at once, before the list has been read again
  const items = (data?.entries ?? []).filter(e => !done.includes(e.id)), left = items.filter(e => !skipped.includes(e.id));
  const e = left[0] ?? items[0];

  return (
    <div class="screen narrow">
      <header class="title-row">
        <div><h1>Review</h1>{items.length > 0 && <p class="subline">{items.length === 1 ? 'One payment needs you.' : `${items.length} payments need you.`}</p>}</div>
        {items.length > 1 && <button class="btn" onClick={() => setSkipped(left.length > 1 ? [...skipped, e.id] : [])}>Skip</button>}
      </header>
      {error && <ErrorLine error={error} retry={reload} />}
      {loading && !data && <section class="card"><SkeletonRows n={3} /></section>}
      {data && !items.length && <section class="card"><Empty icon={<Check size={26} aria-hidden="true" />} hue={152} title="All caught up">When Millim isn't sure what a payment was, it asks you here.</Empty></section>}
      {e && <ReviewItem key={e.id} entry={e} people={ppl.data?.people ?? []} onSaved={() => { setDone([...done, e.id]); reload(); onDone(); if (items.length > 1) toast('Saved'); }} />}
      {/* older payments aren't asked about one by one: their places are */}
      {data && todo > (e && !e.counterparty && e.category === 'Uncategorized' ? 1 : 0) && <a class="card notice" href="#/places/name"><span class="dot warn" /><span class="grow">{todo} {todo === 1 ? 'place needs' : 'places need'} a category</span><ChevronRight size={18} aria-hidden="true" /></a>}
    </div>
  );
}

function ReviewItem({ entry: e, people, onSaved }: { entry: Entry; people: Person[]; onSaved: () => void }) {
  const transfer = e.category === 'Sent via InstaPay';
  const choices = e.type === 'income' ? INCOME_CHOICES : CATEGORY_CHOICES;
  const guess = e.category === 'Uncategorized' && e.type === 'expense' ? suggestCategory(e.merchant, e.raw) : undefined;
  const [who, setWho] = useState('');
  const [category, setCategory] = useState(e.category !== 'Uncategorized' ? e.category : guess ?? '');
  const [label, setLabel] = useState(transfer ? '' : e.merchant);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const place = !transfer && isPlace(e);
  const [everywhere, setEverywhere] = useState(place);

  const pickPerson = (name: string) => {
    setWho(name);
    const p = people.find(x => x.label === name);
    if (p) { setCategory(categoryFor(p)); setLabel(p.as === 'wallet' ? `${p.label} top-up` : p.label); }
    else if (name === '__shop') { setCategory(''); setLabel(''); }
    else if (name === '__charity') { setCategory('Charity'); setLabel(''); }
  };

  const save = async (keep = false) => {
    setBusy(true); setErr(null);
    try {
      if (!keep && place && everywhere) await api('places', { body: { previousLabel: e.merchant, add: placeNames(e), label: label.trim() || e.merchant, category: category || e.category } });
      else await api('review', { body: keep
        ? { date: e.date, amount: Math.abs(e.amount), category: e.category }
        : { date: e.date, amount: Math.abs(e.amount), category: category || e.category, ...(label.trim() ? { label: label.trim() } : {}) } });
      onSaved();
    } catch (x) { setErr(String((x as Error).message)); }
    setBusy(false);
  };

  // the people you send to most, one tap each; everyone else is in the list
  const often = [...people].sort((a, b) => b.outCount - a.outCount || b.last.localeCompare(a.last)).slice(0, 5);
  const rest = people.filter(p => !often.includes(p)), known = !!who && !who.startsWith('__');
  const pick = (id: string, name: string, mark: ComponentChildren) => (
    <button key={id} class={`pick${who === id ? ' on' : ''}`} aria-pressed={who === id} onClick={() => pickPerson(id)}>{mark}<span>{name}</span></button>
  );

  return (
    <article class="card review-card">
      <div class="entry-top">
        <Tile category={category || e.category} lg />
        <Amount value={e.amount} type={e.type} big />
        <p class="name">{transfer ? 'InstaPay transfer' : e.merchant}</p>
        <p class="sub">{dayLabel(e.date.slice(0, 10), cairoToday())}{time(e.date) && `, ${time(e.date)}`} · {accountShort(e.account)}</p>
        {e.note && <p class="sub">{readable(e.note)}</p>}
      </div>

      {transfer && <fieldset class="field"><legend>Who was it for?</legend>
        <div class="picks">
          {often.map(p => pick(p.label, p.label.split(' ')[0] === p.label || often.filter(o => o.label.split(' ')[0] === p.label.split(' ')[0]).length > 1 ? p.label : p.label.split(' ')[0], <Avatar name={p.label} size={44} />))}
          {pick('__shop', 'Shop or bill', <span class="ic round" style={{ '--h': 212 } as Record<string, number>}><Store size={20} aria-hidden="true" /></span>)}
          {pick('__charity', 'Charity', <span class="ic round" style={{ '--h': 350 } as Record<string, number>}><HeartHandshake size={20} aria-hidden="true" /></span>)}
        </div>
        {rest.length > 0 && <select class="control" aria-label="Someone else" value={known && rest.some(p => p.label === who) ? who : ''} onChange={x => pickPerson((x.target as HTMLSelectElement).value)}>
          <option value="">Someone else…</option>{rest.map(p => <option key={p.label} value={p.label}>{p.label}</option>)}</select>}
      </fieldset>}

      {(!transfer || who === '__shop' || who === '__charity') && (
        <label class="field"><span>{who === '__charity' ? 'Given to' : 'Name'}</span><input class="control" value={label} placeholder={who === '__charity' ? 'Resala, Food Bank, a mosque…' : 'Shop or bill'} onInput={x => setLabel((x.target as HTMLInputElement).value)} /></label>
      )}
      {(!transfer || (who && who !== '__charity')) && (
        <CatField key={who} label={transfer ? 'Counts as' : guess && category === guess ? 'Category, suggested from the name' : 'Category'} value={category} options={choices} onChange={setCategory} />
      )}
      {place && (
        <label class="switch-row"><span><b>Every time from this place</b><span class="sub">{everywhere ? 'Past and future ones change too.' : 'Only this one changes.'}</span></span>
          <input type="checkbox" role="switch" checked={everywhere} onChange={x => setEverywhere((x.target as HTMLInputElement).checked)} /></label>
      )}
      {err && <p class="error-line">{err}</p>}
      <div class="review-actions">
        <button class="btn primary full" disabled={busy || !category || (transfer && !who)} onClick={() => save()}>{busy ? 'Saving…' : 'Save'}</button>
        <button class="btn ghost full" disabled={busy} onClick={() => save(true)}>{transfer ? 'Leave it as a transfer' : "It's fine as it is"}</button>
      </div>
    </article>
  );
}
