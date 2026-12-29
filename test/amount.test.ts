// What people type in an amount field: a wrong guess here is a wrong balance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { amountIn } from '../web/src/amount.ts';

test('an amount is read however it is typed', () => {
  for (const [typed, is] of [['1250.5', 1250.5], ['1,250.50', 1250.5], ['1,250', 1250], ['1,250,000.00', 1250000], ['0.05', 0.05], ['.5', 0.5], ['12.', 12], ['0', 0],
    ['1 250 EGP', 1250], ['2900,55', 2900.55], ['1,250,5', 1250.5], ['-250.5', -250.5], ['−250.5', -250.5],
    ['١٢٬٣٤٥٫٦٧', 12345.67], ['١٢٣٤٥', 12345], ['۱۲۳', 123]] as const) assert.equal(amountIn(typed), is, typed);
});
test('what could mean two amounts, or none, is not a number', () => {
  for (const typed of ['', 'abc', '.', '-', '1.250,50', '12.34.5', '5-3', '--5']) assert.ok(Number.isNaN(amountIn(typed)), typed);
});
