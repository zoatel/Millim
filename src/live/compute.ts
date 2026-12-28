/**
 * The live window: everything after the last bank statement, computed from SMS.
 * Runs inside the Worker on every request, so it must stay small and fast (a few ms).
 *
 * The window starts 14 days before the statement coverage ends, so balances flow continuously
 * and late-posted charges are caught; SMS already covered by a statement are marked `consumed`
 * and only used for balance continuity.
 */
import { buildBook, type Sms, type Anchor, type Entry } from '../ledger/build.ts';
import { finalize } from '../ledger/finalize.ts';
import { POLICY, type Policy } from '../ledger/policy.ts';
import type { Rules } from '../ledger/rules.ts';
import type { HouseholdCarry, HouseholdResult } from '../ledger/household.ts';
import { accountOfKind } from '../ledger/accounts.ts';
import { inUse } from '../config.ts';
import { cardPlans, firstOf, latestStatement, nextBill, type BankPlan, type CardPlans, type NextBill } from '../ledger/installments.ts';

export const WINDOW_OVERLAP_DAYS = 14;

export type CreditPlan = BankPlan;
export interface LastStatement { month: string; amount: number; minimumDue: number; due: string; at: string; settled?: boolean } // settled: you said it was already paid when you set up

export interface LiveState {
  coverage: Record<string, string>;     // account id → last date covered by a statement
  anchors: Anchor[];
  rules: Rules;
  carry: HouseholdCarry;
  creditPlans: CreditPlan[];            // installment plans running on the credit card
  lastStatement?: LastStatement;        // latest credit card statement from the PDFs
  incomplete?: string[];                // closed months with a statement missing: shown, but not part of the usual month
  closing?: Record<string, { value: number; at: string }>; // what each account's last statement ended on: shown until a message or you say more
  startedAt?: string;                   // when messages started, for an install whose history came from statements
  policy?: Partial<Pick<Policy, 'salary' | 'oneOffThreshold'>>; // your settings (Settings screen); defaults in policy.ts
}

export interface WindowSms extends Sms { consumed: boolean }

export interface LiveResult {
  entries: Entry[];                     // live entries only (not in frozen months)
  balances: Record<string, { value: number; at: string; fromStatement?: boolean }>; // fromStatement: the last statement's figure, nothing newer is known
  household: HouseholdResult;
  // statement.unpaid: what's still to pay of it, after any part you've paid. currentCycle: bought since it closed
  credit: { owed: number; available: number; statement?: LastStatement & { paid: boolean; unpaid: number }; installmentsLeft: number; currentCycle: number };
  card: Pick<CardPlans, 'plans' | 'check'> & { latest: string; next: NextBill };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const AR_MONTHS: Record<string, string> = {
  يناير: '01', فبراير: '02', مارس: '03', ابريل: '04', أبريل: '04', مايو: '05', يونيو: '06', يوليو: '07',
  اغسطس: '08', أغسطس: '08', سبتمبر: '09', اكتوبر: '10', أكتوبر: '10', نوفمبر: '11', ديسمبر: '12',
};

/**
 * The days nobody told us about: after the last statement, before the first message. Known only until the statement
 * that covers them is added, so nothing is guessed: they're named, and that month isn't compared with a usual one.
 */
export function missingDays(state: Pick<LiveState, 'coverage' | 'startedAt'>): { from: string; to: string } | null {
  const covered = inUse().map(a => state.coverage[a.id]).filter(Boolean).sort()[0];
  if (!state.startedAt || !covered) return null;
  const from = new Date(Date.parse(covered) + 864e5).toISOString().slice(0, 10), to = state.startedAt.slice(0, 10);
  return from < to ? { from, to } : null;
}

export function windowStart(coverage: Record<string, string>): string {
  // an account with no closed month yet needs all its messages
  if (inUse().some(a => !coverage[a.id])) return '2000-01-01';
  const first = Object.values(coverage).sort()[0] ?? '2000-01-01';
  return new Date(Date.parse(first) - WINDOW_OVERLAP_DAYS * 864e5).toISOString().slice(0, 10);
}

export function computeLive(window: WindowSms[], state: LiveState, today = window.at(-1)?.receivedAt ?? new Date().toISOString()): LiveResult {
  const start = windowStart(state.coverage);
  const policy: Policy = { ...POLICY, ...state.policy };
  const book = buildBook(window, state.anchors.filter(a => a.at >= start), policy);
  const consumed = new Set(window.filter(s => s.consumed).map(s => s.id));
  const covered = (e: Entry) => e.date.slice(0, 10) <= (state.coverage[e.account] ?? '');
  const entries = book.entries.filter(e => (e.smsId ? !consumed.has(e.smsId) : !covered(e)));

  // credit card statements announced by SMS after the last PDF statement
  const credit = accountOfKind('credit')!;
  const newStatements = window
    .filter(s => s.parsed.kind === 'card_statement')
    .map((s): LastStatement => {
      const [name, year] = String(s.parsed.extra!.month).split(' ');
      const [d, m] = String(s.parsed.extra!.dueDate).split('/');
      const month = `${year}-${AR_MONTHS[name] ?? '00'}`;
      const dueYear = Number(m) < Number(month.slice(5)) ? Number(year) + 1 : Number(year);
      return { month, amount: s.parsed.amount!, minimumDue: Number(s.parsed.extra!.minimumDue), due: `${dueYear}-${m}-${d}`, at: s.receivedAt.slice(0, 10) };
    })
    .filter(s => !state.lastStatement || s.month > state.lastStatement.month);

  const fin = finalize(entries, state.rules, policy, { carry: state.carry, billings: newStatements.map(s => s.at), cash: state.rules.householdCash ?? [] });

  // credit card position
  const st = newStatements.at(-1) ?? state.lastStatement;
  const balances: LiveResult['balances'] = { ...book.balances };
  for (const [id, c] of Object.entries(state.closing ?? {})) balances[id] ??= { value: id === credit.id && st?.settled ? r2(c.value - st.amount) : c.value, at: c.at, fromStatement: true };
  const owed = balances[credit.id]?.value ?? 0;
  const paidSince = st ? book.entries.filter(e => e.account === credit.id && e.type === 'transfer' && e.date.slice(0, 10) >= st.at).reduce((t, e) => t + e.amount, 0) : 0;
  const paid = !!st && (!!st.settled || paidSince >= st.amount - 1);
  const statement = st && { ...st, paid, unpaid: paid ? 0 : r2(st.amount - paidSince) };

  // installments: the bank's, the ones it texted about since, and yours
  const last = state.lastStatement, closing = state.closing?.[credit.id]?.value;
  const latest = latestStatement(st?.month, today);
  const { plans, check, installmentsLeft, monthlyAt } = cardPlans({
    bank: state.creditPlans, mine: state.rules.installments, latest,
    messages: window.filter(s => s.parsed.kind === 'installment_plan').map(s => ({ merchant: s.parsed.merchant!, total: s.parsed.amount!, monthly: Number(s.parsed.extra!.monthly),
      months: Number(s.parsed.extra!.months), first: firstOf(s.parsed.extra!.firstDue as string | undefined, s.receivedAt) })),
    base: last && { month: last.month, waiting: closing !== undefined ? Math.max(0, r2(closing - last.amount)) : r2(state.creditPlans.reduce((t, p) => t + p.remaining, 0)) },
  });
  const currentCycle = Math.max(0, r2(owed - (statement?.unpaid ?? 0) - installmentsLeft));

  return {
    entries,
    balances,
    household: fin.household,
    credit: { owed, available: r2((credit.creditLimit ?? 0) - owed), statement, installmentsLeft, currentCycle },
    card: { plans, check, latest, next: nextBill(st?.month, today, currentCycle, monthlyAt) },
  };
}
