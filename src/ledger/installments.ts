/**
 * Installments on the credit card: how far each one is, whether together they agree with the bank's statement, and what
 * the next bill looks like so far.
 *
 * Plans come from the bank (its messages and statements) or from you (`state.rules.installments`, the Credit card
 * screen). A plan is worked out from the statement month that billed its first installment, so it moves forward by itself.
 */
import type { Entry } from './build.ts';
import { accountOfKind, cur, type Account } from '../config.ts';
import { norm } from './rules.ts';

/** An installment plan you added, or your version of one the bank reported. */
export interface ManualPlan {
  id: string;
  merchant: string;
  total: number;                         // the price
  months: number;
  monthly: number;                       // what is billed each month (more than total / months when there's interest)
  first: string;                         // YYYY-MM: the statement that bills the first installment
  purchase?: { date: string; time?: string; amount: number };   // the payment it belongs to
  category?: string;                     // what that payment was for, when it's spread
  replaces?: string;                     // key of the bank's plan this one stands for
  paidOff?: string;                      // YYYY-MM-DD: you paid the rest early
  spread?: boolean;                      // count each installment in its month, instead of all of it when you bought it
}
/** A plan the bank reported, as closing a month stores it (`billed` counted at the last statement). */
export interface BankPlan { merchant: string; total: number; monthly: number; months: number; billed: number; remaining: number; first?: string }

export interface Plan {
  key: string; id?: string;              // id: yours; without it, the bank's
  merchant: string; total: number; months: number; monthly: number;
  first: string; last: string;           // statement months of the first and the last installment
  billed: number;                        // installments billed so far
  left: number;                          // still to be billed, interest included
  principal: number;                     // the part of the price that isn't billed yet: what the bank's balance holds
  cost: number;                          // interest: what you pay over the price
  paidOff?: string; spread?: boolean; category?: string; purchase?: ManualPlan['purchase']; replaces?: string;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const pad = (n: number) => String(n).padStart(2, '0');

// ---------- statement months ----------
export const addMonths = (ym: string, n: number) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7);
export const monthsBetween = (a: string, b: string) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7));
const onDay = (ym: string, day: number) => `${ym}-${pad(Math.min(day, new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate()))}`;
const card = () => accountOfKind('credit');
/** The day a month's statement closes: the day before the next cycle starts. */
export function closesOn(ym: string, c: Account | undefined = card()): string {
  const start = c?.cycleStartDay ?? 1;
  return onDay(ym, start > 1 ? start - 1 : 31);
}
/** The day that statement is due: in the next month, unless the due day comes after the closing day. */
export function dueOn(ym: string, c: Account | undefined = card()): string {
  const due = c?.dueDay ?? 5, close = +closesOn(ym, c).slice(8);
  return onDay(due > close ? ym : addMonths(ym, 1), due);
}
/** The statement a day's purchases are on. */
export const statementOf = (day: string) => { const m = day.slice(0, 7); return day.slice(0, 10) <= closesOn(m) ? m : addMonths(m, 1); };
/** The first statement that is due on this day or later: "first payment on 05/11" is the October statement. */
export function statementDueFrom(day: string): string {
  let m = addMonths(day.slice(0, 7), -2);
  while (dueOn(m) < day) m = addMonths(m, 1);
  return m;
}
const GRACE_DAYS = 10;                   // a statement is usually announced within a week of closing
/** The latest statement that is out: the one you know of, or, when no message came, the one that should be by now. */
export function latestStatement(known: string | undefined, today: string): string {
  const byDate = addMonths(statementOf(new Date(Date.parse(today.slice(0, 10)) - GRACE_DAYS * 864e5).toISOString().slice(0, 10)), -1);
  return known && known > byDate ? known : byDate;
}

// ---------- plans ----------
export const planKey = (p: { merchant: string; total: number }) => `${norm(p.merchant)}|${p.total}`;

/** A plan as it stands on a statement. */
function at(p: ManualPlan & { key: string }, statement: string, own: boolean): Plan {
  const billed = Math.max(0, Math.min(p.months, monthsBetween(p.first, statement) + 1)), n = p.months - billed;
  const paid = r2(p.monthly * p.months), cost = paid - p.total > 1 ? r2(paid - p.total) : 0;   // under 1: only rounding
  const principal = p.paidOff || !n ? 0 : cost ? r2((p.total * n) / p.months) : r2(p.total - p.monthly * billed);
  return { key: p.key, ...(own ? { id: p.id } : {}), merchant: p.merchant, total: p.total, months: p.months, monthly: p.monthly, first: p.first, last: addMonths(p.first, p.months - 1),
    billed, principal, left: p.paidOff || !n ? 0 : cost ? r2(p.monthly * n) : principal, cost,
    ...(p.paidOff ? { paidOff: p.paidOff } : {}), ...(p.spread ? { spread: true } : {}), ...(p.category ? { category: p.category } : {}), ...(p.replaces ? { replaces: p.replaces } : {}), ...(p.purchase ? { purchase: p.purchase } : {}) };
}

/** What the bank's message says ("12 installments, the first on 05/11/2026"): the statement that bills the first one. */
export const firstOf = (firstDue: string | undefined, receivedAt: string) => { const [d, m, y] = (firstDue ?? '').split('/'); return y ? statementDueFrom(`${y}-${m}-${d}`) : statementOf(receivedAt); };
export interface PlanMessage { merchant: string; total: number; monthly: number; months: number; first: string }

export interface CardPlans {
  plans: Plan[];
  installmentsLeft: number;              // not billed yet, as the bank counts it
  /** Against the last statement you added: over 0, the bank holds more than your installments explain; under 0, less. */
  check?: { month: string; difference: number };
  monthlyAt: (statement: string) => number;   // installments one statement bills
}

/**
 * Every plan, yours and the bank's, on the latest statement, and checked against the last statement file:
 * its closing balance minus what was due is exactly what isn't billed yet.
 */
export function cardPlans({ bank, mine = [], messages = [], latest, base }: {
  bank: BankPlan[]; mine?: ManualPlan[]; messages?: PlanMessage[]; latest: string;
  base?: { month: string; waiting: number };   // the last statement file: its month, and what it held but hadn't billed
}): CardPlans {
  const known = [...bank], fresh: (ManualPlan & { key: string })[] = [];
  // plans the bank texted about since the last statement file
  for (const m of messages) {
    const k = known.findIndex(p => p.total === m.total && p.months === m.months);
    if (k >= 0) { known.splice(k, 1); continue; }
    fresh.push({ id: '', key: planKey(m), ...m });
  }
  // (one without a length is money the bank holds for an unknown purchase: the check below finds it again)
  const from = base?.month ?? latest;
  const auto = [...bank.filter(p => p.months > 0).map(p => ({ id: '', key: planKey(p), merchant: p.merchant, total: p.total, months: p.months, monthly: p.monthly, first: p.first ?? addMonths(from, 1 - p.billed) })), ...fresh];
  // yours stand for the bank's: the one it was made from, or one of the same price and length
  const left = [...mine];
  const kept = auto.filter(a => {
    const k = left.findIndex(m => m.replaces === a.key || (m.months === a.months && Math.abs(m.total - a.total) < 0.01));
    if (k >= 0) left.splice(k, 1);
    return k < 0;
  });
  const all: { p: ManualPlan & { key: string }; own: boolean }[] = [...mine.map(m => ({ p: { ...m, key: m.id }, own: true })), ...kept.map(p => ({ p, own: false }))];
  const plans = all.map(({ p, own }) => at(p, latest, own));

  let check: CardPlans['check'], difference = 0;
  if (base) {
    const closed = closesOn(base.month);
    let explained = 0;
    const maybe: number[] = [];
    for (const { p } of all) {
      const then = at({ ...p, paidOff: p.paidOff && p.paidOff <= closed ? p.paidOff : undefined }, base.month, false);
      if (p.paidOff && p.paidOff > closed) maybe.push(then.principal);   // paid off since then, or before it and only marked now
      else if (p.first <= base.month) explained += then.principal;
      else if (p.purchase ? p.purchase.date <= closed : bank.some(b => planKey(b) === p.key)) maybe.push(then.principal);   // bought before it closed, first installment on the next
    }
    for (const v of maybe) if (base.waiting - explained >= v - 1) explained += v;
    difference = r2(base.waiting - explained);
    if (Math.abs(difference) > 1) check = { month: base.month, difference }; else difference = 0;
  }
  return {
    plans, check,
    installmentsLeft: Math.max(0, r2(plans.reduce((t, p) => t + p.principal, 0) + difference)),
    monthlyAt: s => r2(plans.reduce((t, p) => t + (p.paidOff ? 0 : installment(p, monthsBetween(p.first, s) + 1)), 0)),
  };
}

/** What installment number k comes to: the last one takes the rounding. */
export function installment(p: Pick<Plan, 'total' | 'months' | 'monthly' | 'cost'>, k: number): number {
  if (k < 1 || k > p.months) return 0;
  return k === p.months && !p.cost ? r2(p.total - p.monthly * (p.months - 1)) : p.monthly;
}

// ---------- the next bill ----------
export interface NextBill { month: string; closes: string; due: string; amount: number; purchases: number; installments: number; fee: number; closed: boolean }
/**
 * What the next statement comes to so far: what you've bought, the installments it bills, and the yearly fee in its month.
 * `charged`: the fee is on the card already, so it's part of `purchases`.
 */
export function nextBill(known: string | undefined, today: string, purchases: number, monthlyAt: CardPlans['monthlyAt'], charged = false): NextBill {
  const c = card(), day = today.slice(0, 10);
  const month = addMonths(latestStatement(known, today), 1);
  const installments = monthlyAt(month), fee = !charged && c?.yearlyFee && c.yearlyFee.month === +month.slice(5) ? c.yearlyFee.amount : 0;
  return { month, closes: closesOn(month), due: dueOn(month), amount: r2(purchases + installments + fee), purchases, installments, fee, closed: closesOn(month) < day };
}

// ---------- which purchase is it? ----------
export const LENGTHS = [3, 6, 9, 10, 12, 18, 24, 30, 36, 48, 60];
/** How many months would make this purchase explain what the bank still holds. Only a suggestion. */
export function lengthThatFits(purchase: { date: string; amount: number }, held: number, statement: string): number | undefined {
  const billed = monthsBetween(statementOf(purchase.date), statement) + 1;
  return LENGTHS.find(n => billed >= 0 && billed < n && Math.abs((purchase.amount * (n - billed)) / n - held) < 1);
}

// ---------- counting it month by month ----------
/**
 * Plans you chose to spread: the purchase itself no longer counts in the month you bought it; each installment counts on
 * the day its statement closed. Worked out on every read, so switching it back restores the purchase. `within` picks the
 * days this list is about (closed months or the live ones).
 */
export function applySpread(entries: Entry[], mine: ManualPlan[] | undefined, latest: string, within: (day: string) => boolean): void {
  const c = card();
  if (!c) return;
  for (const p of mine ?? []) if (p.spread && p.purchase) {
    const b = p.purchase, same = entries.filter(e => e.account === c.id && e.type === 'expense' && e.source !== 'fee' && e.date.slice(0, 10) === b.date && Math.abs(e.amount - b.amount) < 0.01);
    const bought = same.find(e => b.time && e.date.slice(11, 16) === b.time) ?? same[0];
    if (bought) { bought.type = 'transfer'; bought.note = `Counted month by month: ${p.months} installments`; bought.needsReview = false; }
    const view = at({ ...p, key: p.id }, latest, true);
    const row = (day: string, amount: number, id: string, note: string): Entry => ({ id: `inst-${p.id}-${id}`, date: day, account: c.id, type: 'expense', amount, currency: cur(),
      merchant: p.merchant, category: p.category ?? 'Shopping', source: 'derived', needsReview: false, note });
    let sum = 0;
    for (let k = 1; k <= view.billed; k++) {
      const day = closesOn(addMonths(p.first, k - 1));
      if (p.paidOff && day > p.paidOff) break;
      const amount = installment(view, k);
      sum = r2(sum + amount);
      if (within(day)) entries.push(row(day, amount, String(k), `Installment ${k} of ${p.months}`));
    }
    const rest = p.paidOff ? r2(p.total - sum) : 0;
    if (p.paidOff && rest > 0 && within(p.paidOff)) entries.push(row(p.paidOff, rest, 'rest', 'The rest, paid off early'));
  }
}
