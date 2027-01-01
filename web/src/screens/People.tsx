// People — "Who do I exchange money with, and how is their money counted?"
import { useMemo, useState } from 'preact/hooks';
import { go, jump, useKept } from '../nav.ts';
import { Meet, strangers, toMeet, toMeetWords } from '../meet.tsx';
import { ChevronRight, Search, UsersRound, X } from 'lucide-preact';
import { api, type NameStats, type People as PeopleData, type Person, type Relation } from '../api.ts';
import { callEach } from '../../../src/ledger/who.ts';
import { personFor } from '../../../src/ledger/rules.ts';
import { cairoToday, MINUS, onDay, whole } from '../format.ts';
import { ask, Avatar, Empty, EmptyLine, ErrorLine, Fold, Rows, Seg, Sheet, SkeletonRows, toast, useApi } from '../ui.tsx';

const RELATIONS: { id: Relation; name: string; plural: string; effect: string }[] = [
  { id: 'friend', name: 'Friend', plural: 'Friends', effect: 'Money they send you is a payback: it lowers your spending.' },
  { id: 'family', name: 'Family', plural: 'Family', effect: 'Pays back household shopping first; the rest is family income.' },
  { id: 'wallet', name: 'Wallet', plural: 'Wallets', effect: 'Your own wallet apps: money you move there counts as bills.' },
  { id: 'own', name: 'Me', plural: 'My other accounts', effect: "Your own account at another bank: moving money there isn't spending." },
  { id: 'other', name: 'Other', plural: 'Others', effect: 'Just a name: their money counts as income and spending.' },
];
const lastSeen = (d: string) => (d ? `Last transfer ${onDay(d.slice(0, 10), cairoToday())}` : 'No transfers yet');
/** What to call the names nobody has said anything about: in English letters, whatever the bank wrote. */
const useCalls = (data?: PeopleData) => useMemo(() => callEach((data?.unknown ?? []).map(n => n.name)), [data]);
const failed = (x: unknown) => String((x as Error).message);

function Totals({ s }: { s: NameStats }) {
  return (
    <span class="sub wrap num">{!s.inCount && !s.outCount ? 'No transfers yet' : [s.inCount ? `Sent you ${whole(s.in)}` : '', s.outCount ? `you sent ${whole(s.out)}` : ''].filter(Boolean).join(', ').replace(/^y/, 'Y')}</span>
  );
}

/** One list to confirm, then a few questions: the setup shows the same. */
export const MeetScreen = ({ onChange }: { onChange: () => void }) => (
  <div class="screen narrow">
    <header class="title-row"><h1>Who's who</h1></header>
    <Meet done="Done" onDone={() => { onChange(); history.state?.from ? history.back() : jump('/people'); }} />
  </div>
);

export function People({ onChange }: { onChange: () => void }) {
  const { data, error, loading, reload } = useApi<PeopleData>('people');
  const [query, setQuery] = useKept('query', '');
  const [editing, setEditing] = useState<Person | null>(null);
  const [linking, setLinking] = useState<NameStats | null>(null);
  const [tab, setTab] = useKept<'people' | 'names' | null>('tab', null);
  const q = query.trim().toLowerCase();
  const call = useCalls(data ?? undefined), hit = (s: string) => !q || s.toLowerCase().includes(q);

  const people = (data?.people ?? []).filter(p => hit(p.label) || p.match.some(hit) || p.tags.some(hit));
  const unknown = (data?.unknown ?? []).filter(n => hit(n.name) || hit(call(n.name)));
  const meet = toMeet(data ?? undefined);

  // a name that now belongs to someone also leaves Review
  const saved = (words = 'Saved') => { setEditing(null); setLinking(null); reload(); onChange(); toast(words); };

  // someone new has names to link before they have people
  const view = tab ?? (data && !data.people.length && data.unknown.length ? 'names' : 'people');
  const net = (p: Person) => { const v = Math.round(p.in - p.out); return v ? `${v > 0 ? '+' : MINUS}${whole(v)}` : '0'; };

  return (
    <div class="screen narrow">
      <header class="title-row">
        <div>
          <h1>People</h1>
          <p class="subline">{data && !data.people.length && !data.unknown.length ? '' : view === 'people' ? 'Sent to you, minus what you sent.' : 'Tap a name to say who it is.'}</p>
        </div>
      </header>
      {data && !data.people.length && !data.unknown.length ? <section class="card"><Empty icon={<UsersRound size={24} aria-hidden="true" />} hue={14} title="Nobody yet">Names appear here after your first InstaPay transfer.</Empty></section> : <>
      {meet > 0 && !q && <button class="card notice" onClick={() => go('/people/meet')}><span class="dot warn" /><span class="grow">{toMeetWords(meet)}</span><ChevronRight size={18} aria-hidden="true" /></button>}
      <div class="toolbar">
        <Seg label="Show" value={view} options={[{ id: 'people', name: 'People' }, { id: 'names', name: 'New names', count: data?.unknown.length }]} onChange={setTab} />
        <label class="search"><Search size={17} aria-hidden="true" /><input type="search" placeholder="Search" aria-label="Search a name, a bank spelling or a tag" value={query} onInput={e => setQuery((e.target as HTMLInputElement).value)} /></label>
      </div>
      {error && <ErrorLine error={error} retry={reload} />}
      {loading && !data && <section class="card"><SkeletonRows n={7} /></section>}

      {data && view === 'people' && <>
        {!people.length && <section class="card"><EmptyLine>{q ? 'Nobody matches.' : 'Nobody yet. Pick someone from New names.'}</EmptyLine></section>}
        {RELATIONS.map(rel => {
          const list = people.filter(p => p.as === rel.id).sort((a, b) => b.inCount + b.outCount - (a.inCount + a.outCount));
          if (!list.length) return null;
          return (
            <section class="card" key={rel.id}>
              <header class="card-head"><h2>{rel.plural}</h2></header>
              <Rows items={list} first={6} noun={rel.plural.toLowerCase()}>{p => (
                <li key={p.label}>
                  <button class="person-row" onClick={() => setEditing(p)}>
                    <Avatar name={p.label} size={36} />
                    <span class="tx-main"><span class="name" dir="auto">{p.label}</span><span class="sub">{lastSeen(p.last)}</span></span>
                    <span class="num amount">{net(p)}</span>
                  </button>
                </li>
              )}</Rows>
            </section>
          );
        })}
      </>}

      {data && view === 'names' && (
        <section class="card">
          {!unknown.length ? <EmptyLine>{q ? 'No name matches.' : 'You know everyone here.'}</EmptyLine> : (
            <Rows key={q} items={unknown} first={q ? 40 : 8} noun="names">{n => (
              <li key={n.name}><button class="person-row" onClick={() => setLinking(n)}>
                <Avatar name={call(n.name)} size={36} />
                <span class="tx-main"><span class="name">{call(n.name)}</span><span class="sub">{n.inCount + n.outCount === 1 ? '1 transfer' : `${n.inCount + n.outCount} transfers`}</span></span>
                <ChevronRight size={16} class="chev" aria-hidden="true" />
              </button></li>
            )}</Rows>
          )}
        </section>
      )}

      </>}
      {editing && data && <EditPerson person={editing} data={data} onClose={() => setEditing(null)} onSaved={saved} />}
      {linking && data && <LinkName name={linking} data={data} onClose={() => setLinking(null)} onSaved={() => saved()} />}
    </div>
  );
}

function RelationPicker({ value, onChange }: { value: Relation; onChange: (r: Relation) => void }) {
  return (
    <fieldset class="field"><legend>How their money counts</legend>
      <Seg label="How their money counts" value={value} options={RELATIONS} onChange={onChange} />
      <span class="hint">{RELATIONS.find(r => r.id === value)!.effect}</span>
    </fieldset>
  );
}

function EditPerson({ person: p, data, onClose, onSaved }: { person: Person; data: PeopleData; onClose: () => void; onSaved: (words?: string) => void }) {
  const [label, setLabel] = useState(p.label);
  const [as, setAs] = useState<Relation>(p.as);
  const [tags, setTags] = useState(p.tags.join(', '));
  const [names, setNames] = useState<string[]>(p.match);
  const [mergeWith, setMergeWith] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>, words?: string) => { setBusy(true); setErr(null); try { await f(); onSaved(words); } catch (x) { setErr(failed(x)); setBusy(false); } };

  const body = { previousLabel: p.label, label: label.trim(), as, match: names, tags: tags.split(',').map(t => t.trim()).filter(Boolean), ...(p.category ? { category: p.category } : {}) };
  const changed = body.label !== p.label || as !== p.as || names.join() !== p.match.join() || body.tags.join() !== p.tags.join();
  const save = () => run(() => api('people', { body }));
  const merge = () => run(async () => {
    if (changed) await api('people', { body });
    await api('people/merge', { body: { into: body.label, from: [mergeWith] } });
  });
  const remove = async () => await ask({ title: `Remove ${p.label}?`, text: 'Their transfers go back to New names.', yes: 'Remove', danger: true }) && run(() => api(`people?label=${encodeURIComponent(p.label)}`, { method: 'DELETE' }), 'Removed');

  const others = data.people.filter(x => x.label !== p.label), call = useCalls(data);
  return (
    <Sheet title={p.label} onClose={onClose} footer={<>
      <button class="btn ghost danger" onClick={remove} disabled={busy}>Remove</button>
      <span class="grow" />
      <button class="btn" onClick={onClose}>Cancel</button>
      <button class="btn primary" onClick={save} disabled={busy || !body.label || !changed}>{busy ? 'Saving…' : 'Save'}</button>
    </>}>
      <div class="person-summary"><Avatar name={label || p.label} size={40} /><Totals s={p} /></div>
      <label class="field"><span>Name</span><input class="control" value={label} onInput={x => setLabel((x.target as HTMLInputElement).value)} /></label>
      <RelationPicker value={as} onChange={setAs} />
      <Fold title="Tags, bank names and merging">
      <label class="field"><span>Tags</span><input class="control" value={tags} placeholder="uni, football, work" onInput={x => setTags((x.target as HTMLInputElement).value)} /><span class="hint">Separate tags with commas.</span></label>
      <div class="field"><span>Bank names</span>
        <ul class="names">{names.map(n => {
          // counted the way the server decides whose transfer it is; a longer name of theirs takes its own
          const by = (x: string) => personFor({ people: names.map(m => ({ label: m, as: p.as, match: [m] })), overrides: [] }, x)?.label;
          const used = p.names.filter(x => by(x.name) === n).reduce((t, x) => t + x.inCount + x.outCount, 0);
          return <li key={n}><span><bdi>{n}</bdi></span><span class="sub num">{used} {used === 1 ? 'transfer' : 'transfers'}</span>
            <button class="icon-btn" aria-label={`Remove ${n}`} disabled={names.length === 1} onClick={() => setNames(names.filter(x => x !== n))}><X size={14} aria-hidden="true" /></button></li>;
        })}</ul>
        <span class="hint">A transfer is theirs when the name on it starts with one of these.</span>
      </div>
      <div class="field"><span>Merge with</span>
        <div class="inline">
          <select class="control" aria-label="Merge with" value={mergeWith} onChange={x => setMergeWith((x.target as HTMLSelectElement).value)}>
            <option value="">Choose a person or a bank name…</option>
            <optgroup label="People">{others.map(o => <option key={o.label} value={o.label}>{o.label}</option>)}</optgroup>
            <optgroup label="Not linked yet">{data.unknown.map(u => <option key={u.name} value={u.name}>{call(u.name)}</option>)}</optgroup>
          </select>
          <button class="btn" disabled={busy || !mergeWith} onClick={merge}>Merge</button>
        </div>
        <span class="hint">Their bank names and tags move here, and they become one person.</span>
      </div>
      </Fold>
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}

function LinkName({ name: n, data, onClose, onSaved }: { name: NameStats; data: PeopleData; onClose: () => void; onSaved: () => void }) {
  const [into, setInto] = useState(''), call = useCalls(data);
  const [label, setLabel] = useState(() => [...strangers(data).guesses, ...strangers(data).ask].find(g => g.names.includes(n.name))?.call ?? call(n.name));
  const [as, setAs] = useState<Relation>(() => strangers(data).guesses.find(g => g.names.includes(n.name))?.as ?? 'friend');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setErr(null); try { await f(); onSaved(); } catch (x) { setErr(failed(x)); setBusy(false); } };

  return (
    <Sheet title="Who is this?" onClose={onClose} footer={<>
      <span class="grow" />
      <button class="btn" onClick={onClose}>Cancel</button>
      {into
        ? <button class="btn primary" disabled={busy} onClick={() => run(() => api('people/merge', { body: { into, from: [n.name] } }))}>{busy ? 'Saving…' : 'Link'}</button>
        : <button class="btn primary" disabled={busy || !label.trim()} onClick={() => run(() => api('people', { body: { label: label.trim(), as, match: [n.name] } }))}>{busy ? 'Saving…' : 'Add person'}</button>}
    </>}>
      <div class="person-summary"><Avatar name={label || call(n.name)} size={40} /><div><p class="name">{call(n.name)}</p><p class="sub">The bank writes <bdi>{n.name}</bdi></p><Totals s={n} /></div></div>
      <label class="field"><span>Someone you already have</span>
        <select class="control" value={into} onChange={x => setInto((x.target as HTMLSelectElement).value)}>
          <option value="">No, a new person</option>
          {data.people.map(p => <option key={p.label} value={p.label}>{p.label}</option>)}
        </select>
        <span class="hint">Choose them if this is another way to write their name.</span>
      </label>
      {!into && <>
        <label class="field"><span>Name</span><input class="control" value={label} onInput={x => setLabel((x.target as HTMLInputElement).value)} /></label>
        <RelationPicker value={as} onChange={setAs} />
      </>}
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}
