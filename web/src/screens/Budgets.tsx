// Budgets — "How much is left?" Only the limits you set are on the screen; adding one starts from what you usually spend.
import { useState } from 'preact/hooks';
import { Plus } from 'lucide-preact';
import { api } from '../api.ts';
import { refresh, sayWithUndo } from '../change.ts';
import { amountIn } from '../amount.ts';
import { cur, whole, SHORT } from '../format.ts';
import { Blank, Figure, Sheet, Tile, useApi } from '../ui.tsx';
import { CATEGORY_CHOICES } from '../categories.ts';

interface BudgetData {
  total?: number | null; categories: Record<string, number>; usual: Record<string, number>; usualMonth: number;
  spent: Record<string, number>; month: string; day: number; daysInMonth: number;
}
interface Row { name: string; usual: number; spent: number; budget: number | null }
// categories that make sense to budget (not transfers, paybacks or household)
const BUDGETABLE = CATEGORY_CHOICES.filter(c => !['Household', 'Paid back by friends', 'Uncategorized', 'Investing', 'Wallet top-ups'].includes(c));
const suggest = (usual: number) => Math.max(100, Math.round((usual * 0.9) / 50) * 50); // 10% under usual, to the nearest 50

export function Budgets(_: { onChange: () => void }) {
  const { data: d, error, reload } = useApi<BudgetData>('budgets');
  const [editing, setEditing] = useState<Row | 'pick' | null>(null);
  if (!d) return <Blank title="Budgets" error={error} retry={reload} figure />;

  // (a limit set for something else before is still a limit: it shows, so that it can be removed)
  const rows: Row[] = [...new Set([...BUDGETABLE, ...Object.keys(d.categories)])].map(c => ({ name: c, usual: d.usual[c] ?? 0, spent: d.spent[c] ?? 0, budget: d.categories[c] ?? null }))
    .sort((a, b) => b.usual + b.spent - (a.usual + a.spent));
  const set = rows.filter(r => r.budget), free = rows.filter(r => !r.budget);
  const ideas = free.filter(r => r.usual >= 300 && r.name !== 'Sent via InstaPay').slice(0, 3);
  const total: Row = { name: 'total', usual: d.usualMonth, spent: Object.entries(d.spent).reduce((t, [, v]) => t + v, 0), budget: d.total ?? null };
  const now = d.day / d.daysInMonth;
  const put = (category: string, amount: number | null) => api('budgets', { body: { category, amount } });
  const save = async ({ name, budget: was }: Row, amount: number | null) => {
    await put(name, amount); setEditing(null); refresh();
    sayWithUndo(amount === null ? 'Limit removed' : was ? 'Limit changed' : 'Limit set', () => put(name, was), refresh);
  };

  return (
    <div class="screen narrow">
      <header class="title-row"><h1>Budgets</h1></header>

      <section class="card">
        {total.budget ? <button class="plain-btn" onClick={() => setEditing(total)}>
          <span class="label">{total.spent > total.budget ? 'Over your monthly budget' : 'Left this month'}</span>
          <Figure value={Math.abs(total.budget - total.spent)} unit={cur()} />
          <Meter spent={total.spent} limit={total.budget} now={now} />
          <span class="sub">{whole(total.spent)} spent of {whole(total.budget)}. The mark is today.</span>
        </button> : <>
          <h2 class="lead">Give the whole month a limit</h2>
          <p class="subline">{d.usualMonth > 0 ? <>You usually spend <span class="num">{whole(d.usualMonth)}</span> {cur()}.</> : 'Your Overview then compares with it.'}</p>
          <button class="btn primary full" onClick={() => setEditing(total)}>Set a monthly budget</button>
        </>}
      </section>

      <section class="card">
        <header class="card-head"><h2>By category</h2>{set.length > 0 && <button class="link" onClick={() => setEditing('pick')}>Add</button>}</header>
        {set.length > 0 ? <ul class="rows">
          {set.map(r => <li key={r.name}><button class="cat" onClick={() => setEditing(r)}>
            <Tile category={r.name} />
            <span class="cat-main">
              <span class="cat-line"><span class="name">{SHORT[r.name] ?? r.name}</span><span class={`num${r.spent > r.budget! ? ' bad-ink' : ''}`}>{whole(r.budget! - r.spent)} {r.spent > r.budget! ? 'over' : 'left'}</span></span>
              <Meter spent={r.spent} limit={r.budget!} now={now} />
            </span></button></li>)}
        </ul> : <>
          {ideas.length > 0 && <p class="hint">A few to start with, a little under what you usually spend.</p>}
          <ul class="rows">
            {ideas.map(r => <li key={r.name} class="tx static"><Tile category={r.name} />
              <span class="tx-main"><span class="name">{SHORT[r.name] ?? r.name}</span><span class="sub">Usually <span class="num">{whole(r.usual)}</span></span></span>
              <button class="btn sm" onClick={() => setEditing(r)}><Plus size={15} aria-hidden="true" /><span class="num">{whole(suggest(r.usual))}</span></button></li>)}
          </ul>
          <button class="more-btn" onClick={() => setEditing('pick')}>{ideas.length ? 'Another category' : 'Choose a category'}</button>
        </>}
      </section>

      {editing === 'pick' && <Sheet title="Which category?" onClose={() => setEditing(null)}>
        <ul class="rows">{free.map(r => <li key={r.name}><button class="tx" onClick={() => setEditing(r)}><Tile category={r.name} /><span class="tx-main"><span class="name">{SHORT[r.name] ?? r.name}</span></span>{r.usual > 0 && <span class="sub num">Usually {whole(r.usual)}</span>}</button></li>)}</ul>
      </Sheet>}
      {editing && editing !== 'pick' && <LimitSheet key={editing.name} row={editing} onClose={() => setEditing(null)} onSave={v => save(editing, v)} />}
    </div>
  );
}

/** Spent against a limit, with a mark for today: the bar behind the mark means there's room. */
function Meter({ spent, limit, now }: { spent: number; limit: number; now: number }) {
  return <span class="meter"><i style={{ width: `${Math.max(0, Math.min(spent / limit, 1)) * 100}%` }} class={spent > limit ? 'over' : ''} /><b style={{ left: `${now * 100}%` }} /></span>;
}

function LimitSheet({ row: r, onClose, onSave }: { row: Row; onClose: () => void; onSave: (v: number | null) => Promise<void> }) {
  const idea = r.usual > 0 ? suggest(r.usual) : null;
  const [text, setText] = useState(r.budget ? whole(r.budget) : idea ? whole(idea) : '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const v = amountIn(text);
  const put = async (x: number | null) => { setBusy(true); setErr(null); try { await onSave(x); } catch (e) { setErr(String((e as Error).message)); setBusy(false); } };
  return (
    <Sheet title={r.name === 'total' ? 'Monthly budget' : SHORT[r.name] ?? r.name} onClose={onClose} footer={<>
      {r.budget && <button class="btn ghost danger" disabled={busy} onClick={() => put(null)}>Remove limit</button>}<span class="grow" />
      <button class="btn primary" disabled={busy || !(v >= 1) || v === r.budget} onClick={() => put(v)}>{busy ? 'Saving…' : 'Set limit'}</button>
    </>}>
      <label class="field big-field"><span class="sr-only">Limit</span>
        <span class="amount-input"><input class="control num" inputMode="decimal" value={text} placeholder="0" onInput={e => setText((e.target as HTMLInputElement).value)} /><span class="unit">{cur()} a month</span></span></label>
      <dl class="kv">
        <div><dt>Spent this month</dt><dd class="num">{whole(r.spent)}</dd></div>
        {r.usual > 0 && <div><dt>Usually, in a month</dt><dd class="num">{whole(r.usual)}</dd></div>}
      </dl>
      {r.name === 'total' && <p class="hint">Your Overview and the widget will compare with this instead of your usual month.</p>}
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}
