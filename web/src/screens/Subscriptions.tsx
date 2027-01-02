// Subscriptions — "What do I pay for regularly, and what does it really cost?"
// Found from repeating charges, plus any you add yourself (paid in cash, by another card, or to keep an eye on).
import { useState } from 'preact/hooks';
import { Repeat, Search } from 'lucide-preact';
import { api, type Entry } from '../api.ts';
import { accountShort, cairoToday, cur, dayLabel, dayShort, money, MONTHS, onDay, shortDate, whole } from '../format.ts';
import { amountIn } from '../amount.ts';
import { Amount, ask, Avatar, Blank, Empty, EmptyLine, ErrorLine, Figure, Fold, Seg, Sheet, SkeletonRows, Tile, toast, useApi } from '../ui.tsx';
import { fxOf, isForeign } from '../../../src/ledger/fees.ts';
import type { Cadence } from '../../../src/ledger/subscriptions.ts';
import { config, hasCard, idOf } from '../../../src/config.ts';

interface Sub {
  name: string; amount: number; fee: number; cadence: Cadence; dayOfMonth: number; charges: number; last: string; next: string;
  status: 'active' | 'late' | 'stopped'; monthlyCost: number; source: 'found' | 'added'; hidden: boolean; id?: string; month?: number; fx?: boolean;
  was?: number;     // the price before it last changed
  match?: string;   // the place it's tied to: its charges are the ones from there at about this price
}
export interface SubsData { subscriptions: Sub[]; monthly: number }
export const EVERY: Record<Cadence, string> = { weekly: 'every week', monthly: 'every month', 'every 2 months': 'every 2 months', 'every 3 months': 'every 3 months', yearly: 'every year' };
const due = (s: Sub, today: string) => (s.next === today ? 'Due today' : s.next > today ? `Next on ${shortDate(s.next)}` : `Was due ${onDay(s.next, today)}`);

/** Hide one that isn't a subscription, or show it again. */
export async function hideSub(s: Pick<Sub, 'name'>, hidden: boolean, done: () => void) {
  try { await api('subscriptions/hide', { body: { name: s.name, hidden } }); } catch (x) { toast(`Not saved. ${(x as Error).message}`); return; }
  done(); if (hidden) toast(`${s.name} is hidden`, { name: 'Undo', run: () => hideSub(s, false, done) });
}

export function Subscriptions() {
  const { data, error, reload } = useApi<SubsData>('subscriptions');
  const [editing, setEditing] = useState<Sub | 'new' | null>(null);
  if (!data) return <Blank title="Subscriptions" error={error} retry={reload} figure />;
  const active = data.subscriptions.filter(s => s.status !== 'stopped' && !s.hidden).sort((a, b) => b.monthlyCost - a.monthlyCost);
  const other = data.subscriptions.filter(s => s.status === 'stopped' || s.hidden);
  const hide = (s: Sub, hidden: boolean) => hideSub(s, hidden, reload);
  const today = cairoToday(), key = (s: Sub) => s.id ?? `${s.name} ${s.cadence} ${s.amount}`; // one place can have several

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
              <li key={key(s)}>
                <button class="tx" onClick={() => setEditing(s)}>
                  <Avatar name={s.name} size={36} />
                  <span class="tx-main">
                    <span class="name" dir="auto">{s.name}</span>
                    <span class={`sub${s.status === 'late' ? ' warn-ink' : ''}`}>{due(s, today)}{s.was && s.status !== 'late' ? ` · price was ${whole(s.was)}` : ''}</span>
                  </span>
                  {s.cadence === 'monthly' ? <span class="num amount">{money(s.monthlyCost)}</span>
                    : <span class="amount-col"><span class="num w500">{money(s.monthlyCost)}</span><span class="sub"><span class="num">{whole(s.amount + s.fee)}</span> {EVERY[s.cadence]}</span></span>}
                </button>
              </li>
            ))}
          </ul>
        </>}
      </section>

      {other.length > 0 && (
        <section class="card fold-card"><Fold title={`${other.length} hidden or stopped`}>
          <ul class="rows">{other.map(s => (
            <li key={key(s)} class="tx static">
              <Avatar name={s.name} size={36} />
              <span class="tx-main"><span class="name" dir="auto">{s.name}</span><span class="sub">{s.hidden ? 'Hidden by you' : s.last ? `No charge since ${shortDate(s.last)}` : 'Stopped'}</span></span>
              {s.hidden && <button class="btn sm" aria-label={`Show ${s.name}`} onClick={() => hide(s, false)}>Show</button>}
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
  if (sub && !editable(sub.cadence)) return <SubFacts s={sub} onClose={onClose} onHide={onHide} />;
  if (!sub && !from && !manual) return <PickCharge onPick={setFrom} onManual={() => setManual(true)} onClose={onClose} />;
  return <SubForm sub={sub} from={from} onClose={onClose} onSaved={onSaved} onHide={onHide} onChangeCharge={!sub && !initial ? () => { setFrom(null); setManual(false); } : undefined} />;
}

// your own can be paid every month or every year; the ones found on another schedule are shown as they are
const editable = (c: Cadence): c is 'monthly' | 'yearly' => c === 'monthly' || c === 'yearly';
function SubFacts({ s, onClose, onHide }: { s: Sub; onClose: () => void; onHide?: (s: Sub) => void }) {
  const today = cairoToday();
  return (
    <Sheet title={s.name} onClose={onClose} footer={<>{onHide && <button class="btn ghost" onClick={() => onHide(s)}>Not a subscription</button>}<span class="grow" /><button class="btn" onClick={onClose}>Close</button></>}>
      <dl class="kv">
        <div><dt>Price</dt><dd><span class="num">{money(s.amount)}</span></dd></div>
        {s.fee > 0 && <div><dt>The bank's fee</dt><dd><span class="num">{money(s.fee)}</span></dd></div>}
        <div><dt>Charged</dt><dd>{EVERY[s.cadence].replace('e', 'E')}</dd></div>
        <div><dt>For one month</dt><dd><span class="num">{money(s.monthlyCost)}</span></dd></div>
        <div><dt>Last charge</dt><dd>{dayShort(s.last, today)}</dd></div>
        <div><dt>{s.next < today ? 'Was due' : 'Next charge'}</dt><dd>{s.next === today ? 'Today' : shortDate(s.next)}</dd></div>
      </dl>
    </Sheet>
  );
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
    .filter(e => !q || `${e.merchant} ${e.category}`.toLowerCase().includes(q) || money(e.amount).replace(/,/g, '').startsWith(q.replace(/,/g, '')));

  return (
    <Sheet title="Which charge is it?" onClose={onClose} footer={<>
      <button class="btn ghost" onClick={onManual}>It's paid another way</button><span class="grow" /><button class="btn" onClick={onClose}>Cancel</button>
    </>}>
      <p class="meta-line">Later charges from the same place, at about the same price, will count too.</p>
      <label class="search"><Search size={17} aria-hidden="true" /><input type="search" placeholder="Search a place or an amount" aria-label="Search a place or an amount" value={query} onInput={e => setQuery((e.target as HTMLInputElement).value)} /></label>
      {error && <ErrorLine error={error} retry={reload} />}
      {!data && !error && <SkeletonRows n={7} />}
      {data && !charges.length && <EmptyLine>No charges match.</EmptyLine>}
      <ul class="rows pick-list">
        {charges.slice(0, 80).map(e => (
          <li key={e.id}>
            <button class="tx" onClick={() => onPick(e)}>
              <Tile category={e.category} />
              <span class="tx-main"><span class="name" dir="auto">{e.merchant}</span><span class="sub">{dayShort(e.date.slice(0, 10), today)} · {e.category} · {accountShort(e.account)}</span></span>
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
  const day0 = from ? +from.date.slice(8, 10) : sub?.dayOfMonth ?? +cairoToday().slice(8, 10);
  const [name, setName] = useState(sub?.name ?? from?.merchant ?? '');
  const [amount, setAmount] = useState(sub ? String(sub.amount) : from ? String(from.amount) : '');
  const [cadence, setCadence] = useState<'monthly' | 'yearly'>(sub?.cadence === 'yearly' ? 'yearly' : 'monthly');
  const [day, setDay] = useState(String(day0));
  const [month, setMonth] = useState(String(sub?.month ?? +(from?.date ?? sub?.next ?? cairoToday()).slice(5, 7)));
  const [fx, setFx] = useState(sub ? (sub.fx ?? sub.fee > 0) : !!from && [from.merchant, from.baseName, from.raw].some(n => n && isForeign(n)) && from.account === idOf('credit'));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setErr(null); try { await f(); onSaved(); } catch (x) { setErr(String((x as Error).message)); setBusy(false); } };
  const amt = amountIn(amount), onDate = amountIn(day);
  const valid = name.trim() && amt > 0 && Number.isInteger(onDate) && onDate >= 1 && onDate <= 31;
  const changed = !sub || name.trim() !== sub.name || amt !== sub.amount || cadence !== sub.cadence || onDate !== sub.dayOfMonth || (cadence === 'yearly' && +month !== (sub.month ?? +sub.next.slice(5, 7))) || fx !== (sub.fx ?? sub.fee > 0);

  return (
    <Sheet title={sub ? sub.name : 'Add a subscription'} onClose={onClose} footer={<>
      {sub?.source === 'added' && <button class="btn ghost danger" disabled={busy} onClick={async () => await ask({ title: `Remove ${sub.name}?`, text: 'Its past charges stay in your activity.', yes: 'Remove', danger: true }) && run(() => api(`subscriptions?id=${sub.id}`, { method: 'DELETE' }))}>Remove</button>}
      {found && onHide && <button class="btn ghost" disabled={busy} onClick={() => onHide(sub!)}>Not a subscription</button>}
      <span class="grow" />
      <button class="btn" onClick={onClose}>Cancel</button>
      <button class="btn primary" disabled={busy || !valid || !changed} onClick={() => run(() => api('subscriptions', { body: { id: sub?.id, name: name.trim(), amount: amt, cadence, day: onDate, ...(cadence === 'yearly' ? { month: +month } : {}), fx, ...(match ? { match } : {}) } }))}>
        {busy ? 'Saving…' : 'Save'}</button>
    </>}>
      {match ? (
        <div class="tied">
          <Tile category="Subscriptions" />
          <span class="tx-main"><span class="name">Paid to <bdi>{match}</bdi></span>
            <span class="sub">{from ? `${dayLabel(from.date.slice(0, 10), cairoToday())} · ${money(from.amount)}` : sub?.last ? `${sub.charges} ${sub.charges === 1 ? 'charge' : 'charges'}, the last ${onDay(sub.last, cairoToday())}` : 'No charge from there yet'}</span></span>
          {onChangeCharge && <button class="btn sm" onClick={onChangeCharge}>Change</button>}
        </div>
      ) : (
        <p class="meta-line">A payment of this amount around its day counts as paid.{onChangeCharge && <> <button class="link sm" onClick={onChangeCharge}>Choose a charge</button></>}</p>
      )}
      <label class="field"><span>Name</span><input class="control" dir="auto" maxLength={80} value={name} placeholder="Gym, iCloud, Shahid…" onInput={e => setName((e.target as HTMLInputElement).value)} /></label>
      <label class="field"><span>Price</span><span class="amount-input"><input class="control num" inputMode="decimal" value={amount} onInput={e => setAmount((e.target as HTMLInputElement).value)} /><span class="unit">{cur()}</span></span></label>
      <fieldset class="field"><legend>Charged</legend>
        <Seg label="Charged" value={cadence} options={[{ id: 'monthly', name: 'Every month' }, { id: 'yearly', name: 'Every year' }]} onChange={setCadence} />
      </fieldset>
      <div class="field-row">
        <label class="field"><span>On day</span><input class="control num" inputMode="numeric" value={day} onInput={e => setDay((e.target as HTMLInputElement).value)} /></label>
        {cadence === 'yearly' && <label class="field"><span>Of</span><select class="control" value={month} onChange={e => setMonth((e.target as HTMLSelectElement).value)}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label>}
      </div>
      {(hasCard() || fx) && <label class="switch-row"><span><b>Foreign company, on the credit card</b><span class="sub">Adds the bank's {config().fees.foreignPercent}% fee{amt > 0 ? `, ${money(fxOf(amt))}` : ''}</span></span>
        <input type="checkbox" role="switch" checked={fx} onChange={e => setFx((e.target as HTMLInputElement).checked)} /></label>}
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}
