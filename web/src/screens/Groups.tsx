// Grouping: several transactions that belong to one thing (five ATM withdrawals for a car deposit) become one
// one-off with a reason. Spent or not, a group is kept out of the month's spending; it shows as a small line instead.
import { useEffect, useState } from 'preact/hooks';
import { X } from 'lucide-preact';
import { api, type Entry, type EntryGroup } from '../api.ts';
import { refresh, sayWithUndo } from '../change.ts';
import { cairoToday, cur, dayShort, money } from '../format.ts';
import { ask, CatField, EmptyLine, ErrorLine, Seg, Sheet, SkeletonRows, useApi } from '../ui.tsx';
import { CATEGORY_CHOICES } from '../categories.ts';

type Item = { date: string; amount: number; label?: string; back?: boolean };   // date: YYYY-MM-DD or YYYY-MM-DDTHH:MM; back: money that came to you
/** What something in a group adds to it: what friends paid back for a trip comes off the trip. */
export const adds = (e: Entry) => (e.type === 'income' || e.amount < 0 ? -Math.abs(e.amount) : e.amount);
const when = (i: Item) => `${dayShort(i.date.slice(0, 10), cairoToday())}${i.date.length > 10 ? ` ${i.date.slice(11, 16)}` : ''}`;
const key = (i: Item) => `${i.date.slice(0, 16)}|${Math.abs(i.amount).toFixed(2)}`;
/** A group's items, with the names of the payments they stand for, when those are known. */
const fromGroup = (g: EntryGroup, known: Entry[] = []): Item[] => { const left = [...known]; return g.entries.map(x => {
  const at = left.findIndex(e => e.date.startsWith(x.date) && Math.abs(Math.abs(e.amount) - x.amount) < 0.01), e = at < 0 ? undefined : left.splice(at, 1)[0];
  return { date: x.time ? `${x.date}T${x.time}` : x.date, amount: x.amount, label: e?.merchant, back: !!e && adds(e) < 0 };
}); };
const SPENDABLE = CATEGORY_CHOICES.filter(c => !['Sent via InstaPay', 'Family', 'Wallet top-ups', 'Paid back by friends', 'Household', 'Uncategorized'].includes(c));

const send = (g: Omit<EntryGroup, 'id'> & { id?: string }) => api('groups', { body: { ...g, entries: g.entries.map(x => ({ date: x.time ? `${x.date}T${x.time}` : x.date, amount: x.amount })) } });

/** A group you made, from wherever it's shown. It keeps only days and amounts, so the names are looked up in its months. */
export function EditGroup({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, error, loading, reload } = useApi<{ groups: EntryGroup[] }>('groups'), g = data?.groups.find(x => x.id === id);
  const [found, setFound] = useState<Entry[] | null>(null);
  useEffect(() => {
    if (!g) return;
    const months = [...new Set(g.entries.map(x => x.date.slice(0, 7)))].slice(-6);
    Promise.all(months.map(m => api<{ entries: Entry[] }>(`entries?month=${m}`))).then(l => setFound(l.flatMap(x => x.entries).filter(e => e.group === id)), () => setFound([]));
  }, [!g]);
  if (g && found) return <GroupSheet group={g} known={found} groups={data!.groups} onClose={onClose} onSaved={onClose} />;
  return <Sheet title={g?.name ?? 'Group'} onClose={onClose}>{error ? <ErrorLine error={error} retry={reload} /> : g || loading ? <SkeletonRows n={4} /> : <EmptyLine>This group isn't there any more.</EmptyLine>}</Sheet>;
}

/** Create a group from selected entries, add them to an existing group, or edit a group. */
export function GroupSheet({ selected = [], group, known, groups, onClose, onSaved }: { selected?: Entry[]; group?: EntryGroup; known?: Entry[]; groups: EntryGroup[]; onClose: () => void; onSaved: () => void }) {
  const [into, setInto] = useState<EntryGroup | undefined>(group);
  const base = into ? fromGroup(into, known) : [];
  const picked: Item[] = selected.map(e => ({ date: e.date, amount: Math.abs(e.amount), label: e.merchant, back: adds(e) < 0 }));
  const [items, setItems] = useState<Item[]>(() => together(base, picked));
  const [name, setName] = useState(into?.name ?? '');
  const [spending, setSpending] = useState(into?.spending ?? false);
  const [category, setCategory] = useState(into?.category ?? (selected[0] && SPENDABLE.includes(selected[0].category) ? selected[0].category : 'Cash'));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const total = items.reduce((t, i) => t + (i.back ? -i.amount : i.amount), 0);
  const others = groups.filter(g => g.id !== group?.id);

  const chooseInto = (id: string) => {
    const g = others.find(x => x.id === id);
    setInto(g);
    setItems(together(g ? fromGroup(g) : [], picked));
    if (g) { setName(g.name); setSpending(g.spending); if (g.category) setCategory(g.category); }
  };
  const run = async (f: () => Promise<unknown>, words: string, undo?: () => Promise<unknown>) => {
    setBusy(true); setErr(null);
    try { await f(); onSaved(); refresh(); sayWithUndo(words, undo, refresh); } catch (x) { setErr(String((x as Error).message)); setBusy(false); }
  };
  const save = () => run(() => api('groups', { body: { id: into?.id, name: name.trim(), spending, ...(spending ? { category } : {}), entries: items.map(i => ({ date: i.date, amount: i.amount })) } }), 'Saved');
  const ungroup = async () => {
    if (!await ask({ title: `Ungroup "${group!.name}"?`, text: 'Its transactions go back to normal.', yes: 'Ungroup', danger: true })) return;
    const { id, ...same } = group!;
    run(() => api(`groups?id=${id}`, { method: 'DELETE' }), 'Ungrouped', () => send(same));
  };

  return (
    <Sheet title={group ? group.name : 'Group as a one-off'} onClose={onClose} footer={<>
      {group && <button class="btn ghost danger" disabled={busy} onClick={ungroup}>Ungroup</button>}
      <span class="grow" />
      <button class="btn" onClick={onClose}>Cancel</button>
      <button class="btn primary" disabled={busy || !name.trim() || !items.length} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
    </>}>
      <p class="meta-line">{items.length} {items.length === 1 ? 'transaction' : 'transactions'}, <span class="num">{total < 0 ? '+' : ''}{money(total)}</span> {cur()}, kept out of the month's spending.</p>
      {!group && others.length > 0 && (
        <label class="field"><span>Add to</span>
          <select class="control" value={into?.id ?? ''} onChange={e => chooseInto((e.target as HTMLSelectElement).value)}>
            <option value="">A new group</option>
            {others.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </label>
      )}
      <label class="field"><span>What was it for?</span><input class="control" value={name} dir="auto" placeholder="Car deposit, a trip, cash I kept…" onInput={e => setName((e.target as HTMLInputElement).value)} /></label>
      <fieldset class="field"><legend>Was this money spent?</legend>
        <Seg label="Was this money spent?" value={spending ? 'yes' : 'no'} options={[{ id: 'yes', name: 'Spent' }, { id: 'no', name: 'Not spent' }]} onChange={v => setSpending(v === 'yes')} />
        <span class="hint">{spending
          ? 'A one-off purchase. History shows it with the one-offs.'
          : 'Kept as cash, saved, moved or lent.'}</span>
      </fieldset>
      {spending && (
        <CatField label="Counts as" value={category} options={SPENDABLE} onChange={setCategory} />
      )}
      <div class="field"><span>Transactions</span>
        <ul class="name-list">
          {items.map((i, n) => (
            <li key={`${key(i)}|${n}`}>
              <span><bdi>{i.label ?? when(i)}</bdi>{i.label && <span class="sub block">{when(i)}</span>}</span>
              <span class="row-end"><span class="num">{i.back ? '+' : ''}{money(i.amount)}</span>
                {items.length > 1 && <button class="icon-btn" aria-label="Take out of the group" onClick={() => setItems(items.filter(x => x !== i))}><X size={14} /></button>}</span>
            </li>
          ))}
        </ul>
      </div>
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}

/** What a group has, and what you add to it: something it has already isn't added twice (but two alike payments are two). */
function together(has: Item[], more: Item[]): Item[] {
  const left = [...has], out = [...has];
  for (const m of more) { const at = left.findIndex(x => key(x) === key(m)); if (at < 0) out.push(m); else out[out.indexOf(left.splice(at, 1)[0])] = m; }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
