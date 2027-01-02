// Activity — "Where did this month's money go?" Every entry, grouped by day, editable.
import { useMemo, useState } from 'preact/hooks';
import { useKept } from '../nav.ts';
import { Check, ChevronLeft, ChevronRight, List, ListFilter, Search, X } from 'lucide-preact';
import type { Entry, EntryGroup, History } from '../api.ts';
import { boughtBy } from '../../../src/assets/holdings.ts';
import { clock, isAsked, isForeign } from '../change.ts';
import { cairoToday, cur, dayLabel, money, monthName, SHORT, whole, MINUS } from '../format.ts';
import { Amount, Empty, EmptyLine, ErrorLine, Sheet, SkeletonRows, Tile, useApi } from '../ui.tsx';
import { EditEntry } from '../payment.tsx';
import { adds as addsTo, GroupSheet } from './Groups.tsx';

// what counts as this month's spending: not household, not anything grouped and kept out, and not in another currency yet
const counts = (e: Entry) => e.type === 'expense' && e.category !== 'Household' && !e.group && !isForeign(e);

const DAYS = 7;

// fees (InstaPay, ATM, foreign exchange) are shown on the payment they came with, not as rows of their own
const isFee = (e: Entry) => e.category === 'Bank Fees' && /fee$/i.test(e.merchant) && !!(e.smsId || e.note);
const payment = (e: Entry) => `${e.date.slice(0, 10)}|${e.smsId ?? e.note}`;
export function feesOf(list: Entry[]) {
  const fees = new Map<string, number>();
  for (const e of list) if (isFee(e)) fees.set(payment(e), (fees.get(payment(e)) ?? 0) + e.amount);
  const parents = new Set(list.filter(e => !isFee(e)).map(payment));
  return { feeFor: (e: Entry) => (isFee(e) ? 0 : fees.get(payment(e)) ?? 0), rows: list.filter(e => !isFee(e) || !parents.has(payment(e))) };
}

export function Activity({ month: initial, only }: { month?: string; only?: string }) {
  const today = cairoToday();
  const [month, setMonth] = useKept('month', initial ?? today.slice(0, 7));
  const [query, setQuery] = useKept('query', '');
  const [cat, setCat] = useKept<string | null>('cat', only ?? null);
  const [filtering, setFiltering] = useState(false);
  const [more, setMore] = useKept('more', false);          // the whole month, not only the last days
  const [interest, setInterest] = useState(false);  // the bank's small interest credits, folded into one line
  const [editing, setEditing] = useState<Entry | null>(null);
  // select several entries to group them (e.g. withdrawals for one thing)
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Entry[]>([]);
  const [grouping, setGrouping] = useState(false);
  const groups = useApi<{ groups: EntryGroup[] }>('groups');
  const toggle = (e: Entry) => setPicked(picked.some(x => x.id === e.id) ? picked.filter(x => x.id !== e.id) : [...picked, e]);
  const total = picked.reduce((t, e) => t + addsTo(e), 0);
  const stopSelecting = () => { setSelecting(false); setPicked([]); };
  const hist = useApi<History>('history');
  const { data, error, reload } = useApi<{ entries: Entry[] }>(`entries?month=${month}`);

  const raw = data?.entries ?? [];
  const { feeFor, rows: all } = useMemo(() => feesOf(raw), [data]);
  // what an entry adds to the month: a fee is spending even when its payment isn't. By category, a fee is a bank fee.
  const adds = (e: Entry) => (counts(e) ? e.amount : 0) + (cat ? 0 : feeFor(e));
  const byCat = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of raw) if (counts(e)) m.set(e.category, (m.get(e.category) ?? 0) + e.amount);
    return [...m].sort((a, b) => b[1] - a[1]);
  }, [data]);
  const q = query.trim().toLowerCase();
  const small = (e: Entry) => e.type === 'income' && e.category === 'Interest';
  const folded = interest || selecting || q || cat ? [] : all.filter(small);
  const shown = (cat === 'Bank Fees' ? raw : all).filter(e => !folded.includes(e) && (!cat || e.category === cat) && (!q || `${e.merchant} ${e.category} ${e.counterparty ?? ''}`.toLowerCase().includes(q)));
  const spent = shown.reduce((t, e) => t + adds(e), 0);
  const days = useMemo(() => {
    const m = new Map<string, Entry[]>();
    for (const e of shown) { const d = e.date.slice(0, 10); m.set(d, [...(m.get(d) ?? []), e]); }
    return [...m];
  }, [shown.length, data, cat, q, interest]);
  // this month counts too, even while nothing has happened in it yet
  const months = [...new Set([...(hist.data?.months ?? []).map(m => m.month), cairoToday().slice(0, 7)])].sort();
  const older = months.filter(m => m < month).at(-1), newer = months.find(m => m > month);
  // the filter, the search and what you've selected stay: the same question about another month
  const pickMonth = (m: string) => { setMonth(m); setMore(false); setInterest(false); };
  const whole_ = more || selecting || !!q || !!cat, some = !whole_ && days.length > DAYS + 2 ? days.slice(0, DAYS) : days;

  return (
    <div class="screen narrow">
      <header class="title-row">
        <div>
          <h1>Activity</h1>
          <p class="subline" aria-live="polite">{!data ? <>&nbsp;</> : <>{q && `${shown.length} found${spent ? ', ' : ''}`}{(spent !== 0 || !q) && <>{spent < 0 ? (q ? 'got back' : 'Got back') : q ? 'spent' : 'Spent'} <span class="num">{whole(spent)}</span> {cur()}{cat && spent >= 0 ? ` on ${SHORT[cat] ?? cat}` : ''}</>}</>}</p>
        </div>
        <button class="btn" aria-pressed={selecting} onClick={() => (selecting ? stopSelecting() : setSelecting(true))}>{selecting ? 'Done' : 'Select'}</button>
      </header>

      <div class="toolbar side">
        <div class="stepper">
          <button class="icon-btn" aria-label="Earlier month" disabled={!older} onClick={() => older && pickMonth(older)}><ChevronLeft size={20} /></button>
          <label><span class="sr-only">Month</span>
            <select value={month} onChange={e => pickMonth((e.target as HTMLSelectElement).value)}>
              {(months.length ? (months.includes(month) ? months : [month, ...months]) : [month]).map(m => <option value={m} key={m}>{monthName(m)}</option>)}
            </select></label>
          <button class="icon-btn" aria-label="Later month" disabled={!newer} onClick={() => newer && pickMonth(newer)}><ChevronRight size={20} /></button>
        </div>
        <div class="search-row">
          <label class="search"><Search size={17} aria-hidden="true" /><input type="search" placeholder="Search" aria-label="Search a place or a person" value={query} onInput={e => setQuery((e.target as HTMLInputElement).value)} /></label>
          <button class="btn icon" aria-label="Filter by category" onClick={() => setFiltering(true)}><ListFilter size={18} /></button>
        </div>
        {cat && <div class="chips"><button class="chip on" onClick={() => setCat(null)}>{SHORT[cat] ?? cat}<X size={14} aria-hidden="true" /></button></div>}
      </div>

      <section class="card list-card">
        {error && <ErrorLine error={error} retry={reload} />}
        {!data && !error && <SkeletonRows n={7} />}
        {data && !days.length && (q || cat || interest ? <EmptyLine>{q ? `Nothing in ${monthName(month)} matches “${query.trim()}”.` : cat ? `Nothing under ${SHORT[cat] ?? cat} in ${monthName(month)}.` : `Nothing in ${monthName(month)} yet.`}</EmptyLine> : <Empty icon={<List size={24} aria-hidden="true" />} title={`Nothing in ${monthName(month).split(' ')[0]} yet`}>{older ? 'Earlier months are behind the arrow above.' : 'Payments show up here as their messages arrive.'}</Empty>)}
        {some.map(([day, list]) => {
          const total = list.reduce((t, e) => t + adds(e), 0);
          return (
            <div class="day" key={day}>
              <h3 class="day-head"><span>{dayLabel(day, today)}</span>{total !== 0 && <span class="num">{total < 0 ? '+' : MINUS}{money(total)}</span>}</h3>
              <ul class="rows">
                {list.map(e => (
                  <li key={e.id}>
                    <button class={`tx${picked.some(x => x.id === e.id) ? ' picked' : ''}`} aria-pressed={selecting ? picked.some(x => x.id === e.id) : undefined} onClick={() => (selecting ? toggle(e) : setEditing(e))}>
                      <Tile category={e.category}>{selecting && picked.some(x => x.id === e.id) ? <Check size={18} strokeWidth={2.4} /> : undefined}</Tile>
                      <span class="tx-main">
                        <span class="name"><bdi class="t">{e.merchant}</bdi>{isAsked(e) && <span class="dot warn" title="Needs review" role="img" aria-label="Needs review" />}{e.group && <span class="tag">{e.groupName}</span>}</span>
                        <span class="sub">{e.oneOff && !e.group && 'One-off · '}{e.category === e.merchant ? clock(e) || 'Income' : SHORT[e.category] ?? e.category}{feeFor(e) ? <> · <span class="num">{money(feeFor(e))}</span> fee</> : ''}{isForeign(e) && `, in ${e.currency}`}</span>
                      </span>
                      <Amount value={e.amount} type={e.type} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        {some.length < days.length && <button class="more-btn" onClick={() => setMore(true)}>Show the rest of {monthName(month).split(' ')[0]}</button>}
        {data && folded.length > 0 && some.length === days.length && <button class="more-btn" onClick={() => setInterest(true)}>{folded.length} small interest {folded.length === 1 ? 'credit' : 'credits'}, +{money(folded.reduce((t, e) => t + e.amount, 0))}</button>}
      </section>

      {filtering && <Sheet title="Show only" onClose={() => setFiltering(false)}>
        <ul class="rows">
          <li><button class="tx" onClick={() => { setCat(null); setFiltering(false); }}><span class="tx-main"><span class="name">Everything</span></span>{!cat && <Check size={18} aria-label="Chosen" />}</button></li>
          {byCat.map(([c, v]) => <li key={c}><button class="tx" onClick={() => { setCat(c); setFiltering(false); }}><Tile category={c} /><span class="tx-main"><span class="name">{SHORT[c] ?? c}</span></span><span class="num">{v < 0 ? MINUS : ''}{whole(v)}</span>{cat === c && <Check size={18} aria-label="Chosen" />}</button></li>)}
        </ul>
      </Sheet>}
      {selecting && (
        <div class="select-bar" role="region" aria-label="Selected">
          <span>{picked.length ? <><b>{picked.length}</b> selected · <span class="num">{total < 0 ? '+' : ''}{money(total)}</span></> : 'Tap the transactions that belong together'}</span>
          <button class="btn primary" disabled={!picked.length} onClick={() => setGrouping(true)}>Group</button>
        </div>
      )}
      {grouping && <GroupSheet selected={picked} groups={(groups.data?.groups ?? []).filter(g => !boughtBy(g.id))} onClose={() => setGrouping(false)} onSaved={() => { setGrouping(false); stopSelecting(); }} />}
      {editing && <EditEntry entry={editing} fee={feeFor(editing)} onClose={() => setEditing(null)} />}
    </div>
  );
}
