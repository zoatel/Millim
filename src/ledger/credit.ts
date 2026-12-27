import type { Sms, Book } from './build.ts';
import type { Account } from './accounts.ts';

export interface InstallmentPlan { merchant: string; total: number; monthly: number; months: number; billed: number; billedOn: string[]; remaining: number }
export interface CreditBreakdown {
  owed: number;
  asOf: string;
  lastStatement?: { amount: number; minimumDue: number; due: string; paid: boolean };
  installments: InstallmentPlan[];
  installmentsRemaining: number;
  currentCycle: number;      // owed − unpaid statement − unbilled installments
  cycleStart: string;
  available: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
/** "05/12" on a statement sent in 2026-11 → "2026-12-05" */
function dueDate(ddmm: string, sentAt: string): string {
  const [d, m] = ddmm.split('/').map(Number);
  let y = Number(sentAt.slice(0, 4));
  if (m < Number(sentAt.slice(5, 7))) y++;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function creditBreakdown(acc: Account, sms: Sms[], book: Book, now: string): CreditBreakdown {
  const mine = sms.filter(s => acc.numbers.includes(s.parsed.card ?? '')).sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
  const owed = book.balances[acc.id]?.value ?? 0;

  const statements = mine.filter(s => s.parsed.kind === 'card_statement')
    .map(s => ({ at: s.receivedAt, amount: s.parsed.amount!, minimumDue: Number(s.parsed.extra!.minimumDue), due: dueDate(String(s.parsed.extra!.dueDate), s.receivedAt) }));
  const last = statements.at(-1);
  const paidAfter = (at: string) => book.entries.filter(e => e.account === acc.id && e.type === 'transfer' && e.date >= at.slice(0, 16)).reduce((t, e) => t + e.amount, 0);
  const lastStatement = last && { amount: last.amount, minimumDue: last.minimumDue, due: last.due, paid: paidAfter(last.at) >= last.amount - 1 };

  const installments = mine.filter(s => s.parsed.kind === 'installment_plan').map(s => {
    const x = s.parsed.extra!;
    const [d, m, y] = String(x.firstDue ?? '').split('/');
    const first = y ? `${y}-${m}-${d}` : s.receivedAt.slice(0, 10);
    const billedOn = statements.filter(st => st.due >= first).map(st => st.at.slice(0, 10));
    const billed = billedOn.length;
    const total = s.parsed.amount!, monthly = Number(x.monthly), months = Number(x.months);
    return { merchant: s.parsed.merchant!, total, monthly, months, billed, billedOn, remaining: r2(Math.max(0, total - monthly * billed)) };
  });
  const installmentsRemaining = r2(installments.reduce((t, p) => t + p.remaining, 0));

  const day = acc.cycleStartDay ?? 1;
  const [y, m] = [Number(now.slice(0, 4)), Number(now.slice(5, 7))];
  const startMonth = Number(now.slice(8, 10)) >= day ? new Date(Date.UTC(y, m - 1, day)) : new Date(Date.UTC(y, m - 2, day));
  const cycleStart = startMonth.toISOString().slice(0, 10);

  return {
    owed, asOf: book.balances[acc.id]?.at ?? now,
    lastStatement, installments, installmentsRemaining,
    currentCycle: r2(owed - (lastStatement && !lastStatement.paid ? lastStatement.amount : 0) - installmentsRemaining),
    cycleStart,
    available: r2((acc.creditLimit ?? 0) - owed),
  };
}
