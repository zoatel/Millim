// Statement lines → entries: whatever the line, the entries add up to the bank's amount, on the right side, under the right name.
import './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creditPages, debitPages, toPdfItems, type CardLine, type CardOptions, type Item, type Line } from './fakeStatements.ts';
import { layoutPage } from '../src/statements/pdfLayout.ts';
import { combineStatements, readStatement } from '../src/statements/read.ts';
import { creditStatementEntries, debitStatementEntries } from '../src/statements/toEntries.ts';
import type { Rules } from '../src/ledger/rules.ts';

const text = (pages: Item[][]) => pages.map(p => layoutPage(toPdfItems(p))).join('\f'), r2 = (n: number) => Math.round(n * 100) / 100;
const RULES: Rules = { people: [{ label: 'My wallet', match: ['TeldaN'], as: 'wallet' }, { label: 'Dad', match: ['OMAR EXAMPLE PERSON'], as: 'family' }], overrides: [] } as unknown as Rules;
const month = (rows: Line[], m = '2026-03') => readStatement('x', text(debitPages(`${m}-01`, `${m}-28`, 90000, rows)));
const entriesOf = (rows: Line[], m?: string) => { const f = month(rows, m); assert.equal(f.problem, undefined); return debitStatementEntries(f.periods![0].txns, 'current', RULES); };
const one = (amount: number, words: string[], date = '2026-03-05') => entriesOf([{ date, amount, text: words }], date.slice(0, 7));
const REF = 'FT26001AAAA\\BNK', CARD = ['Purchase With Card -', '5264390000001111'];
const names = (e: ReturnType<typeof one>) => e.map(x => [x.type, x.merchant, x.amount]);

test('every wording, as money out and as money in: the entries add up to the bank\'s amount', () => {
  const wordings: string[][] = [
    [`POS PURCHASE ${REF}`, 'TEST CAFE CAIRO EG', ...CARD], [`IPN Outward ${REF} Payee`, 'Name: MONA TEST SAMPLE Payer Name: TEST', 'OWNER NAME Living Expenses'],
    [`IPN Outward ${REF} Payee`, 'Name: TeldaN Payer Name: TEST', 'OWNER NAME'], [`IPN Outward ${REF} Payee`, 'Name: OMAR EXAMPLE PERSON Payer Name: TEST', 'OWNER NAME'],
    [`IPN P2M Outward ${REF}`, 'Payee Name: NILE BOOKS Payer Name: TEST', 'OWNER NAME'], [`ATM WITHDRAWAL ${REF}`, 'CIB TEST UNIT CAIRO', 'ATM ID # 12345678 CARD#', '5264390000001111'],
    [`ATM WITHDRAWAL ${REF}`, 'OTHER BANK CAIRO', 'ATM ID # 12345678 CARD#', '5264390000001111'], [`Fees Account Transfer ${REF}`, 'Minimum Balance Fees'], [`Account Transfer ${REF}`, 'ATM OFF US FEES'], [`Account Transfer ${REF}`, 'Debit Interest'], [`Some New Wording ${REF}`]];
  for (const words of wordings) for (const amount of [-300.5, -355, -300, -20005, 300.5, 355]) {
    const e = one(amount, words), out = r2(e.reduce((t, x) => t + (x.type === 'income' ? -x.amount : x.amount), 0));
    assert.equal(out, -amount, `${words.join(' ')} ${amount}: ${JSON.stringify(names(e))}`);
    assert.ok(e.every(x => x.type !== 'transfer'), words[0]);
  }
  for (const words of [[`IPN Inward ${REF}`, 'PayerMobNo:00201000000000 Payer', 'Name: MONA TEST SAMPLE Living Exp'], [`Inward ACH ${REF}`, 'Funds B/O 12345 SOME COMPANY'], [`Account Transfer ${REF}`, 'Credit Interest'], [`Account Transfer ${REF}`, 'SALARY MAR 2026']])
    assert.deepEqual(one(700.25, words).map(x => [x.type, x.amount]), [['income', 700.25]], words.join(' '));
});

test('InstaPay: the fee is split out, there was none before April 2025, and a returned transfer brings back what it took', () => {
  const sent = [`IPN Outward ${REF} Payee`, 'Name: MONA TEST SAMPLE Payer Name: TEST', 'OWNER NAME Living Expenses'];
  assert.deepEqual(names(one(-200.5, sent)), [['expense', 'Mona Test Sample', 200], ['expense', 'InstaPay fee', 0.5]]);
  assert.deepEqual(names(one(-200.5, sent, '2025-03-05')), [['expense', 'Mona Test Sample', 200.5]]);
  assert.deepEqual(names(one(200, sent)), [['expense', 'Mona Test Sample', -200]]);
  const taken = one(-150, [`IPN Inward ${REF}`, 'PayerMobNo:00201000000000 Payer', 'Name: MONA TEST SAMPLE Living Exp']);
  assert.deepEqual(names(taken), [['expense', 'Mona Test Sample', 150]]);
});

test('names: the purpose isn\'t part of the person, and a refund from a shop has the shop\'s name', () => {
  const from = (name: string) => one(100, [`IPN Inward ${REF}`, 'PayerMobNo:00201000000000 Payer', `Name: ${name}`])[0].merchant;
  assert.equal(from('MONA TEST SAMPLE Donations'), 'Mona Test Sample');
  assert.equal(from('A VERY LONG NAME CUT TO Anything at'), 'A Very Long Name Cut To');       // the bank cuts names to 23 letters
  assert.equal(from('علي تجربة مثال نفقات المعيشة'), 'علي تجربة مثال');
  assert.equal(from('RENTA SAMPLE GIFTY'), 'Renta Sample Gifty');
  assert.deepEqual(names(one(80, [`IPN P2M Refund ${REF}`, 'Payer Name: NILE BOOKS Pur'])), [['expense', 'Nile Books', -80]]);
});

test('two salary lines are "extra pay" only when both name the same month', () => {
  const pay = (date: string, words: string): Line => ({ date, amount: 9000, text: [`Account Transfer ${REF}`, words] });
  assert.deepEqual(entriesOf([pay('2026-03-02', 'SALARY'), pay('2026-03-25', 'SALARY')]).map(e => e.merchant), ['Salary', 'Salary']);
  assert.deepEqual(entriesOf([pay('2026-03-02', 'SALARY MAR 2026'), pay('2026-03-25', 'SALARY MAR 2026')]).map(e => e.merchant), ['Salary', 'Extra pay']);
});

const card = (rows: [number, string][], o?: CardOptions, opening = 1000) => readStatement('c', text(creditPages('2026-03', opening, rows.map(([amount, words]): CardLine => ({ date: '2026-03-04', posted: '2026-03-05', amount, text: words })), o)));
test('card lines: what each one is, with refunds, reversed fees and payments on the right side', () => {
  const f = card([[60, 'TEST COFFEE'], [-60, 'TEST COFFEE'], [500, 'ANNUAL FEE'], [-500, 'Reverse ANNUAL FEE'], [100, 'LATE PAYMENT FEES'], [40, 'INTEREST CHARGES'], [300, 'CASH ADVANCE CAIRO'], [-900, 'PAYMENT RECEIVED - THANK YOU'], [200, 'SOME SHOP AMSTERDAM NL'], [6, 'FOREIGN EXCHANGE FEES']]);
  assert.equal(f.problem, undefined);
  const e = creditStatementEntries(f.credit!, 'credit');
  assert.deepEqual(e.map(x => [x.type, x.category, x.amount]), [['expense', e[0].category, 60], ['expense', e[0].category, -60], ['expense', 'Bank Fees', 500], ['expense', 'Bank Fees', -500], ['expense', 'Bank Fees', 100], ['expense', 'Bank Fees', 40], ['expense', 'Cash', 300], ['transfer', 'Transfer', 900], ['expense', e[8].category, 200], ['expense', 'Bank Fees', 6]]);
  assert.notEqual(e[0].category, 'Bank Fees');                                                 // a place that ends in COFFEE isn't a fee
  assert.equal(e[2].merchant, e[3].merchant);                                                  // so the two cancel
  assert.match(e[9].note ?? '', /3%/);
});

test('a card statement one piastre out is refused, and money the bank owes you is not an amount due', () => {
  const rows = text(creditPages('2026-03', 1000, [{ date: '2026-03-04', posted: '2026-03-05', amount: 35.51, text: 'TEST CAFE' }]));
  assert.match(readStatement('x', rows.replace(/ 35\.51$/m, ' 35.52')).problem ?? '', /doesn't add up/);
  const over = card([[-1250, 'PAYMENT RECEIVED - THANK YOU']], { commas: true });
  assert.deepEqual([over.credit![0].closing, over.credit![0].amountDue], [-250, 0]);
});

test('one month that can\'t be used doesn\'t lose the others, and says why', () => {
  const buy = (m: string): Line[] => [{ date: `${m}-05`, amount: -100, text: [`POS PURCHASE ${REF}`, 'TEST CAFE CAIRO EG', ...CARD] }];
  const jan = text(debitPages('2026-01-01', '2026-01-31', 1000, buy('2026-01'))), feb = text(debitPages('2026-02-01', '2026-02-28', 900, buy('2026-02'))), mar = text(debitPages('2026-03-01', '2026-03-31', 800, buy('2026-03')));
  const f = readStatement('x', [jan, feb.replace('100.00  ', '170.00  '), mar].join('\f'));
  assert.deepEqual([f.problem, f.months], [undefined, ['2026-01', '2026-03']]);
  assert.match(f.left!, /^Left out: February 2026: /);
  const usd = readStatement('y', [jan, text(debitPages('2026-01-01', '2026-01-31', 50, buy('2026-01'), { account: '100000007777', currency: 'USD' }))].join('\f'));
  assert.deepEqual([usd.problem, usd.lines], [undefined, 1]);
  assert.match(usd.left!, /USD/);
  // a new account starts at zero inside a month, and that month counts
  const fresh = combineStatements([readStatement('z', text(debitPages('2026-01-14', '2026-01-31', 0, [{ date: '2026-01-15', amount: 500, text: [`Some New Wording ${REF}`] }])))]);
  assert.deepEqual([Object.keys(fresh.debit), fresh.notes.length], [['2026-01'], 1]);
});
