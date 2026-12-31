// Places — "What is each place called, and what does it count as?" Your name for a place applies to every
// transaction from it, past and future (closed months too). Several names can be merged into one place.
import { useState } from 'preact/hooks';
import { go, useKept } from '../nav.ts';
import { ChevronRight, Search, Store, X } from 'lucide-preact';
import { api, type Place, type PlaceList } from '../api.ts';
import { NamePlaces, PLACE_CATEGORIES, toName, toNameWords } from '../namePlaces.tsx';
import { config } from '../../../src/config.ts';
import { withoutCodes } from '../../../src/categorize/merchants.ts';
import { norm, normExact, placePattern } from '../../../src/ledger/rules.ts';
import { cur, SHORT, wholeSigned } from '../format.ts';
import { CatField, Empty, EmptyLine, ErrorLine, Fold, Rows, Sheet, SkeletonRows, Tile, toast, useApi } from '../ui.tsx';

export const NameScreen = ({ find }: { find?: boolean }) => (
  <div class="screen narrow">
    <header class="title-row"><div><h1>Sort your places</h1><p class="subline">Every payment there changes, past and future.</p></div></header>
    <NamePlaces find={find} done="Done" onDone={() => (history.state?.from ? history.back() : go('/places'))} />
  </div>
);

export function Places({ onChange }: { onChange: () => void }) {
  const { data, error, loading, reload } = useApi<PlaceList>('places');
  const [query, setQuery] = useKept('query', '');
  const [editing, setEditing] = useState<Place | null>(null);
  const all = data?.places ?? [];
  const q = query.trim().toLowerCase();
  const list = all.filter(p => (!q || [p.name, ...p.names, ...p.raw].some(n => n.toLowerCase().includes(q)))).sort((a, b) => b.spent - a.spent);
  const todo = toName(data ?? undefined);

  return (
    <div class="screen narrow">
      <header class="title-row">
        <div><h1>Places</h1><p class="subline">Rename a place once, and it changes everywhere.</p></div>
      </header>
      {todo.fresh + todo.places + todo.same > 0 && !q && <button class="card notice" onClick={() => go('/places/name')}><span class="dot warn" /><span class="grow">{toNameWords(todo)}</span><ChevronRight size={18} aria-hidden="true" /></button>}
      {data && !all.length ? <section class="card"><Empty icon={<Store size={24} aria-hidden="true" />} hue={40} title="No places yet">Shops and cafés appear here after your first card payment.</Empty></section> : <>
      <div class="toolbar">
        <label class="search"><Search size={17} aria-hidden="true" /><input type="search" placeholder="Search" aria-label="Search a place or how the bank writes it" value={query} onInput={e => setQuery((e.target as HTMLInputElement).value)} /></label>
      </div>
      {error && <ErrorLine error={error} retry={reload} />}
      <section class="card">
        {loading && !data && <SkeletonRows n={8} />}
        {data && !list.length && <EmptyLine>No place matches.</EmptyLine>}
        <Rows key={q} items={list} first={q ? 40 : 10} noun="places">{p => (
          <li key={p.name}>
            <button class="tx" onClick={() => setEditing(p)}>
              <Tile category={p.category} />
              <span class="tx-main"><span class="name" dir="auto">{p.name}</span><span class="sub">{SHORT[p.category] ?? p.category}</span></span>
              <span class="amount-col"><span class="num w500">{wholeSigned(p.spent)}</span><span class="sub">{p.count === 1 ? 'once' : `${p.count} times`}</span></span>
            </button>
          </li>
        )}</Rows>
      </section>
      {all.length > 5 && !q && !todo.fresh && config().sorting.ai && <button class="link sm" onClick={() => go('/places/same')}>Find names that are the same place</button>}</>}
      {editing && <PlaceSheet place={editing} others={all.filter(p => p.name !== editing.name)} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); onChange(); toast('Saved'); }} />}
    </div>
  );
}

function PlaceSheet({ place, others, onClose, onSaved }: { place: Place; others: Place[]; onClose: () => void; onSaved: () => void }) {
  const [label, setLabel] = useState(place.name);
  const [category, setCategory] = useState(place.rule?.category ?? '');
  const [names, setNames] = useState<string[]>(place.rule?.match ?? place.names);
  const [merged, setMerged] = useState<string[]>([]);
  const [patterns, setPatterns] = useState<string[]>(place.rule?.patterns ?? []);
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setErr(null); try { await f(); onSaved(); } catch (x) { setErr(String((x as Error).message)); setBusy(false); } };
  const merge = (name: string) => {
    const o = others.find(p => p.name === name);
    if (!o) return;
    setMerged([...merged, o.name]);
    setNames([...names, ...(o.rule?.match ?? o.names).filter(n => !names.includes(n))]);
  };
  // "guc mensa" → any name with these words in this order, whatever is around or between them
  const typed = words.trim().split(/\s+/).map(w => w.replace(/[^\p{L}*]/gu, '')).filter(Boolean), pattern = norm(typed.join('')).length >= 4 ? `*${typed.join('*').toUpperCase()}*` : '';
  const caught = (p: string, named = false) => { const re = placePattern(p); return others.filter(o => !!o.rule === named && !merged.includes(o.name) && [o.name, ...o.names].some(n => re.test(norm(n)))).map(o => o.name); };
  const readable = (p: string) => p.replace(/\*+/g, ' … ').trim().toLowerCase();
  const all = pattern ? [...patterns.filter(p => p !== pattern), pattern] : patterns;
  // names that differ only in their number: one place, unless you say otherwise
  const numbered = place.rule?.exact ? [] : place.names.filter((n, i) => /\d/.test(n) && place.names.findIndex(x => normExact(x) === normExact(n)) === i), variants = new Set(place.names.map(normExact)).size > 1 ? numbered : [];
  const shown = names.filter((n, i) => names.findIndex(x => norm(x) === norm(n)) === i);
  const separate = (n: string) => run(() => api('places', { body: { label: n, names: [n], exact: true, ...(place.category !== 'Uncategorized' && place.category ? { category: place.category } : {}) } }));
  const changed = all.join('|') !== (place.rule?.patterns ?? []).join('|') || label.trim() !== place.name || category !== (place.rule?.category ?? '') || merged.length > 0 || names.join('|') !== (place.rule?.match ?? place.names).join('|');
  const save = () => run(() => api('places', { body: { previousLabel: place.rule?.label, label: label.trim(), names, patterns: all, category: category || null } }));

  return (
    <Sheet title={place.name} onClose={onClose} footer={<>
      {place.rule && <button class="btn ghost" disabled={busy} onClick={() => run(() => api(`places?label=${encodeURIComponent(place.rule!.label)}`, { method: 'DELETE' }))}>Use the original name</button>}
      <span class="grow" />
      <button class="btn" onClick={onClose}>Cancel</button>
      <button class="btn primary" disabled={busy || !label.trim() || !names.length || !changed} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
    </>}>
      <p class="meta-line">{place.count} {place.count === 1 ? 'transaction' : 'transactions'}, <span class="num">{wholeSigned(place.spent)}</span> {cur()}{place.count === 1 ? '. Changes apply to it and to new ones.' : ' in total. Changes apply to all of them and to new ones.'}{place.rule?.by && place.rule.category ? ' Millim sorted it: change it if it\'s wrong.' : ''}</p>
      <label class="field"><span>Name</span><input class="control" dir="auto" maxLength={80} value={label} onInput={e => setLabel((e.target as HTMLInputElement).value)} /></label>
      <CatField label="Counts as" value={category} auto={place.rule?.category ? '' : place.category} onChange={setCategory}
        options={PLACE_CATEGORIES} />
      <Fold title="Merge and spellings">
      {!place.rule?.exact && <div class="field"><span>Also catch names with these words</span>
        {patterns.length > 0 && <ul class="name-list">{patterns.map(p => <li key={p}><span class="t">{readable(p)}</span><button class="icon-btn" aria-label={`Stop catching ${readable(p)}`} onClick={() => setPatterns(patterns.filter(x => x !== p))}><X size={14} /></button></li>)}</ul>}
        <input class="control" aria-label="Words in the name" value={words} placeholder="For example: test bakery" autoCapitalize="off" onInput={e => setWords((e.target as HTMLInputElement).value)} />
        <span class="hint">{!words.trim() ? 'For a place the bank writes in many ways.' : !pattern ? 'Use at least 4 letters.'
          : caught(pattern).length ? `Catches ${caught(pattern).slice(0, 6).join(', ')}${caught(pattern).length > 6 ? ` and ${caught(pattern).length - 6} more` : ''}.` : caught(pattern, true).length ? `${caught(pattern, true)[0]} already has a name of its own. To join them, merge it below.` : 'Nothing else has these words yet. New ones will join.'}</span>
      </div>}
      <div class="field"><span>Names it covers</span>
        <ul class="name-list">
          {shown.map(n => (
            <li key={n}><span class="t">{variants.length ? withoutCodes(n) : n}</span>{shown.length > 1 && <button class="icon-btn" aria-label={`Stop covering ${n}`} onClick={() => setNames(names.filter(x => norm(x) !== norm(n)))}><X size={14} /></button>}</li>
          ))}
        </ul>
        <select class="control" aria-label="Merge another place into this one" value="" onChange={e => merge((e.target as HTMLSelectElement).value)}>
          <option value="">Merge another place into this one…</option>
          {others.filter(o => !merged.includes(o.name)).map(o => <option key={o.name} value={o.name}>{o.name} ({o.count})</option>)}
        </select>
      </div>
      {variants.length > 0 && <div class="field"><span>Numbers in the name</span>
        <ul class="name-list">{variants.map(n => <li key={n}><span class="t">{n}</span><button class="link sm" disabled={busy} onClick={() => separate(n)}>Separate</button></li>)}</ul>
        <span class="hint">They count as one place. Separate one if it's a different shop.</span></div>}
      {place.raw.length > 0 && (
        <div class="field"><span>How the bank writes it</span>
          <ul class="raw-list">{place.raw.map(r => <li key={r}><bdi>{r}</bdi></li>)}</ul>
          <p class="hint">Recent spellings. Older months only kept the app's name.</p>
        </div>
      )}
      </Fold>
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}
