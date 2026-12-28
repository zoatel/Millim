/**
 * Close the months covered by bank statements: turn every stored statement line into final ("frozen")
 * entries, work out which SMS those statements already cover, and the state the live window starts from.
 *
 * Pure: no files, no network. Used by the web app (pdf.js),
 * which runs it in the browser and sends the result to the Worker (too heavy for the Worker's CPU budget).
 */
import { buildBook, type Sms, type Anchor, type Entry } from '../ledger/build.ts';
import { mergeLedgers, type Coverage } from '../ledger/merge.ts';
import { finalize } from '../ledger/finalize.ts';
import { accountOf, accountOfKind } from '../ledger/accounts.ts';
import type { Rules } from '../ledger/rules.ts';
import type { DebitTxn } from '../statements/cibDebit.ts';
import type { CreditStatement } from '../statements/cibCredit.ts';
import { debitStatementEntries, creditStatementEntries } from '../statements/toEntries.ts';
import { WINDOW_OVERLAP_DAYS, type LiveState, type CreditPlan } from '../live/compute.ts';
import { computeStats, lastFullMonth, type Stats } from '../live/stats.ts';
import { categorize } from '../categorize/merchants.ts';
import { nextMonth } from '../statements/read.ts';
import { POLICY, type Policy } from '../ledger/policy.ts';
import { dueOn, firstOf } from '../ledger/installments.ts';

/** Every statement line ever imported: current-account lines by month, credit card statements by month. */
export interface StatementStore { debit: Record<string, DebitTxn[]>; credit: Record<string, CreditStatement> }
export interface FreezeInput { sms: Sms[]; statements: StatementStore; rules: Rules; anchors: Anchor[]; policy?: LiveState['policy'] }
export interface FreezeResult { frozen: Entry[]; consumed: string[]; state: LiveState; stats: Stats; coverage: Record<string, string> }

const r2 = (n: number) => Math.round(n * 100) / 100;
const minus = (d: string, days: number) => new Date(Date.parse(d) - days * 864e5).toISOString().slice(0, 10);
const monthEnd = (ym: string) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).toISOString().slice(0, 10);

/**
 * Months the statements don't fully cover: a missing account statement, or a missing card statement (a card's calendar
 * month is on two of them). Before the first card statement counts as covered only if it opened at zero: no card yet.
 */
export function incompleteMonths(store: StatementStore, last: string): string[] {
  const d = Object.keys(store.debit).sort(), c = Object.keys(store.credit).sort(), out: string[] = [];
  const first = [d[0], c[0]].filter(Boolean).sort()[0];
  if (!first) return out;
  for (let m = first; m <= last; m = nextMonth(m)) {
    const noDebit = d.length > 0 && !d.includes(m);
    const noCredit = c.length > 0 && (m < c[0] ? store.credit[c[0]].opening > 0 : !c.includes(m) || !c.includes(nextMonth(m)));
    if (noDebit || noCredit) out.push(m);
  }
  return out;
}

/**
 * Installment plans, from the statements alone: the closing balance includes what isn't billed yet, the amount due
 * doesn't. A jump in the difference is a new plan, matched to the purchase it comes from when only one fits.
 */
export function plansFromStatements(stmts: CreditStatement[]): CreditPlan[] {
  let plans: CreditPlan[] = [];
  for (const s of stmts) {
    const waiting = Math.max(0, r2(s.closing - s.amountDue));
    if (waiting < 0.02) { plans = []; continue; }
    for (const p of plans) if (p.billed < p.months) { p.billed++; p.remaining = p.billed === p.months ? 0 : r2(p.remaining - p.monthly); }
    const extra = r2(waiting - plans.reduce((t, p) => t + p.remaining, 0));
    if (Math.abs(extra) < 0.1) continue;
    const fits = extra < 0 ? [] : s.txns.filter(t => t.kind === 'purchase').flatMap(t => [3, 6, 9, 10, 12, 18, 24, 30, 36, 48, 60].flatMap(months => {
      const monthly = r2(t.amount - extra);   // the first installment is already in the amount due
      return monthly > 0 && Math.abs(t.amount / months - monthly) < 0.02 ? [{ merchant: categorize(t.description, t.amount).name, total: t.amount, monthly, months, billed: 1, remaining: extra }] : [];
    }));
    if (fits.length === 1) plans.push(fits[0]);
    else plans = [...(extra < 0 ? [] : plans), { merchant: 'Installments', total: extra < 0 ? waiting : extra, monthly: 0, months: 0, billed: 0, remaining: extra < 0 ? waiting : extra }];
  }
  return plans.filter(p => p.remaining > 0);
}

/** Add newly read statements to the store. A month that's read again replaces the stored one. */
export function addStatements(store: StatementStore, add: { debit?: DebitTxn[]; months?: Record<string, DebitTxn[]>; credit?: CreditStatement[] }): StatementStore {
  const debit = { ...store.debit, ...add.months }, credit = { ...store.credit };
  const byMonth = new Map<string, DebitTxn[]>();
  for (const t of add.debit ?? []) byMonth.set(t.date.slice(0, 7), [...(byMonth.get(t.date.slice(0, 7)) ?? []), t]);
  for (const [m, list] of byMonth) debit[m] = list;
  for (const s of add.credit ?? []) credit[s.month] = s;
  return { debit, credit };
}

export function freeze({ sms, statements, rules, anchors, policy: settings }: FreezeInput): FreezeResult {
  const policy: Policy = { ...POLICY, ...settings };
  const current = accountOfKind('current')!, credit = accountOfKind('credit')!;
  const debitMonths = Object.keys(statements.debit).sort();
  const txns = debitMonths.flatMap(m => statements.debit[m]);
  const stmts = Object.keys(statements.credit).sort().map(m => statements.credit[m]);
  if (!debitMonths.length && !stmts.length) throw new Error('need at least one statement');

  const coverage: Coverage[] = [
    ...(debitMonths.length ? [{ account: current.id, until: monthEnd(debitMonths.at(-1)!) }] : []),
    ...(stmts.length ? [{ account: credit.id, until: stmts.at(-1)!.txns.map(t => t.posted).sort().at(-1) ?? `${stmts.at(-1)!.month}-01` }] : []),
  ];
  const cov = Object.fromEntries(coverage.map(c => [c.account, c.until]));

  const book = buildBook(sms, anchors, policy);
  const { entries } = mergeLedgers([...debitStatementEntries(txns, current.id, rules), ...creditStatementEntries(stmts, credit.id)], book.entries, coverage);
  const frozen = entries.filter(e => e.source === 'statement');

  // when each credit card statement was announced by SMS: dates installment billings and payments
  const AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  const norm = (s: string) => s.replace(/[اأإ]/g, 'ا');
  const announced = (month: string) =>
    sms.find(s => s.parsed.kind === 'card_statement' && norm(String(s.parsed.extra?.month)) === norm(`${AR[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`))?.receivedAt.slice(0, 10)
    ?? `${month}-${String(Math.min(28, Math.max(15, credit.cycleStartDay ?? 15))).padStart(2, '0')}`; // no message about it: the day after it closed, or the 15th
  const billed = stmts.filter(s => s.amountDue > 0);

  const creditPlans: CreditPlan[] = [];
  const householdPlans: { total: number; monthly: number; months: number; billedOn: string[] }[] = [];
  for (const s of sms.filter(s => s.parsed.kind === 'installment_plan')) {
    const x = s.parsed.extra!;
    const total = s.parsed.amount!, monthly = Number(x.monthly), months = Number(x.months), first = firstOf(x.firstDue as string | undefined, s.receivedAt);
    const [d, m, y] = String(x.firstDue ?? '').split('/'), from = y ? `${y}-${m}-${d}` : dueOn(first);
    const on = billed.filter(st => st.dueDate >= from).map(st => announced(st.month)).slice(0, months);   // a finished plan stays finished
    creditPlans.push({ merchant: s.parsed.merchant!, total, monthly, months, billed: on.length, remaining: on.length === months ? 0 : r2(total - monthly * on.length), first });
    householdPlans.push({ total, monthly, months, billedOn: on });
  }

  const lastSt = stmts.at(-1);
  // plans the bank texted about are exact; what the last statement still holds beyond them comes from the statements
  if (lastSt && r2(lastSt.closing - lastSt.amountDue) - creditPlans.reduce((t, p) => t + p.remaining, 0) > 0.1)
    creditPlans.push(...plansFromStatements(stmts).filter(p => !creditPlans.some(q => Math.abs(q.total - p.total) < 0.01)));
  // The account may be closed further than the card: transfers in it can pay for purchases (and installments) the
  // card's statements don't cover yet. Those take part in the household sums here, and stay in the live window.
  const until = cov[current.id] ?? '';
  const waiting = entries.filter(e => e.source !== 'statement' && e.account === credit.id && e.date.slice(0, 10) <= until).map(e => ({ ...e }));
  const waitingIds = new Set(waiting.map(e => e.id));
  const billings = sms.filter(s => s.parsed.kind === 'card_statement' && s.receivedAt.slice(0, 10) <= until && (!lastSt || (s.receivedAt.slice(0, 10) > announced(lastSt.month)
    && norm(String(s.parsed.extra?.month)) !== norm(`${AR[Number(lastSt.month.slice(5)) - 1]} ${lastSt.month.slice(0, 4)}`)))).map(s => s.receivedAt.slice(0, 10));
  const working = [...frozen, ...waiting];
  const fin = finalize(working, rules, policy, { plans: householdPlans, later: { ids: waitingIds, billings },
    cash: (rules.householdCash ?? []).filter(c => c.date.slice(0, 10) <= until) });
  frozen.splice(0, frozen.length, ...working.filter(e => !waitingIds.has(e.id)));
  const endOfAccount = txns.findLast(t => t.balance !== undefined);
  const incomplete = incompleteMonths(statements, lastFullMonth(cov));
  const state: LiveState = {
    coverage: cov, anchors, rules, carry: fin.household.carry, creditPlans, ...(settings ? { policy: settings } : {}),
    ...(incomplete.length ? { incomplete } : {}),
    closing: {
      ...(endOfAccount?.balance !== undefined ? { [current.id]: { value: endOfAccount.balance, at: cov[current.id] } } : {}),
      ...(lastSt ? { [credit.id]: { value: lastSt.closing, at: cov[credit.id] } } : {}),
    },
    ...(lastSt ? { lastStatement: { month: lastSt.month, amount: lastSt.amountDue, minimumDue: lastSt.minimumDue, due: lastSt.dueDate, at: announced(lastSt.month) } } : {}),
  };

  // which SMS the statements already cover: matched to a statement line, or well inside the covered period
  const matched = new Set(frozen.map(e => e.smsId).filter(Boolean));
  const minCov = Object.values(cov).sort()[0];
  const consumed = sms.filter(s => {
    if (matched.has(s.id)) return true;
    const acc = accountOf(s.parsed);
    const covered = acc ? cov[acc.id] : minCov;
    return !!covered && s.receivedAt.slice(0, 10) <= minus(covered, WINDOW_OVERLAP_DAYS);
  }).map(s => s.id);

  const stats = computeStats(frozen.map(e => ({ month: e.date.slice(0, 7), type: e.type, category: e.category, amount: e.amount, oneOff: !!e.oneOff })), cov, incomplete);
  return { frozen: frozen.map((e, k) => ({ ...e, id: `f${k}` })), consumed, state, stats, coverage: cov };
}
