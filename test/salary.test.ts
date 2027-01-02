// Which deposit is your salary: what is offered, and what the answer changes. Every number is made up.
import './setup.ts';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { applySalary, payChoices, payOf } from '../src/ledger/salary.ts';
import { buildBook, type Entry } from '../src/ledger/build.ts';
import { reapply } from '../src/ledger/finalize.ts';
import { POLICY } from '../src/ledger/policy.ts';
import type { DebitTxn } from '../src/statements/cibDebit.ts';
import type { Sms } from '../src/ledger/build.ts';
import { setClock, startServer } from './server.ts';

after(() => setClock());
type Line = [day: number, amount: number, kind?: DebitTxn['kind'], from?: string];
const M = (i: number) => `2026-${String(i + 1).padStart(2, '0')}`;
const of = (...months: Line[][]) => payChoices(Object.fromEntries(months.map((l, i) => [M(i), l.map(([d, amount, kind = 'salary', counterparty]): DebitTxn => ({ date: `${M(i)}-${String(d).padStart(2, '0')}`, amount, kind, description: 'TEST', counterparty, balance: 0 }) as unknown as DebitTxn)])));
const parts = (c: ReturnType<typeof of>) => c.map(x => x.parts);

test('the bank calls it a salary: what comes every month, in one part or several', () => {
  assert.deepEqual(of([[25, 9000]], [[25, 9500]]), [{ label: 'Salary', said: true, parts: [9500], months: 2, last: '2026-02-25', changes: false }]);
  // an extra payment once isn't part of it, whichever comes first and however close it is
  assert.deepEqual(parts(of([[25, 9000]], [[25, 9000]], [[20, 7000], [25, 9000]])), [[9000]]);
  assert.deepEqual(parts(of([[25, 9000]], [[25, 9000]], [[20, 8800], [25, 9000]])), [[9000]]);
  // two parts, each on a day of its own, also when one was missing last month
  const two = of([[5, 3000], [25, 9000]], [[5, 3000], [25, 9000]], [[5, 3100], [25, 9000]]); assert.deepEqual(parts(two), [[9000, 3100]]); assert.equal(payOf(two[0]), 12100);
  assert.deepEqual(parts(of([[5, 3000], [25, 9000]], [[25, 9000]], [[5, 3000], [25, 9000]])), [[9000, 3000]]);
  // two equal halves
  assert.deepEqual(parts(of([[1, 5000], [15, 5000]], [[1, 5000], [15, 5000]])), [[5000, 5000]]);
  // paid early: this month's and the next one's in the same month
  assert.deepEqual(parts(of([[25, 9000]], [[25, 9000]], [[1, 9000], [30, 9000]])), [[9000]]);
  // different every month: the last one, and it says so
  const moves = of([[25, 4000]], [[25, 9000]], [[25, 6000]])[0]; assert.deepEqual([moves.parts, moves.changes], [[6000], true]);
});

test('the bank does not call it a salary: what comes again is offered, and nothing is chosen for you', () => {
  const l = of([[27, 12000, 'other_in', 'TEST COMPANY'], [3, 5000, 'instapay_in', 'TEST PARENT'], [9, 700, 'instapay_in', 'TEST FRIEND'], [12, 40000, 'cash_deposit']],
    [[27, 12000, 'other_in', 'TEST COMPANY'], [3, 5000, 'instapay_in', 'TEST PARENT'], [9, 2500, 'instapay_in', 'TEST FRIEND']],
    [[27, 12600, 'other_in', 'TEST COMPANY'], [3, 5000, 'instapay_in', 'TEST PARENT'], [5, 30000, 'instapay_in', 'TEST BUYER']]);
  assert.deepEqual(l.map(c => [c.label, c.said, payOf(c), c.from]), [['TEST COMPANY', false, 12600, { name: 'TESTCOMPANY' }], ['TEST PARENT', false, 5000, { name: 'TESTPARENT' }]]);
  // both: the bank's word comes first, whatever the amounts
  assert.deepEqual(of([[25, 9000], [27, 20000, 'other_in', 'TEST COMPANY']], [[25, 9000], [27, 20000, 'other_in', 'TEST COMPANY']]).map(c => c.said), [true, false]);
  // a transfer without a name is known by its size; one that stopped long ago isn't offered
  assert.deepEqual(of([[27, 10000, 'other_in']], [[27, 10000, 'other_in']])[0].from, { name: 'INCOMINGTRANSFER', least: 6000 });
  assert.deepEqual(of([[27, 9000, 'other_in', 'TEST COMPANY']], [[27, 9000, 'other_in', 'TEST COMPANY']], [], [], []), []);
  assert.deepEqual(of(), []); assert.deepEqual(of([[2, -90, 'card_purchase']]), []);
});

test('deposits from the one who pays you count as your salary, and can go back', () => {
  const got = (id: string, merchant: string, amount: number, more: Partial<Entry> = {}): Entry => ({ id, date: '2026-03-27', account: 'current', type: 'income', amount, currency: 'EGP', merchant, category: 'Other income', source: 'statement', needsReview: true, ...more });
  const all = () => [got('a', 'Test Company For Trading', 12000), got('b', 'Test Company For Tra', 12000), got('c', 'Test Comp', 50), got('d', 'Incoming transfer', 9000), got('e', 'Incoming transfer', 100),
    got('f', 'Test Parent', 700, { category: 'Received via InstaPay', counterparty: 'TEST PARENT', direction: 'in' })];
  const pay = (salaryFrom?: { name: string; least?: number }) => { const e = all(); applySalary(e, { people: [], overrides: [], ...(salaryFrom ? { salaryFrom } : {}) }); return e.filter(x => x.category === 'Salary').map(x => x.id).join(''); };
  assert.equal(pay(), ''); assert.equal(pay({ name: 'TESTCOMPANYFORTRADING' }), 'ab'); assert.equal(pay({ name: 'INCOMINGTRANSFER', least: 6000 }), 'd'); assert.equal(pay({ name: 'TESTPARENT' }), 'f');
  // closed months follow the answer, and take it back: only the label moves
  const rules = { people: [], overrides: [] }, closed = reapply(all(), { ...rules, salaryFrom: { name: 'TESTPARENT' } });
  assert.deepEqual(closed.filter(e => e.category === 'Salary').map(e => [e.merchant, e.amount, e.needsReview]), [['Test Parent', 700, false]]);
  assert.deepEqual(reapply(closed, rules).map(e => [e.id, e.category, e.amount]).sort(), all().map(e => [e.id, e.category, e.amount]).sort());
  // what you said about one deposit wins
  const fixed = reapply(all(), { people: [], overrides: [{ date: '2026-03-27', amount: 700, category: 'Family' }], salaryFrom: { name: 'TESTPARENT' } }); assert.equal(fixed.find(e => e.id === 'f')!.category, 'Family');
});

test('a silent salary in two parts is recognised part by part, or both at once', () => {
  let n = 0; const pay = (at: string, balance: number): Sms => ({ id: `s${n++}`, receivedAt: at, parsed: { kind: 'card_purchase', effect: 'spend', amount: 10, currency: 'EGP', card: '1111', merchant: 'TEST CAFE', balance } } as Sms);
  const found = (list: Sms[], salaryParts: number[]) => buildBook(list, [], { ...POLICY, salary: 12000, salaryParts }).entries.filter(e => e.source === 'inferred').map(e => [e.category, e.amount]);
  const apart = [pay('2026-05-04T10:00', 5000), pay('2026-05-06T10:00', 7990), pay('2026-05-26T10:00', 16980), pay('2026-06-06T10:00', 19970)];
  assert.deepEqual(found(apart, [9000, 3000]), [['Salary', 3000], ['Salary', 9000], ['Salary', 3000]]);
  assert.deepEqual(found([pay('2026-05-04T10:00', 5000), pay('2026-05-27T10:00', 16990)], [9000, 3000]).sort(), [['Salary', 3000], ['Salary', 9000]]);
  assert.deepEqual(found([pay('2026-05-04T10:00', 5000), pay('2026-05-27T10:00', 16990)], []), [['Salary', 12000]]);
});

test('the day of each part: kept with a new amount, gone with other parts or no salary', async () => {
  setClock('2026-07-05T10:00:00Z');
  const s = await startServer(), set = async (b: unknown) => (await s.call('POST', 'settings', b)).status, days = async () => (await s.call('GET', 'settings')).j.policy.salaryDays;
  assert.equal(await set({ salary: 9000, salaryDays: [25] }), 200); assert.deepEqual(await days(), [25]);
  await set({ oneOffThreshold: 8000 }); await set({ salary: 9500 }); assert.deepEqual(await days(), [25]);                 // a raise
  await set({ salary: 9500, salaryParts: [6000, 3500] }); assert.equal(await days(), undefined);                           // which part was it?
  await set({ salaryDays: [0, 10] }); assert.deepEqual(await days(), [0, 10]); await set({ salaryDays: [25] }); assert.deepEqual(await days(), [25, 0]);
  for (const bad of [[32], [-1], [2.5], ['5'], 25, Array(7).fill(1), [null]]) assert.equal(await set({ salaryDays: bad }), 400, JSON.stringify(bad));
  assert.deepEqual(await days(), [25, 0]);
  await set({ salaryDays: [] }); assert.equal(await days(), undefined);
  await set({ salary: 9000, salaryDays: [25] }); await set({ salary: 0 }); assert.equal(await days(), undefined);
});
test('the answer is saved whole: parts, their sum, and who pays', async () => {
  setClock('2026-07-05T10:00:00Z');
  const s = await startServer(), set = (b: unknown) => s.call('POST', 'settings', b), now = async () => (await s.call('GET', 'settings')).j;
  assert.equal((await set({ salary: 12000, salaryParts: [9000, 3000.5], salaryFrom: { name: 'Test Company', least: 5 } })).status, 200);
  let j = await now(); assert.deepEqual([j.policy.salary, j.policy.salaryParts, j.salaryFrom], [12000.5, [9000, 3000.5], { name: 'TESTCOMPANY', least: 5 }]);
  await set({ oneOffThreshold: 8000 }); j = await now(); assert.deepEqual([j.policy.salary, j.policy.salaryParts, j.salaryFrom.name], [12000.5, [9000, 3000.5], 'TESTCOMPANY']);
  await set({ salary: 15000, salaryFrom: null }); j = await now(); assert.deepEqual([j.policy.salary, j.policy.salaryParts, j.salaryFrom], [15000, undefined, null]);
  assert.equal((await set({ salaryParts: [9000, -1] })).status, 400); assert.equal((await set({ salaryParts: Array(9).fill(10) })).status, 400); assert.equal((await now()).policy.salary, 15000);
});
