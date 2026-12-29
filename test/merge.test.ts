import './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeLedgers } from '../src/ledger/merge.ts';
import type { Entry } from '../src/ledger/build.ts';

let n = 0;
const line = (date: string, amount: number, o: Partial<Entry> = {}): Entry => ({ id: '', date, account: 'current', type: 'expense', amount, currency: 'EGP', merchant: 'Shop', category: 'Uncategorized', source: 'statement', needsReview: false, ...o });
const text = (date: string, amount: number, o: Partial<Entry> = {}): Entry => { const id = `m${++n}`; return { ...line(date, amount, o), source: 'sms', id, smsId: id }; };
const sent = { merchant: 'InstaPay transfer', category: 'Sent via InstaPay' }, received = { type: 'income' as const, category: 'Received via InstaPay' };
const merge = (st: Entry[], sms: Entry[], until = '2026-04-30') => mergeLedgers(st, sms, [{ account: 'current', until }]).entries;
const by = (list: Entry[], note: string) => list.find(e => e.note === note)!;

test('two payments of the same amount: a transfer and a purchase keep their own messages', () => {
  const pay = text('2026-04-10T11:00', 200, sent), cafe = text('2026-04-11T17:00', 200, { merchant: 'Cafe Test', raw: 'CAFE TEST 9', applePay: true });
  const out = merge([
    line('2026-04-11', 200, { ...sent, merchant: 'Omar Test', counterparty: 'OMAR TEST', direction: 'out', note: 'transfer' }),
    line('2026-04-13', 200, { merchant: 'Cafe Test 9', raw: 'CAFE TEST 9 CAIRO', note: 'purchase' }),
  ], [pay, cafe]);
  assert.deepEqual([by(out, 'transfer').smsId, by(out, 'transfer').date, by(out, 'transfer').applePay], [pay.smsId, '2026-04-10T11:00', undefined]);
  assert.deepEqual([by(out, 'purchase').smsId, by(out, 'purchase').date, by(out, 'purchase').applePay, by(out, 'purchase').merchant], [cafe.smsId, '2026-04-11T17:00', true, 'Cafe Test 9']);
  assert.equal(out.length, 2);
});

test('a bank fee never takes the message of a payment, and money in never takes one of money out', () => {
  const out40 = text('2026-04-02T15:20', 40, sent), in40 = text('2026-04-02T15:00', 40, { ...received, merchant: 'Omar Test', counterparty: 'OMAR TEST', direction: 'in' }), out100 = text('2026-04-03T08:00', 100, sent);
  const out = merge([
    line('2026-04-01', 100, { merchant: 'Minimum balance fee', category: 'Bank Fees', note: 'fee' }),
    line('2026-04-02', 40, { ...sent, counterparty: 'OMAR TEST', direction: 'out', note: 'out' }),
    line('2026-04-02', 40, { ...received, counterparty: 'OMAR TEST', direction: 'in', note: 'in' }),
    line('2026-04-04', 100, { ...sent, counterparty: 'ALI TEST', direction: 'out', note: 'ali' }),
  ], [in40, out40, out100]);
  assert.deepEqual([by(out, 'fee').date, by(out, 'out').smsId, by(out, 'in').smsId, by(out, 'ali').smsId], ['2026-04-01', out40.smsId, in40.smsId, out100.smsId]);
});

test('several alike: names decide first, then their order, and a piastre is a difference', () => {
  const a = text('2026-04-05T10:00', 230, { ...received, counterparty: 'SALMA TEST SAM', direction: 'in' }), b = text('2026-04-06T10:00', 230, { ...received, counterparty: 'OMAR TEST', direction: 'in' });
  const one = text('2026-04-07T10:00', 60, sent), two = text('2026-04-09T10:00', 60, sent), taxi = text('2026-04-10T08:00', 88.4), taxi2 = text('2026-04-10T19:00', 88.41);
  const out = merge([
    line('2026-04-07', 230, { ...received, counterparty: 'OMAR TEST', direction: 'in', note: 'omar' }),
    line('2026-04-08', 230, { ...received, counterparty: 'SALMA TEST SAMPLE', direction: 'in', note: 'salma' }),
    line('2026-04-09', 60, { ...sent, counterparty: 'ALI TEST', direction: 'out', note: 'first' }),
    line('2026-04-10', 60, { ...sent, counterparty: 'MONA TEST', direction: 'out', note: 'second' }),
    line('2026-04-11', 88.41, { note: 'taxi2' }), line('2026-04-11', 88.4, { note: 'taxi' }),
  ], [a, b, one, two, taxi, taxi2]);
  const got = Object.fromEntries(out.map(e => [e.note, e.smsId]));
  assert.deepEqual(got, { omar: b.smsId, salma: a.smsId, first: one.smsId, second: two.smsId, taxi: taxi.smsId, taxi2: taxi2.smsId });
});

test('nearly the same amount: a dollar charge settled later, and a machine whose fee is in the amount, are not counted twice', () => {
  const usd = text('2026-04-28T10:00', 1010, { merchant: 'Host Test', raw: 'HOST TEST', note: 'USD 20 → EGP 1010 (rate 50.50)' }), atm = text('2026-04-29T10:00', 120, { merchant: 'ATM withdrawal', category: 'Cash' });
  const other = text('2026-04-29T11:00', 1000, { merchant: 'Host Test', raw: 'HOST TEST' });   // not in another currency: another purchase, not on the statement yet
  const out = merge([line('2026-04-30', 1013.4, { merchant: 'Host Test', raw: 'HOST TEST', note: 'usd' }), line('2026-04-29', 125, { merchant: 'ATM withdrawal', category: 'Cash', note: 'atm' })], [usd, atm, other]);
  assert.deepEqual([by(out, 'usd').smsId, by(out, 'atm').smsId, out.length], [usd.smsId, atm.smsId, 3]);
});

test('a line without a name takes the one in its message; a line with a name keeps it', () => {
  const named = { merchant: 'Cafe Test', category: 'Food & Drinks', raw: 'CAFE TEST' };
  const out = merge([line('2026-04-10', 70, { merchant: 'Unknown', note: 'bare' }), line('2026-04-20', 80, { merchant: 'Other Place', raw: 'OTHER PLACE', note: 'own' })], [text('2026-04-10T10:00', 70, named), text('2026-04-20T10:00', 80, named)]);
  assert.deepEqual([by(out, 'bare').merchant, by(out, 'bare').category, by(out, 'own').merchant, by(out, 'own').category], ['Cafe Test', 'Food & Drinks', 'Other Place', 'Uncategorized']);
});

test('a bank transfer that isn\'t InstaPay is one payment, whatever the statement calls it', () => {
  const rent = text('2026-04-27T10:00', 1500, { ...sent, merchant: 'Bank transfer', needsReview: true }), back = text('2026-04-28T10:00', 400, { ...received, merchant: 'OMAR TEST', counterparty: 'OMAR TEST', direction: 'in', needsReview: true });
  const out = merge([line('2026-04-27', 1500, { merchant: 'Outward Transfer', raw: 'OUTWARD TRANSFER FT1', needsReview: true }), line('2026-04-28', 400, { type: 'income', category: 'Other income', merchant: 'Incoming transfer', needsReview: true })], [rent, back]);
  assert.deepEqual(out.map(e => [e.merchant, e.date, e.smsId]), [['Outward Transfer', '2026-04-27T10:00', rent.smsId], ['Incoming transfer', '2026-04-28T10:00', back.smsId]]);
  // an InstaPay one is on the statement as InstaPay: a shop's line of the same amount isn't it
  assert.equal(merge([line('2026-04-29', 1500, { raw: 'SOFA SHOP' })], [text('2026-04-28T10:00', 1500, { ...sent, needsReview: true })]).length, 2);
});

test('a message read by its parts is one payment with its line, whatever sort the statement says it is', () => {
  const fee = text('2026-04-27T10:00', 75, { merchant: 'Unknown', needsReview: true, loose: true }), cash = text('2026-04-28T10:00', 3000, { merchant: 'ATM withdrawal', category: 'Cash', needsReview: true, loose: true });
  const lines = [line('2026-04-27', 75, { category: 'Bank Fees', merchant: 'Minimum balance fee' }), line('2026-04-28', 3000, { merchant: 'Cash withdrawal', raw: 'CASH WITHDRAWAL TEST BRANCH' })];
  assert.deepEqual(merge(lines, [fee, cash]).map(e => [e.merchant, e.smsId]), [['Minimum balance fee', fee.smsId], ['Cash withdrawal', cash.smsId]]);
  assert.equal(merge(lines, [{ ...fee, type: 'income' }]).length, 3);   // the other way: not the same money
});
