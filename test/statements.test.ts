// Fixtures copy CIB's statement layout (column positions matter) with made-up names and amounts.
import './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCibDebitStatement } from '../src/statements/cibDebit.ts';
import { parseCibCreditStatement } from '../src/statements/cibCredit.ts';
import { debitStatementEntries, creditStatementEntries } from '../src/statements/toEntries.ts';
import { mergeLedgers, markReimbursements } from '../src/ledger/merge.ts';
import type { Entry } from '../src/ledger/build.ts';

const pad = (s: string, col: number) => s.padEnd(col);
// debit amount ends at col ~100, credit at ~125, balance at ~150
const line = (date: string, text: string, debit?: string, credit?: string, bal?: string) => {
  let l = pad(`   ${date}                         ${text}`, 100 - (debit?.length ?? 0)) + (debit ?? '');
  if (credit) l = pad(l, 125 - credit.length) + credit;
  if (bal) l = pad(l, 150 - bal.length) + bal;
  return l;
};
const cont = (t: string) => `                                   ${t}`;

const DEBIT = [
  pad('   31DEC25                         OPENING BALANCE', 140) + '1,000.00',
  line('01JAN26', 'POS PURCHASE FT26001AAAA\\BNK', '100.00'),
  cont('TEST CAFE CAIRO EG Purchase With'), cont('Card - 5264390000001111'),
  line('02JAN26', 'IPN Outward FT26002BBBB\\BNK Payee', '200.50'),
  cont('Name: TeldaN Payer Name: TEST'), cont('OWNER NAME Living Expenses'),
  '* Post value dated amounts must not be utilized prior to their maturity dates.',
  '   Name:          Someone',
  line('03JAN26', 'IPN Outward FT26003CCCC\\BNK Payee', '300.50'),
  cont('Name: TEST FRIEND Payer Name: TEST'), cont('OWNER NAME'),
  line('25JAN26', 'Account Transfer FT26025DDDD\\BNK', undefined, '15,000.00'),
  cont('SALARY JAN 2026'),
  line('26JAN26', 'Fees Account Transfer', '100.00'),
  cont('FT26026EEEE\\BNK Minimum Balance'), cont('Fees'),
  line('27JAN26', 'IPN Inward FT26027FFFF\\BNK', undefined, '100.25', '15,198.75'),
  cont('PayerMobNo:0020100 Payer'), cont('Name: TEST FRIEND Living Exp'),
  '                                   CLOSING BALANCE                                                                                              15,198.75',
  '      1,000.00 CR                  4                              700.50            2                 15,100.25                 15,198.75 CR',
].join('\n');

test('debit statement: amounts by column, multi-line blocks across a page break, monthly summary', () => {
  const { txns, summaries, opening } = parseCibDebitStatement(DEBIT);
  assert.equal(opening, 1000);
  assert.deepEqual(txns.map(t => [t.kind, t.amount]), [
    ['card_purchase', -100], ['instapay_out', -200.5], ['instapay_out', -300.5], ['salary', 15000], ['bank_fee', -100], ['instapay_in', 100.25]]);
  assert.equal(txns[0].merchant, 'TEST CAFE CAIRO');
  assert.equal(txns[1].counterparty, 'TeldaN');
  assert.equal(txns[1].fee, 0.5);
  assert.equal(txns[5].balance, 15198.75);
  assert.deepEqual(summaries[0], { opening: 1000, debitCount: 4, debits: 700.5, creditCount: 2, credits: 15100.25, closing: 15198.75 });
});

test('debit statement entries: own wallet, unknown person, fees split out, salary', () => {
  const rules = { people: [{ match: 'TeldaN', as: 'wallet' as const, label: 'Telda' }], overrides: [] };
  const e = debitStatementEntries(parseCibDebitStatement(DEBIT).txns, 'current', rules);
  const pick = (m: string) => e.find(x => x.merchant === m)!;
  assert.equal(pick('Telda top-up').category, 'Wallet top-ups');
  assert.equal(pick('Telda top-up').amount, 200);
  assert.equal(pick('Test Friend').category, 'Sent via InstaPay');
  assert.equal(e.filter(x => x.merchant === 'InstaPay fee').length, 2);
  assert.equal(pick('Salary').category, 'Salary');
  assert.equal(pick('Minimum balance fee').category, 'Bank Fees');
});

const CREDIT = [
  '  Total Amount Due                          1100.00',
  '  Minimum Payment Due                       100.00',
  '  Payment Due Date                          2026-09-05',
  '                                   Aug-26                   OPENING BALANCE                                   500.00',
  '  21-07                            22-07                    APPLE.COM BILL CORK                            999.99',
  '  21-07                            22-07                    FOREIGN EXCHANGE FEES                           29.99',
  '  23-07                            24-07                    Uber Downtown                                  70.01',
  '  00-00                            00-00                    USD1,68                                          .00',
  '  01-08                            01-08                    PAYMENT RECEIVED INTERNET                    500.00 CR',
  '  01-08                            01-08                    INSURANCE FEE -SOLIDARITY                       25.00',
  '                                   Aug-26                   CLOSING BALANCE                                1124.99',
].join('\n');

test('credit statement: lines, CR, FX fee linked to its charge, closing reconciles', () => {
  const [s] = parseCibCreditStatement(CREDIT);
  assert.equal(s.month, '2026-08');
  assert.equal(s.dueDate, '2026-09-05');
  assert.equal(Math.round((s.opening + s.txns.reduce((t, x) => t + x.amount, 0)) * 100) / 100, s.closing);
  const e = creditStatementEntries([s], 'credit');
  assert.equal(e.find(x => x.amount === 999.99)!.merchant, 'Apple (App Store)');     // naming one Apple price is a person's place rule
  assert.equal(e.find(x => x.merchant === 'Foreign exchange fee')!.note, '3% on Apple (App Store)');
  assert.equal(e.find(x => x.merchant === 'Credit card payment')!.type, 'transfer');
  assert.equal(e.find(x => x.merchant === 'Card insurance (solidarity)')!.category, 'Bank Fees');
});

const E = (id: string, p: Partial<Entry>): Entry => ({ id, date: '2026-10-01', account: 'current', type: 'expense', amount: 0, currency: 'EGP', merchant: 'X', category: 'Groceries', source: 'sms', needsReview: false, ...p });

test('merge: statement wins inside its period, takes the SMS time, late-posted SMS kept', () => {
  const st = [{ ...E('', { date: '2026-10-05', amount: 100, merchant: 'Shop', source: 'statement' }) }];
  const sms = [
    E('a', { date: '2026-10-02T13:45', amount: 100, merchant: 'Shop' }),       // posted 3 days later → matched
    E('b', { date: '2026-10-29T08:00', amount: 65, merchant: 'Cafe' }),        // posted in November → kept
    E('c', { date: '2026-11-03T09:00', amount: 40, merchant: 'Cafe' }),        // after the statement → kept
    E('d', { date: '2026-10-10T10:00', amount: 5, merchant: 'Uber' }),         // reversed hold → dropped
  ];
  const { entries, stats } = mergeLedgers(st, sms, [{ account: 'current', until: '2026-10-31' }]);
  assert.deepEqual(entries.map(e => [e.date, e.amount]), [['2026-10-02T13:45', 100], ['2026-10-29T08:00', 65], ['2026-11-03T09:00', 40]]);
  assert.equal(stats.enrichedWithTime, 1);
});

test('pay-back: exact non-round amount received after an expense nets it out', () => {
  const list = [E('g', { date: '2026-10-02', amount: 2410.2, merchant: 'Corner Market' }),
    E('f', { date: '2026-10-04', type: 'income', amount: 2410.2, merchant: 'Father', category: 'Family' }),
    E('r', { date: '2026-10-05', type: 'income', amount: 200, merchant: 'Friend', category: 'Received via InstaPay' })];
  assert.equal(markReimbursements(list), 1);
  assert.deepEqual([list[1].type, list[1].amount, list[1].category], ['expense', -2410.2, 'Groceries']);
  assert.equal(list[2].type, 'income');
});

test('closing with only one kind of statement: a debit-only user, or a card with no account', async () => {
  const { freeze } = await import('../src/close/freeze.ts');
  const { computeLive, windowStart } = await import('../src/live/compute.ts');
  const { useConfig } = await import('../src/config.ts');
  const { TEST_CONFIG } = await import('./setup.ts');
  const rules = { people: [], overrides: [] };
  const { txns } = parseCibDebitStatement(DEBIT);
  const [card] = parseCibCreditStatement(CREDIT);
  try {
    useConfig({ ...TEST_CONFIG, accounts: TEST_CONFIG.accounts.map(a => (a.kind === 'credit' ? { ...a, numbers: [] } : a)) });
    const debitOnly = freeze({ sms: [], statements: { debit: { '2026-01': txns }, credit: {} }, rules, anchors: [] });
    assert.deepEqual(debitOnly.coverage, { current: '2026-01-31' });
    assert.ok(debitOnly.stats.typical > 0);                       // no card to wait for: January is a full month
    assert.equal(windowStart(debitOnly.coverage), '2026-01-17');
    assert.equal(computeLive([], debitOnly.state).credit.statement, undefined);
    // the same month for someone who has a card but hasn't closed it: no usual month yet, and all card messages still count
    useConfig(TEST_CONFIG);
    const half = freeze({ sms: [], statements: { debit: { '2026-01': txns }, credit: {} }, rules, anchors: [] });
    assert.deepEqual([half.stats.typical, windowStart(half.coverage)], [0, '2000-01-01']);
    const cardOnly = freeze({ sms: [], statements: { debit: {}, credit: { [card.month]: card } }, rules, anchors: [] });
    assert.deepEqual(Object.keys(cardOnly.coverage), ['credit']);
    assert.throws(() => freeze({ sms: [], statements: { debit: {}, credit: {} }, rules, anchors: [] }), /at least one statement/);
  } finally { useConfig(TEST_CONFIG); }
});
