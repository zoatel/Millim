/**
 * Your salary: which of the deposits it is. The bank calls some of them a salary; the others look like any transfer, so they
 * are offered as choices, with their amounts, and the person says which one it is. Some are paid in two or three parts.
 */
import type { Entry } from './build.ts';
import { plainDescription, type DebitTxn } from '../statements/cibDebit.ts';
import { r2 } from '../statements/text.ts';
import { nameLetters, type Rules } from './rules.ts';

/** Deposits the bank doesn't call a salary, but you do: who they're from. `least`: smaller ones aren't it (when the line has no name). */
export interface PayFrom { name: string; least?: number }
/** One thing that could be your salary. `parts`: what comes each month, in one amount or several. */
export interface PayChoice { label: string; said: boolean; parts: number[]; months: number; last: string; changes: boolean; from?: PayFrom }
export const payOf = (c: PayChoice) => r2(c.parts.reduce((t, x) => t + x, 0));

const NO_NAME = 'Incoming transfer', RECENT = 6, SMALL = 1000;
const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(a, b) * 0.15;
/** Which of these come every month: each one pairs with one of about its size in one of the two months before. */
function everyMonth(now: number[], before: number[][]): number[] {
  const stays = new Set<number>();
  for (const old of before) {
    const left = [...old];
    now.map((v, i) => ({ v, i })).sort((a, b) => b.v - a.v).forEach(({ v, i }) => { const k = left.map((x, n) => ({ n, d: Math.abs(x - v) })).filter(x => near(left[x.n], v)).sort((a, b) => a.d - b.d)[0]; if (k) { left.splice(k.n, 1); stays.add(i); } });
  }
  return stays.size ? now.filter((_, i) => stays.has(i)) : [Math.max(...now)];
}

/** What your salary could be, the likeliest first. The bank's own word for it comes before everything else. */
export function payChoices(debit: Record<string, DebitTxn[]>): PayChoice[] {
  const months = Object.keys(debit).sort(), recent = months.slice(-RECENT), found = new Map<string, { label: string; said: boolean; from?: string; by: Map<string, DebitTxn[]> }>();
  for (const m of months) for (const t of debit[m]) {
    if (t.amount <= 0 || !['salary', 'other_in', 'unknown', 'instapay_in'].includes(t.kind)) continue;
    const said = t.kind === 'salary', name = said ? 'Salary' : t.counterparty ?? (t.kind === 'other_in' ? NO_NAME : t.kind === 'unknown' ? plainDescription(t.description) : ''), key = said ? '' : nameLetters(name);
    if (!said && !key) continue;
    const g = found.get(key) ?? { label: name, said, ...(said ? {} : { from: key }), by: new Map<string, DebitTxn[]>() };
    g.by.set(m, [...(g.by.get(m) ?? []), t]); found.set(key, g);
  }
  return [...found.values()].flatMap((g): (PayChoice & { steady: number })[] => {
    const on = [...g.by.keys()].filter(m => g.said || recent.includes(m)), at = on.at(-1); if (!at) return [];
    const sizes = (m: string) => g.by.get(m)!.map(t => r2(t.amount)), parts = everyMonth(sizes(at), on.slice(-3, -1).map(sizes)).sort((a, b) => b - a), pay = parts.reduce((t, x) => t + x, 0);
    const same = (m: string) => near(sizes(m).reduce((t, x) => t + x, 0), pay) || sizes(m).some(x => near(x, parts[0])), steady = on.filter(same).length;
    // anyone can send you money: it has to come again, about the same
    if (!g.said && (pay < SMALL || steady < Math.min(months.length, 2) || at < (recent.at(-3) ?? recent[0]))) return [];
    const last = g.by.get(at)!.filter(t => parts.includes(r2(t.amount))).map(t => t.date).sort().at(-1)!, none = g.label === NO_NAME;
    return [{ label: g.label, said: g.said, parts, months: on.length, last, changes: !on.slice(-3).every(same), steady, ...(g.from ? { from: { name: g.from, ...(none ? { least: r2(Math.min(...parts) * 0.6) } : {}) } } : {}) }];
  }).sort((a, b) => Number(b.said) - Number(a.said) || Math.min(b.steady, 3) - Math.min(a.steady, 3) || payOf(b) - payOf(a)).slice(0, 4).map(({ steady: _, ...c }) => c);
}

/** Deposits from the one who pays you count as your salary, whatever the bank calls them. On every read, closed months too. */
export function applySalary(entries: Entry[], { salaryFrom: from }: Rules): void {
  if (!from?.name) return;
  for (const e of entries) {
    if (e.type !== 'income' || !['Other income', 'Received via InstaPay'].includes(e.category) || e.source === 'inferred' || e.source === 'derived' || e.amount < (from.least ?? 0)) continue;
    const name = nameLetters(e.counterparty ?? e.merchant);
    // (the bank cuts a long name at a different letter each time)
    if (name !== from.name && !(Math.min(name.length, from.name.length) >= 10 && (name.startsWith(from.name) || from.name.startsWith(name)))) continue;
    e.baseCategory = e.category; e.category = 'Salary'; e.needsReview = false;
  }
}
