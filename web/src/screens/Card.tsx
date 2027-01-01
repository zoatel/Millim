// Credit card — "What do I pay, and by when?" Then what the next bill looks like, and each installment with its progress.
import { useState } from 'preact/hooks';
import { ChevronRight, CreditCard, Search } from 'lucide-preact';
import { api, type CardData, type CardPurchase, type CardPlan } from '../api.ts';
import { refresh, sayWithUndo } from '../change.ts';
import { amountIn } from '../amount.ts';
import { accountOfKind, type AppConfig } from '../../../src/config.ts';
import { addMonths, lengthThatFits, monthsBetween, statementOf } from '../../../src/ledger/installments.ts';
import { cairoToday, cur, dayShort, MINUS, money, monthName, MONTHS, shortDate, whole } from '../format.ts';
import { ask, Blank, Empty, EmptyLine, ErrorLine, Figure, Fold, Sheet, SkeletonRows, Tile, toast, useApi } from '../ui.tsx';
import { AccountSheet } from './Settings.tsx';

/** "December", with the year only when it isn't this one. */
const monthOf = (ym: string) => (ym.slice(0, 4) === cairoToday().slice(0, 4) ? MONTHS[+ym.slice(5, 7) - 1] : monthName(ym));
const USUAL = [3, 6, 12, 18, 24];   // the lengths offered first; anything else is typed
const finished = (p: CardPlan) => !!p.paidOff || p.billed >= p.months;

type Open = { kind: 'bill' } | { kind: 'details' } | { kind: 'plan'; plan: CardPlan } | { kind: 'form'; plan?: CardPlan; purchase?: CardPurchase; fits?: number } | { kind: 'pick'; plan?: CardPlan };

/** `start`: opened from a payment in Activity ("2026-05-20T10:00|12000"), to add its installments. */
export function Card({ start }: { start?: string }) {
  const { data: d, error, reload } = useApi<CardData>('card');
  const list = useApi<{ purchases: CardPurchase[] }>('card/purchases');
  const conf = useApi<AppConfig>('config');
  const [open, setOpen] = useState<Open | null>(null);
  const [asked, setAsked] = useState(false);
  const title = accountOfKind('credit')?.short || 'Credit card';
  if (!d) return <Blank title={title} error={error} retry={reload} figure />;

  if (start && !asked && list.data) {
    setAsked(true);
    const p = list.data.purchases.find(x => `${x.date}|${x.amount}` === start), has = p && d.plans.find(x => isFor(x, p));
    if (has) setOpen({ kind: 'plan', plan: has }); else setOpen(p ? { kind: 'form', purchase: p } : { kind: 'pick' });
  }
  const running = d.plans.filter(p => !finished(p)).sort((a, b) => a.last.localeCompare(b.last)), done = d.plans.filter(finished);
  const close = () => setOpen(null), after = () => { setOpen(null); refresh(); };
  const gap = d.check?.difference ?? 0;

  return (
    <div class="screen narrow">
      <header class="title-row"><h1>{title}</h1></header>

      <section class="card">
        <ToPay d={d} />
        <button class="quiet-row strong" onClick={() => setOpen({ kind: 'bill' })}>
          <span class="tx-main"><span class="name">Next bill so far</span><span class="sub">{d.next.closed ? `Closed on ${shortDate(d.next.closes)}, the bank's message is on its way` : `Closes ${shortDate(d.next.closes)}, due ${shortDate(d.next.due)}`}</span></span>
          <span class="num amount">{whole(d.next.amount)}</span><ChevronRight size={16} aria-hidden="true" />
        </button>
      </section>

      <section class="card">
        <header class="card-head"><h2>Installments</h2>{d.plans.length > 0 && <button class="link" onClick={() => setOpen({ kind: 'pick' })}>Add</button>}</header>
        {gap !== 0 && <button class="tied check" onClick={() => setOpen(gap > 0 ? { kind: 'pick' } : { kind: 'bill' })} disabled={gap < 0}>
          <span class="tx-main"><span class="name">{gap > 0 ? <><span class="num">{whole(gap)}</span> isn't in the list</> : <><span class="num">{whole(-gap)}</span> too much in the list</>}</span>
            <span class="sub">{gap > 0 ? `Your ${monthOf(d.check!.month)} statement holds more installments. Which purchase is it?` : `Your ${monthOf(d.check!.month)} statement holds less than these add up to. One may be paid off, or have fewer months left.`}</span></span>
          {gap > 0 && <ChevronRight size={16} aria-hidden="true" />}
        </button>}
        {!d.plans.length && gap === 0 && <Empty icon={<CreditCard size={24} aria-hidden="true" />} hue={268} title="No installments">Add a purchase you're paying for month by month, and see what's left.
        </Empty>}
        {!d.plans.length && <button class={`btn full${gap === 0 ? ' primary' : ''}`} onClick={() => setOpen({ kind: 'pick' })}>Add installments</button>}
        <ul class="rows">{running.map(p => <PlanRow key={p.key} p={p} onClick={() => setOpen({ kind: 'plan', plan: p })} />)}</ul>
        {running.length > 1 && <p class="sum-row"><span>Left to pay</span><span class="num">{money(running.reduce((t, p) => t + p.left, 0))}</span></p>}
        {done.length > 0 && <Fold title={`${done.length} finished`}><ul class="rows">{done.map(p => <PlanRow key={p.key} p={p} onClick={() => setOpen({ kind: 'plan', plan: p })} />)}</ul></Fold>}
      </section>

      <section class="card">
        <div class="cat static">
          <span class="cat-main">
            <span class="cat-line"><span class="name">You owe in all</span><span class="num">{d.owed < 0 ? MINUS : ''}{money(d.owed)}</span></span>
            {d.limit > 0 && <span class="bar"><i style={{ width: `${Math.max(0, Math.min(1, d.owed / d.limit)) * 100}%` }} class={d.owed > d.limit ? 'over' : ''} /></span>}
            {d.limit > 0 && <span class="sub">{d.available >= 0 ? `${whole(d.available)} left of ${whole(d.limit)}` : `${whole(d.available)} over your ${whole(d.limit)} limit`}</span>}
          </span>
        </div>
        <button class="quiet-row" onClick={() => setOpen({ kind: 'details' })}>Card details<ChevronRight size={16} aria-hidden="true" /></button>
      </section>

      {open?.kind === 'bill' && <BillSheet d={d} onClose={close} />}
      {open?.kind === 'details' && !conf.data && <Sheet title="Credit card" onClose={close}>{conf.error ? <ErrorLine error={conf.error} retry={conf.reload} /> : <SkeletonRows n={4} />}</Sheet>}
      {open?.kind === 'details' && conf.data && <AccountSheet c={conf.data} id={accountOfKind('credit')!.id} onClose={close} onSaved={() => { toast('Saved'); after(); }} />}
      {open?.kind === 'plan' && <PlanSheet p={open.plan} onClose={close} onDone={after} onEdit={() => setOpen({ kind: 'form', plan: open.plan, purchase: list.data?.purchases.find(x => isFor(open.plan, x)) })} />}
      {open?.kind === 'pick' && <PickPurchase d={d} list={list} onClose={close} onPick={(purchase, fits) => setOpen({ kind: 'form', plan: open.plan, purchase, fits })} onType={() => setOpen({ kind: 'form', plan: open.plan })} />}
      {open?.kind === 'form' && <PlanForm key={open.purchase?.id ?? 'typed'} d={d} plan={open.plan} purchase={open.purchase} fits={open.fits} onClose={close} onDone={after} onChoose={() => setOpen({ kind: 'pick', plan: open.plan })} />}
    </div>
  );
}

/** Is this the payment a plan belongs to? By your choice, or for a plan from the bank: the same price, on the statement it started on. */
function isFor(p: CardPlan, x: CardPurchase): boolean {
  if (p.purchase) return x.date.slice(0, 10) === p.purchase.date && Math.abs(x.amount - p.purchase.amount) < 0.01 && (!p.purchase.time || x.date.length < 11 || x.date.slice(11, 16) === p.purchase.time);
  return !p.id && Math.abs(x.amount - p.total) < 0.01 && Math.abs(monthsBetween(statementOf(x.date), p.first)) <= 1;
}

/** The answer: what to pay by when, or that there's nothing to pay. */
function ToPay({ d }: { d: CardData }) {
  const st = d.statement, auto = accountOfKind('credit')?.autopay, today = cairoToday();
  if (!st) return <><p class="label">You owe</p><Figure value={d.owed} unit={cur()} /><p class="status">{d.fromStatement && d.at ? `From your statement, ${shortDate(d.at)}` : 'Nothing is due yet'}</p></>;
  if (st.paid) return <><p class="label">{monthOf(st.month)} statement</p><Figure value={st.amount} unit={cur()} /><p class="status good">{st.amount > 0 ? 'Paid' : 'Nothing to pay'}</p></>;
  const days = (Date.parse(st.due) - Date.parse(today)) / 864e5, part = st.amount - st.unpaid, least = Math.max(0, st.minimumDue - part);
  const words = days < 0 ? 'The due date has passed'
    : auto === 'full' ? 'The bank takes it by itself'
    : auto === 'minimum' ? `The bank takes only the minimum, ${whole(least)}`
    : part > 0 ? `You've paid ${whole(part)} of ${whole(st.amount)}`
    : `The minimum is ${whole(least)}`;
  return <><p class="label">{days < 0 ? 'Was due' : 'To pay by'} {shortDate(st.due)}</p><Figure value={st.unpaid} unit={cur()} />
    <p class={`status${days < 0 ? ' bad' : auto !== 'full' && days <= 3 ? ' warn' : ''}`}>{words}</p></>;
}

const Progress = ({ p }: { p: CardPlan }) => <span class="bar">{p.billed > 0 && <i style={{ width: `${(p.billed / p.months) * 100}%` }} />}</span>;

function PlanRow({ p, onClick }: { p: CardPlan; onClick: () => void }) {
  const end = finished(p);
  return (
    <li><button class="cat" onClick={onClick}>
      <Tile category={p.category ?? 'Shopping'} />
      <span class="cat-main cat-plan">
        <span class="cat-line"><bdi class="name">{p.merchant}</bdi><span class="num">{end ? whole(p.total) : `${whole(p.monthly)} a month`}</span></span>
        {!end && <Progress p={p} />}
        <span class="sub">{p.paidOff ? `Paid off early, ${shortDate(p.paidOff)}` : end ? `Ended in ${monthOf(p.last)}` : `${p.billed} of ${p.months} billed · ${whole(p.left)} left`}</span>
      </span>
    </button></li>
  );
}

function BillSheet({ d, onClose }: { d: CardData; onClose: () => void }) {
  const n = d.next;
  return (
    <Sheet title="Next bill so far" onClose={onClose}>
      <div><p class="label">{monthOf(n.month)} statement</p><Figure value={n.amount} unit={cur()} /></div>
      <dl class="kv">
        <div><dt>Bought since the last one</dt><dd class="num">{money(n.purchases)}</dd></div>
        {n.installments > 0 && <div><dt>Installments</dt><dd class="num">{money(n.installments)}</dd></div>}
        {n.fee > 0 && <div><dt>The card's yearly fee</dt><dd class="num">{money(n.fee)}</dd></div>}
        <div><dt>Closes</dt><dd>{shortDate(n.closes)}</dd></div>
        <div><dt>Due</dt><dd>{shortDate(n.due)}</dd></div>
      </dl>
      <p class="hint">{n.closed ? "It has closed. The exact amount comes with the bank's message." : `What you buy until ${shortDate(n.closes)} is added to it.`}</p>
    </Sheet>
  );
}

const body = (p: CardPlan, change: object = {}) => ({ id: p.id, merchant: p.merchant, total: p.total, months: p.months, monthly: p.monthly, first: p.first, purchase: p.purchase, spread: p.spread, paidOff: p.paidOff,
  replaces: p.id ? p.replaces : p.key, ...change });

/** One plan: where it stands, and what you can do about it. */
function PlanSheet({ p, onClose, onDone, onEdit }: { p: CardPlan; onClose: () => void; onDone: () => void; onEdit: () => void }) {
  const [busy, setBusy] = useState(false);
  const end = finished(p), next = addMonths(p.first, p.billed);
  const run = async (f: () => Promise<unknown>, words: string, undo?: () => Promise<unknown>) => { setBusy(true); try { await f(); onDone(); sayWithUndo(words, undo, refresh); } catch (e) { toast(String((e as Error).message)); setBusy(false); } };
  const early = async () => { if (await ask({ title: 'Paid off early?', text: `The ${whole(p.left)} left stops counting as installments still to come.`, yes: 'Paid off' })) run(() => put({ paidOff: cairoToday() }), 'Paid off', () => put({ paidOff: undefined })); };
  const put = (change: object = {}) => api('card/plans', { body: body(p, change) });
  const remove = async () => {
    if (await ask(p.replaces ? { title: "Use the bank's details?", text: 'Your changes to this plan are removed.', yes: 'Use them' } : { title: `Remove ${p.merchant}?`, text: 'The payment itself stays in your activity.', yes: 'Remove', danger: true }))
      run(() => api(`card/plans?id=${encodeURIComponent(p.id!)}`, { method: 'DELETE' }), p.replaces ? "Back to the bank's details" : 'Removed', () => put());
  };
  return (
    <Sheet title={p.merchant} onClose={onClose} footer={<>
      {p.id && <button class={`btn ghost${p.replaces ? '' : ' danger'}`} disabled={busy} onClick={remove}>{p.replaces ? "Use the bank's" : 'Remove'}</button>}
      <span class="grow" /><button class="btn primary" disabled={busy} onClick={onEdit}>Edit</button>
    </>}>
      <div><p class="label">{end ? 'Paid' : 'Left to pay'}</p><Figure value={end ? p.total : p.left} unit={cur()} /></div>
      {!p.paidOff && <Progress p={p} />}
      <dl class="kv">
        <div><dt>Each month</dt><dd class="num">{money(p.monthly)}</dd></div>
        <div><dt>Billed so far</dt><dd>{p.billed} of {p.months}</dd></div>
        {!end && <div><dt>Next one</dt><dd>{monthOf(next)} statement</dd></div>}
        <div><dt>{p.paidOff ? 'Paid off early' : 'Last one'}</dt><dd>{p.paidOff ? shortDate(p.paidOff) : monthName(p.last)}</dd></div>
        <div><dt>Price</dt><dd class="num">{money(p.total)}</dd></div>
        {p.cost > 0 && <div><dt>Interest</dt><dd class="num">{money(p.cost)}</dd></div>}
      </dl>
      {p.spread && <p class="hint">Counted in your spending month by month.</p>}
      {p.paidOff ? <button class="btn full" disabled={busy} onClick={() => run(() => put({ paidOff: undefined }), 'Still running')}>It isn't paid off</button>
        : !end && <button class="btn full" disabled={busy} onClick={early}>I paid it off early</button>}
    </Sheet>
  );
}

/** Which purchase is it? The ones that explain what the bank holds come first. */
function PickPurchase({ d, list, onPick, onType, onClose }: { d: CardData; list: { data: { purchases: CardPurchase[] } | null; error: string | null; reload: () => void }; onPick: (p: CardPurchase, fits?: number) => void; onType: () => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase(), today = cairoToday(), held = d.check && d.check.difference > 0 ? d.check : null;
  const rows = (list.data?.purchases ?? []).filter(p => !d.plans.some(x => isFor(x, p))).filter(p => !q || `${p.merchant} ${p.amount}`.toLowerCase().includes(q))
    .map(p => ({ p, fits: held ? lengthThatFits(p, held.difference, held.month) : undefined })).sort((a, b) => Number(!!b.fits) - Number(!!a.fits));
  return (
    <Sheet title="Which purchase is it?" onClose={onClose} footer={<><button class="btn ghost" onClick={onType}>Type it instead</button><span class="grow" /><button class="btn" onClick={onClose}>Cancel</button></>}>
      <label class="search"><Search size={17} aria-hidden="true" /><input type="search" placeholder="Search a place or an amount" value={query} onInput={e => setQuery((e.target as HTMLInputElement).value)} /></label>
      {list.error && <ErrorLine error={list.error} retry={list.reload} />}
      {!list.data && !list.error && <SkeletonRows n={7} />}
      {list.data && !rows.length && <EmptyLine>No card payments match.</EmptyLine>}
      <ul class="rows pick-list">
        {rows.slice(0, 80).map(({ p, fits }) => <li key={p.id}><button class="tx" onClick={() => onPick(p, fits)}>
          <Tile category={p.category} />
          <span class="tx-main"><span class="name"><bdi class="t">{p.merchant}</bdi></span><span class="sub">{dayShort(p.date.slice(0, 10), today)}{fits ? ' · fits the missing amount' : ''}</span></span>
          <span class="num amount">{money(p.amount)}</span>
        </button></li>)}
      </ul>
    </Sheet>
  );
}

function PlanForm({ d, plan, purchase, fits, onClose, onDone, onChoose }: { d: CardData; plan?: CardPlan; purchase?: CardPurchase; fits?: number; onClose: () => void; onDone: () => void; onChoose: () => void }) {
  const [name, setName] = useState(plan?.merchant ?? purchase?.merchant ?? '');
  const [price, setPrice] = useState(plan ? money(plan.total) : purchase ? String(purchase.amount) : '');
  const [months, setMonths] = useState(plan?.months ?? fits ?? 12);
  const [other, setOther] = useState(!USUAL.includes(plan?.months ?? fits ?? 12));
  const [monthly, setMonthly] = useState<string | null>(plan ? money(plan.monthly) : null);   // null: the price divided by the months
  const since = purchase ? Math.max(0, monthsBetween(statementOf(purchase.date), d.latest) + 1) : 0;
  const [billed, setBilled] = useState<number | null>(plan?.billed ?? null);
  const [spread, setSpread] = useState(!!plan?.spread);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const total = amountIn(price), even = months > 0 && total > 0 ? Math.round((total / months) * 100) / 100 : 0, each = monthly === null ? even : amountIn(monthly);
  const paid = Math.min(months, billed ?? since), over = Math.round((each * months - total) * 100) / 100;
  // a plan whose count you didn't touch keeps its own start (it may be further ahead than the next statement)
  const first = plan && plan.billed === paid && plan.billed < plan.months ? plan.first : plan && plan.billed === paid && months === plan.months ? plan.first : addMonths(d.latest, 1 - paid);
  const short = total > 0 && each > 0 && over < -1, valid = name.trim() && total > 0 && months >= 2 && months <= 60 && each > 0 && each <= total && !short;
  const canSpread = purchase && purchase.category !== 'Household' && !purchase.group;
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      await api('card/plans', { body: { ...(plan ? body(plan) : {}), merchant: name.trim(), total, months, monthly: each, first, spread: !!canSpread && spread, purchase: purchase ? { date: purchase.date, amount: purchase.amount } : plan?.purchase } });
      onDone(); toast('Saved');
    } catch (e) { setErr(String((e as Error).message)); setBusy(false); }
  };
  return (
    <Sheet title={plan ? 'Edit installments' : 'Add installments'} onClose={onClose} footer={<><span class="grow" /><button class="btn" onClick={onClose}>Cancel</button><button class="btn primary" disabled={busy || !valid} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
      {purchase ? <div class="tied"><Tile category={purchase.category} /><span class="tx-main"><span class="name"><bdi class="t">{purchase.merchant}</bdi></span><span class="sub">{shortDate(purchase.date)} · {money(purchase.amount)}</span></span>
        <button class="btn sm" onClick={onChoose}>Change</button></div>
        : <p class="meta-line">Not tied to a payment. <button class="link sm" onClick={onChoose}>Choose the payment</button></p>}
      <label class="field"><span>Name</span><input class="control" value={name} placeholder="Phone, fridge, sofa…" onInput={e => setName((e.target as HTMLInputElement).value)} /></label>
      {!purchase && <label class="field"><span>Price</span><span class="amount-input"><input class="control num" inputMode="decimal" value={price} onInput={e => setPrice((e.target as HTMLInputElement).value)} /><span class="unit">{cur()}</span></span></label>}
      <div class="field"><span>For how many months?</span>
        <div class="chips wrap" role="group" aria-label="Months">
          {USUAL.map(n => <button type="button" key={n} class={`chip num${!other && months === n ? ' on' : ''}`} aria-pressed={!other && months === n} onClick={() => { setOther(false); setMonths(n); if (monthly !== null && n !== months) setMonthly(null); }}>{n}</button>)}
          <button type="button" class={`chip${other ? ' on' : ''}`} aria-pressed={other} onClick={() => setOther(true)}>Other</button>
        </div>
        {other && <input class="control num" inputMode="numeric" aria-label="Months" value={months || ''} onInput={e => { setMonths(Math.min(60, amountIn((e.target as HTMLInputElement).value) || 0)); setMonthly(null); }} />}
      </div>
      <div class="field-row">
        <label class="field"><span>Each month</span><span class="amount-input"><input class="control num" inputMode="decimal" value={monthly ?? (even || '')} onInput={e => setMonthly((e.target as HTMLInputElement).value)} /><span class="unit">{cur()}</span></span></label>
        <label class="field"><span>Billed so far</span><select class="control" value={paid} onChange={e => setBilled(Number((e.target as HTMLSelectElement).value))}>
          {Array.from({ length: (months || 0) + 1 }, (_, i) => <option key={i} value={i}>{i === 0 ? 'None yet' : `${i} of ${months}`}</option>)}</select></label>
      </div>
      {short ? <p class="error-line" role="alert">{months} × {money(each)} is less than the price.</p>
        : valid && <p class="hint">The last one is on your {monthName(addMonths(first, months - 1))} statement.{over > 1 && <> With interest, you pay <span class="num">{whole(over)}</span> over the price.</>}</p>}
      {canSpread && <label class="switch-row"><span><b>Count it month by month</b><span class="sub">{spread ? `${whole(each)} a month in your spending` : `All ${whole(total)} counts in ${monthOf(purchase!.date.slice(0, 7))}`}</span></span>
        <input type="checkbox" role="switch" checked={spread} onChange={e => setSpread((e.target as HTMLInputElement).checked)} /></label>}
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}
