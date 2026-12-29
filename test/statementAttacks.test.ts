// Statements printed in every way we can think of are read exactly or refused, and a damaged one is never used with a
// wrong line. Everything is made up. A longer hunt: CASES=2000 node --test test/statementAttacks.test.ts
import './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DATE_STYLES, creditPages, debitPages, lines, monthEnd, random, same, toPdfItems, type CardLine, type DebitOptions, type Item, type Line, type Print } from './fakeStatements.ts';
import { pdf, type PdfOptions } from './fakePdf.ts';
import { layoutPage, toItems } from '../src/statements/pdfLayout.ts';
import { combineStatements, readStatement } from '../src/statements/read.ts';

const CASES = Number(process.env.CASES ?? 60), r2 = (n: number) => Math.round(n * 100) / 100;
type Rnd = ReturnType<typeof random>;
const sum = (l: { amount: number }[]) => l.reduce((t, x) => t + x.amount, 0);
const text = (pages: Item[][], print?: Print) => pages.map(p => layoutPage(toPdfItems(p, print))).join('\f');

/** One account over one to three months, printed in a random way. */
function account(r: Rnd, o: DebitOptions, counts: number[], round = false) {
  let bal = r.pick([0, -300, 5000, 1250000.55]);
  const pages: Item[][] = [], truth: Line[] = [], months = ['2025-12', '2026-01', '2026-02'].slice(0, r.int(1, 3));
  for (const m of months) {
    const l = lines(r, `${m}-01`, monthEnd(m), r.pick(counts));
    if (round) for (const x of l) x.amount = Math.sign(x.amount) * r.pick([50, 100, 200]);     // amounts that could cancel out
    pages.push(...debitPages(`${m}-01`, monthEnd(m), bal, l, o)); truth.push(...l); bal = r2(bal + sum(l));
  }
  return { pages, truth, months };
}
const kept = (raw: string) => { const f = readStatement('x', raw); return f.problem ? undefined : combineStatements([f]); };
/** Is every month that's used exactly what the bank printed? */
const exact = (debit: Record<string, { date: string; amount: number }[]>, truth: Line[]) =>
  Object.values(debit).flat().map(same).sort().join() === truth.filter(t => debit[t.date.slice(0, 7)]).map(same).sort().join();

function variation(r: Rnd): DebitOptions {
  const dates = r.next() < 0.6 ? 'bank' : r.pick(DATE_STYLES);
  return { columns: r.pick([undefined, undefined, [465, 530, 590], [450, 520, 600], [390, 470, 569]]), dates, arabic: r.next() < 0.1, valueDate: dates === 'bank' && r.next() < 0.2, zeros: r.next() < 0.15,
    everyBalance: r.next() < 0.3, amountLast: r.next() < 0.15, forward: r.next() < 0.15, arabicWords: r.next() < 0.1 };
}
const nameOf = (l: Line) => { const s = l.text.join(' '); return /^IPN/.test(s) ? s.match(/Name: (.+?)(?: Payer Name| Living)/)![1] : s.match(/BNK (.+) EG Purchase/)?.[1]; };

test('printed another way (dates, columns, sizes, pieces, Arabic): the same lines, amounts and names', () => {
  for (let seed = 1; seed <= CASES; seed++) {
    const r = random(seed), o = variation(r), { pages, truth } = account(r, o, [0, 1, 2, 20, 45]);
    const print: Print = { scale: r.pick([1, 1, 0.7, 1.3, 1.6]), dx: r.pick([0, 0, 20, -10]), split: r.pick(['line', 'word', 'letter']), jitter: r.pick([0, 0, 0.5]), twice: r.next() < 0.1, rnd: r };
    const f = readStatement('x', text(pages, print)), tag = JSON.stringify({ seed, ...o, ...print, rnd: 0 });
    assert.equal(f.problem ?? f.left, undefined, tag);
    const got = f.periods!.flatMap(p => p.txns);
    assert.deepEqual(got.map(same), truth.map(same), tag);
    assert.deepEqual(got.filter(t => /^instapay|^card/.test(t.kind)).map(t => t.counterparty ?? t.merchant), truth.map(nameOf).filter(Boolean), tag);
  }
});

test('the same through real PDFs: pages stored sideways, words apart, a watermark', async () => {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  for (let seed = 1; seed <= Math.ceil(CASES / 5); seed++) {
    const r = random(seed), o = { ...variation(r), arabic: false }, { pages, truth } = account(r, o, [1, 12]);
    const how: PdfOptions = { rotate: r.pick([0, 90, 180, 270]), split: r.pick(['line', 'word', 'letter']), watermark: r.next() < 0.3 ? 'COPY' : undefined };
    const task = getDocument({ data: pdf(pages, how), verbosity: 0, disableFontFace: true }), doc = await task.promise, out: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) { const page = await doc.getPage(p); out.push(layoutPage(toItems(await page.getTextContent(), page.getViewport({ scale: 1 }).transform))); }
    await task.destroy();
    const f = readStatement('x', out.join('\f')), tag = JSON.stringify({ seed, ...o, ...how });
    assert.equal(f.problem ?? f.left, undefined, tag);
    assert.deepEqual(f.periods!.flatMap(p => p.txns).map(t => `${same(t)} ${t.counterparty ?? ''}`), truth.map(t => `${same(t)} ${/^IPN/.test(t.text[0]) ? nameOf(t) : ''}`), tag);
  }
});

/** Every way to damage some pages: `rows` are the lines of transactions, `figures` the amounts. Each gives back the pages to read. */
function* attacks(r: Rnd, pages: Item[][], columns: number[]): Generator<[string, Item[][]]> {
  const copy = () => pages.map(p => p.map(i => ({ ...i })));
  const all = pages.flatMap((p, a) => p.map((it, b) => ({ a, b, it }))), figures = all.filter(x => x.it.right), rows = all.filter(x => x.it.x < 60 && /^\d.*\d$/.test(x.it.text) && x.it.y < 482 && x.it.y > 90);
  const change = (f: (it: Item) => void) => { const n = r.pick(figures), p = copy(); f(p[n.a][n.b]); return p; };
  for (let k = 0; k < 4; k++) {
    yield ['a digit changed', change(it => { const d = r.pick([...it.text.matchAll(/\d/g)]); it.text = it.text.slice(0, d.index) + (+d[0] + r.int(1, 9)) % 10 + it.text.slice(d.index + 1); })];
    yield ['a sign changed', change(it => { it.text = / (CR|DR)$/.test(it.text) ? it.text.slice(0, -3) : `${it.text} ${columns.length ? 'DR' : 'CR'}`; })];
    yield ['a figure gone', change(it => { it.text = ' '; })];
    if (columns.length) yield ['a figure in another column', change(it => { it.x = r.pick(columns.filter(c => c !== it.x)); })];
    if (!rows.length) continue;
    const n = r.pick(rows), row = (i: Item) => i.y === n.it.y;
    yield ['a line gone', pages.map((p, a) => (a === n.a ? p.filter(i => !row(i)) : p))];
    yield ['a line twice', pages.map((p, a) => (a === n.a ? [...p, ...p.filter(row).map(i => ({ ...i, y: i.y - 7 }))] : p))];
  }
  if (pages.length < 2) return;
  const j = r.int(0, pages.length - 1), i = r.int(0, pages.length - 2), e = r.int(i, pages.length - 1);
  yield ['a page gone', pages.filter((_, k) => k !== j)];
  yield ['a page twice', pages.flatMap((p, k) => (k === j ? [p, p] : [p]))];
  yield ['pages swapped', pages.map((p, k) => (k === i ? pages[i + 1] : k === i + 1 ? pages[i] : p))];
  yield ['only the first pages', pages.slice(0, i + 1)];
  yield ['only the last pages', pages.slice(i + 1)];
  yield ['pages gone', pages.filter((_, k) => k < i || k > e)];
}

test('a damaged account statement is never used with a wrong line', () => {
  let tried = 0;
  for (let seed = 1; seed <= Math.ceil(CASES / 3); seed++) {
    const r = random(seed), o: DebitOptions = { columns: r.pick([undefined, [465, 530, 590], [450, 520, 600]]), zeros: r.next() < 0.15, everyBalance: r.next() < 0.3, amountLast: r.next() < 0.15, forward: r.next() < 0.2 };
    const { pages, truth } = account(r, o, [1, 2, 3, 12, 30], r.next() < 0.3);
    for (const [what, damaged] of attacks(r, pages, o.columns ?? [424, 486, 569])) { const c = kept(text(damaged)); tried++; assert.ok(!c || exact(c.debit, truth), `seed ${seed}: ${what}`); }
  }
  assert.ok(tried > CASES * 5);
});

test('a damaged card statement is never used with a wrong line', () => {
  const line = (r: Rnd, m: string): CardLine => { const date = `${m}-0${r.int(1, 9)}`, back = r.next() < 0.3; return { date, posted: date, amount: r2((back ? -1 : 1) * r.int(5, 90000) / 100), text: back ? r.pick(['PAYMENT RECEIVED - THANK YOU', 'NILE BOOKS EG']) : r.pick(['TEST CAFE CAIRO EG', 'SHOP 12.50 STORE CAIRO EG', 'FOREIGN EXCHANGE FEES']) }; };
  for (let seed = 1; seed <= CASES; seed++) {
    const r = random(seed), pages: Item[][] = [], truth: string[] = []; let bal = r.pick([0, -250.5, 1800, 12000.25]);
    for (const m of ['2026-01', '2026-02', '2026-03'].slice(0, r.int(1, 3))) {
      const l = Array.from({ length: r.pick([0, 1, 3, 12, 60]) }, () => line(r, m));
      pages.push(...creditPages(m, bal, l, { commas: r.next() < 0.3 })); truth.push(...l.map(t => `${m} ${same(t)}`)); bal = r2(bal + sum(l));
    }
    const right = (raw: string) => { const c = kept(raw); return !c || c.credit.flatMap(s => s.txns.map(t => `${s.month} ${same(t)}`)).sort().join() === truth.filter(t => c.credit.some(s => t.startsWith(s.month))).sort().join(); };
    assert.ok(kept(text(pages)) && right(text(pages)), `seed ${seed}`);
    for (const [what, damaged] of attacks(r, pages, [])) assert.ok(right(text(damaged)), `seed ${seed}: ${what}`);
  }
});

test('several accounts, cards and months in any mix of files: one account and one card, whole and exact', () => {
  const M = ['2025-10', '2025-11', '2025-12', '2026-01', '2026-02'];
  for (let seed = 1; seed <= CASES; seed++) {
    const r = random(seed), chunks: Item[][][] = [];
    const span = <T extends { amount: number }>(open: number, make: (m: string) => T[]) => { const a = r.int(0, 2); let bal = open; return M.slice(a, r.int(a, 4) + 1).map(m => { const l = make(m), x = { m, open: bal, l }; bal = r2(bal + sum(l)); return x; }); };
    const accounts = ['100000002222', '100000004444'].slice(0, r.int(1, 2)).map((account, k) => ({ account, months: span(r.pick([0, 700]), m => lines(r, `${m}-01`, monthEnd(m), r.pick([1, 4, 15]), k ? '5555' : '1111')) }));
    const cards = ['3333', '6666'].slice(0, r.int(0, 2)).map((card, k) => ({ card, months: span(k * 350, m => Array.from({ length: r.pick([0, 2, 9]) }, (_, i): CardLine => ({ date: `${m}-0${1 + i}`, posted: `${m}-0${1 + i}`, amount: r.int(100, 90000) / 100, text: 'NILE BOOKS GIZA EG' }))) }));
    for (const { account, months } of accounts) for (let i = 0; i < months.length;) {
      const n = Math.min(r.int(1, 3), months.length - i), g = months.slice(i, i + n), one = (x: typeof g) => debitPages(`${x[0].m}-01`, monthEnd(x.at(-1)!.m), x[0].open, x.flatMap(y => y.l), { account });
      chunks.push(r.next() < 0.3 ? one(g) : g.flatMap(x => one([x])));      // one statement over several months, or one each
      i += r.next() < 0.2 ? 1 : n;                                          // sometimes the next file overlaps this one
    }
    for (const { card, months } of cards) chunks.push(months.flatMap(x => creditPages(x.m, x.open, x.l, { card })));
    const files: Item[][][] = [];
    for (const c of chunks.sort(() => r.next() - 0.5)) if (files.length && r.next() < 0.4) files.at(-1)!.push(...c); else files.push([...c], ...(r.next() < 0.2 ? [[...c]] : []));
    const read = files.map((f, i) => readStatement(`f${i}`, text(f))), c = combineStatements(read);
    assert.deepEqual(read.map(f => f.problem ?? f.left).filter(Boolean), [], `seed ${seed}`);
    assert.ok(accounts.some(a => a.months.map(m => m.m).join() === Object.keys(c.debit).sort().join() && exact(c.debit, a.months.flatMap(m => m.l))), `seed ${seed}: the account`);
    assert.ok(!cards.length || cards.some(k => c.credit.every(s => k.months.some(m => m.m === s.month && m.open === s.opening && m.l.map(same).join() === s.txns.map(same).join()))), `seed ${seed}: the card`);
  }
});
