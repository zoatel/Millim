// The statement reader against made-up statements: many random ones, then each awkward case on its own.
import './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutPage, toItems } from '../src/statements/pdfLayout.ts';
import { pdf } from './fakePdf.ts';
import { closingDay, combineStatements, findSalary, readStatement } from '../src/statements/read.ts';
import { parseCibDebitStatement, plainDescription } from '../src/statements/cibDebit.ts';
import { debitStatementEntries } from '../src/statements/toEntries.ts';
import { freeze, incompleteMonths, plansFromStatements } from '../src/close/freeze.ts';
import { computeLive, missingDays } from '../src/live/compute.ts';
import { config, hasCard } from '../src/config.ts';
import { creditPages, debitPages, lines, monthEnd, random, same, toPdfItems, type CardLine, type DebitOptions, type Item, type Line } from './fakeStatements.ts';

const text = (pages: Item[][]) => pages.map(p => layoutPage(toPdfItems(p))).join('\n');
const total = (l: { amount: number }[], from = 0) => Math.round(l.reduce((t, x) => t + x.amount, from) * 100) / 100;
const buy = (date: string, amount: number, posted = date, label = 'TEST CAFE CAIRO'): CardLine => ({ date, posted, amount, text: label });
/** Months in a row, each opening where the last one closed. */
function account(seed: number, months: string[], o: DebitOptions = {}, opening = 5000) {
  const rnd = random(seed), made: Record<string, Line[]> = {}, texts: Record<string, string> = {}; let bal = opening;
  for (const m of months) { made[m] = lines(rnd, `${m}-01`, monthEnd(m), rnd.int(0, 45), o.card); texts[m] = text(debitPages(`${m}-01`, monthEnd(m), bal, made[m], o)); bal = total(made[m], bal); }
  return { made, texts, closing: bal };
}

test('300 random account statements: every line, amount and date read exactly, whatever the columns', () => {
  let seen = 0, unproven = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const rnd = random(seed), months = ['2025-11', '2025-12', '2026-01'].slice(0, rnd.int(1, 3));
    // the bank's own columns, then the same table drawn narrower, wider or shifted
    const columns = rnd.pick<[number, number, number]>([[424, 486, 569], [424, 486, 569], [465, 530, 590], [340, 385, 480], [450, 520, 600]]);
    const { made, texts } = account(seed * 7, months, { columns, noSummary: seed % 9 === 0 }, rnd.int(-300, 4000));
    const f = readStatement('x', Object.values(texts).join('\n'));
    // other columns and no totals from the bank: used only when several balances prove which column is which
    if (f.problem && seed % 9 === 0 && columns[0] !== 424) { unproven++; continue; }
    assert.equal(f.problem, undefined, `seed ${seed}: ${f.problem}`);
    assert.deepEqual(f.periods!.flatMap(p => p.txns).map(same), months.flatMap(m => made[m]).map(same), `seed ${seed}`);
    seen += f.lines;
  }
  assert.ok(seen > 5000 && unproven < 8, `${seen} lines, ${unproven} files`);
});

test('a wrong figure is never accepted: change one amount and the file is refused', () => {
  let refused = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const { made, texts } = account(seed, ['2026-03']);
    if (!made['2026-03'].length) continue;
    const rows = texts['2026-03'].split('\n'), i = rows.findIndex(l => /^\s+\d{2}MAR26/.test(l));
    rows[i] = rows[i].replace(/(\d)(\.\d{2})/, (_, d, c) => `${(+d + 1) % 10}${c}`);
    assert.match(readStatement('x', rows.join('\n')).problem ?? '', /doesn't add up/, `seed ${seed}`); refused++;
    // and a line that's gone is noticed too
    assert.match(readStatement('x', texts['2026-03'].split('\n').filter((_, k) => k !== i).join('\n')).problem ?? '', /doesn't add up/);
  }
  assert.ok(refused > 40);
});

test('files in any order, overlapping, one month or many: the same history', () => {
  const months = ['2026-01', '2026-02', '2026-03', '2026-04'], { made, texts } = account(5, months);
  const read = (...ms: string[]) => readStatement(ms.join(), ms.map(m => texts[m]).join('\n'));
  const want = months.map(m => [m, made[m].map(same)]);
  for (const files of [[read(...months)], [read('2026-04'), read('2026-01'), read('2026-03'), read('2026-02')], [read('2026-01', '2026-02', '2026-03'), read('2026-02', '2026-03', '2026-04')], [read(...months), read(...months)]]) {
    const c = combineStatements(files);
    assert.deepEqual(Object.entries(c.debit).sort().map(([m, l]) => [m, l.map(same)]), want);
    assert.deepEqual(c.notes, []);
  }
  assert.match(combineStatements([read('2026-01'), read('2026-04')]).notes.join(), /February 2026 and March 2026 are missing from your account statements/);
  assert.deepEqual(combineStatements([read('2026-04')], {}, { debit: ['2026-01', '2026-02', '2026-03'] }).notes, []);
});

test('a month with no transactions still counts, and a part month is left out until it is whole', () => {
  const empty = readStatement('x', text(debitPages('2026-02-01', '2026-02-28', 700, [])));
  assert.equal(empty.problem, undefined);
  assert.deepEqual(combineStatements([empty]).debit, { '2026-02': [] });
  assert.deepEqual(freeze({ sms: [], statements: { debit: { '2026-02': [] }, credit: {} }, rules: { people: [], overrides: [] }, anchors: [] }).coverage, { current: '2026-02-28' });
  // statements that run from the 15th to the 14th: together they make whole months in the middle
  const rnd = random(3); let bal = 900; const parts: Line[][] = [];
  const files = [['2026-01-15', '2026-02-14'], ['2026-02-15', '2026-03-14'], ['2026-03-15', '2026-04-14']].map(([a, b]) => { const l = lines(rnd, a, b, 20); parts.push(l); const f = readStatement(a, text(debitPages(a, b, bal, l))); bal = total(l, bal); return f; });
  const c = combineStatements(files);
  assert.deepEqual(Object.keys(c.debit).sort(), ['2026-02', '2026-03']);
  assert.deepEqual(c.debit['2026-02'].map(same), parts.flat().filter(t => t.date.startsWith('2026-02')).map(same));
  assert.match(c.notes.join(), /January 2026 and April 2026 aren't whole months/);
});

test('refused in plain words: another bank, another currency, a scan, something else', () => {
  const page = (o: DebitOptions) => readStatement('x', text(debitPages('2026-02-01', '2026-02-28', 700, [], o))).problem ?? '';
  assert.match(page({ iban: 'EG8800020000000000000000002222' }), /another bank/);
  assert.match(page({ currency: 'USD' }), /in USD/);
  assert.match(readStatement('x', ' \n ').problem!, /only pictures/);
  assert.match(readStatement('x', 'An electricity bill for the month of March, thank you for paying.').problem!, /doesn't look like a CIB/);
  assert.match(readStatement('x', texts0()).problem!, /doesn't add up|end of the statement is missing/); // cut off halfway
  function texts0() { const t = account(9, ['2026-03'], { noSummary: true }).texts['2026-03'].split('\n'); return t.slice(0, Math.floor(t.length / 2)).join('\n'); }
});

test('money the bank gives back is never counted as spent, and new wordings keep one name', () => {
  const rows: Line[] = [
    { date: '2026-03-01', amount: -200, text: ['POS PURCHASE FT26001AAAA\\BNK', 'TEST CAFE CAIRO EG', 'Purchase With Card -', '5264390000001111'] },
    { date: '2026-03-02', amount: 200, text: ['POS PURCHASE FT26002AAAA\\BNK', 'TEST CAFE CAIRO EG', 'Purchase With Card -', '5264390000001111'] },
    { date: '2026-03-03', amount: -5, text: ['Account Transfer FT26003AAAA\\BNK', 'ATM OFF US FEES'] },
    { date: '2026-03-04', amount: 5, text: ['Account Transfer FT26004AAAA\\BNK', 'ATM OFF US FEES'] },
    { date: '2026-03-05', amount: -30, text: ['Cheque Book Charge FT26005AAAA\\BNK'] }, { date: '2026-03-06', amount: -30, text: ['Cheque Book Charge FT26006BBBB\\BNK'] }];
  const f = readStatement('x', text(debitPages('2026-03-01', '2026-03-31', 1000, rows)));
  const e = debitStatementEntries(f.periods![0].txns, 'current', { people: [], overrides: [] });
  assert.equal(e.filter(x => x.type === 'expense').reduce((t, x) => t + x.amount, 0), 60);
  assert.deepEqual(e.slice(-2).map(x => [x.merchant, x.needsReview]), [['Cheque book charge', true], ['Cheque book charge', true]]);
  assert.equal(plainDescription('FT26005AAAA\\BNK 12345678'), 'Unnamed transaction');
});

test('the setup fills itself in: digits, limit, due and closing day, salary', () => {
  const pay = (m: string, amount: number): Line => ({ date: `${m}-25`, amount, text: ['Account Transfer FT26025DDDD\\BNK', `SALARY ${m === '2026-01' ? 'JAN' : 'FEB'} 2026`] });
  const jan = [{ date: '2026-01-03', amount: -90, text: ['POS PURCHASE FT26001AAAA\\BNK', 'TEST CAFE CAIRO EG', 'Purchase With Card -', '5264390000001111'] }, pay('2026-01', 9000)], feb = [pay('2026-02', 9500)];
  const card1 = [buy('2026-01-08', 100, '2026-01-14'), buy('2026-02-08', 50, '2026-02-13')], card2 = [buy('2026-02-13', 70, '2026-02-14'), buy('2026-03-01', 20, '2026-03-02')];
  const c = combineStatements([
    readStatement('d', text(debitPages('2026-01-01', '2026-01-31', 100, jan)) + '\n' + text(debitPages('2026-02-01', '2026-02-28', 9010, feb))),
    readStatement('c', text(creditPages('2026-02', 0, card1)) + '\n' + text(creditPages('2026-03', 150, card2)))]);
  assert.deepEqual(c.found, { accountNumbers: ['1111', '2222'], cardNumbers: ['3333'], creditLimit: 50000, dueDay: 5, closesOn: { day: 13, sure: true }, salary: { amount: 9500, months: 2 } });
  assert.equal(closingDay([{ ...c.credit[0], txns: [] }]), undefined);
  assert.equal(closingDay(c.credit.slice(0, 1))!.sure, true);
});

test('a salary no line names: only a steady monthly deposit is suggested', () => {
  const ach = (m: string, amount: number) => parseCibDebitStatement(text(debitPages(`${m}-01`, monthEnd(m), 0, [{ date: `${m}-27`, amount, text: ['Inward ACH FT26027AAAA\\BNK', 'Funds B/O 12345 SOME COMPANY'] }]))).txns;
  const of = (amounts: number[]) => findSalary(Object.fromEntries(amounts.map((a, i) => [`2026-0${i + 1}`, ach(`2026-0${i + 1}`, a)])));
  assert.deepEqual(of([12000, 12000, 12600]), { amount: 12600, months: 3 });
  assert.equal(of([12000, 3000, 45000]), undefined);
  assert.equal(of([12000, 12000]), undefined);
});

test('cards: overpaid balances, a replaced card, and a second card left out', () => {
  const over = readStatement('x', text(creditPages('2026-02', 100, [buy('2026-02-01', 50), { ...buy('2026-02-02', -400), text: 'PAYMENT RECEIVED INTERNET' }])));
  assert.deepEqual([over.problem, over.credit![0].closing], [undefined, -250]);
  const next = readStatement('y', text(creditPages('2026-03', -250, [buy('2026-03-01', 300)])));
  assert.equal(next.problem, undefined);
  const old = readStatement('old', text(creditPages('2026-02', 0, [buy('2026-02-01', 640)], { card: '4444' }))), replaced = readStatement('new', text(creditPages('2026-03', 640, [buy('2026-03-01', 10)], { card: '5555' })));
  const c = combineStatements([replaced, old]);
  assert.deepEqual([c.credit.length, c.found.cardNumbers, c.notes], [2, ['5555', '4444'], []]);
  const two = combineStatements([old, readStatement('b', text(creditPages('2026-03', 77, [buy('2026-03-01', 10)], { card: '6666' })))]);
  assert.deepEqual(two.credit.map(s => s.card), ['6666']);
  assert.match(two.notes.join(), /^One credit card is followed for now, so the statements for ••4444 are left out\./);
  assert.match(combineStatements([old], { credit: ['3333'] }).notes.join(), /••4444 are left out: that credit card isn't in your setup/);
});

test('installments worked out from the statements alone', () => {
  const read = (m: string, open: number, t: CardLine[], notBilled: number) => readStatement(m, text(creditPages(m, open, t, { notBilled }))).credit![0];
  const paid = (d: string, n: number) => ({ ...buy(d, -n), text: 'PAYMENT RECEIVED INTERNET' });
  const a = read('2026-02', 0, [buy('2026-01-20', 80), buy('2026-01-25', 12000, '2026-01-26', 'B.TECH CAIRO')], 11000), b = read('2026-03', 12080, [paid('2026-03-01', 1080)], 10000);
  assert.deepEqual(plansFromStatements([a, b]), [{ merchant: 'B.TECH', total: 12000, monthly: 1000, months: 12, billed: 2, remaining: 10000 }]);
  const older = read('2026-02', 9000, [buy('2026-01-20', 80)], 5000);                   // bought before the first statement: the amount is known, the plan isn't
  assert.deepEqual(plansFromStatements([older]).map(p => [p.merchant, p.remaining, p.months]), [['Installments', 5000, 0]]);
  assert.deepEqual(plansFromStatements([a, read('2026-03', 12080, [paid('2026-03-01', 12080)], 0)]), []);
});

test('months with a statement missing are shown but never part of the usual month', () => {
  const S = (month: string, opening: number) => ({ month, opening, closing: 0, amountDue: 0, minimumDue: 0, dueDate: '', txns: [] });
  const debit = Object.fromEntries(['2026-01', '2026-02', '2026-04', '2026-05'].map(m => [m, []]));
  assert.deepEqual(incompleteMonths({ debit, credit: {} }, '2026-05'), ['2026-03']);
  const credit = (from: number, opening: number) => Object.fromEntries([1, 2, 3, 4, 5, 6].filter(m => m >= from).map(m => [`2026-0${m}`, S(`2026-0${m}`, m === from ? opening : 0)]));
  assert.deepEqual(incompleteMonths({ debit, credit: credit(4, 500) }, '2026-05'), ['2026-01', '2026-02', '2026-03']);   // the card was in use before its first statement
  assert.deepEqual(incompleteMonths({ debit, credit: credit(4, 0) }, '2026-05'), ['2026-03']);                            // a new card
});

test('the days before the first message are named, not guessed', () => {
  const { texts } = account(11, ['2026-01', '2026-02']);
  const c = combineStatements([readStatement('x', Object.values(texts).join('\n'))]);
  const rules = { people: [], overrides: [] }, anchors = [{ account: 'current', at: '2026-03-20T12:00', value: 4321 }];
  const { state } = freeze({ sms: [], statements: { debit: c.debit, credit: {} }, rules, anchors });
  const started = { ...state, startedAt: '2026-03-20T12:00' }, live = computeLive([], started);
  assert.deepEqual([live.entries, live.balances.current.value], [[], 4321]);          // no made-up "debit without an SMS"
  assert.deepEqual(missingDays(started), { from: '2026-03-01', to: '2026-03-20' });
  assert.equal(missingDays({ ...started, coverage: { current: '2026-03-31' } }), null); // the statement arrived
  assert.equal(missingDays(state), null);                                               // an install that never used this
});

test('a PDF that hands over one word at a time reads the same', () => {
  const rnd = random(7);
  for (let i = 0; i < 40; i++) {
    const l = lines(rnd, '2026-05-01', '2026-05-31', 25), pages = debitPages('2026-05-01', '2026-05-31', 5000, l);
    const words = pages.map(p => layoutPage(toPdfItems(p).flatMap(it => {
      if (it.dir === 'rtl') return [it];
      const each = (it.xEnd - it.x) / it.str.length; let at = 0;
      return it.str.split(' ').map(w => { const x = it.x + at * each; at += w.length + 1; return { ...it, str: w, x, xEnd: x + w.length * each }; });
    }))).join('\n');
    const a = readStatement('whole.pdf', text(pages)), b = readStatement('words.pdf', words);
    assert.equal(b.problem, undefined);
    assert.deepEqual(b.periods!.flatMap(p => p.txns.map(same)), a.periods!.flatMap(p => p.txns.map(same)));
  }
});

test('with no message and no balance typed in, the last statement\'s closing balance is shown, marked as such', () => {
  const debit = parseCibDebitStatement(text(debitPages('2026-05-01', '2026-05-31', 1000, [{ date: '2026-05-04', amount: -200, text: ['POS PURCHASE FT1\\BNK', 'TEST CAFE CAIRO EG'] }]))).txns;
  const { state } = freeze({ sms: [], statements: { debit: { '2026-05': debit }, credit: {} }, rules: { people: [], overrides: [] }, anchors: [] });
  assert.deepEqual(computeLive([], state).balances, { current: { value: 800, at: '2026-05-31', fromStatement: true } });
  const typed = { ...state, anchors: [{ account: 'current', at: '2026-06-20T10:00', value: 650 }] };
  assert.equal(computeLive([], typed).balances.current.value, 650);
});

test('a real PDF file, through pdf.js, all the way to transactions', async () => {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const l = lines(random(3), '2026-04-01', '2026-04-30', 60).map(x => ({ ...x, text: x.text.map(t => t.replace(/[؀-ۿ ]{4,}/, ' SAMPLE NAME ')) }));
  const doc = await getDocument({ data: pdf(debitPages('2026-04-01', '2026-04-30', 3000, l)), verbosity: 0 }).promise, pages: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) pages.push(layoutPage(toItems(await (await doc.getPage(p)).getTextContent())));
  const read = readStatement('april.pdf', pages.join('\n'));
  assert.equal(read.problem, undefined);
  assert.deepEqual(read.periods!.flatMap(p => p.txns.map(same)), l.map(same));
});

test('a card statement added to a Millim without a card sets the card up, and nothing else', async () => {
  const { accountsWith, asIf } = await import(new URL('../web/src/accounts.ts', import.meta.url).href);
  const c = combineStatements([readStatement('card.pdf', text(creditPages('2026-12', 0, [buy('2026-12-02', 120)], { limit: 40000 })))]), before = config().accounts;
  assert.deepEqual(accountsWith(c), before);   // already there: what was typed stays
  asIf(before.map(a => ({ id: a.id, kind: a.kind, name: a.name, short: a.short, numbers: a.kind === 'credit' ? [] : a.numbers })), () => {
    assert.equal(hasCard(), false);
    const [account, card] = accountsWith(c); assert.deepEqual(account.numbers, ['1111', '2222']);
    assert.deepEqual([card.numbers, card.creditLimit, card.dueDay, card.cycleStartDay! > 0], [['3333'], 40000, 5, true]);
  });
  assert.deepEqual(config().accounts, before);
});
