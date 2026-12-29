import { TEST_CONFIG } from './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Entry } from '../src/ledger/build.ts';
import { applyCashDeposits, settleHousehold, type CashPayback } from '../src/ledger/household.ts';
import { finalize } from '../src/ledger/finalize.ts';
import { useConfig } from '../src/config.ts';

let n = 0;
const E = (p: Partial<Entry>): Entry => ({ id: `e${n++}`, date: '2026-10-01', account: 'current', type: 'expense', amount: 0, currency: 'EGP',
  merchant: 'X', category: 'Groceries', source: 'statement', needsReview: false, ...p });
const buy = (date: string, amount: number, merchant = 'Corner Market', p: Partial<Entry> = {}) => E({ date, amount, account: 'credit', merchant, ...p });
const pays = (date: string, amount: number) => E({ date, amount, type: 'income', category: 'Family', merchant: 'Parent', counterparty: 'TEST PARENT', direction: 'in' });
const copy = <T,>(x: T): T => structuredClone(x);
const left = (r: ReturnType<typeof settleHousehold>) => r.open.map(o => o.left);

test('a payback goes to the purchase it matches, or to the ones in a row it matches together, else to the oldest', () => {
  const bought = () => [buy('2026-10-01T10:00', 900, 'Old shop'), buy('2026-10-05T10:00', 480, 'Market A'), buy('2026-10-05T10:20', 240, 'Market B'), buy('2026-10-08T10:00', 330, 'Market C')];
  assert.deepEqual(left(settleHousehold([...bought(), pays('2026-10-09T10:00', 330)])), [900, 480, 240]);
  assert.deepEqual(left(settleHousehold([...bought(), pays('2026-10-09T10:00', 722)])), [900, 330]);          // two at once, rounded
  assert.deepEqual(left(settleHousehold([...bought(), pays('2026-10-09T10:00', 500)])), [400, 480, 240, 330]);  // fits nothing: the oldest first
  // two ways to add up: not guessed
  assert.deepEqual(left(settleHousehold([buy('2026-10-01', 100), buy('2026-10-02', 200), buy('2026-10-03', 100), pays('2026-10-09', 300)])), [100]);
});

test('a statement line has no time: money of the same day can pay for it', () => {
  assert.deepEqual(left(settleHousehold([buy('2026-10-05T18:00', 480), pays('2026-10-05', 480)])), []);
  assert.deepEqual(left(settleHousehold([buy('2026-10-05T18:00', 480), pays('2026-10-05T09:00', 480)])), [480]);   // sent before it was bought
});

test('something returned is no longer owed, and belongs to whoever bought it', () => {
  assert.deepEqual(left(settleHousehold([buy('2026-10-01', 480), buy('2026-10-02', 300), buy('2026-10-04', -300)])), [480]);
  assert.deepEqual(left(settleHousehold([buy('2026-10-01', 480), buy('2026-10-04', -80)])), [400]);
  const mine = [buy('2026-10-01T10:00', 480), buy('2026-10-02T10:00', 300, 'Corner Market', { applePay: true }), buy('2026-10-04', -300)];
  assert.deepEqual(left(settleHousehold(mine)), [480]);
  assert.equal(mine[2].category, 'Groceries');                 // yours, bought with your phone: off your own spending
});

test('a return after the last card statement is taken off once, by the live window', () => {
  const bought = [buy('2026-10-01T10:00', 300), buy('2026-10-02T10:00', 200)], back = buy('2026-10-15T10:00', -200);
  const closing = settleHousehold(copy([...bought, back]), { later: { ids: new Set([back.id]), billings: [] } });
  assert.deepEqual(left(settleHousehold([copy(back)], { carry: closing.carry })), [300]);
});

test('installments with interest: what the bank bills is what is owed, and the last one takes the rounding', () => {
  const months = ['2026-01-10', '2026-02-10', '2026-03-10'];
  const plan = (monthly: number, billedOn: string[]) => settleHousehold([buy('2026-01-02', 1000, 'Phone shop', { category: 'Household' })], { plans: [{ total: 1000, monthly, months: 3, billedOn }] });
  assert.deepEqual(left(plan(333.33, months)), [333.33, 333.33, 333.34]);
  assert.deepEqual(left(plan(360, months)), [360, 360, 360]);
  const running = plan(360, months.slice(0, 1));
  assert.deepEqual([left(running), running.scheduled], [[360], 720]);
  assert.deepEqual(left(settleHousehold([], { carry: running.carry, billings: months.slice(1) })), [360, 360, 360]);
});

test('two purchases of one price: a plan belongs to one of them', () => {
  const r = settleHousehold([buy('2026-01-02', 1200, 'Phone shop', { category: 'Household' }), buy('2026-01-05', 1200, 'Phone shop', { category: 'Household' })], { plans: [{ total: 1200, monthly: 100, months: 12, billedOn: ['2026-01-10'] }] });
  assert.deepEqual([r.outstanding, r.scheduled], [1300, 1100]);
});

test('bought on installments after the last card statement, while the account is closed further: one plan, and what was paid stays paid', () => {
  const phone = buy('2026-09-15T10:00', 1200, 'Phone shop', { category: 'Household' }), plan = { total: 1200, monthly: 100, months: 12 };
  const closing = settleHousehold([copy(phone), pays('2026-10-15', 100)], { plans: [{ ...plan, billedOn: [] }], later: { ids: new Set([phone.id]), billings: ['2026-10-12'] } });
  assert.deepEqual(closing.carry.plans, []);
  const live = settleHousehold([copy(phone)], { carry: closing.carry, plans: [{ ...plan, billedOn: ['2026-10-12', '2026-11-12'] }], billings: ['2026-10-12', '2026-11-12'] });
  assert.deepEqual([live.outstanding, live.scheduled], [100, 1000]);
});

test('"this one was mine": a category you chose takes a shared purchase out, and a group makes nobody owe you', () => {
  const list = [buy('2026-10-05T10:00', 480), buy('2026-10-06T10:00', 90, 'Test Shop', { category: 'Shopping' })];
  const r = finalize(list, { people: [], overrides: [{ date: '2026-10-05', time: '10:00', amount: 480, category: 'Groceries' }], groups: [{ id: 'g', name: 'Party', spending: true, category: 'Groceries', entries: [{ date: '2026-10-06', time: '10:00', amount: 90 }] }] });
  assert.equal(r.household.outstanding, 0);
  assert.deepEqual(list.map(e => e.category), ['Groceries', 'Groceries']);
});

test('one deposit never pays back more than was deposited', () => {
  const pb = (id: string, amount: number): CashPayback => ({ id, date: '2026-10-09', amount, deposit: { date: '2026-10-09', amount: 1000 } });
  const list = [E({ date: '2026-10-09', amount: 1000, type: 'transfer', category: 'Transfer', merchant: 'Cash deposit' })];
  applyCashDeposits(list, [pb('a', 700), pb('b', 700)]);
  assert.deepEqual(list.map(e => e.amount), [0, 700, 300]);
});

test('cash you marked still pays its item after the place gets another name', () => {
  const cash = (amount: number, ...names: string[]): CashPayback[] => [{ id: 'c', date: '2026-10-09', amount, items: names.map(merchant => ({ date: '2026-10-05', merchant })) }];
  const bought = () => [buy('2026-10-05T10:00', 480, 'New name'), buy('2026-10-06T10:00', 90)];
  assert.deepEqual(left(settleHousehold(bought(), { cash: cash(480, 'Old name') })), [90]);
  // two that day: what adds up to exactly the amount paid; else it isn't guessed
  const two = () => [buy('2026-10-05T10:00', 480, 'New name'), buy('2026-10-05T11:00', 200, 'Market B')];
  assert.deepEqual(left(settleHousehold(two(), { cash: cash(200, 'Old name') })), [480]);
  assert.deepEqual(left(settleHousehold(two(), { cash: cash(680, 'Old name', 'Market B') })), []);
  assert.deepEqual(left(settleHousehold(two(), { cash: cash(300, 'Old name') })), [480, 200]);
});

/** Random made-up purchases, returns, paybacks and cash: what's owed adds up, and closing in two steps gives the same. */
test('what is owed is what was bought, less what came back, however the months are closed', () => {
  useConfig(TEST_CONFIG);
  let seed = 11; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >>> 8) / 0x7fffff, int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1)), pick = <T,>(l: T[]) => l[int(0, l.length - 1)], r2 = (x: number) => Math.round(x * 100) / 100;
  const at = (d: number) => `${new Date(Date.UTC(2026, 6, 1 + d)).toISOString().slice(0, 10)}T${int(10, 22)}:${int(10, 59)}`, byDate = (a: Entry, b: Entry) => a.date.localeCompare(b.date);
  for (let i = 0; i < 400; i++) {
    const bought = Array.from({ length: int(2, 10) }, () => { const d = int(0, 120); return { d, e: buy(at(d), pick([100, 250, int(20, 1500) + 0.5]), pick(['Market A', 'Market B', 'Market C'])) }; });
    const list = bought.flatMap(({ d, e }) => rnd() < 0.1 ? [e, buy(at(d + int(1, 9)), -e.amount, e.merchant)] : [e]);
    for (let k = int(0, 6); k > 0; k--) list.push(pays(at(int(0, 130)), pick([pick(bought).e.amount, Math.round(pick(bought).e.amount / 5) * 5 + 5, 300, r2(pick(bought).e.amount * 2)])));
    const cash: CashPayback[] = rnd() < 0.4 ? [bought[0]].map(({ d, e }) => ({ id: 'c', date: at(d + int(1, 20)), amount: e.amount, items: [{ date: e.date.slice(0, 10), merchant: e.merchant }] })) : [];
    list.sort(byDate);
    const all = copy(list), once = settleHousehold(all, { cash }), why = JSON.stringify({ i, list: list.map(e => [e.date, e.type, e.amount, e.merchant]), cash });
    const sum = (f: (e: Entry) => boolean) => r2(all.filter(f).reduce((t, e) => t + e.amount, 0)), transfers = list.filter(e => e.type === 'income').length;
    assert.ok(once.open.every(o => o.left > 0), why);
    assert.equal(sum(e => e.category === 'Household payback' && !e.id.startsWith('cash-')) + sum(e => e.type === 'income'), r2(list.filter(e => e.type === 'income').reduce((t, e) => t + e.amount, 0)), `a transfer is all payback or income ${why}`);
    const should = sum(e => e.category === 'Household') - sum(e => e.category === 'Household payback');
    assert.ok(once.outstanding >= should - 5 * transfers - 0.01, `forgives more than rounding ${why}`);
    if (!list.some(e => e.amount < 0)) assert.ok(once.outstanding <= should + 5 * transfers + 0.01, `a payback was lost ${why}`);
    // the card closed up to one day, the account up to another
    const day = (e: { date: string }) => e.date.slice(0, 10), card = day({ date: at(int(20, 110)) }), account = day({ date: at(int(20, 110)) });
    const closed = list.filter(e => day(e) <= (e.account === 'credit' ? card : account)), waiting = list.filter(e => e.account === 'credit' && day(e) > card && day(e) <= account);
    const closing = settleHousehold(copy([...closed, ...waiting].sort(byDate)), { later: { ids: new Set(waiting.map(e => e.id)), billings: [] }, cash: cash.filter(c => day(c) <= account) });
    const live = settleHousehold(copy(list.filter(e => !closed.includes(e))), { carry: closing.carry, cash });
    assert.ok(Math.abs(live.outstanding - once.outstanding) < 0.02, `in two steps ${live.outstanding}, at once ${once.outstanding}: card ${card} account ${account} ${why}`);
  }
});
