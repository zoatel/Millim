import type { Entry } from './build.ts';
import { norm, sameName, textNames } from './rules.ts';
import { fxNoteName, fxOf } from './fees.ts';
import { cur } from '../config.ts';

export interface Subscription {
  name: string;
  amount: number;
  cadence: Cadence;
  dayOfMonth: number;
  charges: number;
  last: string;
  next: string;
  status: 'active' | 'late' | 'stopped';
  hidden: boolean;          // charged without any SMS (found by reconciliation)
  fee: number;              // FX fee the bank adds on top (foreign companies)
  monthlyCost: number;      // price + fee, per month
  was?: number;             // the price before it last changed
  account: string;          // what it was last paid with
  shared: boolean;          // for someone else, who pays it back (Household)
  charged: string[];        // the days of its last charges
}

/** How often: the days between two charges, the months a charge pays for, and how many it takes to be sure. */
const EVERY = {
  weekly: { from: 6, to: 8, months: 12 / 52, least: 5 },
  monthly: { from: 26, to: 35, months: 1, least: 2 },
  'every 2 months': { from: 56, to: 66, months: 2, least: 3 },
  'every 3 months': { from: 86, to: 97, months: 3, least: 3 },
  yearly: { from: 350, to: 380, months: 12, least: 2 },
};
export type Cadence = keyof typeof EVERY;

const DAY = 864e5;
const r2 = (n: number) => Math.round(n * 100) / 100;
/** Days since 1970, without Date.parse: every charge is compared with many others. */
const dayNumber = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / DAY;
const numbers = new Map<string, number>();
const numberOf = (d: string) => { let n = numbers.get(d); if (n === undefined) { if (numbers.size > 20_000) numbers.clear(); numbers.set(d, n = dayNumber(d)); } return n; };
const days = (a: string, b: string) => numberOf(b) - numberOf(a);
const byDate = (a: Entry, b: Entry) => a.date.localeCompare(b.date);
const inStep = (gap: number, cadence: Cadence) => gap >= EVERY[cadence].from && gap <= EVERY[cadence].to;
/** On schedule with one charge missing in between (a payment that failed, or a statement that wasn't added). */
const skipped = (gap: number) => gap >= 54 && gap <= 68;
const off = (a: Entry, b: Entry) => Math.abs(b.amount - a.amount) / a.amount;

/** The same subscription at a new price: from a subscription service, right on schedule, between a third and three times the price. */
const priceChange = (last: Entry, e: Entry, cadence: Cadence) => e.category === 'Subscriptions' && last.category === 'Subscriptions'
  && inStep(days(last.date, e.date), cadence) && e.amount <= last.amount * 3 && e.amount >= last.amount / 3;

/** Billed on the 31st: the 30th in June, the 28th in February. The day it's really on is the latest one seen. */
function billingDay(list: Entry[]): number {
  const day = (e: Entry) => +e.date.slice(8, 10), last = list.at(-1)!, end = new Date(Date.UTC(+last.date.slice(0, 4), +last.date.slice(5, 7), 0)).getUTCDate();
  return day(last) === end ? Math.max(...list.slice(-12).map(day)) : day(last);
}
export function nextCharge(last: string, day: number, cadence: Cadence): string {
  if (cadence === 'weekly') return new Date(Date.parse(last.slice(0, 10)) + 7 * DAY).toISOString().slice(0, 10);
  const y = +last.slice(0, 4), m = +last.slice(5, 7) - 1 + EVERY[cadence].months;
  return new Date(Date.UTC(y, m, Math.min(day, new Date(Date.UTC(y, m + 1, 0)).getUTCDate()))).toISOString().slice(0, 10);
}
const statusOn = (next: string, now: string): Subscription['status'] => { const late = days(next, now); return late <= 5 ? 'active' : late <= 20 ? 'late' : 'stopped'; };

// what you'd buy there anyway: two baskets of nearly the same price a month apart mean nothing, only the very same price does
const EVERYDAY = new Set(['Groceries', 'Food & Drinks', 'Food Delivery', 'Transport', 'Shopping', 'Clothing']);

/** One place's charges, followed from each to the next one on schedule, the nearest price first. What fits nowhere stays in `list`. */
function follow(list: Entry[], cadence: Cadence): Entry[][] {
  const service = list[0].category === 'Subscriptions', usual = cadence === 'monthly' || cadence === 'yearly';
  const drift = !usual ? 0.02 : service ? 0.15 : EVERYDAY.has(list[0].category) ? 0.0001 : 0.04;
  const chains: Entry[][] = [], reach = Math.max(EVERY[cadence].to, 68);
  let open: Entry[][] = [];   // the ones a charge can still follow on from
  for (const e of list) {
    let best: Entry[] | undefined;
    open = open.filter(c => days(c.at(-1)!.date, e.date) <= reach);
    for (const c of open) {
      const last = c.at(-1)!, gap = days(last.date, e.date), step = inStep(gap, cadence);
      if (!step && !(service && cadence === 'monthly' && skipped(gap))) continue;
      if (off(last, e) > drift) {
        // a new price, on the due date, and nothing at the old one
        if (!step || !usual || !(priceChange(last, e, cadence) || (!service && !EVERYDAY.has(e.category) && c.length >= 3 && e.amount <= last.amount * 1.6 && e.amount >= last.amount / 1.6))) continue;
        if (list.some(x => x !== e && off(last, x) <= 0.02 && inStep(days(last.date, x.date), cadence))) continue;
      }
      if (!best || off(last, e) < off(best.at(-1)!, e)) best = c;
    }
    if (best) best.push(e); else { chains.push([e]); open.push(chains.at(-1)!); }
  }
  // two charges say little where you also buy other things: then only the same price twice
  const least = service ? EVERY[cadence].least : Math.max(3, EVERY[cadence].least);
  const found = chains.filter(c => c.length >= least && (c.length > 2 || list.length === 2 || off(c[0], c[1]) <= 0.02) && (service || c.length * 2 >= list.length)
    && c.some((e, i) => i > 0 && inStep(days(c[i - 1].date, e.date), cadence) && off(c[i - 1], e) <= drift));
  for (const c of found) for (const e of c) list.splice(list.indexOf(e), 1);
  return found;
}

/**
 * Recurring = the same place, about the same price, on a schedule: every month, or every week, two or three months, or year.
 *  - A subscription service (category Subscriptions): two charges are enough. Its price may drift with the exchange rate,
 *    or change on a due date, and it may miss a month.
 *  - Anywhere else a price repeats by chance (a canteen, phone top-ups): three charges, and most of what's paid there. At
 *    shops and restaurants also the very same price each time.
 * Charges refunded within a day (card checks, Uber holds) don't count.
 */
export function detectSubscriptions(entries: Entry[], now: string): Subscription[] {
  const refunds: Entry[] = [], places = new Map<string, Entry[]>();
  for (const e of entries) {
    if (e.type !== 'expense' || e.currency !== cur() || e.source === 'fee' || ['Cash', 'Sent via InstaPay', 'Wallet top-ups', 'Family', 'Bank Fees'].includes(e.category)) continue;
    if (e.amount < 0) refunds.push(e); else if (e.amount > 0) places.set(e.merchant, [...(places.get(e.merchant) ?? []), e]);
  }
  for (const r of refunds) {
    const list = places.get(r.merchant), k = list?.findIndex(e => Math.abs(r.amount + e.amount) < 0.01 && Math.abs(days(e.date, r.date)) <= 1) ?? -1;
    if (k >= 0) list!.splice(k, 1);
  }

  const out: Subscription[] = [];
  for (const [name, all] of places) {
    const left = all.sort(byDate), service = left[0]?.category === 'Subscriptions', there: { list: Entry[]; cadence: Cadence }[] = [];
    for (const cadence of (service ? Object.keys(EVERY) : ['monthly', 'yearly']) as Cadence[]) if (left.length > 1) there.push(...follow(left, cadence).map(list => ({ list, cadence })));
    // cancelled, then taken again
    for (const a of there) for (let b; (b = there.find(x => x !== a && x.cadence === a.cadence && x.list[0].date > a.list.at(-1)!.date && off(a.list.at(-1)!, x.list[0]) <= 0.15));) { a.list.push(...b.list); there.splice(there.indexOf(b), 1); }
    for (const { list, cadence } of there) {
      const last = list.at(-1)!, amount = last.amount, day = billingDay(list), next = nextCharge(last.date, day, cadence), status = statusOn(next, now);
      // A stopped repeat (e.g. equal recharges months ago) is only interesting if it was a real subscription.
      if (status === 'stopped' && !service) continue;
      // a price that stayed the same and then moved; not one that moves with the exchange rate every month
      const changed = list.findLastIndex((e, i) => i > 0 && (off(list[i - 1], e) > 0.15 || (off(list[i - 1], e) > 0.02 && (i < 2 ? i + 1 < list.length && off(e, list[i + 1]) < 0.001 : off(list[i - 2], list[i - 1]) < 0.001))));
      const names = new Set(list.flatMap(e => [e.merchant, e.baseName ?? e.merchant]));
      const fee = entries.some(e => names.has(fxNoteName(e.note) ?? '') && Math.abs(e.amount - fxOf(amount)) < 0.005) ? fxOf(amount) : 0;
      out.push({
        name, amount, cadence, dayOfMonth: day, charges: list.length, last: last.date.slice(0, 10), next, status,
        hidden: list.every(e => e.source === 'inferred'),
        fee, ...(changed > 0 ? { was: list[changed - 1].amount } : {}),
        monthlyCost: r2((amount + fee) / EVERY[cadence].months), account: last.account, ...use(list),
      });
    }
  }
  return out.sort((a, b) => b.monthlyCost - a.monthlyCost);
}

export interface Tracked { name: string; charges: number; amount: number; last: string; dayOfMonth: number; next: string; status: Subscription['status']; fee: boolean; account: string; shared: boolean; charged: string[] }
/** Is it yours, and when was it charged? Thirty times is half a year of weeks. */
const use = (list: Entry[]) => ({ shared: list.at(-1)!.category === 'Household', charged: list.slice(-30).map(e => e.date.slice(0, 10)) });

/**
 * A subscription you tied to a transaction: its charges are the ones from the same place at about the same price (±25%, so
 * a price change still counts, but a different product doesn't). The place is known by its current name, its built-in name,
 * or the bank's text (Millim may have learned the chain's name since). `name`: what the place is called now.
 */
export function trackCharges(entries: Entry[], match: string, price: number, cadence: 'monthly' | 'yearly', now: string): Tracked | null {
  const there = entries.filter(e => e.type === 'expense' && e.amount > 0 && e.source !== 'fee' && (sameName(e.merchant, match) || sameName(e.baseName, match) || (e.raw && textNames(e.raw).includes(norm(match)))))
    .sort((a, b) => a.date.localeCompare(b.date));
  const list = there.filter(e => Math.abs(e.amount - price) <= price * 0.25);
  if (!list.length) return null;
  // a bigger price change, on the due date: still this subscription
  for (let next: Entry | undefined; (next = there.find(e => !list.includes(e) && priceChange(list.at(-1)!, e, cadence)));) list.push(next);
  const last = list.at(-1)!;
  const day = billingDay(list), next = nextCharge(last.date, day, cadence);
  const fee = entries.some(e => e.source === 'fee' && e.date.slice(0, 10) === last.date.slice(0, 10)
    && [last.merchant, last.baseName].some(n => n && fxNoteName(e.note) === n));
  return { name: last.merchant, charges: list.length, amount: last.amount, last: last.date.slice(0, 10), dayOfMonth: day, next, status: statusOn(next, now), fee, account: last.account, ...use(list) };
}
