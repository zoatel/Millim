// Grouping: several transactions that belong to one thing (five ATM withdrawals for a car deposit) become one
// one-off with a reason. Spent or not, a group is kept out of the month's spending; it shows as a small line instead.
import { cur } from '../format.ts';
import { useState } from 'preact/hooks';
import { X } from 'lucide-preact';
import { api, type Entry, type EntryGroup } from '../api.ts';
import { cairoToday, dayShort, money } from '../format.ts';
import { ask, CatField, Seg, Sheet } from '../ui.tsx';
import { CATEGORY_CHOICES } from '../categories.ts';

type Item = { date: string; amount: number; label?: string };   // date: YYYY-MM-DD or YYYY-MM-DDTHH:MM
const when = (i: Item) => `${dayShort(i.date.slice(0, 10), cairoToday())}${i.date.length > 10 ? ` ${i.date.slice(11, 16)}` : ''}`;
const key = (i: Item) => `${i.date.slice(0, 16)}|${Math.abs(i.amount).toFixed(2)}`;
const fromGroup = (g: EntryGroup): Item[] => g.entries.map(x => ({ date: x.time ? `${x.date}T${x.time}` : x.date, amount: x.amount }));
const SPENDABLE = CATEGORY_CHOICES.filter(c => !['Sent via InstaPay', 'Family', 'Wallet top-ups', 'Paid back by friends', 'Household', 'Uncategorized'].includes(c));

/** Create a group from selected entries, add them to an existing group, or edit a group. */
export function GroupSheet({ selected = [], group, groups, onClose, onSaved }: { selected?: Entry[]; group?: EntryGroup; groups: EntryGroup[]; onClose: () => void; onSaved: () => void }) {
  const [into, setInto] = useState<EntryGroup | undefined>(group);
  const base = into ? fromGroup(into) : [];
  const picked: Item[] = selected.map(e => ({ date: e.date, amount: Math.abs(e.amount), label: e.merchant }));
  const [items, setItems] = useState<Item[]>(() => dedupe([...base, ...picked]));
  const [name, setName] = useState(into?.name ?? '');
  const [spending, setSpending] = useState(into?.spending ?? false);
  const [category, setCategory] = useState(into?.category ?? (selected[0] && SPENDABLE.includes(selected[0].category) ? selected[0].category : 'Cash'));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const total = items.reduce((t, i) => t + i.amount, 0);
  const others = groups.filter(g => g.id !== group?.id);

  const chooseInto = (id: string) => {
    const g = others.find(x => x.id === id);
    setInto(g);
    setItems(dedupe([...(g ? fromGroup(g) : []), ...picked]));
    if (g) { setName(g.name); setSpending(g.spending); if (g.category) setCategory(g.category); }
  };
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setErr(null); try { await f(); onSaved(); } catch (x) { setErr(String((x as Error).message)); setBusy(false); } };
  const save = () => run(() => api('groups', { body: { id: into?.id, name: name.trim(), spending, ...(spending ? { category } : {}), entries: items.map(i => ({ date: i.date, amount: i.amount })) } }));

  return (
    <Sheet title={group ? group.name : 'Group as a one-off'} onClose={onClose} footer={<>
      {group && <button class="btn ghost danger" disabled={busy} onClick={async () => await ask({ title: `Ungroup "${group.name}"?`, text: 'Its transactions go back to normal.', yes: 'Ungroup', danger: true }) && run(() => api(`groups?id=${group.id}`, { method: 'DELETE' }))}>Ungroup</button>}
      <span class="grow" />
      <button class="btn" onClick={onClose}>Cancel</button>
      <button class="btn primary" disabled={busy || !name.trim() || !items.length} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
    </>}>
      <p class="meta-line">{items.length} {items.length === 1 ? 'transaction' : 'transactions'}, <span class="num">{money(total)}</span> {cur()}, kept out of the month's spending.</p>
      {!group && others.length > 0 && (
        <label class="field"><span>Add to</span>
          <select class="control" value={into?.id ?? ''} onChange={e => chooseInto((e.target as HTMLSelectElement).value)}>
            <option value="">A new group</option>
            {others.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </label>
      )}
      <label class="field"><span>What was it for?</span><input class="control" value={name} placeholder="Car deposit, a trip, cash I kept…" onInput={e => setName((e.target as HTMLInputElement).value)} /></label>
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
          {items.map(i => (
            <li key={key(i)}>
              <span>{i.label ?? when(i)}{i.label && <span class="sub block">{when(i)}</span>}</span>
              <span class="row-end"><span class="num">{money(i.amount)}</span>
                {items.length > 1 && <button class="icon-btn" aria-label="Take out of the group" onClick={() => setItems(items.filter(x => key(x) !== key(i)))}><X size={14} /></button>}</span>
            </li>
          ))}
        </ul>
      </div>
      {err && <p class="error-line">{err}</p>}
    </Sheet>
  );
}

function dedupe(list: Item[]): Item[] {
  const seen = new Map<string, Item>();
  for (const i of list) { const k = key(i), old = seen.get(k); seen.set(k, old ? { ...old, label: old.label ?? i.label } : i); }
  return [...seen.values()].sort((a, b) => a.date.localeCompare(b.date));
}
