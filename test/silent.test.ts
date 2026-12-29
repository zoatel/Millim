// Money that moves without a message, and messages that come late, twice or not at all: what the balances then say.
import { TEST_CONFIG } from './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBook, type Anchor, type Sms } from '../src/ledger/build.ts';
import { POLICY } from '../src/ledger/policy.ts';
import { useConfig } from '../src/config.ts';
import type { ParsedSms } from '../src/parser/types.ts';

let n = 0;
const sms = (receivedAt: string, parsed: ParsedSms): Sms => ({ id: `s${n++}`, receivedAt: receivedAt.length > 16 ? receivedAt : `${receivedAt}:00`, parsed: { currency: 'EGP', ...parsed } });
const debit = (at: string, amount: number, balance: number, more: Partial<ParsedSms> = {}) => sms(at, { kind: 'card_purchase', effect: 'spend', amount, card: '1111', merchant: 'Shop', balance, ...more });
const card = (at: string, amount: number, owed: number, more: Partial<ParsedSms> = {}) => sms(at, { kind: 'card_purchase', effect: 'spend', amount, card: '3333', merchant: 'Shop', availableLimit: 50000 - owed, ...more });
const send = (at: string, amount: number) => sms(at, { kind: 'instapay_out', effect: 'transfer_out', amount, card: '2222' });
const paidCard = (at: string, amount: number) => sms(at, { kind: 'card_payment', effect: 'internal', amount, card: '3333' });
const notice = (at: string, amount: number, dueDate: string) => sms(at, { kind: 'autopay_notice', effect: 'info', amount, card: '3333', extra: { dueDate } });
const book = (list: Sms[], anchors: Anchor[] = [], salary = 20000) => buildBook(list, anchors, { ...POLICY, salary });
type Book = ReturnType<typeof book>;
/** What was found without a message: name, amount, and "?" when it asks. */
const found = (b: Book) => b.entries.filter(e => e.source === 'inferred').map(e => `${e.merchant} ${e.amount}${e.needsReview ? ' ?' : ''}`);
const spent = (b: Book) => Math.round(b.entries.filter(e => e.type === 'expense').reduce((t, e) => t + e.amount, 0) * 100) / 100;

test('a card payment announced in December for January is paid in January, on both sides', () => {
  const b = book([debit('2026-12-28T10:00', 10, 9000), card('2026-12-29T10:00', 50, 4050), notice('2026-12-30T16:00', 4000, '05/01'), card('2027-01-05T10:00', 60, 110), debit('2027-01-06T10:00', 20, 4980)]);
  assert.deepEqual(found(b), ['Credit card autopay 4000']);
  assert.equal(spent(b), 140);
});

test('a bill that no message shows until weeks after its day is still that bill, not spending', () => {
  const b = book([debit('2026-09-01T10:00', 10, 9000), notice('2026-09-02T16:00', 4000, '05/09'), debit('2026-09-28T10:00', 20, 4980)]);
  assert.deepEqual(found(b), ['Credit card autopay 4000']);
});

test('a card statement paid without any message is known by its exact amount; any other amount is asked about', () => {
  const statement = sms('2026-10-15T12:00', { kind: 'card_statement', effect: 'info', amount: 3210.55, card: '3333', extra: { month: 'أكتوبر 2026', dueDate: '05/11', minimumDue: 160 } });
  const list = (balance: number) => [debit('2026-10-14T10:00', 10, 9000), statement, debit('2026-11-04T10:00', 20, balance)];
  assert.deepEqual(found(book(list(8980 - 3210.55))), ['Credit card payment 3210.55']);
  assert.deepEqual(found(book(list(8980 - 3000))), ['Debit (no SMS) 3000 ?']);
});

test('a salary, a quarterly fee and interest in the same gap are three things', () => {
  assert.deepEqual(found(book([debit('2026-09-24T10:00', 10, 9000), debit('2026-09-30T10:00', 20, 8980 + 20000 - 120 + 14.37)])).sort(), ['Interest / small credit 14.37', 'Quarterly administration fee 120', 'Salary 20000']);
});

test('an account fee is only known by its amount at the end of a month', () => {
  assert.deepEqual(found(book([debit('2026-09-27T10:00', 10, 9000), debit('2026-09-29T10:00', 20, 8860)])), ['Quarterly administration fee 120']);
  assert.deepEqual(found(book([debit('2026-09-10T10:00', 10, 9000), debit('2026-09-14T10:00', 20, 8860)])), ['Debit (no SMS) 120 ?']);
});

test('the same salary twice in two weeks, and a round amount from nowhere, are questions', () => {
  assert.deepEqual(found(book([debit('2026-09-24T10:00', 10, 9000), debit('2026-09-26T10:00', 20, 28980), debit('2026-10-02T10:00', 20, 48960)])), ['Salary 20000', 'Deposit (no SMS) 20000 ?']);
  assert.deepEqual(found(book([debit('2026-09-10T10:00', 10, 9000), debit('2026-09-12T10:00', 20, 9180)])), ['Deposit (no SMS) 200 ?']);
});

test('a salary text that comes after a balance already showed it is the same salary', () => {
  const b = book([debit('2026-09-24T10:00', 10, 9000), sms('2026-09-26T09:00', { kind: 'salary', effect: 'income', amount: 20000, card: '1111', merchant: 'Salary' }), debit('2026-09-27T10:00', 20, 28980)], [{ account: 'current', at: '2026-09-25T20:00', value: 29000 }]);
  assert.deepEqual(b.entries.filter(e => e.type === 'income').map(e => [e.amount, e.source]), [[20000, 'sms']]);
  assert.equal(b.balances.current.value, 28980);
});

test('a card payment text that comes after both balances showed it is the same payment', () => {
  const b = book([debit('2026-09-01T10:00', 10, 9000), card('2026-09-01T11:00', 50, 4050), notice('2026-09-02T16:00', 4000, '05/09'), card('2026-09-04T10:00', 60, 110), debit('2026-09-04T12:00', 20, 4980), paidCard('2026-09-05T09:00', 4000), debit('2026-09-06T12:00', 20, 4960), card('2026-09-06T13:00', 10, 120)]);
  assert.deepEqual(b.entries.filter(e => e.type === 'transfer').map(e => [e.amount, e.source]), [[4000, 'sms']]);
  assert.deepEqual(found(b), []);
});

test('a card paid from somewhere else doesn\'t touch the account', () => {
  const b = book([debit('2026-09-01T10:00', 10, 9000), card('2026-09-01T11:00', 50, 4050), paidCard('2026-09-03T09:00', 4000), card('2026-09-03T12:00', 60, 110), debit('2026-09-04T12:00', 20, 8980)]);
  assert.deepEqual(found(b), []);
  assert.deepEqual([b.balances.current.value, b.balances.credit.value], [8980, 110]);
});

test('a card payment the bank holds twice for a few hours is not a second one', () => {
  const b = book([debit('2026-09-01T10:00', 10, 9000), card('2026-09-01T11:00', 50, 4050), paidCard('2026-09-03T09:00', 3000), debit('2026-09-03T12:00', 20, 2980), debit('2026-09-04T12:00', 30, 5950)]);
  assert.deepEqual(found(b), []);
  assert.equal(b.balances.current.value, 5950);
});

test('a purchase in dollars with the debit card is spending, at what it took from the account', () => {
  const b = book([debit('2026-09-01T10:00', 10, 9000), debit('2026-09-03T10:00', 10, 8495, { currency: 'USD', merchant: 'WEB HOST' })]);
  assert.deepEqual([spent(b), found(b)], [515, []]);
});

test('a dollar charge and a card payment between two balances are told apart by the last rate', () => {
  const b = book([card('2026-09-01T10:00', 100, 4100), card('2026-09-02T10:00', 10, 4600, { currency: 'USD', merchant: 'WEB HOST' }), notice('2026-09-03T16:00', 4000, '05/09'), card('2026-09-06T10:00', 20, 1610, { currency: 'USD', merchant: 'WEB HOST' })]);
  assert.deepEqual(b.entries.filter(e => e.type === 'expense').map(e => e.amount), [100, 500, 1010]);
  assert.deepEqual(found(b), ['Credit card autopay 4000']);
});

test('the same message twice counts once', () => {
  const b = book([debit('2026-09-01T10:00', 10, 9000), debit('2026-09-02T10:00', 100, 8900, { occurredAt: '2026-09-02T10:00' }), debit('2026-09-02T10:09', 100, 8900, { occurredAt: '2026-09-02T10:00' }), debit('2026-09-03T10:00', 100, 8800, { occurredAt: '2026-09-03T10:00' })]);
  assert.deepEqual([spent(b), found(b)], [210, []]);
});

test('messages that come hours late, or with no time in them, go where their balances fit', () => {
  const late = book([debit('2026-09-01T10:00', 10, 9000), debit('2026-09-02T12:00', 50, 8850, { occurredAt: '2026-09-02T12:00' }), debit('2026-09-02T18:00', 100, 8900, { occurredAt: '2026-09-02T11:00' }), debit('2026-09-03T10:00', 20, 8830)]);
  assert.deepEqual([spent(late), found(late), late.balances.current.value], [180, [], 8830]);
  const untimed = book([debit('2026-09-01T10:00', 10, 9000), debit('2026-09-02T12:00', 50, 9250, { occurredAt: '2026-09-02T12:00' }), sms('2026-09-02T20:00', { kind: 'refund', effect: 'refund', amount: 300, card: '1111', merchant: 'Shop', balance: 9300 }), debit('2026-09-03T10:00', 20, 9230)]);
  assert.deepEqual([spent(untimed), found(untimed)], [-220, []]);
});

test('a purchase before midnight belongs to its own day, whenever its message comes', () => {
  const b = book([debit('2026-10-31T10:00', 10, 9000), debit('2026-11-01T00:02', 40, 8960, { occurredAt: '2026-10-31T23:58' })]);
  assert.equal(b.entries.at(-1)!.date, '2026-10-31T23:58');
});

test('a fee the bank didn\'t take isn\'t counted', () => {
  assert.equal(spent(book([debit('2026-09-01T10:00', 10, 9000), send('2026-09-02T10:00', 100), debit('2026-09-03T10:00', 20, 8880)])), 130);
  // on the card it can come days later: given up after ten
  const b = (at: string) => book([card('2026-09-01T10:00', 10, 10), card('2026-09-02T10:00', 100, 110, { merchant: 'Netflix.com' }), card(at, 20, 130)]).entries.some(e => e.source === 'fee');
  assert.deepEqual([b('2026-09-05T10:00'), b('2026-09-14T10:00')], [true, false]);
});

test('the fee of a withdrawal that was given back comes back as a fee, not as interest', () => {
  const atm = { kind: 'atm_withdrawal', effect: 'cash_withdrawal', merchant: 'OTHER BANK 12' } as const;
  const b = book([debit('2026-09-10T10:00', 10, 9000), debit('2026-09-11T10:00', 500, 8495, atm), sms('2026-09-11T10:05', { kind: 'refund', effect: 'refund', amount: 500, card: '1111', merchant: 'OTHER BANK 12', balance: 8995 }), debit('2026-09-11T12:00', 20, 8980)]);
  assert.deepEqual([spent(b), found(b)], [30, ['ATM fee -5']]);
});

test('a bank without these fees has none', () => {
  useConfig({ ...TEST_CONFIG, fees: { ...TEST_CONFIG.fees, instapay: { percent: 0, min: 0, max: 0 }, otherBankAtm: 0, foreignPercent: 0, cardInsurance: 0, knownFees: [] } });
  try {
    const b = book([debit('2026-09-28T10:00', 10, 9000), send('2026-09-28T11:00', 1000), debit('2026-09-29T10:00', 500, 7500, { kind: 'atm_withdrawal', effect: 'cash_withdrawal', merchant: 'OTHER BANK 12' }), card('2026-09-29T11:00', 10, 10), card('2026-09-29T12:00', 100, 110, { merchant: 'Netflix.com' }), card('2026-10-03T12:00', 5, 140), debit('2026-10-03T13:00', 5, 7375)]);
    assert.deepEqual([b.entries.filter(e => e.source === 'fee'), found(b).sort()], [[], ['Card charge (no SMS) 25 ?', 'Debit (no SMS) 120 ?']]);
  } finally { useConfig(TEST_CONFIG); }
});

test('a new credit limit isn\'t a payment', () => {
  const up = sms('2026-09-05T10:00', { kind: 'limit_change', effect: 'info', amount: 60000, card: '3333' } as unknown as ParsedSms);
  const b = book([card('2026-09-01T10:00', 10, 1000), card('2026-09-02T10:00', 10, 1010), up, card('2026-09-06T10:00', 40, 1050 - 10000)]);
  assert.deepEqual([found(b), b.balances.credit.value], [[], 1050]);
});

test('interest earned before the money was spent is interest, however little is left', () => {
  assert.deepEqual(found(book([debit('2026-09-01T10:00', 10, 9000), debit('2026-09-02T10:00', 10, 8991.75), debit('2026-09-03T10:00', 8980, 13.5)], [], 0)), ['Interest / small credit 1.75', 'Interest / small credit 1.75']);
});

test('a payment whose message got lost isn\'t two bank fees with some interest on top', () => {
  const lost = (day: string, back: string, left: number) => found(book([debit(`${day}T10:00`, 10, 40000), debit(`${back}T10:00`, 10, left)], [], 0));
  assert.deepEqual(lost('2026-05-27', '2026-05-29', 39803.91), ['Debit (no SMS) 186.09 ?']);
  assert.deepEqual(lost('2026-05-27', '2026-05-29', 39890), ['Minimum balance fee 100']);
  assert.deepEqual(lost('2026-06-29', '2026-07-01', 39923.23), ['Minimum balance fee 100', 'Interest / small credit 33.23']);
});

test('a card payment that says only its day, and comes days late after newer messages, was made on that day', () => {
  const day = { occurredAt: '2026-09-08T00:00' }, at = '2026-09-10T13:00';   // the others came late too, but say their minute
  const b = book([debit('2026-09-07T10:00', 10, 9000), card('2026-09-07T11:00', 50, 1000), card('2026-09-09T15:29', 60, 760), debit('2026-09-09T15:30', 20, 8680),
    sms(at, { kind: 'card_payment', effect: 'internal', amount: 300, card: '3333', ...day }), sms(at, { kind: 'account_transfer_out', effect: 'internal', amount: 300, card: '1111', ...day }),
    card('2026-09-10T16:00', 40, 800), debit('2026-09-11T10:00', 30, 8650)]);
  assert.deepEqual([found(b), b.balances.current.value, b.balances.credit.value], [[], 8650, 800]);
  const evening = book([debit('2026-09-07T10:00', 10, 9000), debit('2026-09-08T23:28', 20, 8680), sms(at, { kind: 'account_transfer_out', effect: 'internal', amount: 300, card: '1111', ...day }), debit('2026-09-11T10:00', 30, 8650)]);
  assert.deepEqual([found(evening), evening.balances.current.value], [[], 8650]);
});
