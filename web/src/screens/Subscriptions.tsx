// Subscriptions — "What do I pay for regularly, and what does it really cost?"
// Found from repeating charges, plus any you add yourself (paid in cash, by another card, or to keep an eye on).
import { cur } from '../format.ts';
import { idOf } from '../../../src/config.ts';
import { useState } from 'preact/hooks';
import { Repeat, Search } from 'lucide-preact';
import { api, type Entry } from '../api.ts';
import { accountShort, MONTHS, cairoToday, dayLabel, dayShort, money, shortDate, whole } from '../format.ts';
import { Amount, ask, Avatar, Blank, Empty, EmptyLine, ErrorLine, Figure, Fold, Seg, Sheet, SkeletonRows, Tile, toast, useApi } from '../ui.tsx';
import { fxOf, isForeign } from '../../../src/ledger/fees.ts';
import { config } from '../../../src/config.ts';

interface Sub {
  name: string; amount: number; fee: number; cadence: 'monthly' | 'yearly'; dayOfMonth: number; charges: number; last: string; next: string;
  status: 'active' | 'late' | 'stopped'; monthlyCost: number; source: 'found' | 'added'; hidden: boolean; id?: string; month?: number; fx?: boolean;
  was?: number;     // the price before it last changed
  match?: string;   // the place it's tied to: its charges are the ones from there at about this price
}
interface SubsData { subscriptions: Sub[]; monthly: number; fees: number }

export function Subscriptions() {
  const { data, error, reload } = useApi<SubsData>('subscriptions');
  const [editing, setEditing] = useState<Sub | 'new' | null>(null);
  if (!data) return <Blank title="Subscriptions" error={error} retry={reload} figure />;
  const active = data.subscriptions.filter(s => s.status !== 'stopped' && !s.hidden).sort((a, b) => b.monthlyCost - a.monthlyCost);
  const other = data.subscriptions.filter(s => s.status === 'stopped' || s.hidden);
  const hide = async (s: Sub, hidden: boolean) => { await api('subscriptions/hide', { body: { name: s.name, hidden } }); reload(); if (hidden) toast(`${s.name} is hidden`, { name: 'Undo', run: () => hide(s, false) }); };

  return (
    <div class="screen narrow">
      <header class="title-row">
        <h1>Subscriptions</h1>
        <button class="btn" onClick={() => setEditing('new')}>Add</button>
      </header>

      <section class="card">
        {!active.length ? <Empty icon={<Repeat size={24} aria-hidden="true" />} hue={268} title="No subscriptions yet">They appear here once a charge repeats. You can also add one.</Empty> : <>
          <p class="label">Every month</p>
          <Figure value={data.monthly} unit={cur()} />
          <p class="status"><span class="num">{whole(data.monthly * 12)}</span> a year</p>
          <ul class="rows">
            {active.map(s => (
              <li key={s.name}>
                <button class="tx" onClick={() => setEditing(s)}>
                  <Avatar name={s.name} size={36} />
                  <span class="tx-main">
                    <span class="name">{s.name}</span>
                    <span class={`sub${s.status === 'late' ? ' warn-ink' : ''}`}>{s.status === 'late' ? `Was due ${shortDate(s.next)}` : `Next on ${shortDate(s.next)}`}{s.was ? ` · price was ${whole(s.was)}` : ''}</span>
                  </span>
                  <span class="num amount">{money(s.monthlyCost)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>}
      </section>

      {other.length > 0 && (
        <section class="card fold-card"><Fold title={`${other.length} hidden or stopped`}>
          <ul class="rows">{other.map(s => (
            <li key={s.name} class="tx static">
              <Avatar name={s.name} size={36} />
              <span class="tx-main"><span class="name">{s.name}</span><span class="sub">{s.hidden ? 'Hidden by you' : s.last ? `No charge since ${shortDate(s.last)}` : 'Stopped'}</span></span>
              {s.hidden && <button class="btn sm" onClick={() => hide(s, false)}>Show</button>}
            </li>
          ))}</ul>
        </Fold></section>
      )}

      {editing && <EditSub sub={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onHide={s => { setEditing(null); hide(s, true); }}
        onSaved={() => { setEditing(null); reload(); toast('Saved'); }} />}
    </div>
  );
}

/** A subscription sheet. New ones start by choosing the charge they belong to (or "paid another way"). */
export function EditSub({ sub, from: initial, onClose, onSaved, onHide }: { sub: Sub | null; from?: Entry; onClose: () => void; onSaved: () => void; onHide?: (s: Sub) => void }) {
  const [from, setFrom] = useState<Entry | null>(initial ?? null);
  const [manual, setManual] = useState(false);
  if (!sub && !from && !manual) return <PickCharge onPick={setFrom} onManual={() => setManual(true)} onClose={onClose} />;
  return <SubForm sub={sub} from={from} onClose={onClose} onSaved={onSaved} onHide={onHide} onChangeCharge={!sub && !initial ? () => { setFrom(null); setManual(false); } : undefined} />;
}

/** The last two months of charges, newest first, one row per place and price. */
function PickCharge({ onPick, onManual, onClose }: { onPick: (e: Entry) => void; onManual: () => void; onClose: () => void }) {
  const today = cairoToday(), m = today.slice(0, 7);
  const prev = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 2, 1)).toISOString().slice(0, 7);
  const a = useApi<{ entries: Entry[] }>(`entries?month=${m}`), b = useApi<{ entries: Entry[] }>(`entries?month=${prev}`);
  const data = a.data && b.data ? [a.data, b.data] : null, error = a.error ?? b.error, reload = () => { a.reload(); b.reload(); };
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const seen = new Set<string>();
  const charges = (data ?? []).flatMap(d => d.entries)
    .filter(e => e.type === 'expense' && e.amount > 0 && e.source !== 'fee' && e.category !== 'Bank Fees' && e.category !== 'Household')
    .sort((a, b) => b.date.localeCompare(a.date))
    .filter(e => { const k = `${e.merchant}|${e.amount}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .filter(e => !q || `${e.merchant} ${e.category} ${e.amount}`.toLowerCase().includes(q));

  return (
    <Sheet title="Which charge is it?" onClose={onClose} footer={<>
      <button class="btn ghost" onClick={onManual}>It's paid another way</button><span class="grow" /><button class="btn" onClick={onClose}>Cancel</button>
    </>}>
      <p class="meta-line">Later charges from the same place, at about the same price, will count too.</p>
      <label class="search"><Search size={17} aria-hidden="true" /><input type="search" placeholder="Search a place or an amount" value={query} onInput={e => setQuery((e.target as HTMLInputElement).value)} /></label>
      {error && <ErrorLine error={error} retry={reload} />}
      {!data && !error && <SkeletonRows n={7} />}
      {data && !charges.length && <EmptyLine>No charges match.</EmptyLine>}
      <ul class="rows pick-list">
        {charges.slice(0, 80).map(e => (
          <li key={e.id}>
            <button class="tx" onClick={() => onPick(e)}>
              <Tile category={e.category} />
              <span class="tx-main"><span class="name">{e.merchant}</span><span class="sub">{dayShort(e.date.slice(0, 10), today)} · {e.category} · {accountShort(e.account)}</span></span>
              <Amount value={e.amount} type={e.type} />
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

function SubForm({ sub, from, onClose, onSaved, onHide, onChangeCharge }: { sub: Sub | null; from: Entry | null; onClose: () => void; onSaved: () => void; onHide?: (s: Sub) => void; onChangeCharge?: () => void }) {
  const found = sub?.source === 'found';
  const match = from?.merchant ?? sub?.match ?? (found ? sub!.name : undefined);
  const day0 = from ? +from.date.slice(8, 10) : sub?.dayOfMonth ?? new Date().getDate();
  const [name, setName] = useState(sub?.name ?? from?.merchant ?? '');
  const [amount, setAmount] = useState(sub ? String(sub.amount) : from ? String(from.amount) : '');
  const [cadence, setCadence] = useState<'monthly' | 'yearly'>(sub?.cadence ?? 'monthly');
  const [day, setDay] = useState(String(day0));
  const [month, setMonth] = useState(String(sub?.month ?? (from ? +from.date.slice(5, 7) : new Date().getMonth() + 1)));
  const [fx, setFx] = useState(sub ? (sub.fx ?? sub.fee > 0) : !!from && [from.merchant, from.baseName, from.raw].some(n => n && isForeign(n)) && from.account === idOf('credit'));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setErr(null); try { await f(); onSaved(); } catch (x) { setErr(String((x as Error).message)); setBusy(false); } };
  const amt = Number(amount.replace(/,/g, ''));
  const valid = name.trim() && amt > 0 && +day >= 1 && +day <= 31;

  return (
    <Sheet title={sub ? sub.name : 'Add a subscription'} onClose={onClose} footer={<>
      {sub?.source === 'added' && <button class="btn ghost danger" disabled={busy} onClick={async () => await ask({ title: `Remove ${sub.name}?`, text: 'Its past charges stay in your activity.', yes: 'Remove', danger: true }) && run(() => api(`subscriptions?id=${sub.id}`, { method: 'DELETE' }))}>Remove</button>}
      {found && onHide && <button class="btn ghost" disabled={busy} onClick={() => onHide(sub!)}>Not a subscription</button>}
      <span class="grow" />
      <button class="btn" onClick={onClose}>Cancel</button>
      <button class="btn primary" disabled={busy || !valid} onClick={() => run(() => api('subscriptions', { body: { id: sub?.id, name: name.trim(), amount: amt, cadence, day: +day, ...(cadence === 'yearly' ? { month: +month } : {}), fx, ...(match ? { match } : {}) } }))}>
        {found ? 'Save my version' : 'Save'}</button>
    </>}>
      {match ? (
        <div class="tied">
          <Tile category="Subscriptions" />
          <span class="tx-main"><span class="name">Tied to {match}</span>
            <span class="sub">{from ? `${dayLabel(from.date.slice(0, 10), cairoToday())} · ${money(from.amount)}` : sub?.last ? `${sub.charges} ${sub.charges === 1 ? 'charge' : 'charges'} · last ${shortDate(sub.last)}` : 'No charge from there yet'}</span></span>
          {onChangeCharge && <button class="btn sm" onClick={onChangeCharge}>Change</button>}
        </div>
      ) : (
        <p class="meta-line">Not tied to a charge.{onChangeCharge && <> <button class="link sm" onClick={onChangeCharge}>Choose a charge</button></>}</p>
      )}
      <label class="field"><span>Name</span><input class="control" value={name} placeholder="Gym, iCloud, Shahid…" onInput={e => setName((e.target as HTMLInputElement).value)} /></label>
      <label class="field"><span>Price ({cur()})</span><input class="control num" inputMode="decimal" value={amount} onInput={e => setAmount((e.target as HTMLInputElement).value)} /></label>
      <fieldset class="field"><legend>Charged</legend>
        <Seg label="Charged" value={cadence} options={[{ id: 'monthly', name: 'Every month' }, { id: 'yearly', name: 'Every year' }]} onChange={setCadence} />
      </fieldset>
      <div class="field-row">
        <label class="field"><span>On day</span><input class="control num" inputMode="numeric" value={day} onInput={e => setDay((e.target as HTMLInputElement).value)} /></label>
        {cadence === 'yearly' && <label class="field"><span>Of</span><select class="control" value={month} onChange={e => setMonth((e.target as HTMLSelectElement).value)}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label>}
      </div>
      <label class="switch-row"><span><b>Foreign company, on the credit card</b><span class="sub">Adds the bank's {config().fees.foreignPercent}% fee{amt > 0 ? `, ${money(fxOf(amt))}` : ''}</span></span>
        <input type="checkbox" role="switch" checked={fx} onChange={e => setFx((e.target as HTMLInputElement).checked)} /></label>
      {err && <p class="error-line">{err}</p>}
    </Sheet>
  );
}
