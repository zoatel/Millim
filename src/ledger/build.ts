/**
 * Turns parsed SMS into a ledger, and uses the balances / available limits inside the SMS
 * to find money movements the bank never texted about (salary, interest, fees, autopay, FX).
 *
 * How: keep a running balance per account. Each SMS moves it by the known amount (+ known fees).
 * When an SMS reports the real balance, the difference ("gap") is something we didn't see. What the bank is known to do
 * without a word (a salary, a card payment, fees, interest) explains it when the amounts agree; what's left becomes an
 * `inferred` entry that asks you. Either way the running balance resets, so one mistake never spreads.
 */
import type { ParsedSms } from '../parser/types.ts';
import { POLICY, toLedger, type Policy } from './policy.ts';
import { accountById, accountOf, accountOfKind, type Account } from './accounts.ts';
import { FEES, fxNote } from './fees.ts';
import { config, cur, hasCard } from '../config.ts';
import { categorize } from '../categorize/merchants.ts';

export interface Sms { id: string; receivedAt: string; parsed: ParsedSms }
/** A balance you read yourself (e.g. from the bank app). current: balance, credit: amount owed. */
export interface Anchor { account: string; at: string; value: number }

export interface Entry {
  id: string;
  date: string;                 // local YYYY-MM-DDTHH:MM
  account: string;
  type: 'expense' | 'income' | 'transfer';
  amount: number;               // expense: + spent / − refunded
  currency: string;
  merchant: string;
  category: string;
  source: 'sms' | 'fee' | 'inferred' | 'statement' | 'derived';
  applePay?: boolean;           // paid with your phone (vs the physical card)
  counterparty?: string;        // InstaPay: the other person's name as the bank wrote it
  direction?: 'in' | 'out';     // InstaPay with a person: money to you, or from you
  oneOff?: boolean;             // big unusual expense, left out of "typical month"
  raw?: string;                 // the place as the bank wrote it (e.g. "ANY TEST CANTEEN 2")
  baseName?: string;            // the built-in name, when one of your place rules renamed it
  baseCategory?: string;        // the built-in category, when one of your place rules changed it
  group?: string;               // id of a group you put this in (several withdrawals for one thing)
  groupName?: string;           // its reason, e.g. "Car deposit"
  groupBase?: { type: Entry['type']; category: string; oneOff?: boolean }; // how it was before the group, to undo it
  fixBase?: { key: string; type: Entry['type']; amount: number; merchant: string; category: string; oneOff?: boolean; note?: string; needsReview: boolean }; // how it was before your fix, to undo it
  needsReview: boolean;
  note?: string;
  smsId?: string;
  loose?: true;                 // from a message read by its parts, not in words we know: a statement may call it something else
}

export interface Book {
  entries: Entry[];
  /** current: balance. credit: amount owed. As of the last checkpoint/SMS. */
  balances: Record<string, { value: number; at: string }>;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const addDays = (iso: string, d: number) => new Date(Date.parse(iso.slice(0, 10)) + d * 864e5).toISOString().slice(0, 10);

/** How an SMS moves each account (current: balance, credit: amount owed). */
function delta(p: ParsedSms, acc: Account): number {
  const a = p.amount ?? 0;
  if (acc.kind === 'current') {
    switch (p.effect) {
      case 'spend': case 'cash_withdrawal': case 'transfer_out': return -a;
      case 'refund': case 'transfer_in': case 'income': return a;
      case 'internal': return p.kind === 'cash_deposit' ? a : p.kind === 'account_transfer_out' ? -a : 0;
      default: return 0;
    }
  }
  switch (p.kind) {
    case 'card_purchase': return a;
    case 'refund': case 'fee_refund': case 'card_payment': return -a;
    default: return p.effect === 'spend' || p.effect === 'cash_withdrawal' || p.effect === 'transfer_out' ? a : 0;
  }
}

const HOUR = 60, DAY = 24 * HOUR;
const two = (t: string, i: number) => (t.charCodeAt(i) - 48) * 10 + t.charCodeAt(i + 1) - 48;
/** Minutes, for comparing times: called thousands of times on every request, so it doesn't go through Date.parse. */
const mins = (t: string) => Date.UTC(two(t, 0) * 100 + two(t, 2), two(t, 5) - 1, two(t, 8), t.length > 10 ? two(t, 11) : 0, t.length > 10 ? two(t, 14) : 0) / 60_000;
/** When it happened, if the message says so to the minute. */
const happened = (p: ParsedSms) => (p.occurredAt && !p.occurredAt.endsWith('T00:00') ? p.occurredAt : undefined);
/** The balance (or what's owed) a message reports for its account. */
export const valueOf = (p: ParsedSms, acc: Account) => acc.kind === 'current' ? p.balance : p.availableLimit !== undefined && acc.creditLimit ? r2(acc.creditLimit - p.availableLimit) : undefined;
const feeOf = (p: ParsedSms) =>
  p.kind === 'instapay_out' ? FEES.instapay(p.amount!)
  : p.kind === 'atm_withdrawal' ? FEES.atm(p.merchant ?? '')
  : p.kind === 'card_purchase' && accountOf(p)?.kind === 'credit' && p.currency === cur() ? FEES.fx(p.merchant ?? '', p.amount!)
  : 0;
// Current-account fees leave with the transaction. Card FX fees post a day or two later,
// so they wait in `pendingFx` and are matched against the next unexplained increase.
export const moveOf = (p: ParsedSms, acc: Account) => (p.currency && p.currency !== cur() ? 0 : r2(delta(p, acc) - (acc.kind === 'current' ? feeOf(p) : 0)));

/** move: what it does to its account; value: the balance (or what's owed) it reports */
interface Ev { at: string; full: string; sms?: Sms; anchor?: Anchor; acc?: Account; move: number; value?: number }

/** Messages with the card's limit as it was then: a change of limit isn't a payment. */
function withLimits(list: Ev[]): Ev[] {
  const changes = list.filter(e => e.sms?.parsed.kind === 'limit_change' && e.sms!.parsed.amount && e.acc?.kind === 'credit');
  for (const e of changes.length ? list : []) if (e.value !== undefined && e.acc?.kind === 'credit' && !e.anchor) {
    const now = changes.findLast(c => c.full <= e.full)?.sms!.parsed.amount ?? (changes.some(c => c.sms!.parsed.amount === e.acc!.creditLimit) ? undefined : e.acc.creditLimit);   // (once the setup has the new limit, nobody knows the old one)
    e.value = now === undefined ? undefined : r2(now - e.sms!.parsed.availableLimit!);
  }
  return list;
}

/** The same message twice (both automations fired, or the phone sent it again): its time and the balance, limit or reference in it say so. */
export function withoutRepeats(list: Sms[]): Sms[] {
  const seen = new Set<string>();
  return list.filter(({ parsed: p }) => {
    const mark = p.reference ?? p.balance ?? p.availableLimit;
    if (mark === undefined || !happened(p)) return true;
    const k = `${p.kind}|${p.card}|${p.amount}|${p.occurredAt}|${mark}`;
    return seen.has(k) ? false : !!seen.add(k);
  });
}

/**
 * Messages in the order things happened. They mostly arrive that way, but the phone can be off for a day, and two can
 * swap on the way. A message says when it happened, though the bank's clocks are sometimes wrong (by an hour, once):
 * so the times only suggest another order, and it's used where it makes the balances agree better.
 */
function inOrder(events: Ev[]): Ev[] {
  const key = new Map<Ev, string>();
  let before: Ev | undefined;
  for (const e of events) {
    const t = e.sms && happened(e.sms.parsed);
    let k = e.full;
    const day = e.sms && !t ? e.sms.parsed.occurredAt?.slice(0, 10) : undefined;
    if (t && t < e.at && mins(e.at) - mins(t) > 2) k = t;
    else if (day && day < e.at.slice(0, 10)) k = `${day}T23:59`;   // it says the day only: before the end of it
    // no time in it: it came along with the late one before it
    else if (e.sms && !t && before && key.get(before)! < before.at && mins(e.at) - mins(before.at) <= 2) k = key.get(before)!;
    key.set(e, k); before = e;
  }
  /** How much the balances leave unexplained in this order (one gap is better than the same amount in two), and where it ends. */
  const run = (list: Ev[], from: number | undefined) => {
    let v = from, off = 0;
    for (const e of list) {
      const c = e.value;
      if (v !== undefined) v = r2(v + e.move);
      if (c !== undefined) { if (v !== undefined) off += Math.log1p(Math.abs(c - v)); v = c; }
    }
    return { off, v };
  };
  const out = events.filter(e => !e.acc);
  const seen = (e: Ev | undefined) => e?.value !== undefined;
  for (const acc of new Set(events.map(e => e.acc))) {
    if (!acc) continue;
    const mine = events.filter(e => e.acc === acc), next = new Array<string>(mine.length + 1).fill('~');   // next: the earliest time from here on
    for (let i = mine.length - 1; i >= 0; i--) { const k = key.get(mine[i])!; next[i] = k < next[i + 1] ? k : next[i + 1]; }
    let v: number | undefined;
    for (let i = 0; i < mine.length;) {
      let j = i + 1, last = key.get(mine[i])!;                         // i..j: the stretch these times would shuffle
      while (j < mine.length && next[j] < last) { const k = key.get(mine[j++])!; if (k > last) last = k; }
      const came = mine.slice(i, j);
      const as = (list: Ev[]) => { for (const e of list) { e.full = key.get(e)!; e.at = e.full.slice(0, 16); } };
      if (j - i === 1) as(came);
      else {
        const then = [...came].sort((a, b) => (key.get(a)! < key.get(b)! ? -1 : key.get(a)! > key.get(b)! ? 1 : 0));
        let end = j; while (end < mine.length && !seen(mine[end])) end++;
        const after = mine.slice(j, end + 1);
        if (run([...then, ...after], v).off < run([...came, ...after], v).off - 0.5) {
          as(came); mine.splice(i, j - i, ...then); v = run(then, v).v; i = j; continue;
        }
      }
      v = run(came, v).v; i = j;
    }
    // Two in the same minute or two can swap, and one that doesn't say its time can be late: its balance says where it belongs.
    for (let i = 1; i < mine.length; i++) {
      const m = mine[i], timed = m.sms && happened(m.sms.parsed);
      if (!m.sms || (!seen(m) && (timed || !m.sms.parsed.occurredAt))) continue;   // (a card payment says only its day)
      let to = i, best = timed ? 0.5 : 3, end = i + 1; while (end < mine.length && !seen(mine[end])) end++;
      for (let j = i - 1; j >= 0 && j > i - 9 && mins(m.at) - mins(mine[j].at) <= (timed ? 2 : 2 * DAY); j--) {
        let c = j - 1; while (c >= 0 && !seen(mine[c])) c--;
        const list = mine.slice(Math.max(c, 0), end + 1), k = i - Math.max(c, 0), n = j - Math.max(c, 0), off = run(list, undefined).off;
        list.splice(k, 1); list.splice(n, 0, m);
        const better = off - run(list, undefined).off;
        if (better > best) { best = better; to = j; }
      }
      if (to < i) { m.full = mine[to].full; m.at = mine[to].at; mine.splice(i, 1); mine.splice(to, 0, m); }
    }
    // what stays where it came can't be later than what follows it
    for (let i = mine.length - 2; i >= 0; i--) if (mine[i].full > mine[i + 1].full) { mine[i].full = mine[i + 1].full; mine[i].at = mine[i + 1].at; }
    out.push(...mine);
  }
  return out.sort((a, b) => (a.full < b.full ? -1 : a.full > b.full ? 1 : 0));
}

/** Something the bank may have done without a message: what it does to the balance, and how readily it's believed (cost: lower is likelier). */
interface Cause { value: number; cost: number; needs: Needs; use: () => void }
/** What the rest of the gap has to be for a cause to count: anything, interest that's possible, the interest you usually get, or nothing. */
type Needs = 0 | 1 | 2 | 3;
/** A bill the card is waiting for: a notice of an automatic payment, a statement, or a payment only one side was texted about. */
interface Due { amount: number; from: string; until: string; auto: boolean; done: { current: boolean; credit: boolean }; assumed?: 'current' | 'credit'; entry?: Entry }

export function buildBook(smsList: Sms[], anchors: Anchor[] = [], policy: Policy = POLICY): Book {
  const entries: Entry[] = [];
  const running = new Map<string, number>();
  const lastAt = new Map<string, string>(), most = new Map<string, number>();   // most: the highest balance since then
  const at16 = (s: string) => s.slice(0, 16);

  const sorted = withoutRepeats(smsList).sort((a, b) => (a.receivedAt < b.receivedAt ? -1 : a.receivedAt > b.receivedAt ? 1 : 0));

  // Look-ups that need the whole history.
  const feeRefunds = sorted.filter(s => s.parsed.kind === 'fee_refund').map(s => s.parsed.amount!);
  const twinOf = new Set<string>(), paired = new Set<string>(); // English "account debited" messages that duplicate a card payment, and those payments
  const payments = sorted.filter(s => s.parsed.kind === 'card_payment');
  for (const s of payments.length ? sorted : []) if (s.parsed.kind === 'account_transfer_out') {
    const t = Date.parse(s.receivedAt), away = (o: Sms) => Math.abs(Date.parse(o.receivedAt) - t);
    const o = payments.filter(o => !paired.has(o.id) && Math.abs(o.parsed.amount! - s.parsed.amount!) < 0.005 && away(o) < 36 * 3_600_000).sort((a, b) => away(a) - away(b))[0];
    if (o) { twinOf.add(s.id); paired.add(o.id); }
  }

  const dues: Due[] = [];
  let fxEntry: Entry | undefined;        // a foreign-currency charge waiting for its value in your currency
  const rates = new Map<string, number>(); // currency → the last rate seen
  const atmAt = new Set<string>();       // ATM names, to label ATM refunds as Cash
  let atmFeeBack: { fee: number; at: string } | undefined; // a withdrawal was given back: its fee may come back too, in the days after
  let insuredAt = '', pay: Entry | undefined; // the last card insurance and the last salary
  const salary = policy.salaryParts?.length ? policy.salaryParts : policy.salary > 0 ? [policy.salary] : [], paidAt = salary.map(() => '');   // each part, and when it last came
  const pendingFx: { amount: number; at: string; entry: Entry }[] = [];
  let predicted: { amount: number; entry: Entry }[] = [];          // account fees added since the last balance we saw
  const doubts: { acc: string; gap: number; at: string; entries: Entry[]; anchor: boolean }[] = [];   // gaps nothing explained
  const interest = new Map<string, { sum: number; n: number; days: number; span: number }>();   // days: balance × days, span: days
  const paid: { at: string; amount: number }[] = [];                // card payments: the bank sometimes holds one twice for a few hours
  const preApplied = new Set<string>();
  let alone: Entry | undefined;          // "transfer to another account", with no card payment beside it
  const sent: { entry: Entry; due: Due; at: string }[] = [];

  let ids = 0;
  const push = (e: Omit<Entry, 'id'>) => { const x = { id: `${e.source}-${ids++}`, ...e }; entries.push(x); return x; };
  const drop = (e: Entry) => { const i = entries.lastIndexOf(e); if (i >= 0) entries.splice(i, 1); };

  /** Everything we know the bank might have done to this account since the last balance. */
  function causesOf(acc: Account, since: string, at: string): Cause[] {
    const out: Cause[] = [], kind = acc.kind, base = { date: at, account: acc.id, currency: cur(), source: 'inferred' as const, needsReview: false };
    const note = `between ${since.replace('T', ' ')} and ${at.replace('T', ' ')}`;
    const span = mins(at) - mins(since), touches = (day: (d: number, m: number) => boolean) => { // does a day like that fall in between?
      if (span > 62 * DAY) return true;
      for (let t = mins(since); ; t += DAY) { const d = new Date(Math.min(t, mins(at)) * 60_000); if (day(d.getUTCDate(), d.getUTCMonth() + 1)) return true; if (t >= mins(at)) return false; }
    };
    for (const d of dues) {
      if (d.assumed === kind) out.push({ value: d.amount, cost: 0.5, needs: 1, use: () => { d.done[kind] = false; d.assumed = undefined; } });   // it hasn't reached this side yet
      if (d.done[kind] || at < d.from || since.slice(0, 10) > d.until) continue;
      out.push({ value: -d.amount, cost: d.auto ? 0.5 : 1.6, needs: d.auto ? 0 : 2, use: () => {
        d.done[kind] = true;
        if (!d.entry) paid.push({ at, amount: d.amount });
        // the payment is one entry, on the card's side, whichever side showed it first; the other side follows
        d.entry ??= push({ ...base, account: accountOfKind('credit')!.id, type: 'transfer', amount: d.amount, merchant: d.auto ? 'Credit card autopay' : 'Credit card payment', category: 'Transfer', note: d.auto ? 'no SMS; matched to autopay notice' : 'no SMS; it matches your statement' });
        const other = accountOfKind(kind === 'credit' ? 'current' : 'credit'), v = other && running.get(other.id);
        if (other && v !== undefined && !d.done[other.kind]) { running.set(other.id, r2(v - d.amount)); d.done[other.kind] = true; d.assumed = other.kind; }
      } });
    }
    for (const o of doubts) if (o.acc === acc.id && mins(at) - mins(o.at) <= 7 * DAY && (o.anchor || !Number.isInteger(o.gap)))  // money held for a while, or a balance typed wrong: it undoes itself exactly
      out.push({ value: -o.gap, cost: 0.6, needs: o.anchor ? 2 : 3, use: () => { o.entries.forEach(drop); doubts.splice(doubts.indexOf(o), 1); } });
    if (kind === 'current') {
      salary.forEach((amount, i) => { if (!paidAt[i] || mins(at) - mins(paidAt[i]) > 14 * DAY) out.push({ value: amount, cost: 1, needs: 1, use: () => { paidAt[i] = at; pay = push({ ...base, type: 'income', amount, merchant: 'Salary', category: 'Salary', note: `no SMS; ${note}` }); } }); });
      // (account fees come at the end of the month: the same amount on another day is something you did)
      // What's left has to be your usual interest, unless it comes once a month: then it can be any size, but only as the month ends.
      const i = interest.get(acc.id), daily = !!i && i.n >= 3 && i.span / i.n < 12, monthly = !daily && touches((d, m) => d <= 2 || d >= (m === 2 ? 28 : 30));
      if (touches(d => d >= 25 || d <= 2)) for (const f of config().fees.knownFees) out.push({ value: -f.amount, cost: 1.2, needs: monthly ? 1 : 2, use: () => push({ ...base, type: 'expense', amount: f.amount, merchant: f.name, category: 'Bank Fees', note }) });
      for (const f of predicted.slice(-5)) out.push({ value: f.amount, cost: 0.4, needs: 3, use: () => drop(f.entry) });   // the bank didn't charge it
      if (atmFeeBack && mins(at) - mins(atmFeeBack.at) <= 3 * DAY) out.push({ value: atmFeeBack.fee, cost: 0.2, needs: 2, use: () => { push({ ...base, type: 'expense', amount: -atmFeeBack!.fee, merchant: 'ATM fee', category: 'Bank Fees', note: 'given back with the withdrawal' }); atmFeeBack = undefined; } });
    } else {
      for (const f of pendingFx.slice(-6)) out.push({ value: f.amount, cost: 0.2, needs: 0, use: () => pendingFx.splice(pendingFx.indexOf(f), 1) }); // recorded when the charge came in
      const ins = config().fees.cardInsurance;
      if (ins > 0 && (!insuredAt || mins(at) - mins(insuredAt) > 20 * DAY) && touches(d => d >= 28 || d <= 5))
        out.push({ value: ins, cost: 0.5, needs: 1, use: () => { insuredAt = at; push({ ...base, type: 'expense', amount: ins, merchant: 'Card insurance (solidarity)', category: 'Bank Fees', note }); } });
      const y = acc.yearlyFee;
      if (y && touches((_, m) => m === y.month)) out.push({ value: y.amount, cost: 1, needs: 1, use: () => push({ ...base, type: 'expense', amount: y.amount, merchant: 'Annual card fee', category: 'Bank Fees', note }) });
    }
    return out;
  }

  /** What you'd usually get in interest over these days (daily interest; 7% a year until there's enough to go by). */
  function usualInterest(acc: Account, balance: number, days: number): number {
    const seen = interest.get(acc.id);
    return balance * (seen && seen.n >= 2 && seen.days > 0 ? seen.sum / seen.days : 0.0002) * days;
  }
  /** Is what's left of a gap something small the bank does all the time? 0: nothing left, 1: the interest you usually get, 2: could be interest or a small card fee, 3: no idea. */
  function rest(acc: Account, balance: number, r: number, days: number): 0 | 1 | 2 | 3 {
    if (Math.abs(r) < 0.02) return 0;
    if (acc.kind === 'credit') return Math.abs(r) < 1 || (r > 0 && r < config().guess.smallCardFeeUnder && (r < 10 || !Number.isInteger(r))) ? 2 : 3; // stamp duty, FX fees, small settlement differences
    if (r < 0) return r > -1 ? 2 : 3;
    if (r <= usualInterest(acc, balance, days + 3) * 1.2 && r >= usualInterest(acc, balance, Math.max(0, days - 3)) * 0.8) return 1;   // (three days' come at once before a weekend)
    // interest is an odd amount, and small next to the balance it was earned on, spent since or not (2.5% covers a month of any rate)
    return r <= config().guess.interestUpTo && r <= 1 + Math.max(balance, most.get(acc.id) ?? 0) * 0.025 && (r < 10 || !Number.isInteger(r)) ? 2 : 3;
  }

  /** Name a gap: the likeliest things that add up to it, then whatever is left. */
  function explain(acc: Account, gap: number, at: string, extra: Cause[], anchor: boolean) {
    const since = lastAt.get(acc.id)!, days = (mins(at) - mins(since)) / DAY, all = [...extra, ...causesOf(acc, since, at)].slice(0, 12);
    const was = running.get(acc.id)!, balance = Math.max(0, was, was + gap / 2), usual = usualInterest(acc, balance, days);   // (a salary in between earns too)
    let best = { cost: Infinity, set: 0, left: gap };
    const add = (from: number, set: number, before: number, cost: number, needs: number) => {
      if (cost >= best.cost) return;
      const left = r2(before), how = rest(acc, balance, left, days);
      const total = cost + (how === 0 ? 0 : how === 1 ? 0.3 + 0.4 * Math.min(1, Math.abs(left - usual) / (usual + 1)) : how === 2 ? (acc.kind === 'current' && left > 0 ? 1 : 2.5) : 5 + Math.min(1, Math.abs(left / gap)) - (Number.isInteger(left) ? 0.3 : 0));
      if (total < best.cost && (!set || how <= (needs === 0 ? 3 : 3 - needs))) best = { cost: total, set, left };
      for (let i = from; i < all.length; i++) add(i + 1, set | (1 << i), before - all[i].value, cost + all[i].cost + (cost > 0.4 ? 0.7 : 0), needs === 2 && all[i].needs === 2 ? 3 : Math.max(needs, all[i].needs));   // a long story is an unlikely one
    };
    add(0, 0, gap, 0, 0);
    all.forEach((c, i) => { if (best.set & (1 << i)) c.use(); });
    const r = best.left, how = rest(acc, balance, r, days), n = entries.length;
    if (how) unexplained(acc, r, how, at, since);
    if (how === 3 || anchor) doubts.push({ acc: acc.id, gap: r, at, entries: entries.slice(n), anchor });
    if (acc.kind === 'current') {
      const s = interest.get(acc.id) ?? { sum: 0, n: 0, days: 0, span: 0 };
      if (r > 0 && how < 3 && how) { s.sum += r; s.n++; }
      s.days += balance * days; s.span += days;
      interest.set(acc.id, s);
    }
  }

  function unexplained(acc: Account, gap: number, how: 1 | 2 | 3, at: string, since: string) {
    const between = `between ${since.replace('T', ' ')} and ${at.replace('T', ' ')}`, base = { date: at, account: acc.id, currency: cur(), source: 'inferred' as const, note: between };
    if (acc.kind === 'current') {
      if (gap > 0) {
        const g = config().guess;
        // what the setup's guessing rules say (Settings → Your money → How Millim names money without an SMS)
        if (how < 3) push({ ...base, type: 'income', amount: gap, merchant: 'Interest / small credit', category: 'Interest', needsReview: false });
        else { const pay = gap >= g.depositFrom && Number(at.slice(8, 10)) >= g.salaryFromDay;
          push({ ...base, type: 'income', amount: gap, merchant: 'Deposit (no SMS)', category: pay ? 'Salary' : 'Other income', needsReview: true, note: `${pay ? 'probably salary; ' : ''}${between}` }); }
      } else push({ ...base, type: 'expense', amount: -gap, merchant: how < 3 ? 'Bank fee (no SMS)' : 'Debit (no SMS)', category: how < 3 ? 'Bank Fees' : 'Uncategorized', needsReview: how === 3 });
    } else if (gap > 0 || how < 3) {
      const merchant = feeRefunds.some(f => Math.abs(f - gap) < 0.01) ? `${config().bank} card fee` : how < 3 ? 'Card fees (no SMS)' : undefined;
      push({ ...base, type: 'expense', amount: gap, merchant: merchant ?? 'Card charge (no SMS)', category: merchant ? 'Bank Fees' : 'Uncategorized', needsReview: !merchant });
    } else push({ ...base, type: 'expense', amount: gap, merchant: 'Card credit (no SMS)', category: 'Uncategorized', needsReview: true });
  }

  /**
   * What a foreign-currency charge came to: the change in the balance. If that can't be it (the wrong direction, or far
   * from the last rate), a card payment or a salary in the same gap is taken out first. Returns what's left of the gap.
   */
  function convert(acc: Account, e: Entry, gap: number, at: string): number {
    const sign = acc.kind === 'current' ? -1 : 1, rate = rates.get(e.currency), causes = causesOf(acc, lastAt.get(acc.id)!, at).filter(c => c.needs < 2).slice(0, 8);
    let set = -1, best = 0.1;   // the nearest to the last rate; without one, as little else as possible
    for (let k = 0; k < 1 << causes.length; k++) {
      const others = causes.filter((_, i) => k & (1 << i)), v = (sign * (gap - others.reduce((t, c) => t + c.value, 0))) / e.amount, off = (rate ? Math.abs(v / rate - 1) : 0) + others.length * 0.02;
      if (v > 0 && off < best) { best = off; set = k; }
    }
    if (set < 0) { set = 0; if (sign * gap * e.amount <= 0) return gap; }
    causes.forEach((c, i) => { if (set & (1 << i)) { c.use(); gap -= c.value; } });
    const value = r2(sign * gap);
    rates.set(e.currency, value / e.amount);
    e.note = `${e.currency} ${e.amount} → ${cur()} ${value} (rate ${(value / e.amount).toFixed(2)})`;
    e.amount = value; e.currency = cur(); e.needsReview = e.category === 'Uncategorized';
    return 0;
  }

  function checkpoint(acc: Account, reported: number, at: string, anchor = false) {
    const prev = running.get(acc.id);
    let deferred = 0;
    if (prev !== undefined) {
      let gap = r2(reported - prev);
      if (fxEntry && fxEntry.account === acc.id) { gap = convert(acc, fxEntry, gap, at); fxEntry = undefined; }
      if (Math.abs(gap) >= 0.02) {
        // SMS sent in the same minute or two can be in either order relative to the balance the bank quotes.
        const near = (t: string) => Math.abs(mins(t) - mins(at)) <= 2, extra: Cause[] = [];
        // (one not included yet was put after this one by inOrder; one that hasn't arrived but is already included is applied now)
        for (let j = evIndex + 1; j < events.length && near(events[j].at) && extra.length < 5; j++) {
          const y = events[j], v = y.sms && y.acc === acc ? y.value : undefined;
          if (y.sms && y.acc === acc && y.move && (v === undefined || (anchor && Math.abs(v - reported) < 0.02))) extra.push({ value: y.move, cost: 0.4, needs: 2, use: () => preApplied.add(y.sms!.id) });
        }
        // A card payment the bank holds a second time for a few hours: the balance is too low by exactly that
        const held = [...paid.slice(-2), ...dues.filter(d => d.auto && !d.done.current && at >= d.from && at.slice(0, 10) <= d.until).map(d => ({ at, amount: d.amount }))];
        if (acc.kind === 'current') for (const x of held) if (mins(at) - mins(x.at) <= 3 * DAY) extra.push({ value: -x.amount, cost: 0.8, needs: 2, use: () => { deferred = r2(deferred + x.amount); } });
        explain(acc, gap, at, extra, anchor);
      }
    }
    for (const d of dues) if (d.assumed === acc.kind) d.assumed = undefined;   // this side agrees that it was paid
    running.set(acc.id, r2(reported + deferred));
    lastAt.set(acc.id, at); most.set(acc.id, reported + deferred);
    if (acc.kind === 'current') predicted = [];
    // an FX fee that still isn't there after ten days was never charged
    else for (const f of [...pendingFx]) if (mins(at) - mins(f.at) > 10 * DAY) { pendingFx.splice(pendingFx.indexOf(f), 1); drop(f.entry); }
  }

  const events: Ev[] = inOrder(withLimits([
    ...sorted.map((s): Ev => { const acc = accountOf(s.parsed); return { at: at16(s.receivedAt), full: s.receivedAt, sms: s, acc, move: acc ? moveOf(s.parsed, acc) : 0, value: acc && valueOf(s.parsed, acc) }; }),
    ...anchors.map((a): Ev => ({ at: at16(a.at), full: a.at, anchor: a, acc: accountById(a.account), move: 0, value: a.value })),
  ].sort((a, b) => (a.full < b.full ? -1 : a.full > b.full ? 1 : 0))));
  let evIndex = -1;

  for (const ev of events) {
    evIndex++;
    if (ev.anchor) { if (ev.acc) checkpoint(ev.acc, ev.anchor.value, ev.at, true); continue; }
    const s = ev.sms!, p = s.parsed;
    const date = happened(p) ?? (p.occurredAt && p.occurredAt.slice(0, 10) < ev.at.slice(0, 10) ? p.occurredAt.slice(0, 10) : ev.at);   // one that says only its day has no time

    // Card payments that may come with no message of their own: "سيتم خصم X ... في dd/mm", or a statement's amount.
    if ((p.kind === 'autopay_notice' || p.kind === 'card_statement') && p.amount! > 0) {
      const [d, m] = String(p.extra!.dueDate).split('/'), day = ev.at.slice(0, 10), y = Number(day.slice(0, 4));
      const due = `${`${y}-${m}-${d}` >= addDays(day, -7) ? y : y + 1}-${m}-${d}`, auto = p.kind === 'autopay_notice';   // "05/01" at the end of December is next year's
      const bill = dues.find(x => Math.abs(x.amount - p.amount!) < 0.01 && !(x.done.current && x.done.credit) && x.until >= day);
      if (bill) { bill.auto ||= auto; bill.until = addDays(due, 3); }
      else dues.push({ amount: p.amount!, from: ev.at, until: addDays(due, 3), auto, done: { current: false, credit: false } });
    }
    const acc = ev.acc;
    // The text of a payment that a balance already showed: it's that one, not another.
    const shown = p.kind === 'card_payment' || p.kind === 'account_transfer_out' ? dues.find(d => d.entry && Math.abs(d.amount - p.amount!) < 0.01 && mins(ev.at) - mins(d.entry.date) < 10 * DAY) : undefined;
    if (shown && acc && shown.done[acc.kind]) {
      preApplied.add(s.id);
      if (p.kind === 'card_payment') drop(shown.entry!); else twinOf.add(s.id);
    }
    // The same for a salary (its text says neither when nor the balance).
    if (acc && p.kind === 'salary' && pay && Math.abs(pay.amount - p.amount!) < 0.01 && mins(ev.at) - mins(pay.date) < 5 * DAY) { preApplied.add(s.id); drop(pay); pay = undefined; }
    if (p.kind === 'card_payment') // a texted payment satisfies any matching notice
      for (const d of dues) if (Math.abs(d.amount - p.amount!) < 1) d.done = { current: true, credit: true };
    if (!acc) continue;

    // 1) the entry itself
    const e = toLedger(p, policy);
    if (e.type !== 'none' && !twinOf.has(s.id)) {
      let { category, needsReview } = e;
      if (p.kind === 'refund' && p.merchant && atmAt.has(p.merchant)) { category = 'Cash'; needsReview = false; const fee = FEES.atm(p.merchant); if (fee) atmFeeBack = { fee, at: ev.at }; }
      const entry = push({ date, account: acc.id, type: e.type, amount: e.amount, currency: e.currency, merchant: e.merchant,
        category, source: 'sms', needsReview, smsId: s.id, ...(p.merchant && !p.counterparty ? { raw: p.merchant } : {}), ...(p.applePay ? { applePay: true } : {}), ...(p.loose ? { loose: true } : {}), ...(p.counterparty ? { counterparty: p.counterparty, direction: p.kind === 'instapay_in' ? 'in' as const : 'out' as const } : {}) });
      if (e.currency !== cur()) fxEntry = entry;
      if (p.kind === 'account_transfer_out') alone = entry;
    }
    if (p.kind === 'atm_withdrawal' && p.merchant) atmAt.add(p.merchant);
    if (p.kind === 'salary' && salary.length) paidAt[salary.reduce((b, x, i) => (Math.abs(x - p.amount!) < Math.abs(salary[b] - p.amount!) ? i : b), 0)] = ev.at;

    // 2) fees the bank takes silently
    const fee = feeOf(p);
    // A refunded foreign charge (e.g. a 1 EGP card check) never gets its FX fee.
    if (p.kind === 'refund' && acc.kind === 'credit' && p.merchant) {
      const f = FEES.fx(p.merchant, p.amount!), name = fxNote(categorize(p.merchant, p.amount).name);
      const k = f ? pendingFx.findLastIndex(x => x.entry.note === name && Math.abs(x.amount - f) < 0.005) : -1;
      if (k >= 0) drop(pendingFx.splice(k, 1)[0].entry);
    }
    if (fee) {
      const entry = push({ date, account: acc.id, type: 'expense', amount: fee, currency: cur(),
        merchant: p.kind === 'atm_withdrawal' ? 'ATM fee' : p.kind === 'instapay_out' ? 'InstaPay fee' : 'Foreign exchange fee',
        category: 'Bank Fees', source: 'fee', needsReview: false, smsId: s.id, note: p.kind === 'card_purchase' ? fxNote(categorize(p.merchant, p.amount).name) : undefined });
      if (acc.kind === 'credit') pendingFx.push({ amount: fee, at: ev.at, entry }); else predicted.push({ amount: fee, entry });
    }

    // 3) move the running balance
    if (running.has(acc.id) && !preApplied.has(s.id)) { const v = r2(running.get(acc.id)! + ev.move); running.set(acc.id, v); if (v > most.get(acc.id)!) most.set(acc.id, v); }
    // A card payment leaves the account too. Its English twin says so; without one it's assumed, until a balance disagrees
    // (the card can be paid from somewhere else). And a twin on its own is a payment the card will show.
    if (p.kind === 'card_payment' || (p.kind === 'account_transfer_out' && !twinOf.has(s.id))) {
      const onCard = p.kind === 'card_payment', other = accountOfKind(onCard ? 'current' : 'credit'), v = other && running.get(other.id);
      if (!shown && (!onCard || !paired.has(s.id))) {
        const d: Due = { amount: p.amount!, from: ev.at, until: addDays(ev.at, 5), auto: true, done: { current: true, credit: onCard } };
        if (onCard) { if (v !== undefined) { running.set(other!.id, r2(v - p.amount!)); d.assumed = 'current'; } }
        else if (alone && !dues.some(b => Math.abs(b.amount - p.amount!) < 1 && !b.done.credit && b.until >= ev.at.slice(0, 10))) sent.push({ entry: alone, due: d, at: ev.at });
        dues.push(d);
      }
      paid.push({ at: ev.at, amount: p.amount! });
    }

    // 4) checkpoints reported inside the SMS
    if (ev.value !== undefined) checkpoint(acc, ev.value, ev.at);
  }

  // Those words are used for paying your card, but not only: when neither the card's message nor its balance says that it was
  // paid, the money went to someone. (The card's message can come a moment later, so it gets a day and a half.)
  for (const x of sent) if (!x.due.done.credit && (!hasCard() || mins(events.at(-1)!.at) - mins(x.at) > 36 * HOUR))
    Object.assign(x.entry, { type: 'expense', merchant: 'Bank transfer', category: 'Sent via InstaPay', needsReview: true });

  const balances: Book['balances'] = {};
  for (const [id, v] of running) balances[id] = { value: v, at: lastAt.get(id)! };
  entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { entries, balances };
}
