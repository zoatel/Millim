import { TEST_CONFIG } from './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applySpread, cardPlans, closesOn, dueOn, firstOf, latestStatement, lengthThatFits, nextBill, statementOf, type BankPlan, type ManualPlan } from '../src/ledger/installments.ts';
import { computeLive, type LiveState, type WindowSms } from '../src/live/compute.ts';
import { accountOfKind, useConfig } from '../src/config.ts';
import type { Entry } from '../src/ledger/build.ts';

// the made-up card: the cycle starts on the 11th, the statement is due on the 5th
const bank = (x: Partial<BankPlan> = {}): BankPlan => ({ merchant: 'PHONE SHOP', total: 12000, monthly: 1000, months: 12, billed: 3, remaining: 9000, ...x });
const mine = (x: Partial<ManualPlan> = {}): ManualPlan => ({ id: 'a', merchant: 'Sofa', total: 6000, months: 6, monthly: 1000, first: '2026-05', ...x });
const entry = (x: Partial<Entry>): Entry => ({ id: 'e', date: '2026-04-20T13:00', account: 'credit', type: 'expense', amount: 6000, currency: 'EGP', merchant: 'Sofa', category: 'Home', source: 'statement', needsReview: false, ...x });

test('statement months: closing and due days', () => {
  assert.equal(closesOn('2026-05'), '2026-05-10');
  assert.equal(dueOn('2026-05'), '2026-06-05');
  assert.equal(statementOf('2026-05-10'), '2026-05');
  assert.equal(statementOf('2026-05-11T09:00'), '2026-06');
  assert.equal(statementOf('2026-12-20'), '2027-01');
  assert.equal(firstOf('05/11/2026', '2026-09-17T08:00'), '2026-10');   // due on Nov 5 = the statement that closed in October
  assert.equal(firstOf(undefined, '2026-09-17T08:00'), '2026-10');
  const c = accountOfKind('credit')!, start = c.cycleStartDay;
  c.cycleStartDay = 1;                                                // a card that closes on the last day of the month
  try { assert.equal(closesOn('2026-02'), '2026-02-28'); assert.equal(statementOf('2026-02-28'), '2026-02'); } finally { c.cycleStartDay = start; }
});

test('the latest statement: the announced one, or the one that should be out by now', () => {
  assert.equal(latestStatement('2026-05', '2026-05-14'), '2026-05');
  assert.equal(latestStatement('2026-04', '2026-05-14'), '2026-04');  // closed four days ago, not announced yet
  assert.equal(latestStatement('2026-04', '2026-05-25'), '2026-05');  // no message came
  assert.equal(latestStatement(undefined, '2026-05-25'), '2026-05');
});

test('a plan moves forward with each statement and finishes', () => {
  const on = (latest: string) => cardPlans({ bank: [bank()], latest, base: { month: '2026-05', waiting: 9000 } });
  assert.deepEqual([on('2026-05').plans[0].first, on('2026-05').plans[0].last], ['2026-03', '2027-02']);
  assert.equal(on('2026-05').installmentsLeft, 9000);
  assert.equal(on('2026-07').plans[0].billed, 5);
  assert.equal(on('2026-07').installmentsLeft, 7000);
  assert.equal(on('2028-01').plans[0].billed, 12);
  assert.equal(on('2028-01').installmentsLeft, 0);
  assert.equal(on('2026-05').monthlyAt('2026-06'), 1000);
  assert.equal(on('2026-05').monthlyAt('2027-03'), 0);
  assert.equal(on('2026-05').check, undefined);
});

test('the last installment takes the rounding, and interest is what goes over the price', () => {
  const p = cardPlans({ bank: [], mine: [mine({ total: 1000, months: 3, monthly: 333.33 })], latest: '2026-06' });
  assert.equal(p.plans[0].left, 333.34);
  assert.equal(p.monthlyAt('2026-07'), 333.34);
  assert.equal(p.plans[0].cost, 0);
  const q = cardPlans({ bank: [], mine: [mine({ monthly: 1100 })], latest: '2026-06' }).plans[0];
  assert.deepEqual([q.cost, q.left, q.principal], [600, 4400, 4000]);
});

test("checked against the statement: what the bank holds that your installments don't explain", () => {
  // the bank holds 13,000; one plan explains 9,000
  const lump = bank({ merchant: 'Installments', total: 4000, monthly: 0, months: 0, billed: 0, remaining: 4000 });
  const base = { month: '2026-05', waiting: 13000 };
  const before = cardPlans({ bank: [bank(), lump], latest: '2026-05', base });
  assert.deepEqual(before.check, { month: '2026-05', difference: 4000 });
  assert.equal(before.plans.length, 1);
  assert.equal(before.installmentsLeft, 13000);
  // a sofa bought in January: 6 installments of 1,000 from March, half of it billed... leaves 3,000, so 1,000 is still unexplained
  const wrong = cardPlans({ bank: [bank(), lump], mine: [mine({ first: '2026-03' })], latest: '2026-05', base });
  assert.equal(wrong.check?.difference, 1000);
  assert.equal(wrong.installmentsLeft, 13000);                       // the bank's figure stays
  const right = cardPlans({ bank: [bank(), lump], mine: [mine({ first: '2026-04' })], latest: '2026-05', base });
  assert.equal(right.check, undefined);
  assert.equal(cardPlans({ bank: [bank(), lump], mine: [mine({ first: '2026-04' })], latest: '2026-06', base }).installmentsLeft, 11000);
  // more than the bank holds
  const over = cardPlans({ bank: [bank()], mine: [mine()], latest: '2026-05', base: { month: '2026-05', waiting: 9000 } });
  assert.equal(over.check?.difference, -5000);
  assert.equal(over.installmentsLeft, 9000);
});

test('bought after the last statement file: not part of the check, but still to come', () => {
  const p = cardPlans({ bank: [bank()], mine: [mine({ first: '2026-06' })], latest: '2026-05', base: { month: '2026-05', waiting: 9000 } });
  assert.equal(p.check, undefined);
  assert.equal(p.installmentsLeft, 15000);
  // bought just before it closed, with the first installment on the next one: the bank held all of it
  const q = cardPlans({ bank: [bank()], mine: [mine({ first: '2026-06', purchase: { date: '2026-05-09', amount: 6000 } })], latest: '2026-05', base: { month: '2026-05', waiting: 15000 } });
  assert.equal(q.check, undefined);
  assert.equal(q.installmentsLeft, 15000);
});

test('your version stands for the bank\'s, whatever each calls the shop', () => {
  const base = { month: '2026-05', waiting: 9000 };
  for (const m of [mine({ total: 12000, months: 12, first: '2026-03' }), mine({ total: 12000, months: 10, monthly: 1200, first: '2026-03', replaces: 'PHONESHOP|12000' })]) {
    const p = cardPlans({ bank: [bank()], mine: [m], latest: '2026-05', base });
    assert.equal(p.plans.length, 1);
    assert.equal(p.plans[0].merchant, 'Sofa');
  }
  // two of the same: one of yours stands for one of them only
  assert.equal(cardPlans({ bank: [bank(), bank()], mine: [mine({ total: 12000, months: 12, first: '2026-03' })], latest: '2026-05', base: { month: '2026-05', waiting: 18000 } }).plans.length, 2);
});

test('paid off early: nothing more to come, and the check still knows it was running', () => {
  const p = cardPlans({ bank: [bank()], mine: [mine({ total: 12000, months: 12, first: '2026-03', paidOff: '2026-05-20' })], latest: '2026-06', base: { month: '2026-05', waiting: 9000 } });
  assert.equal(p.check, undefined);
  assert.equal(p.installmentsLeft, 0);
  assert.equal(p.monthlyAt('2026-07'), 0);
});

test('paid off before the statement, and only marked now: the notice goes and nothing else moves', () => {
  const sofa = mine({ first: '2026-03' }), base = { month: '2026-05', waiting: 9000 };
  assert.equal(cardPlans({ bank: [bank()], mine: [sofa], latest: '2026-05', base }).check?.difference, -3000);
  const p = cardPlans({ bank: [bank()], mine: [{ ...sofa, paidOff: '2026-05-20' }], latest: '2026-05', base });
  assert.equal(p.check, undefined);
  assert.equal(p.installmentsLeft, 9000);
});

test('a plan the bank texted about since the last statement file', () => {
  const messages = [{ merchant: 'PHONE SHOP', total: 12000, monthly: 1000, months: 12, first: '2026-03' }, { merchant: 'FRIDGES', total: 9000, monthly: 1500, months: 6, first: '2026-06' }];
  const p = cardPlans({ bank: [bank()], messages, latest: '2026-05', base: { month: '2026-05', waiting: 9000 } });
  assert.deepEqual(p.plans.map(x => [x.merchant, x.billed]), [['PHONE SHOP', 3], ['FRIDGES', 0]]);
  assert.equal(p.installmentsLeft, 18000);
});

test('the next bill: purchases, installments and the yearly fee in its month', () => {
  const c = accountOfKind('credit')!;
  const p = cardPlans({ bank: [bank()], latest: '2026-05', base: { month: '2026-05', waiting: 9000 } });
  assert.deepEqual(nextBill('2026-05', '2026-05-20', 2500, p.monthlyAt), { month: '2026-06', closes: '2026-06-10', due: '2026-07-05', amount: 3500, purchases: 2500, installments: 1000, fee: 0, closed: false });
  assert.equal(nextBill('2026-05', '2026-06-12', 2500, p.monthlyAt).closed, true);   // closed, and its message hasn't come yet
  c.yearlyFee = { amount: 400, month: 6 };
  try { assert.equal(nextBill('2026-05', '2026-05-20', 2500, p.monthlyAt).amount, 3900); assert.equal(nextBill('2026-06', '2026-06-20', 0, p.monthlyAt).fee, 0); } finally { delete c.yearlyFee; }
});

test('which purchase the unexplained money belongs to', () => {
  // 6,000 bought in April, on the May statement: after one of six installments the bank holds 5,000
  assert.equal(lengthThatFits({ date: '2026-04-20', amount: 6000 }, 5000, '2026-05'), 6);
  assert.equal(lengthThatFits({ date: '2026-04-20', amount: 6100 }, 5000, '2026-05'), undefined);
  assert.equal(lengthThatFits({ date: '2026-05-20', amount: 5000 }, 5000, '2026-05'), 3);   // not billed yet: every length fits
});

test('spread: the purchase stops counting, each installment counts when its statement closes', () => {
  const plan = mine({ spread: true, category: 'Home', purchase: { date: '2026-04-20', time: '13:00', amount: 6000 } });
  const all = [entry({})];
  applySpread(all, [plan], '2026-07', () => true);
  assert.equal(all[0].type, 'transfer');
  assert.deepEqual(all.slice(1).map(e => [e.date, e.amount, e.category]), [['2026-05-10', 1000, 'Home'], ['2026-06-10', 1000, 'Home'], ['2026-07-10', 1000, 'Home']]);
  // closed and live months take their own days, never both
  const closed: Entry[] = [], live: Entry[] = [];
  applySpread(closed, [plan], '2026-07', d => d <= '2026-06-09');
  applySpread(live, [plan], '2026-07', d => d > '2026-06-09');
  assert.deepEqual([closed.length, live.length], [1, 2]);
  // all of it is counted once, however it ends
  const done = [entry({})], early = [entry({})];
  applySpread(done, [mine({ ...plan, months: 7, monthly: 857.14 })], '2028-01', () => true);
  applySpread(early, [{ ...plan, paidOff: '2026-06-25' }], '2026-09', () => true);
  for (const list of [done, early]) assert.equal(Math.round(list.filter(e => e.type === 'expense').reduce((t, e) => t + e.amount, 0) * 100) / 100, 6000);
  assert.equal(early.at(-1)!.date, '2026-06-25');
  // not spread: nothing changes
  const same = [entry({})];
  applySpread(same, [{ ...plan, spread: false }], '2026-07', () => true);
  assert.deepEqual(same, [entry({})]);
});

test('the live card: part of a statement paid, and the installments of the next one', () => {
  const sms = (receivedAt: string, parsed: object): WindowSms => ({ id: receivedAt, receivedAt, consumed: false, parsed: { currency: 'EGP', ...parsed } as WindowSms['parsed'] });
  const state: LiveState = { coverage: { credit: '2026-05-10', current: '2026-05-10' }, anchors: [], rules: { people: [], overrides: [] }, carry: { open: [], plans: [] }, creditPlans: [bank()],
    closing: { credit: { value: 14000, at: '2026-05-10' } }, lastStatement: { month: '2026-05', amount: 5000, minimumDue: 500, due: '2026-06-05', at: '2026-05-15' } };
  const none = computeLive([], state, '2026-05-20T10:00');
  assert.deepEqual([none.credit.owed, none.credit.statement?.unpaid, none.credit.currentCycle, none.card.next.amount], [14000, 5000, 0, 1000]);
  // 2,000 of the 5,000 is paid: the rest is still to pay, and nothing looks newly bought
  const paid = computeLive([sms('2026-05-20T11:00:00', { kind: 'card_payment', effect: 'internal', amount: 2000, card: '3333' })],
    { ...state, anchors: [{ account: 'credit', value: 14000, at: '2026-05-20T10:00' }] }, '2026-05-21T10:00');
  assert.deepEqual([paid.credit.owed, paid.credit.statement?.paid, paid.credit.statement?.unpaid, paid.credit.currentCycle], [12000, false, 3000, 0]);
});

test('a yearly fee that is on the card already is not added again', () => {
  useConfig({ ...TEST_CONFIG, accounts: TEST_CONFIG.accounts.map(a => (a.kind === 'credit' ? { ...a, yearlyFee: { amount: 400, month: 6 } } : a)) });
  const bill = (charged?: boolean) => nextBill('2026-05', '2026-05-20', 900, () => 100, charged);
  assert.deepEqual([bill().amount, bill(true).amount, bill(true).fee], [1400, 1000, 0]);
  useConfig(TEST_CONFIG);
});

/** An independent bank, day by day: it bills purchases and installments on each closing day, and keeps what isn't billed. */
test('against a made-up bank: what is billed, still to come, on the next statement, and counted month by month', () => {
  let seed = 5; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >>> 8) / 0x7fffff, int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1)), pick = <T,>(l: T[]) => l[int(0, l.length - 1)], r2 = (x: number) => Math.round(x * 100) / 100;
  const DAY = 864e5, iso = (t: number) => new Date(t).toISOString().slice(0, 10), T0 = Date.UTC(2025, 9, 1), next = (ym: string) => iso(Date.UTC(+ym.slice(0, 4), +ym.slice(5), 1)).slice(0, 7), near = (a: number, b: number, why: string) => assert.ok(Math.abs(a - b) < 0.03, `${why}: ${a}, the bank says ${b}`);
  for (let i = 0; i < 300; i++) {
    const start = pick([1, 5, 11, 16, 29, 31]);
    useConfig({ ...TEST_CONFIG, accounts: TEST_CONFIG.accounts.map(a => (a.kind === 'credit' ? { ...a, cycleStartDay: start, dueDay: int(1, 28) } : a)) });
    const plans = Array.from({ length: int(1, 3) }, (_, k) => {
      const total = pick([1200, 999.99, int(300, 20000)]), months = pick([3, 6, 10, 12, 24, 60]), interest = pick([0, 0, 0.2]);
      return { id: `p${k}`, merchant: `Shop ${k}`, total, months, interest, monthly: Math.floor((total * (1 + interest) / months) * 100) / 100, day: iso(T0 + int(0, 300) * DAY), first: '', billed: 0 };
    }), part = (p: (typeof plans)[number], k: number) => (k === p.months && !p.interest ? r2(p.total - p.monthly * (p.months - 1)) : p.monthly);
    const until = T0 + int(320, 440) * DAY, buys = Array.from({ length: 20 }, () => ({ day: iso(T0 + int(0, 420) * DAY), amount: int(10, 900) })), closings: string[] = [];
    let cycle = 0, waiting = 0;
    for (let d = T0; d <= until; d += DAY) {
      const day = iso(d), end = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7), 0)).getUTCDate();
      for (const b of buys) if (b.day === day) cycle += b.amount;
      if (+day.slice(8) !== (start === 1 ? end : Math.min(start - 1, end))) continue;
      closings.push(day); cycle = 0;
      for (const p of plans) if (p.day <= day && p.billed < p.months) { p.first ||= day.slice(0, 7); p.billed++; }
      waiting = plans.filter(p => p.day <= day && p.billed < p.months).reduce((t, p) => t + (p.interest ? (p.total * (p.months - p.billed)) / p.months : p.total - p.monthly * p.billed), 0);
    }
    const month = closings.at(-1)!.slice(0, 7), today = iso(until), later = plans.filter(p => p.day > closings.at(-1)!).reduce((t, p) => t + p.total, 0), why = JSON.stringify({ i, start, today, plans });
    const mine = plans.map(p => ({ id: p.id, merchant: p.merchant, total: p.total, months: p.months, monthly: p.monthly, first: p.first || next(month), purchase: { date: p.day, time: '10:00', amount: p.total } }));
    assert.equal(latestStatement(month, today), month, why);
    const c = cardPlans({ bank: [], mine, latest: month, base: { month, waiting: r2(waiting) } }), bill = nextBill(month, today, cycle, c.monthlyAt);
    assert.equal(c.check, undefined, why);
    near(c.installmentsLeft, waiting + later, `not billed yet ${why}`);
    near(bill.amount, cycle + plans.reduce((t, p) => t + (p.billed < p.months ? part(p, p.billed + 1) : 0), 0), `the next bill ${why}`);
    for (const [k, p] of plans.entries()) {
      assert.equal(c.plans[k].billed, p.billed, why);
      const e: Entry[] = [{ id: 'x', date: `${p.day}T10:00`, account: 'credit', type: 'expense', amount: p.total, currency: 'EGP', merchant: p.merchant, category: 'Shopping', source: 'sms', needsReview: false }];
      applySpread(e, [{ ...mine[k], spread: true }], month, () => true);
      near(e.filter(x => x.type === 'expense').reduce((t, x) => t + x.amount, 0), Array.from({ length: p.billed }, (_, j) => part(p, j + 1)).reduce((t, x) => t + x, 0), `month by month ${why}`);
      assert.deepEqual(e.slice(1).map(x => x.date), closings.filter(d => d >= p.day).slice(0, p.months), why);
    }
  }
  useConfig(TEST_CONFIG);
});
