// Coming up — "How much can I spend until my salary?" Then what's due before it and after it, and where the month will end.
// The working-out is on the server (src/ledger/coming.ts).
import { useState } from 'preact/hooks';
import { CalendarCheck, CalendarClock, ChevronRight, Landmark } from 'lucide-preact';
import { api, type ComingData, type ComingItem } from '../api.ts';
import { amountIn } from '../amount.ts';
import { refresh, sayWithUndo } from '../change.ts';
import { AheadLine, balanceOn, dayOf, Glimpse } from '../aheadLine.tsx';
import { daysTo, monthLastDay, type Line } from '../../../src/ledger/coming.ts';
import { dueOn, statementOf } from '../../../src/ledger/installments.ts';
import { hasCard, idOf, owedBy } from '../../../src/config.ts';
import { accountShort, cairoToday, cur, MINUS, MON, money, onDay, shortDate, whole } from '../format.ts';
import { Blank, Empty, EmptyLine, Figure, Fold, Rows, Seg, Sheet, toast, useApi } from '../ui.tsx';
import { SetSalary } from './Settings.tsx';
import { EditSub, EVERY, hideSub, type SubsData } from './Subscriptions.tsx';

type Planned = ComingData['paid'][number];
type Open = 'free' | 'month' | 'add' | 'salary' | 'setSalary' | { item: ComingItem } | { sub: ComingItem } | { paid: Planned };

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const inDays = (n: number) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : n === -1 ? 'yesterday' : n < 0 ? `${-n} days ago` : n <= 60 ? `in ${n} days` : `in ${Math.round(n / 30.44)} months`);
const weekday = (day: string) => WEEKDAYS[new Date(day).getUTCDay()], cap = (s: string) => s[0].toUpperCase() + s.slice(1);
/** "Tue, Jan 5", with the year when it's another one and far away. */
const dayName = (day: string, today: string) => `${weekday(day)}, ${shortDate(day)}${day.slice(0, 4) !== today.slice(0, 4) && daysTo(today, day) > 60 ? ` ${day.slice(0, 4)}` : ''}`;
/** When something is due, beside its date: "Wed, in 18 days". */
function dueWords(i: Pick<ComingItem, 'date' | 'about'>, today: string): string {
  const n = daysTo(today, i.date);
  if (i.about) return n < 0 ? 'Any day now' : `About ${shortDate(i.date)}, ${inDays(n)}`;
  return n < 0 ? `Was due ${inDays(n)}` : n < 2 || n > 60 ? cap(inDays(n)) : `${weekday(i.date)}, ${inDays(n)}`;
}
/** A guess isn't to the pound: "about 12,200". */
const roughly = (n: number) => { const step = Math.abs(n) >= 1000 ? 100 : 10; return Math.round(n / step) * step; };
const total = (l: ComingItem[]) => l.reduce((t, i) => t + i.amount, 0);

/** The line under the number: when, or what to look out for. */
function freeWords(d: ComingData, today: string): { words: string; tone?: 'bad' | 'warn'; more?: string; ask?: true } {
  const { until, free, month } = d, days = daysTo(today, until.day), when = until.late ? 'Your salary can come any day now' : until.salary ? `${until.set ? '' : 'About '}${shortDate(until.day)}, ${inDays(days)}` : "Your salary's day isn't known yet";
  if (!free) return { words: d.unknown === 'card' ? "Your credit card's next message will fill this in." : "Your bank's next message will fill this in." };
  // the bill after the salary is taken off too: short of that isn't the same as short of money now
  if (free.left < 0) return free.balance >= total(d.before) ? { words: `Enough until ${until.salary ? 'your salary' : shortDate(until.day)}, but not for the card bill after it`, tone: 'warn' } : { words: 'More is due than you have', tone: 'bad' };
  const usual = (month?.perDay ?? 0) * Math.max(0, days);
  return { words: when, ...(until.salary ? {} : { ask: true as const }), ...(usual > free.left ? { more: `Your usual days until then come to about\u00a0${whole(roughly(usual))}` } : {}) };
}

export function Coming({ go }: { go: (path: string) => void }) {
  const { data: d, error, reload } = useApi<ComingData>('coming');
  const [open, setOpen] = useState<Open | null>(null);
  if (!d) return <Blank title="Coming up" error={error} retry={reload} figure />;
  const today = cairoToday(), { until, free, month } = d, close = () => setOpen(null), says = freeWords(d, today), obj = open && typeof open === 'object' ? open : null;
  const tap = (i: ComingItem) => (i.kind === 'planned' ? () => setOpen({ item: i }) : i.kind === 'subscription' ? () => setOpen({ sub: i }) : i.kind === 'salary' ? () => setOpen('salary') : () => go('/card'));
  const paid = d.paid.map(p => <PaidRow key={`${p.id} ${p.date}`} p={p} onClick={() => setOpen({ paid: p })} />);

  return (
    <div class="screen narrow coming">
      <header class="title-row"><h1>Coming up</h1><button class="btn" onClick={() => setOpen('add')}>Add</button></header>

      <section class="card">
        <p class="label">{until.salary ? 'Free until your salary' : `Free until ${shortDate(until.day)}`}</p>
        {free ? <Figure value={free.left} unit={cur()} /> : <span class="hero-figure"><span class="num figure">—</span></span>}
        <p class={`status${says.tone ? ` ${says.tone}` : ''}`}>{says.words}{says.ask && <button class="link" onClick={() => setOpen('setSalary')}>Set the day</button>}{says.more && <span class="warn-ink">{says.more}</span>}</p>
        {free && <button class="taken" onClick={() => setOpen('free')}>
          <Split left={free.left} taken={free.bill + free.next + free.before} />
          <span class="taken-words"><span class="num">{free.balance < 0 ? MINUS : ''}{whole(free.balance)} in your account, {free.left === free.balance ? 'nothing to pay' : `${whole(free.bill + free.next + free.before)} still to pay`}</span><ChevronRight size={16} aria-hidden="true" /></span>
        </button>}
        {month && <button class="quiet-row strong" onClick={() => setOpen('month')}>
          <span class="tx-main"><span class="name">Spending by {shortDate(monthLastDay(today)).replace(' ', '\u00a0')}</span><span class="sub num">{whole(month.spent)} so far, usually {whole(month.usual)}</span></span>
          <span class="num amount"><span class="sub">about</span> {whole(roughly(month.about))}</span><ChevronRight size={16} aria-hidden="true" />
        </button>}
      </section>

      {!!d.line?.steps.length && <BalanceAhead line={d.line} perDay={month?.perDay ?? 0} salary={until.salary ? until.day : undefined} />}

      <section class="card">
        <header class="card-head"><h2>{until.salary ? (until.late ? 'Due in the next week' : 'Before your salary') : `Until ${shortDate(until.day)}`}</h2>{d.before.length > 1 && <span class="num head-sum">{money(total(d.before))}</span>}</header>
        {!d.before.length && (d.after.some(i => i.kind !== 'salary') || d.paid.length ? <EmptyLine>{until.late ? 'Nothing is due this week.' : 'Nothing is due before then.'}</EmptyLine>
          : <Empty icon={<CalendarClock size={24} aria-hidden="true" />} hue={28} title="Nothing is due">Add what you know is coming: rent, school fees, car insurance.</Empty>)}
        <List items={d.before} first={6} noun="payments" today={today} tap={tap} />
      </section>

      {d.after.length > 0 && <section class="card">
        <header class="card-head"><h2>{until.late || !until.salary ? 'Later' : 'After your salary'}</h2></header>
        <List items={d.after} first={6} noun="later ones" today={today} tap={tap} />
      </section>}

      {paid.length > 0 && <section class="card fold-card">{paid.length > 1 ? <Fold title={`${paid.length} paid lately`}><ul class="rows">{paid}</ul></Fold> : <ul class="rows">{paid}</ul>}</section>}

      {open === 'free' && free && <FreeSheet d={d} onClose={close} />}
      {open === 'month' && month && <MonthSheet m={month} onClose={close} />}
      {open === 'salary' && <SalarySheet d={d} onSet={() => setOpen('setSalary')} onClose={close} />}
      {open === 'setSalary' && <SetSalary onClose={close} onSaved={() => { close(); toast('Saved'); refresh(); }} />}
      {open === 'add' && <ItemSheet onClose={close} />}
      {obj && 'item' in obj && <ItemSheet item={obj.item} onClose={close} />}
      {obj && 'sub' in obj && <SubSheet item={obj.sub} onClose={close} />}
      {obj && 'paid' in obj && <PaidSheet p={obj.paid} onClose={close} />}
    </div>
  );
}

const PaidRow = ({ p, onClick }: { p: Planned; onClick: () => void }) => (
  <li><button class="tx" onClick={onClick}>
    <span class="ic leaf" style={{ '--h': 152 } as Record<string, number>} aria-hidden="true"><CalendarCheck size={19} strokeWidth={1.8} /></span>
    <span class="tx-main"><span class="name"><bdi class="t">{p.name}</bdi></span><span class="sub">Paid {onDay(p.done!.day, cairoToday())}{p.done!.by ? <>, to <bdi>{p.done!.by}</bdi></> : ''}</span></span><span class="num amount">{money(p.amount)}</span>
  </button></li>
);

/** Your balance as one bar: what's free, and what's still to pay. */
function Split({ left, taken }: { left: number; taken: number }) {
  const part = left <= 0 ? 0 : Math.max(0.02, Math.min(0.98, left / (left + taken)));
  return <span class="split" aria-hidden="true">{left > 0 && <i style={{ flexGrow: taken > 0 ? part : 1 }} />}{taken > 0 && <b style={{ flexGrow: 1 - part }} />}</span>;
}

const SHOWN = 'millim.ahead';
/**
 * Your balance in the days ahead, drawn if you want it: this device remembers. Above the line: the lowest it gets, or the day
 * under your finger and what happens then.
 */
function BalanceAhead({ line, perDay, salary }: { line: Line; perDay: number; salary?: string }) {
  const [open, setOpen] = useState(() => localStorage.getItem(SHOWN) === '1'), [at, setAt] = useState<number | null>(null);
  const show = () => { if (open) localStorage.removeItem(SHOWN); else localStorage.setItem(SHOWN, '1'); setOpen(!open); setAt(null); };
  const known = Array.from({ length: daysTo(line.from, line.to) + 1 }, (_, n) => balanceOn(line, n)), low = known.indexOf(Math.min(...known)), n = at ?? low;
  const usual = (k: number) => known[k] - perDay * k, minus = known.findIndex(b => b < 0), out = perDay > 0 ? known.findIndex((_, k) => usual(k) < 0) : -1;
  const on = (k: number) => (k === 0 ? 'today' : `on ${shortDate(dayOf(line, k))}`), sum = (v: number) => `${v < 0 ? MINUS : ''}${whole(v)}`, then = at !== null && line.steps.find(s => s.day === dayOf(line, at))?.names;
  const words = at !== null ? <>{sum(known[n])} {on(n)}{then && <>: <bdi>{then[0]}</bdi>{then.length > 1 ? ` and ${then.length - 1} more` : ''}</>}</> : minus >= 0 ? `Below zero ${on(minus)}` : `Lowest: ${sum(known[n])} ${on(n)}`;
  return (
    <section class="card fold-card">
      <button class={`ahead-head${open ? ' open' : ''}`} aria-expanded={open} onClick={show}>
        <span class="tx-main"><span class="name">Your balance ahead</span>
          <span class={`sub num${at === null && minus >= 0 ? ' bad-ink' : ''}`}>{open && <i class="key" aria-hidden="true" />}{words}</span>
          {open && perDay > 0 && <span class={`sub num${at === null && minus < 0 && out >= 0 ? ' warn-ink' : ''}`}><i class="key dashed" aria-hidden="true" />{at === null && minus < 0 && out >= 0 ? `With usual days, below zero around ${shortDate(dayOf(line, out))}` : `About ${sum(roughly(usual(n)))} with usual days`}</span>}</span>
        {!open && <Glimpse line={line} />}
        <ChevronRight size={16} aria-hidden="true" />
      </button>
      {open && <AheadLine line={line} perDay={perDay} mark={low} salary={salary} onDay={setAt} />}
    </section>
  );
}

/** Its day, as on a calendar. A salary whose day isn't known has a picture instead. */
function Mark({ i }: { i: ComingItem }) {
  if (i.about) return <span class="ic leaf" style={{ '--h': 152 } as Record<string, number>} aria-hidden="true"><Landmark size={19} strokeWidth={1.8} /></span>;
  return <span class={`ic leaf${i.kind === 'salary' ? ' pay' : ''}`} style={{ '--h': i.kind === 'salary' ? 152 : i.kind === 'planned' ? 28 : i.kind === 'subscription' ? 212 : 268 } as Record<string, number>}><small>{MON[+i.date.slice(5, 7) - 1]}</small><b class="num count">{+i.date.slice(8, 10)}</b></span>;
}

function List({ items, first, noun, today, tap }: { items: ComingItem[]; first: number; noun: string; today: string; tap: (i: ComingItem) => () => void }) {
  return (
    <Rows items={items} first={first} noun={noun}>{i => (
      <li key={`${i.kind} ${i.id ?? i.name} ${i.date}`}><button class="tx" onClick={tap(i)}><Mark i={i} />
        <span class="tx-main"><span class="name"><bdi class="t">{i.name}</bdi></span><span class={`sub${i.kind !== 'salary' && i.date < today ? ' warn-ink' : ''}`}>{dueWords(i, today)}</span></span>
        <span class={`num amount${i.kind === 'salary' ? ' in' : ''}`}>{i.kind === 'salary' ? '+' : ''}{money(i.amount)}</span></button></li>
    )}</Rows>
  );
}

/** The sum behind the number, line by line. */
function FreeSheet({ d, onClose }: { d: ComingData; onClose: () => void }) {
  const f = d.free!, today = cairoToday(), { until, month } = d, days = daysTo(today, until.day), all = [...d.before, ...d.after], n = d.before.filter(i => i.kind !== 'bill' && i.kind !== 'next').length;
  const bill = all.find(i => i.kind === 'bill'), next = all.find(i => i.kind === 'next'), less = (x: number) => `${MINUS}${money(x)}`, each = f.left / days;
  return (
    <Sheet title={until.salary ? 'Free until your salary' : `Free until ${shortDate(until.day)}`} onClose={onClose}>
      <div><Figure value={f.left} unit={cur()} />{f.left > 0 && days > 1 && <p class={`status${month && month.perDay > each ? ' warn' : ''}`}>{whole(Math.floor(each))} a day until {shortDate(until.day)}{month && month.perDay >= 1 ? `. Your usual day is ${whole(month.perDay)}` : ''}</p>}</div>
      <dl class="kv">
        <div><dt>In your account</dt><dd class="num">{f.balance < 0 ? MINUS : ''}{money(f.balance)}</dd></div>
        {bill && <div><dt>Card bill, due {shortDate(bill.date)}</dt><dd class="num">{less(f.bill)}</dd></div>}
        {next && <div><dt>Card bill so far, due {shortDate(next.date)}</dt><dd class="num">{less(f.next)}</dd></div>}
        {n > 0 && <div><dt>{n} {n === 1 ? 'payment' : 'payments'} {until.late ? 'in the next week' : `before ${shortDate(until.day)}`}</dt><dd class="num">{less(f.before)}</dd></div>}
      </dl>
      <p class="hint">Everyday shopping isn't taken off{d.owed > 0 && <>, and the <span class="num">{whole(d.owed)}</span> {owedBy()} isn't added</>}.{d.balanceFrom ? ` These are the figures of your statement of ${shortDate(d.balanceFrom)}: the bank's next message brings them up to date.` : ''}</p>
    </Sheet>
  );
}

/** The days it came on: what "about" is worked out from, unless you set the day. */
function SalarySheet({ d, onSet, onClose }: { d: ComingData; onSet: () => void; onClose: () => void }) {
  const today = cairoToday(), next = d.after.find(i => i.kind === 'salary')!, n = daysTo(today, next.date);
  return (
    <Sheet title="Your salary" onClose={onClose}>
      <div><Figure value={next.amount} unit={cur()} sign="+" /><p class="status">{next.about ? dueWords(next, today) : `${n < 0 ? 'Was due ' : ''}${dayName(next.date, today)}, ${inDays(n)}`}</p></div>
      {d.came.length > 0 && <div><h3 class="sheet-h">It came on</h3><dl class="kv">{d.came.map(p => <div key={`${p.date} ${p.amount}`}><dt>{dayName(p.date, today)}</dt><dd class="num">{money(p.amount)}</dd></div>)}</dl></div>}
      <p class="hint">{next.about ? "The next day is worked out from these, so it's never exact. If you know the day, you can set it." : 'You set this day. It can still come a few days early or late.'}</p>
      <button class="btn full" onClick={onSet}>{next.about ? 'Set the day' : 'Change the day'}</button>
    </Sheet>
  );
}

/** How the month will probably end, and how sure that is. */
function MonthSheet({ m, onClose }: { m: NonNullable<ComingData['month']>; onClose: () => void }) {
  const top = Math.max(m.high ?? 0, m.about, 1) * 1.04, at = (v: number) => `${Math.min(100, (Math.max(0, v) / top) * 100)}%`;
  return (
    <Sheet title={`Spending by ${shortDate(monthLastDay(cairoToday()))}`} onClose={onClose}>
      <div><p class="label">About</p><span class="hero-figure"><span class="num figure">{whole(roughly(m.about))}</span><span class="unit">{cur()}</span></span><p class="status">A usual month is {whole(m.usual)}</p></div>
      <dl class="kv">
        <div><dt>Spent so far</dt><dd class="num">{whole(m.spent)}</dd></div>
        {m.known > 0 && <div><dt>Known, still to come</dt><dd class="num">{whole(m.known)}</dd></div>}
        {m.daysLeft > 0 && <div><dt>{m.daysLeft} usual {m.daysLeft === 1 ? 'day' : 'days'}, <span class="num">{whole(m.perDay)}</span> each</dt><dd class="num">{whole(m.perDay * m.daysLeft)}</dd></div>}
      </dl>
      {m.low !== undefined && m.high !== undefined && <div class="reach">
        <span class="meter" aria-hidden="true"><em style={{ left: at(m.low), width: `${((m.high - m.low) / top) * 100}%` }} /><i style={{ width: at(m.spent) }} /><b style={{ left: at(m.about) }} /></span>
        <p class="hint">Between <span class="num">{whole(roughly(m.low))}</span> and <span class="num">{whole(roughly(m.high))}</span>, if the days left go like the lightest or the heaviest of your last {m.months} months.</p></div>}
    </Sheet>
  );
}

const AGAIN = { once: 'Once', monthly: 'Every month', yearly: 'Every year' };
/** Something you know is coming: once, or again and again (that's kept with your subscriptions). */
function ItemSheet({ item, onClose }: { item?: ComingItem; onClose: () => void }) {
  const today = cairoToday();
  const [name, setName] = useState(item?.name ?? ''), [amount, setAmount] = useState(item ? String(item.amount) : ''), [date, setDate] = useState(item?.date ?? '');
  const [again, setAgain] = useState<keyof typeof AGAIN>(item?.repeats ?? 'once');
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const isDate = /^\d{4}-\d\d-\d\d$/.test(date), amt = amountIn(amount), moved = date !== item?.date, past = isDate && moved && date < today;
  const valid = !!name.trim() && amt > 0 && isDate && !past, changed = !item || name.trim() !== item.name || amt !== item.amount || moved;
  const run = async (f: () => Promise<unknown>, words: string, undo?: () => Promise<unknown>) => { setBusy(true); setErr(null); try { await f(); onClose(); refresh(); sayWithUndo(words, undo, refresh); } catch (e) { setErr(String((e as Error).message)); setBusy(false); } };
  const repeat = (x: { id?: string; name: string; amount: number; date: string; again: string; day?: number; from?: string }) => api('subscriptions', { body: { id: x.id, name: x.name, amount: x.amount, cadence: x.again, day: x.day ?? +x.date.slice(8, 10), ...(x.again === 'yearly' ? { month: +x.date.slice(5, 7) } : {}), ...(x.from ? { from: x.from } : {}) } });
  const was = item?.repeats && { name: item.name, amount: item.amount, date: item.date, again: item.repeats, day: item.day };
  const save = () => run(() => (again === 'once' ? api('coming', { body: { id: item?.id, name: name.trim(), amount: amt, date } })
    : repeat({ id: item?.id, name: name.trim(), amount: amt, date, again, ...(moved ? { from: date } : { day: item?.day }) })), item ? 'Saved' : `${name.trim()} is added`);
  const remove = () => run(() => api(was ? `subscriptions?id=${item!.id}` : `coming?id=${item!.id}`, { method: 'DELETE' }), `${item!.name} is removed`,
    () => (was ? repeat({ ...was, from: was.date }) : api('coming', { body: { name: item!.name, amount: item!.amount, date: item!.date, added: item!.added } })));
  const say = (paid: string | null) => api('coming', { body: { id: item!.id, ...(was ? { due: item!.date } : {}), paid } });
  const around = <>A payment of this amount around {isDate ? shortDate(date) : 'that day'} ticks it off.</>;
  return (
    <Sheet title={item ? item.name : "Add what's coming"} onClose={onClose} footer={<>
      {item && <button class="btn ghost danger" disabled={busy} onClick={remove}>Remove</button>}
      <span class="grow" /><button class="btn" onClick={onClose}>Cancel</button>
      <button class="btn primary" disabled={busy || !valid || !changed} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
    </>}>
      {item && <button class="btn full" disabled={busy} onClick={() => run(() => say(today), `${item.name} is paid`, () => say(null))}>I paid it already</button>}
      <label class="field"><span>Name</span><input class="control" dir="auto" maxLength={80} value={name} placeholder="Rent, school, car insurance…" onInput={e => setName((e.target as HTMLInputElement).value)} /></label>
      <label class="field"><span>Amount</span><span class="amount-input"><input class="control num" inputMode="decimal" value={amount} onInput={e => setAmount((e.target as HTMLInputElement).value)} /><span class="unit">{cur()}</span></span></label>
      {!item && <fieldset class="field"><legend>It comes</legend><Seg label="It comes" value={again} options={(['once', 'monthly', 'yearly'] as const).map(id => ({ id, name: AGAIN[id] }))} onChange={setAgain} /></fieldset>}
      <label class="field"><span>{again === 'once' ? 'Due on' : item ? 'Next on' : 'First on'}</span>
        <span class={`date-input${date ? '' : ' empty'}`}><input class="control" type="date" value={date} min={item && item.date < today ? item.date : today} onInput={e => setDate((e.target as HTMLInputElement).value)} /><span aria-hidden="true">Choose a day</span></span>
        {past ? <span class="hint warn-ink">Choose a day from today on.</span> : isDate && <span class="hint">{dayName(date, today)}, {inDays(daysTo(today, date))}{again === 'monthly' ? ', then every month' : again === 'yearly' ? ', then every year' : ''}</span>}</label>
      <p class="hint">{around}{again !== 'once' && " It's in Subscriptions too."}</p>
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}

/** A subscription, in place: what it is, and changing or hiding it. */
function SubSheet({ item, onClose }: { item: ComingItem; onClose: () => void }) {
  const { data } = useApi<SubsData>('subscriptions'), [edit, setEdit] = useState(false), today = cairoToday(), late = item.date < today;
  const sub = data?.subscriptions.find(s => (item.id ? s.id === item.id : !s.hidden && s.name === item.name && s.cadence === item.cadence && Math.abs(s.amount + s.fee - item.amount) < 0.01));
  const card = hasCard() && item.account === idOf('credit'), out = dueOn(statementOf(late ? today : item.date));
  if (edit && sub) return <EditSub sub={sub} onClose={onClose} onSaved={() => { onClose(); refresh(); sayWithUndo('Saved', undefined, refresh); }} onHide={s => { onClose(); hideSub(s, true, refresh); }} />;
  return (
    <Sheet title={item.name} onClose={onClose}>
      <div><Figure value={item.amount} unit={cur()} /><p class={`status${late ? ' warn' : ''}`}>{late ? '' : `${shortDate(item.date)}, `}{late ? dueWords(item, today) : dueWords(item, today).toLowerCase().replace(/^[a-z]{3}, /, '')}</p></div>
      <dl class="kv">
        {item.cadence && <div><dt>Charged</dt><dd>{cap(EVERY[item.cadence])}</dd></div>}
        {item.last && <div><dt>Last charge</dt><dd>{dayName(item.last, today)}</dd></div>}
        {item.account && <div><dt>Paid with</dt><dd>{accountShort(item.account)}</dd></div>}
        {card && <div><dt>Leaves your account</dt><dd>{dayName(out, today)}</dd></div>}
      </dl>
      <button class="btn full" disabled={!sub} onClick={() => setEdit(true)}>Change or hide it</button>
    </Sheet>
  );
}

/** One that's paid: by which payment, and taking it back when that payment was something else. */
function PaidSheet({ p, onClose }: { p: Planned; onClose: () => void }) {
  const [busy, setBusy] = useState(false), by = p.done!.by;
  const undo = async () => { setBusy(true); try { await api('coming', { body: { id: p.id, ...(p.repeats ? { due: p.date } : {}), ...(by ? { not: p.done!.day } : { paid: null }) } }); onClose(); refresh(); sayWithUndo(`${p.name} is still to pay`, undefined, refresh); } catch (e) { sayWithUndo(String((e as Error).message), undefined, refresh); setBusy(false); } };
  return (
    <Sheet title={p.name} onClose={onClose}>
      <div><p class="label">Paid</p><Figure value={p.amount} unit={cur()} /></div>
      <dl class="kv">
        <div><dt>Paid on</dt><dd>{shortDate(p.done!.day)}</dd></div>
        {by && <div><dt>To</dt><dd><bdi>{by}</bdi></dd></div>}
        <div><dt>It was due</dt><dd>{shortDate(p.date)}</dd></div>
      </dl>
      <button class="btn full" disabled={busy} onClick={undo}>{by ? 'Not this payment' : "It isn't paid yet"}</button>
    </Sheet>
  );
}

/** The next payment in a few words, for the Overview: "Card bill", "8,140, Tue". */
export function nextOne(d: ComingData | null, today: string): { name: string; words: string } | null {
  const i = d && [...d.before, ...d.after].filter(x => x.kind !== 'salary').sort((a, b) => a.date.localeCompare(b.date))[0];
  if (!i) return null;
  const n = daysTo(today, i.date);
  return { name: i.name.replace(', so far', ''), words: `${whole(i.amount)}, ${n < 0 ? 'due' : n < 2 ? inDays(n) : n < 7 ? WEEKDAYS[new Date(i.date).getUTCDay()] : shortDate(i.date)}` };
}
