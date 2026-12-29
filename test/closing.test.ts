// Closing months: what the statements say, the messages around their last day, and what's still live afterwards.
import './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Entry, Sms } from '../src/ledger/build.ts';
import type { ParsedSms } from '../src/parser/types.ts';
import type { DebitKind, DebitTxn } from '../src/statements/cibDebit.ts';
import type { CreditKind, CreditStatement } from '../src/statements/cibCredit.ts';
import { freeze, type StatementStore } from '../src/close/freeze.ts';
import { computeLive, windowStart } from '../src/live/compute.ts';

let n = 0;
const sms = (receivedAt: string, parsed: ParsedSms): Sms => ({ id: `s${n++}`, receivedAt: receivedAt.length > 16 ? receivedAt : `${receivedAt}:00`, parsed: { currency: 'EGP', ...(parsed.effect === 'info' ? {} : { occurredAt: receivedAt.slice(0, 16) }), ...parsed } });
const debit = (at: string, amount: number, balance: number, merchant = 'NILE BOOKS') => sms(at, { kind: 'card_purchase', effect: 'spend', amount, card: '1111', merchant, balance });
const card = (at: string, amount: number, owed: number, merchant = 'NILE BOOKS') => sms(at, { kind: 'card_purchase', effect: 'spend', amount, card: '3333', merchant, availableLimit: 50000 - owed });
const line = (date: string, amount: number, balance: number, kind: DebitKind = 'card_purchase', merchant = 'NILE BOOKS'): DebitTxn => ({ date, amount, balance, kind, description: merchant, ref: `FT${n++}`, merchant });
const bought = (date: string, posted: string, amount: number, description = 'NILE BOOKS', kind: CreditKind = 'purchase') => ({ date, posted, amount, description, kind, statement: '' });
const statement = (month: string, opening: number, closing: number, txns: ReturnType<typeof bought>[]): CreditStatement => ({ month, opening, closing, amountDue: closing, minimumDue: 50, dueDate: `${month.slice(0, 5)}${String(+month.slice(5) + 1).padStart(2, '0')}-05`, card: '3333', limit: 50000, txns: txns.map(t => ({ ...t, statement: month })) });

/** Close these statements with the messages that had come by then, and look at the app on that day. */
function close(list: Sms[], statements: StatementStore, today: string) {
  const got = list.filter(s => s.receivedAt <= `${today}T12:00:00`);
  const r = freeze({ sms: got, statements, rules: { people: [], overrides: [] }, anchors: [], policy: { salary: 0 } }), used = new Set(r.consumed), state = JSON.parse(JSON.stringify(r.state)) as typeof r.state;
  const live = computeLive(got.filter(s => s.receivedAt >= windowStart(state.coverage)).map(s => ({ ...s, consumed: used.has(s.id) })), state, today);
  return { ...r, live, all: [...r.frozen, ...live.entries] };
}
const list = (entries: Entry[]) => entries.map(e => `${e.date.slice(0, 10)} ${e.merchant} ${e.amount}`).sort();

test('interest and fees of the last days are in the closed month, and not found a second time after it', () => {
  const messages = [debit('2026-10-20T10:00', 100, 9900), debit('2026-10-29T10:00', 100, 9800), debit('2026-11-02T10:00', 50, 9768.4)];
  const r = close(messages, { debit: { '2026-10': [line('2026-10-20', -100, 9900), line('2026-10-29', -100, 9800), line('2026-10-31', 38.4, 9838.4, 'interest', 'Interest'), line('2026-10-31', -20, 9818.4, 'bank_fee', 'Stamp duty')] }, credit: {} }, '2026-11-04');
  assert.deepEqual(list(r.live.entries), ['2026-11-02 Nile Books 50']);
  assert.deepEqual(list(r.all.filter(e => e.type === 'income')), ['2026-10-31 Credit interest 38.4']);
  assert.equal(r.live.balances.current.value, 9768.4);
});

test('a purchase before the end of the month that is posted after it is there once, before and after closing the next month', () => {
  const messages = [debit('2026-10-20T10:00', 100, 9900), debit('2026-10-31T22:00', 70, 9830), debit('2026-11-02T10:00', 50, 9780), debit('2026-11-20T10:00', 30, 9750), debit('2026-12-03T10:00', 10, 9740)];
  const oct = [line('2026-10-20', -100, 9900)], nov = [line('2026-11-02', -70, 9830), line('2026-11-03', -50, 9780), line('2026-11-22', -30, 9750)];
  const all = ['2026-10-20 Nile Books 100', '2026-10-31 Nile Books 70', '2026-11-02 Nile Books 50', '2026-11-20 Nile Books 30'];
  assert.deepEqual(list(close(messages, { debit: { '2026-10': oct }, credit: {} }, '2026-11-25').all), all);
  const after = close(messages, { debit: { '2026-10': oct, '2026-11': nov }, credit: {} }, '2026-12-04');
  assert.deepEqual(list(after.all), [...all, '2026-12-03 Nile Books 10']);
  assert.equal(after.live.balances.current.value, 9740);
});

test('the fee of a foreign charge that comes on the next card statement is counted once, whichever month is closed', () => {
  const messages = [card('2026-09-20T10:00', 200, 200), card('2026-10-09T10:00', 100, 300, 'Netflix.com'), card('2026-10-14T10:00', 40, 343), card('2026-11-12T10:00', 10, 353)];
  const oct = statement('2026-10', 0, 300, [bought('2026-09-20', '2026-09-21', 200), bought('2026-10-09', '2026-10-10', 100, 'Netflix.com')]);
  const nov = statement('2026-11', 300, 343, [bought('2026-10-09', '2026-10-11', 3, 'FX FEE', 'fx_fee'), bought('2026-10-14', '2026-10-15', 40)]);
  const fees = (r: ReturnType<typeof close>) => r.all.filter(e => e.category === 'Bank Fees').map(e => e.amount);
  const first = close(messages, { debit: {}, credit: { '2026-10': oct } }, '2026-10-16');
  assert.deepEqual([fees(first), first.live.balances.credit.value], [[3], 343]);
  assert.deepEqual(fees(close(messages, { debit: {}, credit: { '2026-10': oct, '2026-11': nov } }, '2026-11-15')), [3]);
});

test('a card payment made after the statement closed, but before the message about it, pays that statement', () => {
  const messages = [card('2026-09-20T10:00', 200, 200), card('2026-10-12T10:00', 40, 240), sms('2026-10-13T09:00', { kind: 'card_payment', effect: 'internal', amount: 200, card: '3333' }),
    sms('2026-10-15T12:00', { kind: 'card_statement', effect: 'info', amount: 200, card: '3333', extra: { month: 'أكتوبر 2026', dueDate: '05/11', minimumDue: 50 } }), card('2026-10-16T10:00', 10, 50)];
  const r = close(messages, { debit: {}, credit: { '2026-10': statement('2026-10', 0, 200, [bought('2026-09-20', '2026-09-21', 200)]) } }, '2026-10-17');
  assert.deepEqual([r.live.credit.statement!.paid, r.live.credit.statement!.unpaid, r.live.credit.owed, r.live.credit.currentCycle], [true, 0, 50, 50]);
});

test('closing a closed month again changes nothing', () => {
  const messages = [debit('2026-10-20T10:00', 100, 9900), debit('2026-10-29T10:00', 100, 9800), debit('2026-11-02T10:00', 50, 9750)];
  const statements = () => ({ debit: { '2026-10': [line('2026-10-20', -100, 9900), line('2026-10-29', -100, 9800)].map((t, i) => ({ ...t, ref: `FT-${i}` })) }, credit: {} });
  const a = close(messages, statements(), '2026-11-04'), b = close(messages, statements(), '2026-11-04');
  assert.deepEqual([b.frozen, b.state, b.live.entries], [a.frozen, a.state, a.live.entries]);
});

test('a message that comes twice around the last day doesn\'t leave a second payment in the live days', () => {
  const again = debit('2026-10-31T09:00', 100, 9800), messages = [debit('2026-10-20T10:00', 100, 9900), again, { ...again, id: 'again', receivedAt: '2026-10-31T09:01:00' }, debit('2026-11-02T10:00', 50, 9750)];
  const r = close(messages, { debit: { '2026-10': [line('2026-10-20', -100, 9900), line('2026-10-31', -100, 9800)] }, credit: {} }, '2026-11-04');
  assert.deepEqual(list(r.live.entries), ['2026-11-02 Nile Books 50']);
});

test('days without a statement keep what the messages said, and what the statements around them show isn\'t found again', () => {
  // October has no statement. A salary came without a message on September 30, a fee went on October 31, and the purchase of that day was posted in November
  const messages = [debit('2026-08-20T10:00', 30, 1970), debit('2026-09-20T10:00', 100, 1870), debit('2026-10-02T10:00', 50, 6820), debit('2026-10-31T10:00', 70, 6750), debit('2026-11-02T10:00', 40, 6590)];
  const sep = [line('2026-09-20', -100, 1870), line('2026-09-30', 5000, 6870, 'salary', 'Salary')], nov = [line('2026-11-03', -70, 6630), line('2026-11-04', -40, 6590)], oct = [line('2026-10-02', -50, 6820), line('2026-10-31', -120, 6700, 'bank_fee', 'Quarterly fee')];
  const r = close(messages, { debit: { '2026-09': sep, '2026-11': nov }, credit: {} }, '2026-12-03');
  const totals = (r: ReturnType<typeof close>) => r.all.reduce((t, e) => r2(t + (e.type === 'income' ? e.amount : -e.amount)), 0), r2 = (n: number) => Math.round(n * 100) / 100;
  assert.deepEqual(list(r.all).filter(x => / (100|50|70|40|30)$/.test(x)), ['2026-08-20 Nile Books 30', '2026-09-20 Nile Books 100', '2026-10-02 Nile Books 50', '2026-10-31 Nile Books 70', '2026-11-02 Nile Books 40']);
  assert.equal(r.all.filter(e => e.type === 'income').length, 1);
  assert.equal(totals(r), 6590 - 2000);
  assert.deepEqual(r.state.incomplete, ['2026-08', '2026-10']);
  const after = close(messages, { debit: { '2026-09': sep, '2026-10': oct, '2026-11': nov }, credit: {} }, '2026-12-03');
  assert.equal(totals(after), 6590 - 2000);
  assert.deepEqual(after.state.incomplete, ['2026-08']);
});

test('the account\'s own message about a card payment is its line on the statement: interest of the last day is still found once', () => {
  const messages = [debit('2026-10-18T10:00', 100, 9900), sms('2026-10-20T19:00', { kind: 'card_payment', effect: 'internal', amount: 400, card: '3333' }), sms('2026-10-20T19:01', { kind: 'account_transfer_out', effect: 'internal', amount: 400, card: '1111' }),
    debit('2026-10-29T10:00', 100, 9400), debit('2026-11-02T10:00', 50, 9388.4)];
  const oct = [line('2026-10-18', -100, 9900), line('2026-10-20', -400, 9500, 'card_payment', 'Credit card payment'), line('2026-10-29', -100, 9400), line('2026-10-31', 38.4, 9438.4, 'interest', 'Interest')];
  const r = close(messages, { debit: { '2026-10': oct }, credit: {} }, '2026-11-04');
  assert.equal(r.state.closing!.current.start, 9438.4);
  assert.deepEqual(r.all.filter(e => e.type === 'income').map(e => e.amount), [38.4]);
});
