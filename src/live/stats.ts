/** "Usual month" figures from closed (statement-covered) months. Used when closing months and by the Worker. */
import { inUse } from '../config.ts';
/** Raise it when Millim learns new places or categories: the usual amounts are then worked out again. */
export const STATS_VERSION = 4;
export interface Stats { v?: number; months: number; average: number; typical: number; categories: Record<string, number> } // categories: usual per month, without one-offs
export interface StatRow { month: string; type: string; category: string; amount: number; oneOff: boolean }

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The last month fully covered by every statement (coverage = last covered date per account). */
export function lastFullMonth(coverage: Record<string, string>): string {
  const min = Object.values(coverage).sort()[0];
  const end = new Date(Date.UTC(+min.slice(0, 4), +min.slice(5, 7), 0)).toISOString().slice(0, 10);
  return end === min ? min.slice(0, 7) : new Date(Date.UTC(+min.slice(0, 4), +min.slice(5, 7) - 2, 1)).toISOString().slice(0, 7);
}

/** Average personal spending per complete month, with and without one-offs. Household isn't personal. */
export function computeStats(rows: StatRow[], coverage: Record<string, string>, incomplete: string[] = []): Stats {
  // no usual month until every account in use has a closed month: half the spending isn't a usual month
  if (!Object.keys(coverage).length || inUse().some(a => !coverage[a.id])) return { v: STATS_VERSION, months: 0, average: 0, typical: 0, categories: {} };
  const last = lastFullMonth(coverage);
  const months = new Map<string, { spend: number; oneOff: number }>();
  for (const r of rows) {
    if (r.type !== 'expense' || r.category === 'Household' || r.month > last || incomplete.includes(r.month)) continue; // a month with a statement missing isn't a usual one
    const m = months.get(r.month) ?? { spend: 0, oneOff: 0 };
    m.spend += r.amount; if (r.oneOff) m.oneOff += r.amount;
    months.set(r.month, m);
  }
  const ms = [...months.values()];
  if (!ms.length) return { v: STATS_VERSION, months: 0, average: 0, typical: 0, categories: {} };
  const cats: Record<string, number> = {};
  for (const r of rows) if (r.type === 'expense' && r.category !== 'Household' && r.month <= last && months.has(r.month) && !r.oneOff) cats[r.category] = (cats[r.category] ?? 0) + r.amount;
  for (const k of Object.keys(cats)) cats[k] = r2(cats[k] / ms.length);
  return { v: STATS_VERSION, months: ms.length, average: r2(ms.reduce((t, m) => t + m.spend, 0) / ms.length), typical: r2(ms.reduce((t, m) => t + m.spend - m.oneOff, 0) / ms.length), categories: cats };
}
