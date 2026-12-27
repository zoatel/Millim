import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toLedger, POLICY } from '../src/ledger/policy.ts';
import { categorize } from '../src/categorize/merchants.ts';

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
