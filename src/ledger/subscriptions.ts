import type { Entry } from './build.ts';
import { sameName } from './rules.ts';
import { fxNoteName, fxOf } from './fees.ts';
import { cur } from '../config.ts';

export interface Subscription {
  name: string;
  amount: number;
  cadence: 'monthly' | 'yearly';
  dayOfMonth: number;
  charges: number;
  last: string;
  next: string;
  status: 'active' | 'late' | 'stopped';
  hidden: boolean;          // charged without any SMS (found by reconciliation)
  fee: number;              // FX fee the bank adds on top (foreign companies)
  monthlyCost: number;      // price + fee, per month
  was?: number;             // the price before it last changed
}

const DAY = 864e5;
const days = (a: string, b: string) => (Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / DAY;

const inStep = (gap: number, cadence: 'monthly' | 'yearly') => (cadence === 'monthly' ? gap >= 26 && gap <= 35 : gap >= 350 && gap <= 380);
/** The same subscription at a new price: from a subscription service, right on schedule, between a third and three times the price. */
const priceChange = (last: Entry, e: Entry, cadence: 'monthly' | 'yearly') => e.category === 'Subscriptions' && last.category === 'Subscriptions'
  && inStep(days(last.date, e.date), cadence) && e.amount <= last.amount * 3 && e.amount >= last.amount / 3;

/** On schedule with one charge missing in between (a payment that failed, or a statement that wasn't added). */
const skipped = (gap: number) => gap >= 54 && gap <= 68;
/** Nearly the same price: a subscription in dollars or euros costs a little more or less every month. */
const drifted = (a: Entry, b: Entry) => Math.abs(b.amount - a.amount) <= a.amount * (a.category === 'Subscriptions' && b.category === 'Subscriptions' ? 0.15 : 0.04);

/**
 * Recurring = same merchant, same amount (±2%), charged ≥2 times about a month (26–35 days)
 * or a year (350–380 days) apart. Charges refunded within a day (card checks, Uber holds) don't count.
 * A new price on the next due date is still the same subscription, and so is one that drifts with the exchange rate.
 * A known subscription service may miss a month.
 * Places that aren't subscription services (a canteen, phone top-ups) repeat a price by chance: they need three
 * charges, and mostly at that price.
 */
export function detectSubscriptions(entries: Entry[], now: string): Subscription[] {
  const exp = entries.filter(e => e.type === 'expense' && e.currency === cur() && e.source !== 'fee'
    && !['Cash', 'Sent via InstaPay', 'Wallet top-ups', 'Family', 'Bank Fees'].includes(e.category));
  const charges = exp.filter(e => e.amount > 0 && !exp.some(r => r.amount < 0 && r.merchant === e.merchant
    && Math.abs(r.amount + e.amount) < 0.01 && Math.abs(days(e.date, r.date)) <= 1));

  const groups = new Map<string, Entry[]>();
  for (const e of charges) {
    const key = `${e.merchant}|${[...groups.keys()].find(k => k.startsWith(e.merchant + '|') && Math.abs(Number(k.split('|')[1]) - e.amount) <= e.amount * 0.02)?.split('|')[1] ?? e.amount}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }

  const out: Subscription[] = [];
  for (const list of groups.values()) list.sort((a, b) => a.date.localeCompare(b.date));
  // A price that moves a little every month leaves its charges in different price groups. The ones that aren't on a
  // schedule by themselves are followed from month to month instead, each time to the nearest price.
  const place = (key: string) => key.slice(0, key.lastIndexOf('|'));
  const onSchedule = (l: Entry[]) => {
    const g = l.slice(1).map((e, i) => days(l[i].date, e.date));
    return g.length > 0 && (g.every(x => inStep(x, 'yearly')) || (g.some(x => inStep(x, 'monthly')) && g.every(x => inStep(x, 'monthly') || (l[0].category === 'Subscriptions' && skipped(x)))));
  };
  const follow = (list: Entry[], from: Entry[]) => {
    for (;;) {
      const last = list.at(-1)!, step = (x: (g: number) => boolean) => from.filter(e => x(days(last.date, e.date)) && drifted(last, e)).sort((a, b) => Math.abs(a.amount - last.amount) - Math.abs(b.amount - last.amount))[0];
      const next = step(g => inStep(g, 'monthly')) ?? (last.category === 'Subscriptions' ? step(skipped) : undefined);
      if (!next) return;
      from.splice(from.indexOf(next), 1); list.push(next);
    }
  };
  for (const merchant of new Set([...groups.keys()].map(place))) {
    const mine = [...groups].filter(([k]) => place(k) === merchant), loose = mine.filter(([, l]) => !onSchedule(l));
    const rest = loose.flatMap(([, l]) => l).sort((a, b) => a.date.localeCompare(b.date));
    if (rest.length < 1 || mine.reduce((t, [, l]) => t + l.length, 0) < 2) continue;
    for (const [k] of loose) groups.delete(k);
    for (const [, l] of mine) if (onSchedule(l) && !inStep(days(l[0].date, l[1].date), 'yearly')) follow(l, rest);
    for (let i = 0; rest.length; i++) { const l = [rest.shift()!]; follow(l, rest); groups.set(`${merchant}|#${i}`, l); }
  }
  const absorbed = new Set<string>();                         // price groups that turned out to be another's new price
  for (const [key, list] of [...groups].sort((a, b) => a[1][0].date.localeCompare(b[1][0].date))) {
    if (list.length < 2 || absorbed.has(key)) continue;
    const gaps = list.slice(1).map((e, i) => days(list[i].date, e.date));
    const service = list[0].category === 'Subscriptions';
    const monthly = gaps.every(g => inStep(g, 'monthly') || (service && skipped(g))) && gaps.some(g => inStep(g, 'monthly'));
    const yearly = gaps.every(g => inStep(g, 'yearly'));
    if (!monthly && !yearly) continue;
    const merchant = place(key);
    if (!service) {
      const there = charges.filter(e => e.merchant === merchant).length;
      if (list.length < 3 || list.length * 2 < there) continue;
    }
    let was: number | undefined;
    for (let next: [string, Entry[]] | undefined; ;) {
      next = [...groups].find(([k, l]) => k !== key && !absorbed.has(k) && k.startsWith(`${merchant}|`) && priceChange(list.at(-1)!, l[0], monthly ? 'monthly' : 'yearly'));
      if (!next) break;
      was = list.at(-1)!.amount; absorbed.add(next[0]); list.push(...next[1]);
    }
    const last = list.at(-1)!;
    const period = monthly ? 30.4 : 365;
    const next = new Date(Date.parse(last.date.slice(0, 10)) + period * DAY).toISOString().slice(0, 10);
    const overdue = days(next, now);
    const amount = last.amount;
    const names = new Set(list.flatMap(e => [e.merchant, e.baseName ?? e.merchant]));
    const fee = entries.filter(e => names.has(fxNoteName(e.note) ?? '') && Math.abs(e.amount - fxOf(amount)) < 0.005).length ? fxOf(amount) : 0;
    const status = overdue <= 5 ? 'active' : overdue <= 20 ? 'late' : 'stopped';
    // A stopped repeat (e.g. two equal recharges months ago) is only interesting if it was a real subscription.
    if (status === 'stopped' && last.category !== 'Subscriptions') continue;
    out.push({
      name: merchant, amount, cadence: monthly ? 'monthly' : 'yearly',
      dayOfMonth: Number(last.date.slice(8, 10)), charges: list.length, last: last.date.slice(0, 10), next,
      status,
      hidden: list.every(e => e.source === 'inferred'),
      fee, ...(was !== undefined ? { was } : {}),
      monthlyCost: Math.round((monthly ? amount + fee : (amount + fee) / 12) * 100) / 100,
    });
  }
  return out.sort((a, b) => b.monthlyCost - a.monthlyCost);
}

export interface Tracked { charges: number; amount: number; last: string; dayOfMonth: number; next: string; status: Subscription['status']; fee: boolean }

/**
 * A subscription you tied to a transaction: its charges are the ones from the same place (by its current name or
 * its built-in name) at about the same price (±25%, so a price change still counts, but a different product doesn't).
 */
export function trackCharges(entries: Entry[], match: string, price: number, cadence: 'monthly' | 'yearly', now: string): Tracked | null {
  const there = entries.filter(e => e.type === 'expense' && e.amount > 0 && e.source !== 'fee' && (sameName(e.merchant, match) || sameName(e.baseName, match)))
    .sort((a, b) => a.date.localeCompare(b.date));
  const list = there.filter(e => Math.abs(e.amount - price) <= price * 0.25);
  if (!list.length) return null;
  // a bigger price change, on the due date: still this subscription
  for (let next: Entry | undefined; (next = there.find(e => !list.includes(e) && priceChange(list.at(-1)!, e, cadence)));) list.push(next);
  const last = list.at(-1)!;
  const [y, m, d] = last.date.slice(0, 10).split('-').map(Number);
  const step = cadence === 'monthly' ? 1 : 12;
  const end = new Date(Date.UTC(y, m - 1 + step + 1, 0)).getUTCDate();
  const next = new Date(Date.UTC(y, m - 1 + step, Math.min(d, end))).toISOString().slice(0, 10);
  const overdue = days(next, now);
  const fee = entries.some(e => e.source === 'fee' && e.date.slice(0, 10) === last.date.slice(0, 10)
    && [last.merchant, last.baseName].some(n => n && fxNoteName(e.note) === n));
  return { charges: list.length, amount: last.amount, last: last.date.slice(0, 10), dayOfMonth: d, next,
    status: overdue <= 5 ? 'active' : overdue <= 20 ? 'late' : 'stopped', fee };
}
