// A made-up bank customer, for the tests: first what really happened (the truth), then what the bank would text about it and
// print on its statements, then the ways a phone gets it wrong (lost, late, twice, in reverse). Random but repeatable (seeded).
import type { Sms, Entry } from '../src/ledger/build.ts';
import type { ParsedSms } from '../src/parser/types.ts';
import type { DebitTxn, DebitKind } from '../src/statements/cibDebit.ts';
import type { CreditStatement, CreditKind } from '../src/statements/cibCredit.ts';
import { random } from './fakeStatements.ts';

type Acc = 'current' | 'credit';
/** One movement of money, in piastres. `amount` is what the account gains (current) or what's owed on top (credit). */
export interface Move {
  n: number; at: number;                 // at: minutes since 1970, local time
  acc: Acc; amount: number;
  what: 'buy' | 'refund' | 'atm' | 'send' | 'receive' | 'salary' | 'interest' | 'fee' | 'fx' | 'atmfee' | 'sendfee' | 'pay' | 'deposit' | 'insurance' | 'duty' | 'check' | 'recharge';
  name?: string; silent: boolean;        // silent: the bank sends no message
  posted: string | null;                 // the day it's on the statement (null: never, a card check that was given back)
  of?: number;                           // the movement this fee belongs to
  usd?: number;                          // charged in dollars: the message says this many cents
}
export interface World { moves: Move[]; sms: Sms[]; opening: Record<Acc, number>; from: string; to: string; plans: { merchant: string; total: number; months: number; at: number }[]; hold?: { at: number; until: number; amount: number } }
export interface Options {
  from: string; days: number; card?: boolean; salary?: 'silent' | 'text'; pay?: 'autopay' | 'text' | 'none'; dollars?: boolean; plan?: boolean;
  dailyInterest?: boolean; opening?: number; owed?: number; limit?: number; closes?: number; due?: number; salaryAmount?: number; busy?: number; otherAtm?: number; whole?: boolean;
}

const DAY = 1440;
export const minutes = (iso: string) => Date.parse(`${iso.length > 10 ? iso.slice(0, 16) : `${iso}T00:00`}:00Z`) / 60000;
export const iso = (m: number) => new Date(m * 60000).toISOString().slice(0, 16);
export const day = (m: number) => iso(m).slice(0, 10);
const plus = (d: string, n: number) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const pad = (n: number) => String(n).padStart(2, '0');
const egp = (p: number) => Math.round(p) / 100;
const weekday = (d: string) => new Date(`${d}T00:00Z`).getUTCDay();
/** The bank posts from Sunday to Thursday. */
const working = (d: string) => { while ([5, 6].includes(weekday(d))) d = plus(d, 1); return d; };
export const monthEnd = (ym: string) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).toISOString().slice(0, 10);
export const nextMonth = (ym: string) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 1)).toISOString().slice(0, 7);

const SHOPS = ['TEST CAFE', 'NILE BOOKS', 'CORNER SHOP', 'Uber', 'GREEN BAKERY', 'CITY PHARMACY ONE', 'OLD CINEMA'];
const FOREIGN = ['Netflix.com', 'Spotify P1234', 'APPLE.COM BILL'];
const PEOPLE = ['MONA TEST SAMPLE', 'OMAR EXAMPLE PERSON', 'SALMA MADE UP'];
export const instapayFee = (p: number) => Math.min(2000, Math.max(50, Math.ceil(p / 1000 - 1e-9)));
export const fxFee = (p: number) => Math.floor((p * 3) / 100 + 1e-9);

export function simulate(seed: number, o: Options): World {
  const r = random(seed), t0 = minutes(o.from), card = o.card ?? true, busy = o.busy ?? 1;
  const moves: Move[] = [], notes: { at: number; parsed: ParsedSms }[] = [], plans: World['plans'] = [];
  const add = (m: Omit<Move, 'n'>) => { const x = { n: moves.length, ...m }; moves.push(x); return x; };
  const price = (lo: number, hi: number) => (r.next() < (o.whole === false ? 0.2 : 0.6) ? r.int(lo, hi) * 100 : r.int(lo * 100, hi * 100));
  let balance = Math.round((o.opening ?? 40000) * 100), owed = Math.round((o.owed ?? 0) * 100);
  const opening = { current: balance, credit: owed };
  const closes = o.closes ?? 10, due = o.due ?? 5;
  const bills = new Map<string, number>(), billOf = (m: string) => { if (!bills.has(m)) bills.set(m, bill({ moves, opening, plans }, m, closes).due); return bills.get(m)!; };

  for (let d = 0; d < o.days; d++) {
    const today = plus(o.from, d), T = t0 + d * DAY, ym = today.slice(0, 7), dom = +today.slice(8);
    const at = () => T + r.int(8 * 60, 23 * 60 + 59);
    // night: what the bank does without a word
    if (o.dailyInterest ?? true) {   // the weekend's comes on Thursday, with Thursday's own
      const i = Math.round(balance * 0.0002), n = d === 0 || [5, 6].includes(weekday(today)) ? 0 : weekday(today) === 4 ? 3 : 1;
      for (let k = 0; k < n && i > 0; k++) { add({ at: T + 60, acc: 'current', amount: i, what: 'interest', silent: true, posted: today }); balance += i; }
    }
    else if (today === monthEnd(ym)) { const i = Math.round(balance * 0.004); add({ at: T + 60, acc: 'current', amount: i, what: 'interest', silent: true, posted: today }); balance += i; }
    if (dom === 25) { const s = Math.round((o.salaryAmount ?? 20000) * 100); add({ at: T + 180, acc: 'current', amount: s, what: 'salary', silent: o.salary !== 'text', posted: today }); balance += s; }
    if (dom === 28 && [3, 6, 9, 12].includes(+ym.slice(5))) { add({ at: T + 200, acc: 'current', amount: -12000, what: 'fee', name: 'Quarterly administration fee', silent: true, posted: today }); balance -= 12000; }
    if (card) {
      if (dom === 1) { add({ at: T + 240, acc: 'credit', amount: 2500, what: 'insurance', silent: true, posted: today }); owed += 2500; }
      // the statement closes, is announced a few days later, and is paid on time
      const dueFor = due > closes ? ym : plus(`${ym}-01`, -1).slice(0, 7), known = (m: string) => `${m}-${pad(closes)}` >= o.from, debt = known(dueFor) && dom < due ? billOf(dueFor) : 0;
      if (dom === Math.min(28, closes + 5) && known(ym) && billOf(ym) > 0) {
        const m = AR[+ym.slice(5) - 1], dueMonth = due > closes + 5 ? ym : nextMonth(ym);
        notes.push({ at: T + 12 * 60, parsed: { kind: 'card_statement', effect: 'info', card: '3333', amount: egp(billOf(ym)), currency: 'EGP', extra: { month: `${m} ${ym.slice(0, 4)}`, dueDate: `${pad(due)}/${dueMonth.slice(5)}`, minimumDue: egp(Math.round(billOf(ym) / 20)) } } });
      }
      if (o.pay === 'autopay' && dom === Math.max(1, due - 3) && debt > 0) notes.push({ at: T + 16 * 60, parsed: { kind: 'autopay_notice', effect: 'info', card: '3333', amount: egp(debt), currency: 'EGP', extra: { dueDate: `${pad(due)}/${ym.slice(5)}` } } });
      if (dom === due - 1 && debt > 0 && o.pay !== 'none') {
        const auto = o.pay === 'autopay', when = auto ? T + 300 : T + 19 * 60;
        const p = add({ at: when, acc: 'current', amount: -debt, what: 'pay', silent: auto, posted: today });
        add({ at: when, acc: 'credit', amount: -debt, what: 'pay', silent: auto, posted: today, of: p.n });
        balance -= debt; owed -= debt;
      }
    }
    // the day itself, in order
    const times = Array.from({ length: Math.round(r.next() * 4 * busy) }, at).sort((a, b) => a - b);
    for (const when of times) {
      const k = r.next(), later = working(plus(today, r.int(0, 5)));
      if (card && k < 0.35) {                                          // the credit card
        const foreign = r.next() < 0.15, usd = !!o.dollars && foreign && r.next() < 0.3, shop = r.pick(foreign ? FOREIGN : SHOPS), a = usd ? r.int(200, 3000) : price(5, 900);
        const b = add({ at: when, acc: 'credit', amount: usd ? Math.round(a * 50.37) : a, what: 'buy', name: shop, silent: false, posted: later, ...(usd ? { usd: a } : {}) }); owed += b.amount;
        // in dollars there's no fee, but the rate moves a little before it's posted
        if (usd) { const f = add({ at: when + DAY * 2, acc: 'credit', amount: r.int(0, Math.max(1, Math.round(b.amount * 0.01))), what: 'fx', name: shop, silent: true, posted: later, of: b.n }); if (day(f.at) > later) f.posted = working(day(f.at)); owed += f.amount; }
        else if (foreign) { const f = add({ at: when + DAY * r.int(1, 2), acc: 'credit', amount: fxFee(b.amount), what: 'fx', name: shop, silent: true, posted: later, of: b.n }); if (day(f.at) > later) f.posted = working(day(f.at)); owed += f.amount; }
        if (o.plan && !plans.length && !foreign && d > 20) { b.amount += 1200000 - a; owed += 1200000 - a; plans.push({ merchant: shop, total: 12000, months: 12, at: when }); }
      } else if (k < 0.62) { const a = price(5, 600); add({ at: when, acc: 'current', amount: -a, what: 'buy', name: r.pick(SHOPS), silent: false, posted: later }); balance -= a; }
      else if (k < 0.74) { const a = price(20, 2500), s = add({ at: when, acc: 'current', amount: -a, what: 'send', name: r.pick(PEOPLE), silent: false, posted: working(today) }); add({ at: when, acc: 'current', amount: -instapayFee(a), what: 'sendfee', silent: true, posted: s.posted, of: s.n }); balance -= a + instapayFee(a); }
      else if (k < 0.86) { const a = price(20, 1500); add({ at: when, acc: 'current', amount: a, what: 'receive', name: r.pick(PEOPLE), silent: false, posted: working(today) }); balance += a; }
      else if (k < 0.91) { const own = r.next() < 0.5, a = r.int(1, 40) * 5000, w = add({ at: when, acc: 'current', amount: -a, what: 'atm', name: own ? 'CIB TEST UNIT' : 'OTHER BANK 12', silent: false, posted: working(today) }); balance -= a; if (!own) { const f = Math.round((o.otherAtm ?? 5) * 100); if (f) { add({ at: when, acc: 'current', amount: -f, what: 'atmfee', silent: true, posted: w.posted, of: w.n }); balance -= f; } } }
      else if (k < 0.95) {                                             // a card check: 5 taken and given back, never posted
        const acc = card && r.next() < 0.5 ? 'credit' as const : 'current' as const, s = acc === 'credit' ? 1 : -1;
        const c = add({ at: when, acc, amount: s * 500, what: 'check', name: 'Uber', silent: false, posted: null }); add({ at: when + 4, acc, amount: -s * 500, what: 'refund', name: 'Uber', silent: false, posted: null, of: c.n });
      } else if (k < 0.97) { const a = price(10, 90); add({ at: when, acc: 'current', amount: -a, what: 'recharge', name: 'Mobile Recharge', silent: false, posted: working(today) }); balance -= a; }
      else { const a = r.int(2, 60) * 10000; add({ at: when, acc: 'current', amount: a, what: 'deposit', name: 'CIB TEST UNIT', silent: false, posted: working(today) }); balance += a; }
    }
  }
  const end = t0 + o.days * DAY;
  const all = moves.filter(m => m.at < end).sort((a, b) => a.at - b.at || a.n - b.n);
  return { moves: all, sms: messages(r, all, opening, notes.filter(n => n.at < end), plans, o), opening, from: o.from, to: day(end - 1), plans };
}
const AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

/** The bank's messages, each with the balance or limit it would quote. */
function messages(r: ReturnType<typeof random>, moves: Move[], opening: World['opening'], notes: { at: number; parsed: ParsedSms }[], plans: World['plans'], o: Options): Sms[] {
  const out: { at: number; s: number; parsed: ParsedSms; move?: number }[] = [], run = { ...opening }, limit = (o.limit ?? 50000) * 100;
  moves.forEach((m, i) => {
    run[m.acc] += m.amount;
    if (m.silent) return;
    for (let j = i + 1; j < moves.length && moves[j].of === m.n && moves[j].at === m.at && moves[j].silent; j++) run[m.acc] += moves[j].amount;   // its fee leaves with it
    const amount = egp(Math.abs(m.amount)), occurredAt = iso(m.at), balance = egp(run.current), availableLimit = egp(limit - run.credit), base = { amount, currency: 'EGP' };
    for (let j = i + 1; j < moves.length && moves[j].of === m.n && moves[j].at === m.at && moves[j].silent; j++) run[m.acc] -= moves[j].amount;
    let p: ParsedSms | undefined;
    if (m.acc === 'credit') {
      if (m.what === 'buy' || m.what === 'check') p = { kind: 'card_purchase', effect: 'spend', card: '3333', merchant: m.name, occurredAt, availableLimit, applePay: r.next() < 0.5, ...base, ...(m.usd ? { currency: 'USD', amount: egp(m.usd) } : {}) };
      else if (m.what === 'refund') p = { kind: 'refund', effect: 'refund', card: '3333', merchant: m.name, occurredAt, ...base };
      else if (m.what === 'pay') p = { kind: 'card_payment', effect: 'internal', card: '3333', occurredAt: `${day(m.at)}T00:00`, ...base };
    } else {
      if (m.what === 'buy' || m.what === 'check') p = { kind: 'card_purchase', effect: 'spend', card: '1111', merchant: m.name, occurredAt, balance, ...base };
      else if (m.what === 'recharge') p = { kind: 'instapay_purchase', effect: 'spend', card: '2222', merchant: m.name, occurredAt, balance, reference: `r${m.n}`, ...base };
      else if (m.what === 'refund') p = { kind: 'refund', effect: 'refund', card: '1111', merchant: m.name, balance, ...base };
      else if (m.what === 'atm') p = { kind: 'atm_withdrawal', effect: 'cash_withdrawal', card: '1111', merchant: m.name, occurredAt, balance, ...base };
      else if (m.what === 'deposit') p = { kind: 'cash_deposit', effect: 'internal', card: '1111', merchant: m.name, occurredAt, balance, ...base };
      else if (m.what === 'send') p = { kind: 'instapay_out', effect: 'transfer_out', card: '2222', occurredAt, reference: `r${m.n}`, ...base };
      else if (m.what === 'receive') p = { kind: 'instapay_in', effect: 'transfer_in', card: '2222', counterparty: m.name, occurredAt, reference: `r${m.n}`, ...base };
      else if (m.what === 'salary') p = { kind: 'salary', effect: 'income', merchant: 'Salary', ...base };
      else if (m.what === 'pay') p = { kind: 'account_transfer_out', effect: 'internal', card: '2222', ...base };
    }
    if (p) out.push({ at: m.at, s: r.int(0, 50), parsed: p, move: m.n });
  });
  for (const n of notes) out.push({ at: n.at, s: 0, parsed: n.parsed });
  for (const p of plans) { const first = nextMonth(statementFor(day(p.at), o.closes ?? 10)); out.push({ at: p.at + 900, s: 0, parsed: { kind: 'installment_plan', effect: 'info', card: '3333', amount: p.total, currency: 'EGP', merchant: p.merchant, extra: { monthly: p.total / p.months, months: p.months, firstDue: `05/${first.slice(5)}/${first.slice(0, 4)}` } } }); }
  return out.sort((a, b) => a.at - b.at || a.s - b.s).map((x, i) => ({ id: x.move === undefined ? `n${i}` : `m${x.move}`, receivedAt: `${iso(x.at)}:${pad(x.s)}`, parsed: x.parsed }));
}

// ---------- the statements ----------
const DEBIT: Partial<Record<Move['what'], DebitKind>> = { buy: 'card_purchase', atm: 'atm_withdrawal', send: 'instapay_out', receive: 'instapay_in', salary: 'salary', interest: 'interest', fee: 'bank_fee', pay: 'card_payment', deposit: 'cash_deposit', recharge: 'instapay_purchase' };
/** The account's statement for a month, by the day each line was posted. The fee is inside the transfer's or withdrawal's amount, as the bank prints it. */
export function debitStatement(w: World, month: string): DebitTxn[] {
  const mine = w.moves.filter(m => m.acc === 'current' && m.posted), fee = new Map(mine.filter(m => m.of !== undefined && m.what.endsWith('fee')).map(m => [m.of!, m.amount]));
  let balance = w.opening.current;
  const lines = mine.filter(m => !(m.of !== undefined && m.what.endsWith('fee'))).sort((a, b) => a.posted!.localeCompare(b.posted!) || a.at - b.at)
    .map((m): DebitTxn => { const amount = m.amount + (fee.get(m.n) ?? 0); balance += amount;
      return { date: m.posted!, amount: egp(amount), balance: egp(balance), description: `${m.what} ${m.name ?? ''}`, ref: `FT${m.n}`, kind: DEBIT[m.what] ?? 'unknown', ...(m.name && !['send', 'receive'].includes(m.what) ? { merchant: m.name } : {}),
        ...(m.what === 'send' || m.what === 'receive' ? { counterparty: m.name } : {}), ...(m.what === 'send' ? { fee: egp(-(fee.get(m.n) ?? 0)) } : {}) }; });
  return lines.filter(t => t.date.startsWith(month));
}
const CREDIT: Partial<Record<Move['what'], CreditKind>> = { buy: 'purchase', refund: 'refund', pay: 'payment', fx: 'fx_fee', insurance: 'insurance', duty: 'stamp_duty' };
const statementFor = (d: string, closes: number) => (+d.slice(8) <= closes ? d.slice(0, 7) : nextMonth(d.slice(0, 7)));
/** What a month's statement closes at, and how much of it is due: installments that aren't billed yet are only in the closing balance. */
function bill(w: Pick<World, 'moves' | 'opening' | 'plans'>, month: string, closes: number): { closing: number; due: number } {
  const until = `${month}-${pad(closes)}`, closing = w.moves.reduce((t, m) => t + (m.acc === 'credit' && m.posted && m.posted <= until ? m.amount : 0), w.opening.credit);
  let later = 0;
  for (const p of w.plans) if (w.moves.some(m => m.at === p.at && m.acc === 'credit' && m.what === 'buy' && m.posted! <= until)) { let k = 0; for (let m = statementFor(day(p.at), closes); m <= month; m = nextMonth(m)) k++; later += Math.round(p.total * 100 * Math.max(0, p.months - k) / p.months); }
  return { closing, due: Math.max(0, closing - later) };
}
/** The card's statement that closes in a month. */
export function creditStatement(w: World, month: string, o: Options): CreditStatement {
  const closes = o.closes ?? 10, due = o.due ?? 5, until = `${month}-${pad(closes)}`, from = plus(`${plus(`${month}-01`, -1).slice(0, 7)}-${pad(closes)}`, 1);
  const mine = w.moves.filter(m => m.acc === 'credit' && m.posted), sum = (f: (m: Move) => boolean) => mine.filter(f).reduce((t, m) => t + m.amount, w.opening.credit);
  const b = bill(w, month, closes);
  const dueMonth = due > closes ? month : nextMonth(month);
  return { month, opening: egp(sum(m => m.posted! < from)), closing: egp(b.closing), amountDue: egp(b.due), minimumDue: egp(Math.round(b.due / 20)), dueDate: `${dueMonth}-${pad(due)}`, card: '3333', limit: o.limit ?? 50000,
    txns: mine.filter(m => m.posted! >= from && m.posted! <= until).sort((a, b) => a.posted!.localeCompare(b.posted!) || a.at - b.at).map(m => ({ date: m.what === 'fx' ? day(w.moves.find(x => x.n === m.of)!.at) : day(m.at), posted: m.posted!, amount: egp(m.amount), description: m.name ?? m.what, kind: CREDIT[m.what] ?? 'purchase', statement: month })) };
}

// ---------- comparing ----------
/** What an entry did to its account, in piastres: gained (current) or owed on top (credit). */
export function effect(e: Entry): number {
  const p = Math.round(e.amount * 100);
  if (e.account === 'credit') return e.type === 'transfer' ? -p : p;
  return e.type === 'expense' ? -p : e.type === 'income' ? p : e.merchant.startsWith('Cash deposit') ? p : -p;
}
