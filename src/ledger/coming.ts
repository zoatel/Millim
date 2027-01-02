/**
 * What's coming up: the card's bill, what's charged every month, and what you added yourself, up to your next salary. From
 * that, what's free until then, and what this month will probably come to.
 *
 * "Free" is the careful number: everything known is taken off it, also the bill after the salary for what's on the card
 * already. What others owe you isn't in it, and everyday shopping isn't either. The salary's day is the one you set; without one
 * it's worked out from the days it came before, and then it's always "about". "Free" moves only when money is spent or comes in,
 * or when something is added: never because a statement closed, a bill was paid, or a charge that was expected came.
 */
import type { Entry } from './build.ts';
import { nextCharge, type Cadence } from './subscriptions.ts';
import { dueOn, statementOf } from './installments.ts';
import { cur, idOf } from '../config.ts';

const DAY = 864e5, r2 = (n: number) => Math.round(n * 100) / 100;
const num = (day: string) => Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) / DAY, dayAt = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
export const daysTo = (from: string, to: string) => num(to) - num(from);
const plusDays = (day: string, n: number) => dayAt(num(day) + n);
const lastDay = (month: string) => new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).toISOString().slice(0, 10);
/** That day in a month some months later. The 31st of a short month is its last day. */
const plusMonths = (day: string, n: number) => { const end = lastDay(new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7)); return +day.slice(8, 10) > +end.slice(8) ? end : end.slice(0, 8) + day.slice(8, 10); };

// ---------- when the salary comes ----------
export interface Pay { date: string; amount: number }
export const paysIn = (entries: Entry[]): Pay[] => entries.filter(e => e.type === 'income' && e.category === 'Salary' && e.amount > 0).map(e => ({ date: e.date.slice(0, 10), amount: e.amount }));
/** `late`: that day has passed, so it can come any day now. `on`: the day of the month you set, so this one isn't a guess. */
export interface Payday { day: string; amount: number; late: boolean; on?: number }
/** What you said about your salary. `salaryDays`: the day each part comes, 31 for the last day of the month and 0 when it isn't set. */
export interface PaySet { salary?: number; salaryParts?: number[]; salaryDays?: number[] }

const HALF_YEAR = 200, SAME_PAY = 12, GIVEN_UP = 15, AHEAD_OF = 10;
function nextPay(pays: Pay[], today: string, on = 0, amount = 0): Payday | null {
  const list: Pay[] = [];
  for (const p of pays) { const last = list.at(-1); if (last && daysTo(last.date, p.date) <= SAME_PAY) last.amount = r2(last.amount + p.amount); else list.push({ ...p }); }
  const last = list.at(-1);
  if (on) {
    // The first of its days the last salary wasn't for: one that came up to ten days early was that day's (before a holiday).
    // It's waited for as long as any other, and then the next one counts: with a day of your own there's always a next one.
    const m = { cadence: 'monthly' as const, day: on }, due = last && dueFrom(plusDays(last.date, AHEAD_OF + 1), m), day = due && daysTo(due, today) <= GIVEN_UP ? due : dueFrom(today, m);
    return last || amount > 0 ? { day, amount: last?.amount ?? amount, late: day < today, on } : null;
  }
  if (!last) return null;
  // Each of the last six, moved by whole months to where the next one should be: the middle one is the likeliest day. So a
  // salary that comes between the 24th and the 3rd is never expected in the middle of the month.
  const about = num(last.date) + 30.44;
  const days = list.slice(-6).map(p => { const n = Math.round((about - num(p.date)) / 30.44); return [n - 1, n, n + 1].map(k => num(plusMonths(p.date, k))).sort((a, b) => Math.abs(a - about) - Math.abs(b - about))[0]; }).sort((a, b) => a - b);
  const day = dayAt(days[days.length >> 1]), over = daysTo(day, today);
  return over > GIVEN_UP ? null : { day, amount: last.amount, late: over > 0 };
}
const recentPays = (pays: Pay[], today: string) => pays.filter(p => daysTo(p.date, today) >= 0 && daysTo(p.date, today) <= HALF_YEAR).sort((a, b) => a.date.localeCompare(b.date));
/**
 * The next salary: on the day you set, or worked out from the days it came on. Paid in parts, each part has a day of its own;
 * parts within a few days of each other are one, unless you set their days.
 */
export function paydays(pays: Pay[], today: string, { salary, salaryParts: parts = [], salaryDays: days = [] }: PaySet = {}): Payday[] {
  const recent = recentPays(pays, today), partOf = (p: Pay) => parts.map((x, i) => ({ i, d: Math.abs(x - p.amount) })).sort((a, b) => a.d - b.d)[0].i;
  const each = parts.length > 1 ? parts.map((_, i) => recent.filter(p => partOf(p) === i)) : [recent], out: Payday[] = [];
  for (const x of each.map((l, i) => nextPay(l, today, days[i], parts.length > 1 ? parts[i] : salary)).filter(x => !!x).sort((a, b) => a.day.localeCompare(b.day))) {
    const last = out.at(-1);
    if (last && (last.on || x.on ? last.day === x.day : daysTo(last.day, x.day) <= 5)) { last.amount = r2(last.amount + x.amount); if (!x.on) delete last.on; } else out.push(x);
  }
  return out;
}
/** The last times it came, the newest first: what the next day is worked out from. */
export const payCame = (pays: Pay[], today: string): Pay[] => recentPays(pays, today).slice(-6).reverse();

// ---------- what you added yourself ----------
/** One payment that's coming. `paid`: the day you said it was. `not`: days of payments that only look like it. `repeats`: one time of something that comes again. */
export interface Planned { id: string; name: string; amount: number; date: string; added: string; paid?: string; not?: string[]; repeats?: 'monthly' | 'yearly' }
export interface Settled extends Planned { done?: { day: string; by?: string } }

/** A payment something you added can be: not cash, a fee, or money that came in. */
const canPay = (e: Entry) => e.amount > 0 && (e.currency ?? cur()) === cur() && e.source !== 'fee' && e.direction !== 'in' && e.groupBase?.type !== 'income' && !['Cash', 'Bank Fees'].includes(e.groupBase?.category ?? e.category) && (e.type === 'expense' || !!e.group || e.direction === 'out');
export const paidAs = (e: Entry, amount: number) => canPay(e) && Math.abs(e.amount - amount) < 1;
/**
 * From five days before its day to a week after. Round amounts are common: over six weeks, a payment that has nothing to do with
 * it would often tick it off. This close to its day that's rare, and the notification says so when it happens.
 */
const EARLY = 5, AFTER = 7, around = (due: string, paid: string) => { const n = daysTo(due, paid); return n >= -EARLY && n <= AFTER; };
/** Which of them are paid: by you saying so, or by a payment of the same amount around that day. One payment pays one thing. */
export function settle(planned: Planned[], entries: Entry[]): Settled[] {
  const used = new Set<Entry>(), first = planned.map(p => p.date).sort()[0], near = first ? entries.filter(e => e.date >= plusDays(first, -EARLY)) : [];
  return [...planned].sort((a, b) => a.date.localeCompare(b.date)).map(p => {
    if (p.paid) return { ...p, done: { day: p.paid } };
    const day = (e: Entry) => e.date.slice(0, 10), off = (e: Entry) => Math.abs(daysTo(p.date, day(e)));
    const e = near.filter(e => !used.has(e) && paidAs(e, p.amount) && day(e) >= p.added && around(p.date, day(e)) && !p.not?.includes(day(e))).sort((a, b) => off(a) - off(b))[0];
    if (!e) return p;
    used.add(e);
    return { ...p, done: { day: day(e), by: e.merchant } };
  });
}

/** A monthly or yearly payment's first day on or after this one. */
export function dueFrom(day: string, m: { cadence: 'monthly' | 'yearly'; day: number; month?: number }): string {
  const on = (k: number) => { const end = lastDay(m.cadence === 'yearly' ? `${+day.slice(0, 4) + k}-${String(m.month ?? +day.slice(5, 7)).padStart(2, '0')}` : plusMonths(`${day.slice(0, 7)}-01`, k).slice(0, 7)); return m.day > +end.slice(8) ? end : `${end.slice(0, 8)}${String(m.day).padStart(2, '0')}`; };
  return on(0) < day ? on(1) : on(0);
}
/**
 * Something that repeats and that Millim can't tie to a place: rent, a gym paid by transfer. `from`: the first day it's due.
 * `paid`: the times you said were paid, and when. `not`: days of payments that only look like it.
 */
export interface Untied { id: string; name: string; amount: number; cadence: 'monthly' | 'yearly'; day: number; month?: number; from?: string; added?: string; paid?: { due: string; on: string }[]; not?: string[] }
/** Its days, from six weeks ago to the next two nobody said were paid: each is then settled like something that comes once. */
export function duesOf(m: Untied, today: string): Planned[] {
  const out: Planned[] = [], back = plusDays(today, -42);
  for (let day = dueFrom(m.from && m.from > back ? m.from : back, m), open = 0; open < 2 && out.length < 40; day = dueFrom(plusDays(day, 1), m)) {
    const paid = m.paid?.find(p => Math.abs(daysTo(p.due, day)) <= 10)?.on;   // its day may have been changed since
    out.push({ id: m.id, name: m.name, amount: m.amount, date: day, added: m.added ?? '', repeats: m.cadence, ...(paid ? { paid } : {}), ...(m.not ? { not: m.not } : {}) });
    if (day >= today && !paid) open++;
  }
  return out;
}
/**
 * Its next day to pay. For two weeks after its day it's late; after that it was paid in a way nobody saw (cash), and only the next
 * one counts. One from before its first day was kept is never late.
 */
export const openDue = (m: Untied, settled: Settled[], today: string): string =>
  settled.find(p => p.id === m.id && !p.done && daysTo(p.date, today) <= (m.from ? 14 : 0))?.date ?? dueFrom(plusDays(today, EARLY + 1), m);
/** The days of payments of its amount that came around its day. */
export const paidOnTime = (m: Untied, days: string[]): string[] => days.filter(d => around(dueFrom(plusDays(d, -AFTER), m), d));

// ---------- the list, and what's free ----------
/** `bill`: a statement that's out. `next`: the bill after it, as it stands. `about`: not a day anyone knows. */
export interface Item {
  kind: 'bill' | 'next' | 'subscription' | 'planned' | 'salary'; id?: string; name: string; amount: number; date: string; about?: true;
  account?: string; cadence?: Cadence; last?: string;                                       // a subscription: what it's paid with, and its last charge
  repeats?: 'monthly' | 'yearly'; day?: number; added?: string;                             // what you added yourself
}
/** `repeats`: one you added that isn't tied to a place. */
export interface Repeating { id?: string; name: string; amount: number; fee: number; cadence: Cadence; dayOfMonth: number; next: string; account?: string; last?: string; repeats?: 'monthly' | 'yearly' }
export interface Known {
  today: string;
  balance?: number;                                                                         // unset: the bank hasn't said
  card?: { known: boolean; bill?: { amount: number; due: string }; next: { amount: number; due: string } };
  pays: Payday[];                                                                           // the next salary, or its parts; none when nobody knows
  repeating: Repeating[];
  planned: Settled[];                                                                       // once, and the times of what repeats (only to show what's paid)
}
/** `until`: your next salary (`set`: on the day you set), or the end of the month when nobody knows when that is. */
export interface Ahead {
  until: { day: string; salary: boolean; late?: true; set?: true };
  free: { left: number; balance: number; bill: number; next: number; before: number } | null;
  unknown?: 'account' | 'card';                                                             // why there's no number
  before: Item[]; after: Item[]; paid: Settled[];
  line?: Line;
}
/** Your account's balance in the days ahead: after each day something moves it, and what (the biggest first). */
export interface Line { from: string; to: string; start: number; steps: { day: string; names: string[]; amount: number; balance: number }[] }

/** Its charges until a day. Past `line`, only its first: once in the list is enough. */
export function timesOf(s: Repeating, end: string, line = end): Item[] {
  const out: Item[] = [], more = s.repeats ? { kind: 'planned' as const, repeats: s.repeats, day: s.dayOfMonth } : { kind: 'subscription' as const, cadence: s.cadence, ...(s.last ? { last: s.last } : {}) };
  for (let day = s.next; day <= end && out.length < 12 && !(out.length && day > line); day = nextCharge(day, s.dayOfMonth, s.cadence)) out.push({ ...more, ...(s.id ? { id: s.id } : {}), name: s.name, amount: r2(s.amount + s.fee), date: day, ...(s.account ? { account: s.account } : {}) });
  return out;
}

/** A salary that's late can come any day, and nobody knows which: what's due in the next week is still to be paid without it. */
const WEEK = 7, comes = (p: Payday, today: string) => (p.late ? plusDays(today, WEEK) : p.day);

/**
 * The account day by day, with only what's known: everyday shopping isn't in it. What's paid by card doesn't leave the account
 * that day: it's on a statement, and leaves with its bill. What's late is still to go, so it goes tomorrow; a late salary comes
 * in a week.
 */
function lineAhead({ today, balance, card, pays, repeating, planned }: Known, to: string): Line | undefined {
  if (balance === undefined || card?.known === false) return undefined;
  const tomorrow = plusDays(today, 1), moves = new Map<string, Map<string, number>>();   // each day's, by name
  const move = (date: string, name: string, amount: number) => { const day = date > tomorrow ? date : tomorrow; if (day > to || Math.abs(amount) < 0.01) return; const m = moves.get(day) ?? new Map<string, number>(); m.set(name, (m.get(name) ?? 0) + amount); moves.set(day, m); };
  if (card?.bill) move(card.bill.due, 'Card bill', -card.bill.amount);
  if (card) move(card.next.due, 'Card bill', -card.next.amount);
  for (const s of repeating) for (const i of timesOf(s, to)) if (card && s.account === idOf('credit')) move(dueOn(statementOf(i.date > today ? i.date : today)), 'Card bill', -i.amount); else move(i.date, i.name, -i.amount);
  for (const p of planned) if (!p.done && !p.repeats) move(p.date, p.name, -p.amount);
  for (const p of pays) for (let k = 0, due = p.day, day = comes(p, today); day <= to && k < 12; day = due = p.on ? dueFrom(plusDays(due, 1), { cadence: 'monthly', day: p.on }) : plusMonths(p.day, k)) { move(day, 'Salary', p.amount); k++; }
  let now = balance;
  return { from: today, to, start: balance, steps: [...moves].sort((a, b) => a[0].localeCompare(b[0])).map(([day, m]) => { const amount = r2([...m.values()].reduce((t, x) => t + x, 0)); return { day, names: [...m].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).map(x => x[0]), amount, balance: now = r2(now + amount) }; }) };
}

/** Nobody knows when the salary comes: until the end of the month, or of the next one when that's less than a week away. */
const monthAhead = (today: string) => { const end = lastDay(today.slice(0, 7)); return daysTo(today, end) >= WEEK ? end : lastDay(plusDays(end, 1).slice(0, 7)); };

export function ahead(known: Known): Ahead {
  const { today, balance, card, pays, repeating, planned } = known, pay = pays[0];
  const until: Ahead['until'] = pay ? { day: pay.day, salary: true, ...(pay.late ? { late: true as const } : {}), ...(pay.on ? { set: true as const } : {}) } : { day: monthAhead(today), salary: false };
  const line = pay ? comes(pay, today) : until.day, bill = card?.bill, next = card?.next, byDate = (a: Item, b: Item) => a.date.localeCompare(b.date) || b.amount - a.amount;
  // two weeks past the salary, and the next bill. What you added yourself shows however far it is
  const end = [plusDays(line, 14), next?.due ?? ''].sort()[1];
  const items: Item[] = [
    ...(bill && bill.amount >= 0.01 ? [{ kind: 'bill' as const, name: 'Card bill', amount: bill.amount, date: bill.due }] : []),
    ...(next && next.amount >= 0.01 ? [{ kind: 'next' as const, name: 'Card bill, so far', amount: next.amount, date: next.due }] : []),
    ...repeating.flatMap(s => { const times = timesOf(s, end, line); return times.length || !s.repeats ? times : timesOf(s, s.next); }),
    ...planned.filter(p => !p.done && !p.repeats).map(p => ({ kind: 'planned' as const, id: p.id, name: p.name, amount: p.amount, date: p.date, added: p.added })),
  ].sort(byDate);
  const before = items.filter(i => i.date <= line), after = items.filter(i => i.date > line), sum = (l: Item[]) => r2(l.reduce((t, i) => t + i.amount, 0));
  const bills = { bill: bill?.amount ?? 0, next: next?.amount ?? 0, before: sum(before.filter(i => i.kind !== 'bill' && i.kind !== 'next')) };
  const [salary, ...parts] = pays.map(p => ({ kind: 'salary' as const, name: 'Salary', amount: p.amount, date: p.day, ...(p.on ? {} : { about: true as const }) }));
  return {
    until, before,
    after: salary ? [salary, ...[...after, ...parts.filter(p => p.date <= end)].sort(byDate)] : after,
    ...(balance === undefined ? { unknown: 'account' as const } : card?.known === false ? { unknown: 'card' as const } : {}),
    free: balance === undefined || card?.known === false ? null : { left: r2(balance - bills.bill - bills.next - bills.before), balance, ...bills },
    line: lineAhead(known, end),
    paid: planned.filter(p => p.done && daysTo(p.done.day, today) <= 31 && daysTo(p.date, today) <= 62).sort((a, b) => b.done!.day.localeCompare(a.done!.day)),
  };
}

// ---------- what this month will come to ----------
/** What was spent on each day of a closed month, without one-offs: what the usual month is made of. */
export interface MonthDays { month: string; days: number[] }
export function dailySpending(entries: Entry[], from: string, to: string, without: string[] = []): MonthDays[] {
  const months = new Map<string, number[]>();
  for (const e of entries) {
    const m = e.date.slice(0, 7);
    if (e.type !== 'expense' || e.category === 'Household' || e.oneOff || m < from || m > to || without.includes(m)) continue;
    const days = months.get(m) ?? new Array<number>(+lastDay(m).slice(8)).fill(0), i = +e.date.slice(8, 10) - 1;
    days[i] = r2(days[i] + e.amount); months.set(m, days);
  }
  return [...months].map(([month, days]) => ({ month, days })).sort((a, b) => a.month.localeCompare(b.month));
}

/** `known`: what's still to come this month that Millim knows of. `low` and `high`: if the rest goes like the lightest and the heaviest of those months. */
export interface MonthEnd { spent: number; known: number; perDay: number; daysLeft: number; about: number; low?: number; high?: number; months: number }
/**
 * Spent so far, what's known to be coming, and usual days for the rest. Tried on every day of a year of real months: closer
 * than going on at the same pace, or than the usual month whatever was spent; but thousands off until the last ten days. So
 * it's shown as "about", with what the same days brought in the months before.
 *  - `usual`: what repeating payments were in a usual month. They come on their own day, not a bit every day.
 *  - `extra`: what this month has and a usual one hasn't.
 */
export function monthEnd({ today, spent, typical, months, usual, left, extra }: { today: string; spent: number; typical: number; months: MonthDays[]; usual: number; left: number; extra: number }): MonthEnd | null {
  if (!months.length || !(typical > 0)) return null;
  const day = +today.slice(8, 10), days = +lastDay(today.slice(0, 7)).slice(8), daysLeft = days - day, perDay = r2(Math.max(0, typical - usual) / days), known = r2(left + extra);
  const rest = months.map(m => m.days.slice(day).reduce((t, x) => t + x, 0)).sort((a, b) => a - b), about = r2(spent + known + perDay * daysLeft);
  return { spent, known, perDay, daysLeft, about, months: months.length, ...(months.length >= 3 && daysLeft ? { low: r2(Math.min(about, spent + extra + rest[0])), high: r2(Math.max(about, spent + extra + rest.at(-1)!)) } : {}) };
}
export const monthLastDay = lastDay;

/** A repeating payment of your own, with the days it was charged on. */
export interface Habit extends Repeating { charged: string[] }
/**
 * What repeating payments do to the month. Usual days are what a usual month has beside them, so only what really was in those
 * months is taken off: a subscription since last month is in one of six, and a one-off (12,000 of rent, over the limit) in none.
 */
export function monthlyParts(list: Habit[], months: MonthDays[], today: string, oneOffFrom: number): { usual: number; left: number; extra: number } {
  const in6 = new Set(months.map(m => m.month)), end = lastDay(today.slice(0, 7)), out = { usual: 0, left: 0, extra: 0 };
  for (const s of list) {
    const each = s.amount + s.fee, times = each >= oneOffFrom ? 0 : s.charged.filter(d => in6.has(d.slice(0, 7))).length, due = timesOf(s, end).reduce((t, i) => t + i.amount, 0);
    if (months.length) out.usual += (each * times) / months.length;
    out[times * 2 >= months.length && times ? 'left' : 'extra'] += due;
  }
  return { usual: r2(out.usual), left: r2(out.left), extra: r2(out.extra) };
}
