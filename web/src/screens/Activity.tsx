// Activity — "Where did this month's money go?" Every entry, grouped by day, editable.
import { cur } from '../format.ts';
import { useMemo, useState } from 'preact/hooks';
import { go, useKept } from '../nav.ts';
import { idOf } from '../../../src/config.ts';
import { Check, ChevronLeft, ChevronRight, List, ListFilter, Search, X } from 'lucide-preact';
import { api, type Entry, type EntryGroup, type History } from '../api.ts';
import { readable, accountLabel, cairoToday, dayLabel, money, monthName, SHORT, time, whole, MINUS } from '../format.ts';
import { Amount, CatField, Empty, EmptyLine, ErrorLine, Fold, Sheet, SkeletonRows, Tile, toast, useApi } from '../ui.tsx';
import { CATEGORY_CHOICES, INCOME_CHOICES, isPlace } from '../categories.ts';
import { categorize } from '../../../src/categorize/merchants.ts';
import { EditSub } from './Subscriptions.tsx';
import { GroupSheet } from './Groups.tsx';

// what counts as this month's spending: not household, and not anything grouped and kept out
const counts = (e: Entry) => e.type === 'expense' && e.category !== 'Household' && !e.group;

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
  const [tracking, setTracking] = useState<Entry | null>(null);
  // select several entries to group them (e.g. withdrawals for one thing)
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Entry[]>([]);
  const [grouping, setGrouping] = useState<{ group?: EntryGroup } | null>(null);
  const groups = useApi<{ groups: EntryGroup[] }>('groups');
  const toggle = (e: Entry) => setPicked(picked.some(x => x.id === e.id) ? picked.filter(x => x.id !== e.id) : [...picked, e]);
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
  const pickMonth = (m: string) => { setMonth(m); setCat(null); setMore(false); setInterest(false); stopSelecting(); };
  const whole_ = more || selecting || !!q || !!cat, some = !whole_ && days.length > DAYS + 2 ? days.slice(0, DAYS) : days;

  return (
    <div class="screen narrow">
      <header class="title-row">
        <div>
          <h1>Activity</h1>
          <p class="subline">{!data ? <>&nbsp;</> : <>Spent <span class="num">{whole(spent)}</span> {cur()}{cat ? ` on ${SHORT[cat] ?? cat}` : ''}</>}</p>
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
                        <span class="name"><span class="t">{e.merchant}</span>{e.needsReview && <span class="dot warn" title="Needs review" />}{e.group ? <span class="tag">{e.groupName}</span> : e.oneOff && <span class="pill">One-off</span>}</span>
                        <span class="sub">{e.category === e.merchant ? time(e.date) || 'Income' : SHORT[e.category] ?? e.category}{feeFor(e) ? ` · ${money(feeFor(e))} fee` : ''}</span>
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
          <span>{picked.length ? <><b>{picked.length}</b> selected · <span class="num">{money(picked.reduce((t, e) => t + Math.abs(e.amount), 0))}</span></> : 'Tap the transactions that belong together'}</span>
          <button class="btn primary" disabled={!picked.length} onClick={() => setGrouping({})}>Group</button>
        </div>
      )}
      {grouping && <GroupSheet selected={grouping.group ? [] : picked} group={grouping.group} groups={groups.data?.groups ?? []} onClose={() => setGrouping(null)}
        onSaved={() => { setGrouping(null); stopSelecting(); toast('Saved'); reload(); hist.reload(); groups.reload(); dispatchEvent(new Event('millim:refresh')); }} />}
      {editing && <EditEntry entry={editing} fee={feeFor(editing)} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); hist.reload(); }}
        onTrack={() => { setTracking(editing); setEditing(null); }}
        onGroup={editing.group ? () => { const g = groups.data?.groups.find(x => x.id === editing.group); setEditing(null); if (g) setGrouping({ group: g }); } : undefined} />}
      {tracking && <EditSub sub={null} from={tracking} onClose={() => setTracking(null)} onSaved={() => { setTracking(null); location.hash = '/subscriptions'; }} />}
    </div>
  );
}

/** The names a place rule should cover for this entry: its built-in name, and the one the bank text gives today. */
export function placeNames(e: Entry): string[] {
  const names = [e.baseName ?? e.merchant];
  if (e.raw) { const n = categorize(e.raw, e.amount).name; if (!names.includes(n)) names.push(n); }
  return names;
}

/**
 * Change an entry: its category, its name, or whether it's a one-off. For a place, name and category apply to every
 * transaction from it (a place rule); otherwise to this entry only (an edit the server applies on every read).
 */
export function EditEntry({ entry: e, fee = 0, onClose, onSaved, onTrack, onGroup }: { entry: Entry; fee?: number; onClose: () => void; onSaved: () => void; onTrack?: () => void; onGroup?: () => void }) {
  if (e.id?.startsWith('inst-')) return <InstallmentEntry entry={e} onClose={onClose} />;
  return <EditPayment entry={e} fee={fee} onClose={onClose} onSaved={onSaved} onTrack={onTrack} onGroup={onGroup} />;
}

/** One installment of a purchase that's counted month by month: it's changed where the installments are. */
function InstallmentEntry({ entry: e, onClose }: { entry: Entry; onClose: () => void }) {
  return (
    <Sheet title="Installment" onClose={onClose}>
      <div class="entry-top">
        <Tile category={e.category} lg />
        <Amount value={e.amount} type={e.type} big />
        <p class="name">{e.merchant}</p>
        <p class="sub">{e.note} · {dayLabel(e.date.slice(0, 10), cairoToday())}</p>
      </div>
      <button class="btn full" onClick={() => { onClose(); go('/card'); }}>See your installments</button>
    </Sheet>
  );
}

function EditPayment({ entry: e, fee = 0, onClose, onSaved, onTrack, onGroup }: { entry: Entry; fee?: number; onClose: () => void; onSaved: () => void; onTrack?: () => void; onGroup?: () => void }) {
  const place = isPlace(e);
  const [everywhere, setEverywhere] = useState(place);
  const choices = e.type === 'income' ? INCOME_CHOICES : CATEGORY_CHOICES;
  const [category, setCategory] = useState(e.category);
  const [label, setLabel] = useState(e.merchant);
  const [oneOff, setOneOff] = useState(!!e.oneOff);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const changed = category !== e.category || label.trim() !== e.merchant || oneOff !== !!e.oneOff;

  const nameOrCategory = category !== e.category || label.trim() !== e.merchant;
  const save = async (remove = false) => {
    setBusy(true); setErr(null);
    try {
      if (!remove && everywhere && place) {
        if (nameOrCategory) await api('places', { body: { previousLabel: e.merchant, add: placeNames(e), label: label.trim(), ...(category !== e.category ? { category } : {}) } });
        if (oneOff !== !!e.oneOff) await api('review', { body: { date: e.date, amount: Math.abs(e.amount), oneOff } });
      } else {
        await api('review', { body: remove ? { date: e.date, amount: Math.abs(e.amount), remove: true }
          : { date: e.date, amount: Math.abs(e.amount), category, ...(label.trim() !== e.merchant ? { label: label.trim() } : {}), oneOff } });
      }
      onSaved(); toast(remove ? 'Your changes are undone' : 'Saved');
    } catch (x) { setErr(String((x as Error).message)); setBusy(false); }
  };

  return (
    <Sheet title="Transaction" onClose={onClose} footer={changed ? <>
      <span class="grow" />
      <button class="btn" onClick={onClose}>Cancel</button>
      <button class="btn primary" onClick={() => save()} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
    </> : undefined}>
      <div class="entry-top">
        <Tile category={category} lg />
        <Amount value={e.amount} type={e.type} big />
        <p class="name">{e.merchant}</p>
        <p class="sub">{dayLabel(e.date.slice(0, 10), cairoToday())}{time(e.date) && `, ${time(e.date)}`} · {accountLabel(e.account)}</p>
        {fee !== 0 && <p class="sub">Plus a {money(fee)} bank fee</p>}
      </div>
      <CatField label="Category" value={category} options={choices} onChange={setCategory} />
      <label class="field"><span>Name</span><input class="control" value={label} onInput={x => setLabel((x.target as HTMLInputElement).value)} /></label>
      {place && nameOrCategory && (
        <label class="switch-row"><span><b>Every transaction from {e.merchant}</b><span class="sub">{everywhere ? 'Past and future ones change too.' : 'Only this one changes.'}</span></span>
          <input type="checkbox" role="switch" checked={everywhere} onChange={x => setEverywhere((x.target as HTMLInputElement).checked)} /></label>
      )}
      {e.type === 'expense' && (
        <label class="switch-row"><span><b>One-off</b><span class="sub">Leave it out of your usual month</span></span>
          <input type="checkbox" role="switch" checked={oneOff} onChange={x => setOneOff((x.target as HTMLInputElement).checked)} /></label>
      )}
      {e.group && (
        <div class="tied">
          <span class="tx-main"><span class="name">Part of "{e.groupName}"</span><span class="sub">{e.type === 'transfer' ? 'Not spent' : 'A one-off'}: kept out of the month's spending</span></span>
          {onGroup && <button class="btn sm" onClick={onGroup}>Edit group</button>}
        </div>
      )}
      <Fold title="More">
        {e.counterparty && <p class="sub wrap">Bank name: {e.counterparty}</p>}
        {e.note && <p class="sub wrap">{readable(e.note)}</p>}
        {e.source === 'inferred' && <p class="sub wrap">The bank sent no message for this. It comes from the change in your balance.</p>}
        {onTrack && !e.group && e.type === 'expense' && e.amount > 0 && <button class="btn full" onClick={onTrack}>Track it as a subscription</button>}
        {e.account === idOf('credit') && e.type === 'expense' && e.amount >= 300 && e.source !== 'fee' && <button class="btn full" onClick={() => { onClose(); go(`/card/${encodeURIComponent(`${e.date}|${e.amount}`)}`); }}>Paid in installments</button>}
        <button class="btn full" onClick={() => save(true)} disabled={busy}>Undo my changes to it</button>
      </Fold>
      {err && <p class="error-line">{err}</p>}
    </Sheet>
  );
}
