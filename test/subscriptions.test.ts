import './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Entry } from '../src/ledger/build.ts';
import { categorize } from '../src/categorize/merchants.ts';
import { detectSubscriptions, trackCharges } from '../src/ledger/subscriptions.ts';

let n = 0;
const E = (date: string, amount: number, merchant = 'Streamer', category = 'Subscriptions'): Entry => ({ id: `e${n++}`, date, account: 'credit', type: 'expense', amount, currency: 'EGP', merchant, category, source: 'statement', needsReview: false });
/** Charged on this day of each month, the last day when the month is shorter. */
const on = (day: number, months: number[], amount: number | ((i: number) => number), merchant?: string, category?: string) => months.map((m, i) =>
  E(`2026-${String(m).padStart(2, '0')}-${String(Math.min(day, new Date(Date.UTC(2026, m, 0)).getUTCDate())).padStart(2, '0')}`, typeof amount === 'number' ? amount : amount(i), merchant, category));
const found = (list: Entry[], now = '2026-12-28') => detectSubscriptions(list.sort((a, b) => a.date.localeCompare(b.date)), now);
const brief = (list: Entry[], now?: string) => found(list, now).map(s => [s.name, s.amount, s.cadence, s.status, s.next]);
const all = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

test('the next charge is on the same day of the next month; the 31st waits at the end of shorter months', () => {
  assert.deepEqual(brief(on(20, all, 100)), [['Streamer', 100, 'monthly', 'active', '2027-01-20']]);
  assert.deepEqual(found(on(31, [1, 2, 3, 4], 100), '2026-05-02').map(s => [s.dayOfMonth, s.next]), [[31, '2026-05-31']]);
  assert.deepEqual(found(on(31, [12], 100).concat(on(31, [11], 100)), '2026-12-31').map(s => s.next), ['2027-01-31']);
  assert.equal(trackCharges(on(31, [8, 9], 100), 'Streamer', 100, 'monthly', '2026-10-05')!.next, '2026-10-31');
  assert.deepEqual(brief([E('2025-03-10', 900), E('2026-03-10', 900)]), [['Streamer', 900, 'yearly', 'active', '2027-03-10']]);
});

test('one subscription stays one: a new price, a drifting one, a missed month, cancelled and taken again', () => {
  assert.deepEqual(found(on(5, all, i => (i < 6 ? 100 : 160))).map(s => [s.amount, s.was, s.charges]), [[160, 100, 12]]);
  assert.deepEqual(found(on(5, all, i => 200 + i * (i % 2 ? 7 : 5))).map(s => [s.charges, s.was]), [[12, undefined]]);   // dollars: no "price was"
  assert.deepEqual(found(on(5, all.filter(m => m !== 6), 100)).map(s => s.charges), [11]);
  assert.deepEqual(found([...on(5, [1, 2, 3], 100), ...on(19, [9, 10, 11, 12], 100)]).map(s => [s.charges, s.status]), [[7, 'active']]);
  assert.deepEqual(found([E('2026-08-05', 5), ...on(5, [9, 10, 11, 12], 150)]).map(s => [s.amount, s.charges]), [[150, 4]]);   // a trial first
  assert.deepEqual(found(on(5, [1, 2, 3, 4], 100)).map(s => s.status), ['stopped']);
});

test('several subscriptions at one place are told apart, whatever else is bought there', () => {
  const list = [...on(3, all, 50), ...on(4, all, 60), ...on(20, all, 300), E('2026-02-11', 70), E('2026-05-28', 900), E('2026-09-14', 25)];
  assert.deepEqual(found(list).map(s => [s.amount, s.charges]), [[300, 12], [60, 12], [50, 12]]);
});

test('every week, two months or three: one subscription, at what it costs a month', () => {
  const weekly = Array.from({ length: 10 }, (_, i) => E(new Date(Date.UTC(2026, 9, 23 + i * 7)).toISOString().slice(0, 10), 60));
  assert.deepEqual(found(weekly).map(s => [s.cadence, s.monthlyCost, s.next]), [['weekly', 260, '2027-01-01']]);
  assert.deepEqual(found(on(9, [2, 4, 6, 8, 10, 12], 100)).map(s => [s.cadence, s.monthlyCost, s.next]), [['every 2 months', 50, '2027-02-09']]);
  assert.deepEqual(found(on(9, [3, 6, 9, 12], 90)).map(s => [s.cadence, s.monthlyCost]), [['every 3 months', 30]]);
});

test('what you buy every month anyway is not a subscription', () => {
  assert.deepEqual(brief(on(26, all, i => 950 + i * 3, 'Corner Market', 'Groceries')), []);
  assert.deepEqual(brief(on(26, all, i => (i % 3 ? 50 : 100), 'Phone', 'Bills & Phone')), []);
  assert.deepEqual(brief(on(26, [11, 12], 500, 'Iron Gym', 'Uncategorized')), []);                       // twice proves nothing
  assert.deepEqual(brief(on(26, all, 500, 'Iron Gym', 'Uncategorized')).length, 1);
  assert.deepEqual(found(on(26, all, i => (i < 9 ? 500 : 600), 'Iron Gym', 'Uncategorized')).map(s => [s.amount, s.was]), [[600, 500]]);
});

test('a charge given back the same day does not count; one of two does', () => {
  assert.deepEqual(brief([...on(5, [10, 11, 12], 100), ...on(5, [10, 11, 12], -100)]), []);
  assert.deepEqual(found([...on(5, [10, 11, 12], 100), E('2026-12-05', 100), E('2026-12-05', -100)]).map(s => s.charges), [3]);
});

test('a subscription you tied keeps its charges when Millim learns what the chain is called', () => {
  const raw = 'GOLDS GYM TEST BRANCH CAIRO', now = categorize(raw).name, charges = on(5, [9, 10, 11], 300).map(e => ({ ...e, merchant: now, raw }));
  assert.notEqual(now, 'Golds Gym Test Branch');
  assert.deepEqual([trackCharges(charges, 'Golds Gym Test Branch', 300, 'monthly', '2026-11-20')].map(t => [t?.charges, t?.name]), [[3, now]]);
  assert.equal(trackCharges(charges, 'Another Gym', 300, 'monthly', '2026-11-20'), null);
});
