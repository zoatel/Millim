/**
 * Combine bank statements (exact, complete — but monthly and without times) with the SMS ledger
 * (live, with times — but missing whatever the bank never texted).
 *
 *  - Inside a statement's period the statement wins. Matching SMS lend it their time of day.
 *  - After the period, the SMS ledger (with its inferred salary/fees/interest) is used.
 *  - Card charges made just before a statement closed but posted after it stay from SMS.
 *  - Days no statement covers (one is missing, or messages came before the first) stay from SMS too.
 */
import type { Entry } from './build.ts';
import { config } from '../config.ts';

/** until: the last day (YYYY-MM-DD) the statements cover. missing: days before it that none of them covers, both ends included. */
export interface Coverage { account: string; until: string; missing?: { from: string; to: string }[] }
export interface MergeStats { statement: number; enrichedWithTime: number; smsKept: number; smsDropped: number; smsUnmatchedInPeriod: Entry[] }

const r2 = (n: number) => Math.round(n * 100) / 100;
const POSTING_LAG_DAYS = 14;
const dayDiff = (a: string, b: string) => Math.abs(Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / 864e5;

// Statements show the posting date: usually 0–8 days after the SMS, up to ~12 over holidays (Eid).
const lag = (s: Entry, e: Entry) => (Date.parse(e.date.slice(0, 10)) - Date.parse(s.date.slice(0, 10))) / 864e5;
const letters = (s: string | undefined) => (s ?? '').toLowerCase().replace(/[^\p{L}]/gu, '');
/** The bank cuts long names short, and not at the same length in both places. */
const sameWords = (a: string | undefined, b: string | undefined) => { const x = letters(a), y = letters(b); return !!x && !!y && (x.length < y.length ? y.startsWith(x) : x.startsWith(y)); };

/** What sort of payment it is. Two of different sorts are never the same one, whatever the amount. */
const sort = (e: Entry) =>
  e.category === 'Bank Fees' ? 'fee'
  : e.category === 'Cash' ? 'cash'
  : e.direction || /via InstaPay$/.test(e.category) ? (e.type === 'expense' ? 'sent' : 'received')
  : e.type === 'expense' ? 'place' : e.type;

/** Could this message be this statement line? 0: no, 1: the same sort of payment at the right time, 2: the same place or person too. */
function alike(e: Entry, s: Entry): 0 | 1 | 2 {
  const days = lag(s, e);
  if (e.account !== s.account || sort(e) !== sort(s) || days < (sort(e) === 'fee' ? -POSTING_LAG_DAYS : -3) || days > POSTING_LAG_DAYS) return 0;   // (a returned fee is texted a week later)
  return (e.counterparty && s.counterparty ? sameWords(e.counterparty, s.counterparty) : e.merchant === s.merchant || sameWords(e.raw, s.raw)) ? 2 : 1;
}
/** Not to the piastre, but the same: a charge in another currency settles a little later, and a fee taken with the amount is told apart by rounding. */
function nearly(e: Entry, s: Entry): boolean {
  const off = Math.abs(e.amount - s.amount), like = alike(e, s);
  return !!like && (sort(s) === 'sent' ? off < 0.015
    : sort(s) === 'cash' ? Math.abs(e.amount - s.amount - config().fees.otherBankAtm) < 0.005
    : like === 2 && /^[A-Z]{3} [\d.]+ →/.test(s.note ?? '') && off < 0.1 * Math.abs(s.amount));
}

/** Which message each statement line is: the surest pairs first, and the best pairing overall when several could swap. */
function twins(statement: Entry[], messages: Entry[]): [Entry, Entry][] {
  const out: [Entry, Entry][] = [], byDate = (a: Entry, b: Entry) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  let lines = [...statement].sort(byDate), texts = [...messages].sort(byDate);
  const pass = (key: (e: Entry) => string, fits: (e: Entry, s: Entry) => boolean) => {
    const groups = new Map<string, { e: Entry[]; s: Entry[] }>(), taken = new Set<Entry>();
    for (const e of lines) { const k = key(e); (groups.get(k) ?? groups.set(k, { e: [], s: [] }).get(k)!).e.push(e); }
    for (const s of texts) groups.get(key(s))?.s.push(s);
    for (const g of groups.values()) if (g.s.length) for (const [e, s] of inStep(g.e, g.s, fits)) { out.push([e, s]); taken.add(e); taken.add(s); }
    lines = lines.filter(e => !taken.has(e)); texts = texts.filter(s => !taken.has(s));
    return taken.size > 0;
  };
  const exact = (e: Entry) => `${e.account}|${sort(e)}|${Math.round(e.amount * 100)}`;
  while (pass(exact, (e, s) => alike(e, s) === 2));   // (again while something fits: two people's 100 can cross)
  while (pass(exact, (e, s) => alike(e, s) > 0));
  while (pass(e => `${e.account}|${sort(e)}`, nearly));
  // a bank transfer that isn't InstaPay, and a message read by its parts: the statement has its own words for them. The same money, the same way
  const moved = (e: Entry) => Math.round(e.amount * 100) * (e.type === 'expense' || (e.type === 'transfer' && e.direction !== 'in' && e.merchant !== 'Cash deposit') ? -1 : 1);
  while (pass(e => `${e.account}|${moved(e)}`, (e, s) => (s.loose || (s.needsReview && /via InstaPay$/.test(s.category) && s.merchant !== 'InstaPay transfer' && !['fee', 'cash'].includes(sort(e)))) && lag(s, e) >= -3 && lag(s, e) <= POSTING_LAG_DAYS));
  return out;
}

/** Pair two lists in order: as many pairs as possible, then the fewest days between them. */
function inStep(es: Entry[], ss: Entry[], fits: (e: Entry, s: Entry) => boolean): [Entry, Entry][] {
  const n = es.length, m = ss.length, w = m + 1, best = new Float64Array((n + 1) * w);
  const gain = (i: number, j: number) => { const d = lag(ss[j], es[i]); return 1000 - (d < 0 ? 3 - 3 * d : d); };
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    const skip = Math.max(best[(i + 1) * w + j], best[i * w + j + 1]);
    best[i * w + j] = fits(es[i], ss[j]) ? Math.max(skip, gain(i, j) + best[(i + 1) * w + j + 1]) : skip;
  }
  const out: [Entry, Entry][] = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    const v = best[i * w + j];
    if (fits(es[i], ss[j]) && v === gain(i, j) + best[(i + 1) * w + j + 1]) out.push([es[i++], ss[j++]]);
    else if (v === best[(i + 1) * w + j]) i++; else j++;
  }
  return out;
}

export function mergeLedgers(statement: Omit<Entry, 'id'>[], sms: Entry[], coverage: Coverage[]): { entries: Entry[]; between: Entry[]; stats: MergeStats } {
  const until = new Map(coverage.map(c => [c.account, c.until])), missing = new Map(coverage.map(c => [c.account, c.missing ?? []]));
  const covered = (e: { account: string; date: string }) => { const u = until.get(e.account); return !!u && e.date.slice(0, 10) <= u; };

  const st: Entry[] = statement.map((e, i) => ({ id: `st-${i}`, ...e }));
  const used = new Set<string>();
  let enriched = 0;

  // 1) give statement lines the exact time from their SMS twin
  for (const [e, twin] of twins(st, sms.filter(s => s.source === 'sms'))) {
    used.add(twin.id); e.date = twin.date.length > 10 ? twin.date : e.date; e.smsId = twin.smsId; enriched++;
    if (twin.applePay) e.applePay = true;
    // some statement lines have no name; the SMS usually does. A line with its own keeps it.
    if (!e.raw && !e.counterparty && e.category === 'Uncategorized' && twin.category !== 'Uncategorized') {
      e.merchant = twin.merchant; e.category = twin.category; e.needsReview = twin.needsReview; if (twin.raw) e.raw = twin.raw;
    }
    const fee = st[st.indexOf(e) + 1];   // the fee taken with it happened then too
    if (fee?.category === 'Bank Fees' && e.note && fee.note === e.note) fee.date = e.date;
  }

  // 2) SMS-side entries: keep only what the statements don't cover
  const kept: Entry[] = [], between: Entry[] = [], unmatchedInPeriod: Entry[] = [], withFee = new Set<string | undefined>();
  let dropped = 0;
  for (const s of sms) {
    if (!covered(s)) { kept.push(s); continue; }
    // on days no statement covers, or posted on them
    const day = s.date.slice(0, 10), hole = missing.get(s.account)!.some(g => day <= g.to && (day >= g.from || (s.source === 'sms' && s.type !== 'transfer' && dayDiff(day, g.from) <= POSTING_LAG_DAYS)));
    if (s.source === 'fee' ? withFee.has(s.smsId) : hole && !used.has(s.id)) { between.push(s); if (s.source === 'sms') withFee.add(s.smsId); continue; }
    if (s.source === 'sms' && !used.has(s.id)) {
      // made in the last days of the period but posted after the statement closed
      const u = until.get(s.account)!;
      if (s.type !== 'transfer' && dayDiff(s.date, u) <= POSTING_LAG_DAYS) { kept.push(s); continue; }
      unmatchedInPeriod.push(s);
    }
    dropped++;
  }

  const entries = [...st, ...between, ...kept].sort((a, b) => a.date.localeCompare(b.date));
  return { entries, between, stats: { statement: st.length, enrichedWithTime: enriched, smsKept: kept.length + between.length, smsDropped: dropped, smsUnmatchedInPeriod: unmatchedInPeriod } };
}

/**
 * Someone sends you exactly what you paid for something a few days earlier (to the piastre)
 * → it's a pay-back: turn the income into a refund of that expense so spending isn't inflated.
 */
export function markReimbursements(entries: Entry[]): number {
  let n = 0;
  for (const inc of entries) {
    if (inc.type !== 'income' || !['Family', 'Received via InstaPay'].includes(inc.category)) continue;
    if (Number.isInteger(inc.amount)) continue; // round amounts match by coincidence too often
    const exp = entries.find(e => e.type === 'expense' && e.source !== 'fee' && !['Bank Fees', 'Household'].includes(e.category)
      && Math.abs(e.amount - inc.amount) < 0.005 && e.date <= inc.date && dayDiff(e.date, inc.date) <= 7);
    if (!exp) continue;
    inc.note = `paid back by ${inc.merchant} for ${exp.merchant} on ${exp.date.slice(0, 10)}`;
    inc.type = 'expense'; inc.amount = -r2(inc.amount); inc.category = exp.category; inc.merchant = `${exp.merchant} (paid back)`;
    n++;
  }
  return n;
}
