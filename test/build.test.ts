import './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBook, type Sms } from '../src/ledger/build.ts';
import { POLICY } from '../src/ledger/policy.ts';
import { creditBreakdown } from '../src/ledger/credit.ts';
import { detectSubscriptions } from '../src/ledger/subscriptions.ts';
import { accountOfKind } from '../src/ledger/accounts.ts';
import type { ParsedSms } from '../src/parser/types.ts';

let n = 0;
const sms = (receivedAt: string, parsed: ParsedSms): Sms => ({ id: `s${n++}`, receivedAt, parsed });
const debit = (at: string, amount: number, balance: number, merchant = 'Shop') =>
  sms(at, { kind: 'card_purchase', effect: 'spend', amount, currency: 'EGP', card: '1111', merchant, balance });
const credit = (at: string, amount: number, owed: number, merchant = 'Shop', currency = 'EGP') =>
  sms(at, { kind: 'card_purchase', effect: 'spend', amount, currency, card: '3333', merchant, availableLimit: 50000 - owed });
const inferred = (b: ReturnType<typeof buildBook>) => b.entries.filter(e => e.source === 'inferred');

test('InstaPay fee is added and a silent salary is found from the balance', () => {
  const b = buildBook([
    debit('2026-03-20T10:00:00', 10, 1000),
    sms('2026-03-21T10:00:00', { kind: 'instapay_out', effect: 'transfer_out', amount: 100, currency: 'EGP', card: '2222' }),
    debit('2026-03-26T10:00:00', 50, 15849.5),
  ]);
  assert.equal(b.entries.find(e => e.merchant === 'InstaPay fee')!.amount, 0.5);
  const [salary] = inferred(b);
  assert.equal(salary.amount, 15000);
  assert.equal(salary.category, 'Salary');
  assert.equal(b.balances['current'].value, 15849.5);
});

test('same-second SMS in either order do not create fake gaps', () => {
  // balance quoted BEFORE the incoming transfer
  const a = buildBook([
    debit('2026-11-04T13:00:00', 10, 1000),
    debit('2026-11-04T14:05:10', 150, 850),
    sms('2026-11-04T14:05:10', { kind: 'instapay_in', effect: 'transfer_in', amount: 140, currency: 'EGP', card: '2222' }),
    debit('2026-11-05T09:00:00', 5, 985),
  ]);
  assert.deepEqual(inferred(a), []);
  // balance quoted AFTER a refund that arrives a second later
  const b = buildBook([
    debit('2026-06-23T06:00:00', 10, 1000),
    sms('2026-06-23T06:23:10', { kind: 'instapay_purchase', effect: 'spend', amount: 40, currency: 'EGP', card: '2222', merchant: 'Recharge', balance: 1000 }),
    sms('2026-06-23T06:23:20', { kind: 'refund', effect: 'refund', amount: 40, currency: 'EGP', card: '2222', merchant: 'Recharge' }),
    debit('2026-06-24T09:00:00', 5, 995),
  ]);
  assert.deepEqual(inferred(b), []);
});

test('foreign charge gets its EGP value from the change in available limit', () => {
  const b = buildBook([credit('2026-09-01T10:00:00', 1000, 1000), credit('2026-09-14T16:18:00', 2.50, 1132.75, 'SPACESHIP.COM', 'USD')]);
  const fx = b.entries.find(e => e.merchant.startsWith('Spaceship'))!;
  assert.equal(fx.currency, 'EGP');
  assert.equal(fx.amount, 132.75);
  assert.deepEqual(inferred(b), []);
});

test('silent autopay is recorded once and explains both balances', () => {
  const b = buildBook([
    debit('2026-09-01T10:00:00', 10, 20000),
    credit('2026-09-01T11:00:00', 100, 5480.6),
    sms('2026-09-02T16:42:00', { kind: 'autopay_notice', effect: 'info', amount: 5380.6, currency: 'EGP', card: '3333', extra: { dueDate: '05/09' } }),
    credit('2026-09-04T16:00:00', 50, 150),
    debit('2026-09-04T19:00:00', 10, 14609.4),
  ]);
  const inf = inferred(b);
  assert.equal(inf.length, 1);
  assert.equal(inf[0].merchant, 'Credit card autopay');
  assert.equal(inf[0].amount, 5380.6);
});

test('anchors reconcile the latest balance', () => {
  const b = buildBook([credit('2026-11-24T13:00:00', 320, 15240.55)], [{ account: 'credit', at: '2026-11-27T12:00', value: 15246.60 }]);
  assert.equal(inferred(b)[0].amount, 6.05);
  assert.equal(b.balances['credit'].value, 15246.60);
});

test('credit breakdown = unpaid statement + unbilled installments + current cycle', () => {
  const list = [
    credit('2026-09-16T13:00:00', 12000, 12000, 'PHONE SHOP'),
    sms('2026-09-17T08:00:00', { kind: 'installment_plan', effect: 'info', amount: 12000, currency: 'EGP', card: '3333', merchant: 'PHONE SHOP', extra: { monthly: 1000, months: 12, firstDue: '05/11/2026' } }),
    sms('2026-10-18T12:00:00', { kind: 'card_statement', effect: 'info', amount: 1000, currency: 'EGP', card: '3333', extra: { month: 'x', dueDate: '05/11', minimumDue: 1000 } }),
    sms('2026-10-29T19:00:00', { kind: 'card_payment', effect: 'internal', amount: 1000, currency: 'EGP', card: '3333' }),
    sms('2026-11-17T12:00:00', { kind: 'card_statement', effect: 'info', amount: 1500, currency: 'EGP', card: '3333', extra: { month: 'x', dueDate: '05/12', minimumDue: 1100 } }),
    credit('2026-11-20T10:00:00', 300, 12000 - 1000 + 300 + 500 + 300),
  ];
  const b = buildBook(list);
  const cc = creditBreakdown(accountOfKind('credit')!, list, b, '2026-11-27T12:00');
  assert.equal(cc.lastStatement!.paid, false);
  assert.equal(cc.installmentsRemaining, 10000);
  assert.equal(cc.cycleStart, '2026-11-11');
  assert.equal(cc.currentCycle, Math.round((cc.owed - 1500 - 10000) * 100) / 100);
});

test('subscriptions: monthly repeats are found, refunded card checks are not', () => {
  const list: Sms[] = [];
  for (const m of ['08', '09', '10', '11']) list.push(credit(`2026-${m}-24T05:00:00`, 110, 0, 'Netflix.com'));
  for (const m of ['08', '09', '10', '11']) {
    list.push(credit(`2026-${m}-10T10:00:00`, 5, 0, 'Uber'));
    list.push(sms(`2026-${m}-10T10:01:00`, { kind: 'refund', effect: 'refund', amount: 5, currency: 'EGP', card: '3333', merchant: 'Uber' }));
  }
  const subs = detectSubscriptions(buildBook(list).entries, '2026-11-27');
  assert.deepEqual(subs.map(s => [s.name, s.amount, s.cadence, s.status]), [['Netflix', 110, 'monthly', 'active']]);
});

test('fixed salary is recognised, interest that accrued with it is split off', () => {
  const b = buildBook([debit('2026-10-26T08:00:00', 10, 1000), debit('2026-10-27T08:00:00', 10, 20996.13)], [], { ...POLICY, salary: 20000 });
  const inf = inferred(b);
  assert.deepEqual(inf.map(e => [e.category, e.amount]), [['Salary', 20000], ['Interest', 6.13]]);
});

test('FX fee is predicted on foreign card charges and matched when it posts later', () => {
  const b = buildBook([
    credit('2026-10-20T10:00:00', 10, 10),
    credit('2026-10-21T02:33:00', 999.99, 1009.99, 'APPLE.COM BILL'),   // fee not in the limit yet
    credit('2026-10-23T10:00:00', 5, 1044.98),                          // fee (29.99) has posted
  ]);
  assert.equal(b.entries.find(e => e.merchant === 'Foreign exchange fee')!.amount, 29.99);
  assert.deepEqual(inferred(b), []);
});

test('two messages delivered in reverse are put back in order when their balances prove it', () => {
  const atm = (at: string, occurredAt: string, balance: number) => sms(at, { kind: 'atm_withdrawal', effect: 'cash_withdrawal', amount: 100, currency: 'EGP', card: '1111', merchant: 'CIB BRANCH 1', occurredAt, balance });
  const list = [debit('2026-12-18T10:00:00', 10, 1000), atm('2026-12-19T16:51:21', '2026-12-19T16:27', 817.85), atm('2026-12-19T16:52:15', '2026-12-19T16:26', 917.85), debit('2026-12-19T17:13:00', 17.85, 800)];
  const b = buildBook(list);
  assert.deepEqual(inferred(b).map(e => [e.category, e.amount]), [['Interest', 17.85]]);
  assert.equal(b.balances['current'].value, 800);
});

test('subscriptions: a new price is the same subscription; a canteen or top-ups repeating a price are not', () => {
  const list: Sms[] = [];
  for (const [d, a] of [['10-23', 39], ['11-23', 39], ['12-23', 79]] as const) list.push(credit(`2026-${d}T05:00:00`, a, 0, 'Spotify'));
  for (const d of ['11-15', '12-15']) list.push(debit(`2026-${d}T09:00:00`, 65, 1000, 'TEST CANTEEN'));
  for (const d of ['10-20', '11-20', '12-20']) list.push(debit(`2026-${d}T10:00:00`, 429, 1000, 'Vodafone Top Up'));
  for (let i = 1; i < 9; i++) list.push(debit(`2026-12-0${i}T10:00:00`, 10 + i, 1000, 'Vodafone Top Up'));
  for (const d of ['10-05', '11-05', '12-05']) list.push(debit(`2026-${d}T11:00:00`, 400, 1000, 'TEST GYM'));
  const subs = detectSubscriptions(buildBook(list).entries, '2026-12-27');
  assert.deepEqual(subs.map(s => [s.name, s.amount, s.was, s.status]), [['Test Gym', 400, undefined, 'active'], ['Spotify', 79, 39, 'active']]);
});
