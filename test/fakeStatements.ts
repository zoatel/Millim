// Made-up CIB statements in the bank's layout, for the tests: nobody's real data. Random but repeatable (seeded).
import type { DebitTxn } from '../src/statements/cibDebit.ts';

export function random(seed: number) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)), pick: <T>(xs: T[]) => xs[Math.floor(next() * xs.length)] };
}
const M3 = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const Mmm = (ym: string) => { const m = M3[+ym.slice(5, 7) - 1]; return `${m[0]}${m.slice(1).toLowerCase()}-${ym.slice(2, 4)}`; };
export const bankDate = (d: string) => `${d.slice(8, 10)}${M3[+d.slice(5, 7) - 1]}${d.slice(2, 4)}`;
export const money = (n: number) => Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const r2 = (n: number) => Math.round(n * 100) / 100;
const plus = (d: string, n: number) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
export const monthEnd = (ym: string) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).toISOString().slice(0, 10);

/** One text item on a page: x is its left edge, or its right edge for amounts (as the bank prints them). */
export interface Item { text: string; x: number; y: number; right?: boolean }
export interface Line { date: string; amount: number; text: string[] }
/** The bank's own layout, unless an option says otherwise. Only the plain one has been seen: the others are guesses at what other people's look like. */
export interface DebitOptions {
  card?: string; account?: string; iban?: string; currency?: string;
  /** right edges of the debit, credit and balance columns, in points */ columns?: [number, number, number];
  noSummary?: boolean;
  /** how dates are written */ dates?: keyof typeof WRITE;
  /** Arabic digits everywhere */ arabic?: boolean;
  /** a second date (the value date) after the first */ valueDate?: boolean;
  /** 0.00 in the empty one of the debit and credit columns */ zeros?: boolean;
  /** the balance after every line, not only the last one of a day */ everyBalance?: boolean;
  /** the amounts beside the last line of the description, not the first */ amountLast?: boolean;
  /** a "balance brought forward" line at the top of each page */ forward?: boolean;
  /** the opening balance dated the first day itself, not the day before */ opensOnFirst?: boolean;
  /** the date in the heading, if it isn't the last day */ printed?: string;
  /** the opening and closing words in Arabic */ arabicWords?: boolean;
}
const WRITE = {
  bank: bankDate,
  long: (d: string) => `${d.slice(8, 10)}-${Mmm(d).slice(0, 3)}-${d.slice(0, 4)}`,
  slashes: (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`,
  iso: (d: string) => d,
};
export const DATE_STYLES = Object.keys(WRITE) as (keyof typeof WRITE)[];

const PLACES = ['TEST CAFE CAIRO', 'NILE BOOKS GIZA', 'PAYMOB CORNER SHOP CAIRO', 'talabat pro cairo', 'Uber Cairo', 'SHOP 12.50 STORE CAIRO'];
const NAMES = ['MONA TEST SAMPLE', 'OMAR EXAMPLE PERSON', 'علي تجربة مثال', 'TeldaN', 'A VERY LONG NAME CUT TO', 'منى تجربة مثال طويل جدا'];

/** Random transactions for the days from..until, each in one of the bank's wordings. */
export function lines(rnd: ReturnType<typeof random>, from: string, until: string, count: number, card = '1111'): Line[] {
  const days = Math.round((Date.parse(until) - Date.parse(from)) / 864e5), out: Line[] = [];
  for (let i = 0; i < count; i++) {
    const date = plus(from, rnd.int(0, days)), ref = `FT26${String(rnd.int(1, 999)).padStart(3, '0')}${rnd.int(10000, 99999)}\\BNK`, amount = r2(rnd.int(100, 250000) / 100);
    const k = rnd.int(0, 9), who = rnd.pick(NAMES), at = rnd.pick(PLACES);
    if (k < 4) out.push({ date, amount: -amount, text: [`POS PURCHASE ${ref}`, `${at} EG`, 'Purchase With Card -', `526439000000${card}`] });
    else if (k < 6) out.push({ date, amount: -amount, text: [`IPN Outward ${ref} Payee`, `Name: ${who} Payer Name: TEST`, 'OWNER NAME Living Expenses'] });
    else if (k < 8) out.push({ date, amount, text: [`IPN Inward ${ref}`, 'PayerMobNo:00201000000000 Payer', `Name: ${who} Living Exp`] });
    else if (k === 8) out.push({ date, amount: -r2(rnd.int(1, 40) * 50), text: [`ATM WITHDRAWAL ${ref}`, 'CIB TEST UNIT CAIRO', 'ATM ID # 12345678 CARD#', `526439000000${card}`] });
    else out.push({ date, amount: rnd.next() < 0.5 ? amount : -amount, text: [`Some New Wording ${ref}`, 'the bank never used before'] });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** A statement for one period, as pages of positioned text (612 × 792 points, like the bank's). */
export function debitPages(from: string, until: string, opening: number, txns: Line[], o: DebitOptions = {}): Item[][] {
  const [cd, cc, cb] = o.columns ?? [424, 486, 569], account = o.account ?? '100000002222', pages: Item[][] = [], when = WRITE[o.dates ?? 'bank'];
  let page: Item[] = [], y = 0, bal = opening;
  const top = () => {
    pages.push(page = []);
    const at = (text: string, x: number, yy: number) => page.push({ text, x, y: yy });
    at('Name:', 42, 695); at('TEST OWNER NAME', 91, 695); at('Branch:', 43, 637); at('C.I.B TEST BRANCH', 91, 638);
    at('Date', 41, 605); at(when(o.printed ?? until), 120, 606); at('Customer ID', 309, 605); at('1000000000', 398, 606);
    at('Account Name', 41, 583); at('TEST OWNER NAME', 120, 585); at('Account Number', 309, 584); at(account, 398, 585);
    at('Currency', 41, 561); at(`${o.currency ?? 'EGP'} - Test Currency`, 120, 562); at('IBAN', 309, 561); at(o.iban ?? `EG88001000000000000${account.slice(-10)}`.padEnd(29, '0'), 398, 562);
    y = 481;
  };
  const bottom = () => { page.push({ text: '* Post value dated amounts must not be utilized prior to their maturity dates.', x: 30, y: 78 }, { text: 'the date of this statement, We shall assume correctness of your account.', x: 36, y: 49 }); };
  const amt = (n: number, x: number, side = '') => page.push({ text: money(n) + side, x, y, right: true });
  const room = () => {
    if (y >= 100) return;
    bottom(); top();
    if (o.forward) { page.push({ text: when(until), x: 41, y }, { text: 'BALANCE BROUGHT FORWARD', x: 150, y }); amt(bal, cb, bal < 0 ? ' DR' : ''); y -= 16; }
  };
  top();
  page.push({ text: when(o.opensOnFirst ? from : plus(from, -1)), x: 41, y }, { text: o.arabicWords ? 'الرصيد الافتتاحي' : 'OPENING BALANCE', x: 150, y }); amt(opening, cb, opening < 0 ? ' DR' : ''); y -= 16;
  txns.forEach((t, i) => {
    const amounts = () => {
      bal = r2(bal + t.amount);
      amt(t.amount, t.amount < 0 ? cd : cc);
      if (o.zeros) amt(0, t.amount < 0 ? cc : cd);
      if (o.everyBalance || txns[i + 1]?.date !== t.date) amt(bal, cb, bal < 0 ? ' DR' : '');
    };
    room();
    page.push({ text: when(t.date), x: 41, y }, { text: t.text[0], x: 150, y });
    if (o.valueDate) page.push({ text: when(t.date), x: 96, y });
    if (!o.amountLast || t.text.length === 1) amounts();
    y -= 15;
    t.text.slice(1).forEach((more, k) => { room(); page.push({ text: more, x: 150, y }); if (o.amountLast && k === t.text.length - 2) amounts(); y -= 15; });
  });
  room(); page.push({ text: o.arabicWords ? 'الرصيد الختامي' : 'CLOSING BALANCE', x: 150, y }); amt(bal, cb, bal < 0 ? ' DR' : ''); y -= 30;
  if (!o.noSummary) {
    room();
    const out = txns.filter(t => t.amount < 0), inn = txns.filter(t => t.amount > 0), sum = (l: Line[]) => l.reduce((s, t) => s + Math.abs(t.amount), 0), side = (n: number) => (n < 0 ? ' DR' : ' CR');
    page.push({ text: money(opening) + side(opening), x: 101, y, right: true }, { text: String(out.length), x: 170, y }, { text: money(sum(out)), x: 295, y, right: true },
      { text: String(inn.length), x: 340, y }, { text: money(sum(inn)), x: 469, y, right: true }, { text: money(bal) + side(bal), x: 569, y, right: true });
  }
  bottom();
  if (o.arabic) for (const p of pages) for (const i of p) if (/^[\d,.\/ -]*\d[\d,.\/ -]*( CR| DR)?$/.test(i.text)) i.text = i.text.replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[+d]).replace(/,/g, '٬').replace(/\./g, '٫');
  return pages;
}

export interface CardLine { date: string; posted: string; amount: number; text: string }
export interface CardOptions { card?: string; limit?: number; due?: string; notBilled?: number; /** "1,234.50" instead of "1234.50" in the heading */ commas?: boolean }
/** A credit card statement for one month, as a page of positioned text. */
export function creditPages(month: string, opening: number, txns: CardLine[], o: CardOptions = {}): Item[][] {
  const page: Item[] = [], closing = r2(opening + txns.reduce((t, x) => t + x.amount, 0)), num = (n: number) => money(n).replace(/^0\./, '.') + (n < 0 ? ' CR' : '');
  const row = (y: number, a: string, b: string) => page.push({ text: a, x: 54, y }, { text: b, x: 180, y });
  row(506, 'Type of Credit Card', 'TEST CARD'); row(488, 'Card Number', `5229 **** **** ${o.card ?? '3333'}`); row(470, 'Card Limit', String(o.limit ?? 50000));
  const due = r2(closing - (o.notBilled ?? 0));
  row(452, 'Total Amount Due', `${o.commas ? money(due) : Math.abs(due).toFixed(2)}${due < 0 ? ' CR' : ''}`); row(434, 'Minimum Payment Due', '0.00'); row(416, 'Payment Due Date', o.due ?? `${plus(`${month}-28`, 6).slice(0, 7)}-05`);
  row(398, 'Statement Date', Mmm(month)); row(380, 'Available Credit Limit', String(r2((o.limit ?? 50000) - closing)));
  let y = 315; const pages = [page]; let cur = page;
  const line = (a: string, b: string, text: string, n: string) => { if (y < 60) { pages.push(cur = []); y = 700; } cur.push({ text: a, x: 55, y }, { text: b, x: 151, y }, { text, x: 251, y }, { text: n, x: 568, y, right: true }); y -= 13; };
  line('', Mmm(month), 'OPENING BALANCE', num(opening));
  const dm = (d: string) => `${d.slice(8, 10)}-${d.slice(5, 7)}`;
  for (const t of txns) line(dm(t.date), dm(t.posted), t.text, num(t.amount));
  line('', Mmm(month), 'CLOSING BALANCE', num(closing));
  return pages.map(p => p.filter(i => i.text));
}
export const same = (t: Pick<DebitTxn, 'date' | 'amount'>) => `${t.date} ${t.amount.toFixed(2)}`;

/** pdf.js hands over a line with Arabic in it from right to left: "Name: علي" is "علي :Name". */
const asPdfJs = (s: string) => (s.match(/[ء-ي*]+(?: [ء-ي*]+)*|[^ء-ي]+/g) ?? []).map(run => run.trim().replace(/^(.*?)([:.]+)$/, '$2$1')).reverse().join(' ');

export interface Print {
  /** a page shrunk or enlarged to fit another paper */ scale?: number; /** moved sideways, in points */ dx?: number;
  /** how the file cuts its text up */ split?: 'line' | 'word' | 'letter';
  /** each piece up to this many points higher or lower */ jitter?: number; /** bold made by printing everything twice */ twice?: boolean;
  rnd?: ReturnType<typeof random>;
}
/** Pages as pdf.js hands them over. Text widths are near enough the bank's font: about 4.4 points a character. */
export const toPdfItems = (page: Item[], { scale = 1, dx = 0, split = 'line', jitter = 0, twice, rnd = random(1) }: Print = {}) => page.flatMap(i => {
  const each = 4.4 * scale, w = i.text.length * each, left = i.x * scale + dx - (i.right ? w : 0), y = i.y * scale + (rnd.next() * 2 - 1) * jitter, rtl = /[؀-ۿ]/.test(i.text) && /[ء-ي]/.test(i.text);
  const parts = rtl ? [asPdfJs(i.text)] : split === 'line' ? [i.text] : split === 'word' ? i.text.split(/(?= )/) : [...i.text];
  let at = 0;
  return parts.flatMap(t => {
    const str = t.trimStart(), x = left + (at + t.length - str.length) * each; at += t.length;
    const it = { str, x, xEnd: x + str.length * each, y, dir: rtl ? 'rtl' : 'ltr', size: 7.15 * scale };
    return str ? twice ? [it, { ...it, x: it.x + 0.3, xEnd: it.xEnd + 0.3 }] : [it] : [];
  });
});
