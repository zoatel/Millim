import './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toLedger, POLICY } from '../src/ledger/policy.ts';
import { categorize } from '../src/categorize/merchants.ts';
import { FEES } from '../src/ledger/fees.ts';
import { computeStats, lastFullMonth } from '../src/live/stats.ts';

test('purchases and refunds are signed expenses', () => {
  assert.deepEqual(
    [toLedger({ kind: 'card_purchase', effect: 'spend', amount: 100, currency: 'EGP', merchant: 'Uber' }).amount,
     toLedger({ kind: 'refund', effect: 'refund', amount: 5, currency: 'EGP', merchant: 'Uber' }).amount],
    [100, -5]);
});

test('ATM counts as Cash spending by default, transfer when turned off', () => {
  const atm = { kind: 'atm_withdrawal', effect: 'cash_withdrawal', amount: 500, currency: 'EGP' } as const;
  assert.equal(toLedger(atm).category, 'Cash');
  assert.equal(toLedger(atm, { ...POLICY, atmCountsAsSpending: false }).type, 'transfer');
});

test('InstaPay sent counts as spending and is flagged for review', () => {
  const e = toLedger({ kind: 'instapay_out', effect: 'transfer_out', amount: 240, currency: 'EGP' });
  assert.equal(e.type, 'expense'); assert.equal(e.category, 'Sent via InstaPay'); assert.equal(e.needsReview, true);
});

test('card payments, installments and promos never count as spending', () => {
  assert.equal(toLedger({ kind: 'card_payment', effect: 'internal', amount: 5420 }).type, 'transfer');
  assert.equal(toLedger({ kind: 'installment_plan', effect: 'info', amount: 12000 }).type, 'none');
  assert.equal(toLedger({ kind: 'promo', effect: 'ignore' }).type, 'none');
});

test('foreign currency is flagged for conversion', () => {
  assert.equal(toLedger({ kind: 'card_purchase', effect: 'spend', amount: 2.50, currency: 'USD', merchant: 'SPACESHIP.COM' }).needsReview, true);
});

test('shared merchants are named in code; anyone else\'s place is a plain cleaned name', () => {
  assert.deepEqual(categorize('GEIDEA KAZYON CAIRO'), { name: 'Kazyon', category: 'Groceries' });
  assert.equal(categorize('PAYMOB- thebasics').category, 'Clothing');
  assert.deepEqual(categorize('PAYMOB TEST CANTEEN 12 CAIRO N 07A'), { name: 'Test Canteen 12', category: 'Uncategorized' });
});

test('fees at their edges: InstaPay rounds up between its limits, foreign charges round down', () => {
  assert.deepEqual([1, 500, 501, 1234.5, 1110, 19999, 20000, 90000].map(FEES.instapay), [0.5, 0.5, 0.51, 1.24, 1.11, 20, 20, 20]);
  assert.deepEqual([0.3, 1.1, 100, 333.33, 999.99].map(a => FEES.fx('Netflix.com', a)), [0, 0.03, 3, 9.99, 29.99]);
  assert.deepEqual([FEES.fx('CORNER SHOP', 100), FEES.atm('CIB TEST UNIT'), FEES.atm('CIBOLA MALL'), FEES.atm('OTHER BANK 12')], [0, 0, 5, 5]);
});

test('the last full month ends with its last day, in leap years too', () => {
  assert.deepEqual(['2028-02-29', '2028-02-28', '2027-02-28', '2026-12-31', '2027-01-30'].map(d => lastFullMonth({ current: d, credit: '2029-01-10' })), ['2028-02', '2028-01', '2027-02', '2026-12', '2026-12']);
});

test('the usual month: complete months only, without one-offs, household or anything that isn\'t spending', () => {
  const row = (month: string, amount: number, category = 'Shopping', more = {}) => ({ month, type: 'expense', category, amount, oneOff: false, ...more });
  const rows = [row('2026-08', 100), row('2026-08', 50, 'Transport'), row('2026-09', 300), row('2026-09', 40000, 'Shopping', { oneOff: true }), row('2026-09', 900, 'Household'), row('2026-09', 5000, 'Transfer', { type: 'transfer' }), row('2026-10', 200), row('2026-10', -20)];
  const stats = (until: string, incomplete: string[] = []) => { const { months, average, typical, categories } = computeStats(rows, { current: until, credit: '2026-12-10' }, incomplete); return { months, average, typical, categories }; };
  assert.deepEqual(stats('2026-08-31'), { months: 1, average: 150, typical: 150, categories: { Shopping: 100, Transport: 50 } });
  assert.deepEqual(stats('2026-09-30'), { months: 2, average: 20225, typical: 225, categories: { Shopping: 200, Transport: 25 } });
  assert.deepEqual(stats('2026-10-31'), { months: 3, average: 13543.33, typical: 210, categories: { Shopping: 193.33, Transport: 16.67 } });
  assert.deepEqual(stats('2026-10-31', ['2026-09']), { months: 2, average: 165, typical: 165, categories: { Shopping: 140, Transport: 25 } });
  assert.equal(computeStats(rows, { current: '2026-10-31' }).months, 0);   // the card has no closed month yet
});

test('the usual month is the last six closed ones: older months don\'t hold it back', () => {
  const row = (month: string, amount: number, category = 'Shopping', more = {}) => ({ month, type: 'expense', category, amount, oneOff: false, ...more }), covered = (until: string) => ({ current: until, credit: until });
  const rows = ['2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04'].map((m, i) => row(m, i < 2 ? 60 : 600));
  rows.push(row('2025-09', 6000, 'Travel'), row('2026-04', 120, 'Transport'), row('2026-01', 9000, 'Shopping', { oneOff: true }));
  const get = (until: string, incomplete: string[] = []) => { const { v: _, ...s } = computeStats(rows, covered(until), incomplete); return s; };
  assert.deepEqual(get('2026-04-30'), { months: 6, from: '2025-11', to: '2026-04', average: 2120, typical: 620, categories: { Shopping: 600, Transport: 20 } });   // nothing of Travel: it's older
  assert.deepEqual(get('2026-03-31'), { months: 6, from: '2025-10', to: '2026-03', average: 2010, typical: 510, categories: { Shopping: 510 } });
  // a month with a statement missing doesn't count, and doesn't use up one of the six
  assert.deepEqual(get('2026-04-30', ['2026-02']), { months: 6, from: '2025-10', to: '2026-04', average: 2030, typical: 530, categories: { Shopping: 510, Transport: 20 } });
  assert.deepEqual([get('2025-10-31').months, get('2025-10-31').typical], [2, 3060]);   // fewer than six: what there is
});
