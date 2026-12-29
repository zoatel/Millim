/**
 * Close the months covered by bank statements: turn every stored statement line into final ("frozen")
 * entries, work out which SMS those statements already cover, and the state the live window starts from.
 *
 * Pure: no files, no network. Used by the web app (pdf.js),
 * which runs it in the browser and sends the result to the Worker (too heavy for the Worker's CPU budget).
 */
import { buildBook, moveOf, withoutRepeats, valueOf, type Sms, type Anchor, type Entry } from '../ledger/build.ts';
import { mergeLedgers, type Coverage } from '../ledger/merge.ts';
import { finalize } from '../ledger/finalize.ts';
import { accountOf, accountOfKind, type Account } from '../ledger/accounts.ts';
import type { Rules } from '../ledger/rules.ts';
import type { DebitTxn } from '../statements/cibDebit.ts';
import type { CreditStatement } from '../statements/cibCredit.ts';
import { debitStatementEntries, creditStatementEntries } from '../statements/toEntries.ts';
import { startOf, windowStart, WINDOW_OVERLAP_DAYS, type LiveState, type CreditPlan } from '../live/compute.ts';
import { computeStats, lastFullMonth, type Stats } from '../live/stats.ts';
import { categorize } from '../categorize/merchants.ts';
import { nextMonth } from '../statements/read.ts';
import { POLICY, type Policy } from '../ledger/policy.ts';
import { addMonths, closesOn, dueOn, firstOf } from '../ledger/installments.ts';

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

/** Days before the last statement that none covers: a month that wasn't added, and everything before the first one. */
export function missingDays(store: StatementStore, kind: keyof StatementStore): { from: string; to: string }[] {
  const months = Object.keys(store[kind]).sort(), ends = kind === 'debit' ? monthEnd : closesOn, before = (m: string) => ends(addMonths(m, -1)), out: { from: string; to: string }[] = [];
  if (months.length) out.push({ from: '', to: before(months[0]) });
  for (let m = months[0]; m && m < months.at(-1)!; m = nextMonth(m)) if (!store[kind][m]) out.push({ from: minus(before(m), -1), to: ends(m) });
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
    ...(debitMonths.length ? [{ account: current.id, until: monthEnd(debitMonths.at(-1)!), missing: missingDays(statements, 'debit') }] : []),
    ...(stmts.length ? [{ account: credit.id, until: stmts.at(-1)!.txns.map(t => t.posted).sort().at(-1) ?? `${stmts.at(-1)!.month}-01`, missing: missingDays(statements, 'credit') }] : []),
  ];
  const cov = Object.fromEntries(coverage.map(c => [c.account, c.until]));

  const once = new Set(withoutRepeats(sms)), fromStatements = [...debitStatementEntries(txns, current.id, rules), ...creditStatementEntries(stmts, credit.id)];
  let book = buildBook(sms, anchors, policy), { entries, between } = mergeLedgers(fromStatements, book.entries, coverage);

  // What the messages should say at the end of a day, when a statement says `value`: less what was paid by then but isn't on
  // it yet. Only if the messages agree with it, before and after: a payment that was held and never taken would make it wrong.
  const lines = entries.filter(e => e.source === 'statement'), line = new Map(lines.map(e => [e.smsId, e])), when = (s: Sms) => s.parsed.occurredAt ?? s.receivedAt;
  const cents = (n: number) => Math.round(Math.abs(n) * 100), silent = new Set(lines.filter(e => !e.smsId).map(e => cents(e.amount)));   // (what the statement itself explains)
  const lineOf = (s: Sms, acc: Account) => line.get(s.id) ?? (s.parsed.effect !== 'internal' ? undefined   // (the account's own message about a card payment makes no entry to match)
    : lines.find(e => e.account === acc.id && e.type === 'transfer' && !e.smsId && cents(e.amount) === cents(s.parsed.amount!) && Math.abs(Date.parse(e.date.slice(0, 10)) - Date.parse(when(s).slice(0, 10))) <= 4 * 864e5));
  const evening = (list: Sms[], known: Anchor[], acc: Account, at: string, value: number, pending: (s: Sms) => boolean): Anchor | undefined => {
    const day = (s: Sms) => when(s).slice(0, 10), mine = list.filter(s => once.has(s) && day(s) <= at && day(s) > minus(at, WINDOW_OVERLAP_DAYS) && accountOf(s.parsed)?.id === acc.id);
    const anchor = startOf(acc.id, { at, start: r2(mine.filter(pending).reduce((t, s) => t + moveOf(s.parsed, acc), value)) });
    const asks = (until: string, extra: Anchor[]) => buildBook(list.filter(s => when(s) <= until), [...known.filter(a => a.at <= until), ...extra], policy).entries.filter(e => e.source === 'inferred' && e.needsReview && !silent.has(cents(e.amount))).length;
    return mine.some(s => valueOf(s.parsed, acc) !== undefined) && [anchor.at, '9999'].every(until => asks(until, [anchor]) <= asks(until, [])) ? anchor : undefined;
  };
  // Days without a statement start where the one before ended and end where the next one began: nothing on those is found again.
  const edges = !between.length ? [] : coverage.flatMap(c => c.missing!.flatMap(({ from, to }) => {
    const acc = c.account === current.id ? current : credit, day = from && minus(from, 1), after = txns.filter(t => t.date > to), k = after.findIndex(t => t.balance !== undefined);
    const ended = acc === current ? txns.findLast(t => t.date <= day && t.balance !== undefined)?.balance : stmts.findLast(s => closesOn(s.month) <= day)?.closing;
    const began = acc === current ? (k < 0 ? undefined : r2(after.slice(0, k + 1).reduce((t, x) => t - x.amount, after[k].balance!))) : stmts.find(s => closesOn(s.month) > to)?.opening;
    const on = (s: Sms) => fromStatements[+(lineOf(s, acc)?.id.slice(3) ?? -1)]?.date.slice(0, 10);   // the day it was posted (the line itself now has the message's)
    return [ended !== undefined && day ? evening(sms, anchors, acc, day, ended, s => !(on(s)! <= day)) : undefined, began !== undefined ? evening(sms, anchors, acc, to, began, s => on(s)! > to) : undefined].filter(a => a !== undefined);
  }));
  if (edges.length) { book = buildBook(sms, [...anchors, ...edges], policy); ({ entries, between } = mergeLedgers(fromStatements, book.entries, coverage)); }
  const only = new Set(between), frozen = entries.filter(e => e.source === 'statement' || only.has(e));   // the statements' lines, and what only messages say about the days without one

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
  const waiting = entries.filter(e => e.source !== 'statement' && !only.has(e) && e.account === credit.id && e.date.slice(0, 10) <= until).map(e => ({ ...e }));
  const waitingIds = new Set(waiting.map(e => e.id));
  const billings = sms.filter(s => s.parsed.kind === 'card_statement' && s.receivedAt.slice(0, 10) <= until && (!lastSt || (s.receivedAt.slice(0, 10) > announced(lastSt.month)
    && norm(String(s.parsed.extra?.month)) !== norm(`${AR[Number(lastSt.month.slice(5)) - 1]} ${lastSt.month.slice(0, 4)}`)))).map(s => s.receivedAt.slice(0, 10));
  const working = [...frozen, ...waiting];
  const fin = finalize(working, rules, policy, { plans: householdPlans, later: { ids: waitingIds, billings },
    cash: (rules.householdCash ?? []).filter(c => c.date.slice(0, 10) <= until) });
  frozen.splice(0, frozen.length, ...working.filter(e => !waitingIds.has(e.id)));
  const endOfAccount = txns.findLast(t => t.balance !== undefined);
  const first = [...debitMonths, ...stmts.map(s => s.month)].sort()[0];
  const incomplete = [...new Set(between.map(e => e.date.slice(0, 7)).filter(m => m < first)), ...incompleteMonths(statements, lastFullMonth(cov))];   // (messages alone aren't a usual month)
  // The live window starts from the end of the last covered day, so interest or a fee of the last days isn't found a second time.
  const seen = new Set(frozen.map(e => e.smsId).filter(Boolean)), start = windowStart(cov), window = sms.filter(s => s.receivedAt.slice(0, 10) >= start), known = anchors.filter(a => a.at >= start);
  const closed = (acc: Account, value: number): NonNullable<LiveState['closing']>[string] => {
    const at = cov[acc.id], anchor = evening(window, known, acc, at, value, s => !seen.has(s.id) && !lineOf(s, acc));
    return { value, at, ...(anchor ? { start: anchor.value } : {}) };
  };
  // the fee on a foreign charge posts a day or two after it: for the last ones, on the next statement
  const feesLater = book.entries.filter(f => f.source === 'fee' && f.account === credit.id && seen.has(f.smsId) && f.date.slice(0, 10) > minus(cov[credit.id] ?? '9999-12-31', 5)
    && !frozen.some(e => e.account === credit.id && Math.abs(e.amount - f.amount) < 0.005 && e.date.slice(0, 10) >= f.date.slice(0, 10))).map(f => f.smsId!);
  const state: LiveState = {
    coverage: cov, anchors, rules, carry: fin.household.carry, creditPlans, ...(settings ? { policy: settings } : {}),
    ...(incomplete.length ? { incomplete } : {}), ...(feesLater.length ? { feesLater } : {}),
    closing: {
      ...(endOfAccount?.balance !== undefined ? { [current.id]: closed(current, endOfAccount.balance) } : {}),
      ...(lastSt ? { [credit.id]: closed(credit, lastSt.closing) } : {}),
    },
    ...(lastSt ? { lastStatement: { month: lastSt.month, amount: lastSt.amountDue, minimumDue: lastSt.minimumDue, due: lastSt.dueDate, at: announced(lastSt.month) } } : {}),
  };

  // which SMS the statements already cover: matched to a statement line, or well inside the covered period
  const matched = new Set(frozen.map(e => e.smsId).filter(Boolean));
  const minCov = Object.values(cov).sort()[0];
  const consumed = sms.filter(s => {
    if (matched.has(s.id) || !once.has(s)) return true;
    const acc = accountOf(s.parsed);
    const covered = acc ? cov[acc.id] : minCov;
    return !!covered && s.receivedAt.slice(0, 10) <= minus(covered, WINDOW_OVERLAP_DAYS);
  }).map(s => s.id);

  const stats = computeStats(frozen.map(e => ({ month: e.date.slice(0, 7), type: e.type, category: e.category, amount: e.amount, oneOff: !!e.oneOff })), cov, incomplete);
  return { frozen: frozen.map((e, k) => ({ ...e, id: `f${k}` })), consumed, state, stats, coverage: cov };
}
