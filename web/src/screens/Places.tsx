// Places — "What is each place called, and what does it count as?" Your name for a place applies to every
// transaction from it, past and future (closed months too). Several names can be merged into one place.
import { cur } from '../format.ts';
import { useState } from 'preact/hooks';
import { useKept } from '../nav.ts';
import { ChevronRight, Search, X } from 'lucide-preact';
import { api, type Place } from '../api.ts';
import { SHORT, whole } from '../format.ts';
import { CatField, EmptyLine, ErrorLine, Fold, Rows, Sheet, SkeletonRows, Tile, toast, useApi } from '../ui.tsx';
import { CATEGORY_CHOICES } from '../categories.ts';

export function Places() {
  const { data, error, loading, reload } = useApi<{ places: Place[] }>('places');
  const [query, setQuery] = useKept('query', '');
  const [filter, setFilter] = useKept<'all' | 'uncategorized'>('filter', 'all');
  const [editing, setEditing] = useState<Place | null>(null);
  const all = data?.places ?? [];
  const q = query.trim().toLowerCase();
  const list = all.filter(p => (filter === 'all' || p.category === 'Uncategorized')
    && (!q || [p.name, ...p.names, ...p.raw].some(n => n.toLowerCase().includes(q)))).sort((a, b) => b.spent - a.spent);
  const uncategorized = all.filter(p => p.category === 'Uncategorized').length;

  return (
    <div class="screen narrow">
      <header class="title-row">
        <div><h1>Places</h1><p class="subline">Rename a place once, and it changes everywhere.</p></div>
      </header>
      {uncategorized > 0 && filter === 'all' && !q && <button class="card notice" onClick={() => setFilter('uncategorized')}><span class="dot warn" /><span class="grow">{uncategorized} {uncategorized === 1 ? 'place needs' : 'places need'} a category</span><ChevronRight size={16} aria-hidden="true" /></button>}
      <div class="toolbar">
        <label class="search"><Search size={17} aria-hidden="true" /><input type="search" placeholder="Search" aria-label="Search a place or how the bank writes it" value={query} onInput={e => setQuery((e.target as HTMLInputElement).value)} /></label>
        {filter === 'uncategorized' && <div class="chips"><button class="chip on" onClick={() => setFilter('all')}>Needs a category<X size={14} aria-hidden="true" /></button></div>}
      </div>
      {error && <ErrorLine error={error} retry={reload} />}
      <section class="card">
        {loading && !data && <SkeletonRows n={8} />}
        {data && !list.length && <EmptyLine>{q ? 'No place matches.' : 'Nothing here yet.'}</EmptyLine>}
        <Rows key={`${q}${filter}`} items={list} first={q ? 40 : 10} noun="places">{p => (
          <li key={p.name}>
            <button class="tx" onClick={() => setEditing(p)}>
              <Tile category={p.category} />
              <span class="tx-main"><span class="name">{p.name}</span><span class="sub">{SHORT[p.category] ?? p.category}</span></span>
              <span class="amount-col"><span class="num w500">{whole(p.spent)}</span><span class="sub">{p.count === 1 ? 'once' : `${p.count} times`}</span></span>
            </button>
          </li>
        )}</Rows>
      </section>
      {editing && <PlaceSheet place={editing} others={all.filter(p => p.name !== editing.name)} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); toast('Saved'); }} />}
    </div>
  );
}

function PlaceSheet({ place, others, onClose, onSaved }: { place: Place; others: Place[]; onClose: () => void; onSaved: () => void }) {
  const [label, setLabel] = useState(place.name);
  const [category, setCategory] = useState(place.rule?.category ?? '');
  const [names, setNames] = useState<string[]>(place.rule?.match ?? place.names);
  const [merged, setMerged] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setErr(null); try { await f(); onSaved(); } catch (x) { setErr(String((x as Error).message)); setBusy(false); } };
  const merge = (name: string) => {
    const o = others.find(p => p.name === name);
    if (!o) return;
    setMerged([...merged, o.name]);
    setNames([...names, ...(o.rule?.match ?? o.names).filter(n => !names.includes(n))]);
  };
  const changed = label.trim() !== place.name || category !== (place.rule?.category ?? '') || merged.length > 0 || names.join('|') !== (place.rule?.match ?? place.names).join('|');
  const save = () => run(() => api('places', { body: { previousLabel: place.rule?.label, label: label.trim(), names, category: category || null } }));

  return (
    <Sheet title={place.name} onClose={onClose} footer={<>
      {place.rule && <button class="btn ghost" disabled={busy} onClick={() => run(() => api(`places?label=${encodeURIComponent(place.rule!.label)}`, { method: 'DELETE' }))}>Use the original name</button>}
      <span class="grow" />
      <button class="btn" onClick={onClose}>Cancel</button>
      <button class="btn primary" disabled={busy || !label.trim() || !names.length || !changed} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
    </>}>
      <p class="meta-line">{place.count} {place.count === 1 ? 'transaction' : 'transactions'}, <span class="num">{whole(place.spent)}</span> {cur()}{place.count === 1 ? '. Changes apply to it and to new ones.' : ' in total. Changes apply to all of them and to new ones.'}</p>
      <label class="field"><span>Name</span><input class="control" value={label} onInput={e => setLabel((e.target as HTMLInputElement).value)} /></label>
      <CatField label="Counts as" value={category} auto={place.rule?.category ? '' : place.category} onChange={setCategory}
        options={CATEGORY_CHOICES.filter(c => !['Sent via InstaPay', 'Family', 'Wallet top-ups', 'Paid back by friends', 'Household'].includes(c))} />
      <Fold title="Merge and spellings">
      <div class="field"><span>Names it covers</span>
        <ul class="name-list">
          {names.map(n => (
            <li key={n}><span>{n}</span>{names.length > 1 && <button class="icon-btn" aria-label={`Stop covering ${n}`} onClick={() => setNames(names.filter(x => x !== n))}><X size={14} /></button>}</li>
          ))}
        </ul>
        {!!place.rule?.patterns?.length && <p class="hint">Also catches spellings like {place.rule.patterns.map(p => `"${p.replace(/\*/g, '…').trim()}"`).join(', ')}{place.rule.amount ? `, at ${place.rule.amount}` : ''}.</p>}
        <select class="control" value="" onChange={e => merge((e.target as HTMLSelectElement).value)}>
          <option value="">Merge another place into this one…</option>
          {others.filter(o => !merged.includes(o.name)).map(o => <option key={o.name} value={o.name}>{o.name} ({o.count})</option>)}
        </select>
      </div>
      {place.raw.length > 0 && (
        <div class="field"><span>How the bank writes it</span>
          <ul class="raw-list">{place.raw.map(r => <li key={r}><bdi>{r}</bdi></li>)}</ul>
          <p class="hint">Recent spellings. Older months only kept the app's name.</p>
        </div>
      )}
      </Fold>
      {err && <p class="error-line">{err}</p>}
    </Sheet>
  );
}
