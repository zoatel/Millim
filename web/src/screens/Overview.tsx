// Overview — "Am I on track this month?" One answer, then where your money is, where it went, and the latest.
// Everything behind a number (the card's statement, what's owed to you, what's counted) is one tap away.
import { useEffect, useState } from 'preact/hooks';
import { ChevronRight, CreditCard, HandCoins, Landmark, TrendingUp, X } from 'lucide-preact';
import type { ComponentChildren } from 'preact';
import { api, loaded, type ComingData, type Entry, type People, type PlaceList, type Summary } from '../api.ts';
import { toMeet } from '../meet.tsx';
import { boughtBy } from '../../../src/assets/holdings.ts';
import { cap, config, hasCard, owedBy } from '../../../src/config.ts';
import { cur, MINUS, MONTHS, money, shortDate, SHORT, signed, whole, dayShort, cairoToday } from '../format.ts';
import { Amount, ask, EmptyLine, ErrorLine, Figure, Fold, Rows, Sheet, Skeleton, SkeletonRows, Tile, toast, useApi } from '../ui.tsx';
import { canAddHome, startAddHome } from '../device.ts';
import { Pace } from '../pace.tsx';
import { isAsked, refresh, sayWithUndo } from '../change.ts';
import { EditEntry } from '../payment.tsx';
import { feesOf } from './Activity.tsx';
import { nextOne } from './Coming.tsx';
import { EditGroup } from './Groups.tsx';

/** Ahead or behind, today or on an earlier day of the month. */
function status(s: Summary, day: number | null) {
  if (s.missing) return { tone: '', words: `${shortDate(s.missing.from)} to ${shortDate(s.missing.to)} isn't here yet. Add the statements for those days when they're out.` };
  if (!(s.target > 0)) return { tone: '', words: 'Add a statement to compare this with your usual month.' };
  const spent = day ? s.daily[day - 1] : s.spent, pace = day ? (s.target * day) / s.daysInMonth : s.pace, by = day ? 'by then' : 'by today';
  const diff = spent - pace, ratio = pace ? diff / pace : 0, what = s.targetKind === 'budget' ? 'your budget' : 'usual';
  if (Math.abs(ratio) <= 0.05) return { tone: 'accent', words: s.targetKind === 'budget' ? 'On pace with your budget' : 'Right on your usual pace' };
  if (diff < 0) return { tone: 'good', words: `${whole(-diff)} less than ${what} ${by}` };
  return { tone: ratio <= 0.25 ? 'warn' : 'bad', words: `${whole(diff)} more than ${what} ${by}` };
}

export function Overview({ go }: { go: (path: string) => void }) {
  const { data: s, error, reload } = useApi<Summary>('summary'), coming = useApi<ComingData>('coming').data;
  const [open, setOpen] = useState<'owed' | 'counted' | { group: string } | null>(null);
  const [day, setDay] = useState<number | null>(null); // the day under your finger on the chart
  const [editing, setEditing] = useState<{ entry: Entry; fee: number } | null>(null);

  if (error) return <div class="screen"><header class="title-row"><h1>Overview</h1></header><ErrorLine error={error} retry={reload} /></div>;
  if (!s) return <OverviewLoading />;

  const st = status(s, day), today = cairoToday();
  const credit = s.accounts.credit, statement = credit.statement, h = s.household;
  const cats = s.categories.filter(c => c.amount > 0 || c.budget).sort((a, b) => Number(!!b.budget) - Number(!!a.budget) || b.amount - a.amount);
  const max = Math.max(...cats.map(c => c.amount), 1), back = s.categories.filter(c => c.amount < 0 && !c.budget);   // more came back than was paid
  // a line under Latest opens like it does in Activity, which has the whole entry (what's kept of it may be from before a change)
  const openEntry = async (r: Summary['recent'][number]) => {
    const path = `entries?month=${r.date.slice(0, 7)}`;
    const show = (d?: { entries: Entry[] } | null) => {
      const e = d?.entries.find(x => x.date === r.date && x.amount === r.amount && x.merchant === r.merchant && x.category === r.category && x.needsReview === r.needsReview);
      if (e) setEditing({ entry: e, fee: feesOf(d!.entries).feeFor(e) });
      return !!e;
    };
    if (!show(loaded(path)) && !show(await api<{ entries: Entry[] }>(path).catch(() => null))) go('/activity');
  };
  const next = nextOne(coming, today), owes = h.enabled || h.dueNow + h.later > 0 || !!h.cash?.length;

  return (
    <div class="screen">
      <header class="title-row">
        <h1>{s.monthName}</h1>
        {s.review > 0 && <button class="btn primary" onClick={() => go('/review')}>Review {s.review}</button>}
      </header>
      <GettingStarted />

      <div class="grid g-8-4">
        <section class="card hero" aria-label="Spent this month">
          <p class="label">{day ? `Spent by ${shortDate(`${s.month}-${String(day).padStart(2, '0')}`)}` : 'Spent so far'}</p>
          <Figure value={day ? s.daily[day - 1] : s.spent} unit={cur()} />
          <p class={`status ${st.tone}`}>{st.words}</p>
          {(s.target > 0 || s.spent !== 0) && <Pace daily={s.daily} days={s.daysInMonth} month={s.monthName.slice(0, 3)} target={s.target} name={s.targetKind === 'budget' ? 'Budget' : 'Usual'} onDay={setDay} />}
          <button class="quiet-row" onClick={() => setOpen('counted')}>{s.groups?.length ? `${s.groups.length} ${s.groups.length === 1 ? 'thing' : 'things'} kept out` : "What's counted"}<ChevronRight size={16} aria-hidden="true" /></button>
        </section>

        <section class="card">
          <header class="card-head"><h2>Your money</h2></header>
          <ul class="rows">
            <MoneyRow icon={<Landmark size={18} strokeWidth={1.8} />} hue={212} name="Current account" sub={s.accounts.current.fromStatement ? `Statement, ${shortDate(s.accounts.current.at!)}` : ''}
              value={s.accounts.current.at ? `${s.accounts.current.balance < 0 ? MINUS : ''}${money(s.accounts.current.balance)}` : '—'} onClick={() => go('/activity')} />
            {hasCard() && <MoneyRow icon={<CreditCard size={18} strokeWidth={1.8} />} hue={268} name="Credit card" value={credit.at ? `${credit.owed > 0 ? MINUS : ''}${money(credit.owed)}` : '—'} onClick={() => go('/card')}
              sub={credit.fromStatement ? `Statement, ${shortDate(credit.at!)}` : statement && !statement.paid ? `${whole(statement.unpaid)} due ${shortDate(statement.due)}` : ''} />}
            {s.investments.positions.length > 0 && <MoneyRow icon={<TrendingUp size={18} strokeWidth={1.8} />} hue={152} name="Investments" sub={Math.round(s.investments.pl) ? `${signed(s.investments.pl, whole)} since you bought` : ''} value={money(s.investments.value)} onClick={() => go('/investments')} />}
            {owes && <MoneyRow icon={<HandCoins size={18} strokeWidth={1.8} />} hue={28} name={cap(owedBy())} sub={h.dueNow > 0 ? `${whole(h.dueNow)} of it now` : h.later > 0 ? 'Nothing due now' : 'All paid back'} value={money(h.dueNow + h.later)} onClick={() => setOpen('owed')} />}
          </ul>
          <p class="sum-row"><span>Net worth</span><span class="num">{s.netWorth < 0 ? MINUS : ''}{money(s.netWorth)}</span></p>
          <button class="quiet-row next-up" onClick={() => go('/coming')}><span>Coming up</span><span class="t">{next && <bdi>{next.name}</bdi>}</span>{next && <span class="num">{next.words}</span>}<ChevronRight size={16} aria-hidden="true" /></button>
        </section>
      </div>

      <div class="grid g-6-6">
        <section class="card">
          <header class="card-head"><h2>Where it went</h2><button class="link" onClick={() => go('/budgets')}>{s.categories.some(c => c.budget) ? 'Budgets' : 'Set a budget'}</button></header>
          {!cats.length && <EmptyLine>What you spend shows up here by category.</EmptyLine>}
          <Rows items={cats} first={4} noun="categories">{c => {
            const over = c.budget != null && c.amount > c.budget, found = s.finding?.category === c.name;
            return (
              <li key={c.name}><button class="cat" onClick={() => go(`/activity/${s.month}/${encodeURIComponent(c.name)}`)}>
                <Tile category={c.name} />
                <span class="cat-main">
                  <span class="cat-line"><span class="name">{SHORT[c.name] ?? c.name}</span><span class="num">{c.amount < 0 ? MINUS : ''}{whole(c.amount)}</span></span>
                  <span class="bar"><i style={{ width: `${Math.max(0, Math.min(1, c.amount / (c.budget || max))) * 100}%` }} class={over ? 'over' : ''} /></span>
                  {(c.budget || found) && <span class={`sub${over ? ' bad-ink' : ''}`}>{c.budget ? (over ? `${whole(c.amount - c.budget)} over your ${whole(c.budget)} limit` : `${whole(c.budget - c.amount)} left of ${whole(c.budget)}`) : `Usually ${whole(c.usual)} in a month`}</span>}
                </span>
              </button></li>
            );
          }}</Rows>
          {back.map(c => <p class="sum-row quiet" key={c.name}><span>{c.name === 'Paid back by friends' ? 'Friends paid you back' : `${SHORT[c.name] ?? c.name}, refunded`}</span><span class="num">{MINUS}{whole(c.amount)}</span></p>)}
        </section>

        <section class="card">
          <header class="card-head"><h2>Latest</h2><button class="link" onClick={() => go('/activity')}>See all</button></header>
          {!s.recent.length && <EmptyLine>Your next bank message shows up here.</EmptyLine>}
          <ul class="rows">
            {s.recent.slice(0, 5).map((e, i) => (
              <li key={i}><button class="tx" onClick={() => openEntry(e)}>
                <Tile category={e.category} />
                <span class="tx-main">
                  <span class="name"><bdi class="t">{e.merchant}</bdi>{isAsked(e) && <span class="dot warn" title="Needs review" role="img" aria-label="Needs review" />}</span>
                  <span class="sub">{dayShort(e.date.slice(0, 10), today)}{e.currency && `, in ${e.currency}`}</span>
                </span>
                <Amount value={e.amount} type={e.type} />
              </button></li>
            ))}
          </ul>
        </section>
      </div>

      {open === 'owed' && <OwedSheet s={s} onClose={() => setOpen(null)} />}
      {editing && <EditEntry entry={editing.entry} fee={editing.fee} onClose={() => setEditing(null)} />}
      {open === 'counted' && <CountedSheet s={s} onClose={() => setOpen(null)} onGroup={group => { const bought = boughtBy(group); if (bought) go(`/investments/${encodeURIComponent(bought)}`); else setOpen({ group }); }} />}
      {open && typeof open === 'object' && <EditGroup id={open.group} onClose={() => setOpen(null)} />}
    </div>
  );
}

function MoneyRow({ icon, hue, name, sub, value, onClick }: { icon: ComponentChildren; hue: number; name: string; sub: string; value: string; onClick: () => void }) {
  return (
    <li><button class="tx" onClick={onClick}>
      <span class="ic" style={{ '--h': hue } as Record<string, number>} aria-hidden="true">{icon}</span>
      <span class="tx-main"><span class="name">{name}</span>{sub && <span class="sub num">{sub}</span>}</span>
      <span class="num amount">{value}</span>
    </button></li>
  );
}

function CountedSheet({ s, onClose, onGroup }: { s: Summary; onClose: () => void; onGroup: (id: string) => void }) {
  return (
    <Sheet title="What's counted" onClose={onClose}>
      {!!s.groups?.length && <div class="field"><span>Kept out by you</span>
        <ul class="rows">{s.groups.map(g => <li key={g.id}><button class="tx" onClick={() => onGroup(g.id)}><span class="tx-main"><span class="name"><bdi class="t">{g.name}</bdi></span><span class="sub">{boughtBy(g.id) ? 'An investment' : g.spending ? 'Spent, as a one-off' : 'Not spent'}</span></span><span class="num">{money(g.amount)}</span><ChevronRight size={16} aria-hidden="true" /></button></li>)}</ul></div>}
      <p>Everything you paid this month, minus what friends paid you back.{s.household.enabled ? ` Shared shopping that ${s.household.who} pay back isn't yours, so it's left out.` : ''}</p>
      <p class="hint">To keep something else out: in Activity, tap Select, choose it, then Group.</p>
    </Sheet>
  );
}

/** For someone new: the things that make the numbers right. Gone once they're done, or dismissed. */
function GettingStarted() {
  const [since] = useState(() => localStorage.getItem('millim.start')), [on, setOn] = useState(!!since);   // after a restore: its last message, which says nothing about this iPhone
  const [done, setDone] = useState<{ phone: boolean; people: boolean; history: boolean; places: boolean; paid: boolean } | null>(null);
  const end = () => { localStorage.removeItem('millim.start'); setOn(false); };
  useEffect(() => {
    if (!on) return;
    Promise.all([api<{ lastSms: string | null; coverage: Record<string, string> }>('settings'), api<People>('people'), api<PlaceList>('places')])
      .then(([x, p, l]) => { const d = { phone: !!x.lastSms && x.lastSms > since!, people: p.people.length > 0 && !toMeet(p), history: Object.keys(x.coverage).length > 0, places: !l.places.some(q => q.category === 'Uncategorized' && (q.count > 1 || !q.rule)), paid: l.places.length > 0 }; setDone(d); if (d.phone && d.people && d.history && d.places && !canAddHome()) end(); }).catch(() => {});
  }, [on]);
  if (!on || !done) return null;
  const steps = [
    { ok: done.history, name: 'Add your bank statements', why: 'So Millim knows your usual month', to: '#/statements' },
    ...(canAddHome() ? [{ ok: false, name: 'Add Millim to your Home Screen', why: 'It opens like an app, already signed in', to: '' }] : []),
    { ok: done.phone, name: 'Connect your iPhone', why: 'So new payments arrive by themselves', to: '#/settings/phone' },
    ...(done.paid ? [{ ok: done.places, name: 'Sort your places', why: 'Millim does most of them by itself', to: '#/places/name' }] : []),
    { ok: done.people, name: 'Name your friends and family', why: "So what they send you isn't counted as income", to: '#/people/meet' },
  ];
  return (
    <section class="card start">
      <header class="card-head"><h2>Finish setting up</h2><button class="icon-btn" aria-label="Hide this" onClick={end}><X size={18} /></button></header>
      <ol>{steps.map((x, i) => <li key={x.name} class={x.ok ? 'ok' : ''}><a href={x.to || '#/'} onClick={x.to ? undefined : e => { e.preventDefault(); startAddHome().catch(err => toast(String((err as Error).message))); }}><span class="step-mark">{x.ok ? '✓' : i + 1}</span><span class="tx-main"><span class="name">{x.name}</span>{!x.ok && <span class="sub">{x.why}</span>}</span>{!x.ok && <ChevronRight size={16} aria-hidden="true" />}</a></li>)}</ol>
    </section>
  );
}

type Owed = Summary['household']['open'][number];
/** "Phone · installment 2/12" reads better as a name with a quiet line under it. */
const part = (m: string) => { const x = m.match(/^(.*) · installment (\d+)\/(\d+)$/); return { name: x ? x[1] : m, which: x ? `Installment ${x[2]} of ${x[3]} · ` : '' }; };
type Deposit = { date: string; amount: number; free: number; merchant: string }; // amount: what was deposited; free: not linked to a payback yet

/**
 * What the household owes you, item by item. Bank transfers from them settle items by themselves; cash they hand you is
 * marked here, per item or all at once, and linked to the deposit it went into (or kept as cash).
 */
function OwedSheet({ s, onClose }: { s: Summary; onClose: () => void }) {
  const h = s.household, today = cairoToday(), cash = h.cash ?? [];
  const [paying, setPaying] = useState<Owed[] | null>(null);
  const [undoing, setUndoing] = useState(false);
  const undo = async (id: string) => {
    if (!await ask({ title: 'Undo this payback?', text: 'Those items become owed again.', yes: 'Undo it' })) return;
    setUndoing(true);
    try { await api(`household/cash?id=${id}`, { method: 'DELETE' }); refresh(); toast('Owed again'); } catch (x) { toast(String((x as Error).message)); }
    setUndoing(false);
  };
  if (paying) return <PaidSheet items={paying} onClose={() => setPaying(null)} onSaved={id => { setPaying(null); refresh(); sayWithUndo('Marked as paid', () => api(`household/cash?id=${id}`, { method: 'DELETE' }), refresh); }} />;
  return (
    <Sheet title={cap(owedBy())} onClose={onClose} footer={h.open.length > 1 ? <><span class="grow" /><button class="btn primary" onClick={() => setPaying(h.open)}>They paid it all in cash</button></> : undefined}>
      <div><p class="label">Now</p><Figure value={h.dueNow} unit={cur()} /></div>
      {h.dueNow <= 0 && <p class="hint">All paid back.</p>}
      {h.open.length > 0 && (
        <ul class="owe-list">
          {h.open.map(o => (
            <li key={o.date + o.merchant}>
              <span class="tx-main"><span class="name">{part(o.merchant).name}</span><span class="sub">{part(o.merchant).which}{dayShort(o.date, today)}</span></span>
              <span class="num">{money(o.left)}</span>
              <button class="btn sm" onClick={() => setPaying([o])}>Paid</button>
            </li>
          ))}
        </ul>
      )}
      {h.later > 0 && <p class="sum-row"><span>Later, as installments are billed</span><span class="num">{money(h.later)}</span></p>}
      <p class="hint">Bank transfers from them are matched by themselves. Use Paid only for cash.</p>
      {cash.length > 0 && (
        <Fold title="Paid back in cash">
          <ul class="owe-list paid">
            {cash.map(c => (
              <li key={c.id}>
                <span class="tx-main"><span class="name">{c.items?.length ? c.items.map(i => i.merchant).join(', ') : 'Cash payback'}</span>
                  <span class="sub">{c.deposit ? `In your ${whole(c.deposit.amount)} deposit of ${shortDate(c.deposit.date)}` : `Kept as cash · marked ${shortDate(c.date.slice(0, 10))}`}</span></span>
                <span class="num">{money(c.amount)}</span>
                <button class="btn sm ghost" disabled={undoing} onClick={() => undo(c.id)}>Undo</button>
              </li>
            ))}
          </ul>
        </Fold>
      )}
    </Sheet>
  );
}

function PaidSheet({ items, onClose, onSaved }: { items: Owed[]; onClose: () => void; onSaved: (id: string) => void }) {
  const total = Math.round(items.reduce((t, o) => t + o.left, 0) * 100) / 100;
  const first = items.map(o => o.date).sort()[0];
  const { data, error } = useApi<{ deposits: Deposit[] }>('household/deposits');
  const fits = (data?.deposits ?? []).filter(d => d.date.slice(0, 10) >= first && d.free >= total);
  const [how, setHow] = useState<'deposit' | 'kept' | null>(null);
  const [pick, setPick] = useState<Deposit | null>(null);
  // where the money went is only filled in when there's one possible answer
  const way = how ?? (data && !fits.length ? 'kept' : null);
  const chosen = pick ?? (fits.length === 1 ? fits[0] : null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const today = cairoToday();
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const { cash } = await api<{ cash: { id: string }[] }>('household/cash', { body: { amount: total, items: items.map(o => ({ date: o.date, merchant: o.merchant })),
        ...(way === 'deposit' && chosen ? { deposit: { date: chosen.date, amount: chosen.amount } } : {}) } });
      onSaved(cash.at(-1)!.id);
    } catch (x) { setErr(String((x as Error).message)); setBusy(false); }
  };
  return (
    <Sheet title="Paid back in cash" onClose={onClose} footer={<>
      <span class="grow" />
      <button class="btn" onClick={onClose}>Cancel</button>
      <button class="btn primary" disabled={busy || !way || (way === 'deposit' && !chosen)} onClick={save}>{busy ? 'Saving…' : `Mark ${money(total)} as paid`}</button>
    </>}>
      <ul class="name-list">{items.map(o => <li key={o.date + o.merchant}><span>{part(o.merchant).name}<span class="sub block">{part(o.merchant).which}{dayShort(o.date, today)}</span></span><span class="num">{money(o.left)}</span></li>)}</ul>
      <fieldset class="field"><legend>They paid you in cash. Where did it go?</legend>
        <div class="choice-list">
          <label class={`choice${way === 'deposit' ? ' on' : ''}${!fits.length ? ' off' : ''}`}>
            <input type="radio" name="how" checked={way === 'deposit'} disabled={!fits.length} onChange={() => setHow('deposit')} />
            <span><b>I deposited it</b><span class="sub">{fits.length === 1 ? <>In your deposit of <span class="num">{whole(fits[0].free)}</span> on {shortDate(fits[0].date.slice(0, 10))}. The rest stays your own cash.</> : fits.length ? 'Choose the deposit. The rest of it stays your own cash.' : data ? `No cash deposit of at least ${money(total)} since ${dayShort(first, today)}.` : error ? "Your deposits can't be loaded right now." : 'Looking for your deposits…'}</span></span>
          </label>
          {way === 'deposit' && fits.length > 1 && (
            <ul class="deposit-list">
              {fits.map(d => (
                <li key={d.date + d.amount}><label class={chosen === d ? 'on' : ''}>
                  <input type="radio" name="deposit" checked={chosen === d} onChange={() => setPick(d)} />
                  <span>{d.merchant} · {shortDate(d.date.slice(0, 10))}</span><span class="num">{money(d.free)}</span>
                </label></li>
              ))}
            </ul>
          )}
          <label class={`choice${way === 'kept' ? ' on' : ''}`}>
            <input type="radio" name="how" checked={way === 'kept'} onChange={() => setHow('kept')} />
            <span><b>I kept it as cash</b><span class="sub">Nothing else changes.</span></span>
          </label>
        </div>
      </fieldset>
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}

function OverviewLoading() {
  return (
    <div class="screen" aria-busy="true">
      <header class="title-row"><h1>{MONTHS[+cairoToday().slice(5, 7) - 1]}</h1></header>
      <div class="grid g-8-4">
        <section class="card hero"><div class="skeleton-figure"><Skeleton w="96px" /><Skeleton w="200px" h={40} /><Skeleton w="170px" /></div><Skeleton w="100%" h={150} /></section>
        <section class="card"><SkeletonRows n={4} /></section>
      </div>
    </div>
  );
}
