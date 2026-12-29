// A made-up bank and its customer, for test/whole.test.ts. It keeps the true ledger, and says about it only what a real bank does:
// text messages in CIB's own words, and statements on paper. Written apart from simulator.ts (which feeds the engine directly), so
// that the two don't share a mistake. Nothing here knows how Millim works.
import { creditPages, debitPages, monthEnd, random, toPdfItems, type CardLine, type Line } from './fakeStatements.ts';
import { layoutPage } from '../src/statements/pdfLayout.ts';

/** What a movement of money was, for the person: never what Millim calls it. */
export type What = 'shop' | 'shared' | 'atm' | 'fee' | 'sent' | 'got' | 'pay' | 'deposit' | 'interest' | 'salary' | 'hold';
export interface Fact {
  at: string;                    // when it really happened, YYYY-MM-DDTHH:MM (local)
  acc: 'current' | 'credit';
  cents: number;                 // what the account gains (current), or what's owed on top (credit)
  what: What; who?: string;      // who: the shop, or the person's whole name
  posted: string | null;         // the day it's on the statement. null: never (a hold that was let go)
  line?: string[];               // how the statement words it (a fee without its own line is inside the one before it)
  text?: (left: number) => string;   // the message; left: the balance, or the card's limit that's left, in cents
  usd?: number;                  // charged in dollars, in cents
  key: number;
}
export interface Note { at: string; text: string }
export interface Message { at: string; text: string; fact?: Fact }
export interface Person { name: string; short: string }

const DAY = 864e5;
export const plus = (d: string, n: number) => new Date(Date.parse(`${d.slice(0, 10)}T00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const later = (at: string, min: number) => new Date(Date.parse(`${at.slice(0, 16)}:00Z`) + min * 60_000).toISOString().slice(0, 16);
const pad = (n: number) => String(n).padStart(2, '0');
export const nextMonth = (ym: string, n = 1) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7);
const weekend = (d: string) => [5, 6].includes(new Date(`${d}T00:00Z`).getUTCDay());
export const workday = (d: string) => { while (weekend(d)) d = plus(d, 1); return d; };
const M3 = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيه', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const amt = (c: number) => (c / 100).toFixed(2), big = (c: number) => (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const short = (at: string) => `${at.slice(8, 10)}/${at.slice(5, 7)}/${at.slice(2, 4)}`, long = (at: string) => `${at.slice(8, 10)}-${at.slice(5, 7)}-${at.slice(0, 4)}`, hour = (at: string) => at.slice(11, 16);
/** The bank writes a shop's name in 15 letters on a message, in 25 on a statement. */
const cut = (s: string, n: number) => s.slice(0, n);

export interface Setup { opening: number; owed?: number; limit?: number; closes?: number; due?: number }
export class Bank {
  facts: Fact[] = []; notes: Note[] = []; plans: { key: number; cents: number; months: number; first: string }[] = [];
  start: Required<Setup>; #n = 0; #ref = 0;
  constructor(s: Setup) { this.start = { owed: 0, limit: 50_000_00, closes: 10, due: 5, ...s }; }
  #add(f: Omit<Fact, 'key'>): Fact { const x = { ...f, key: this.#n++ }; this.facts.push(x); return x; }
  #ft() { this.#ref++; return `FT26${pad(this.#ref % 300)}${this.#ref.toString(36).toUpperCase().padStart(5, 'A')}\\BNK`; }

  // ---------- the account ----------
  buy(at: string, cents: number, shop: string, o: { phone?: boolean; posted?: string | null } = {}) {
    const lag = o.posted === undefined ? workday(plus(at, 1)) : o.posted;
    return this.#add({ at, acc: 'current', cents: -cents, what: 'shop', who: shop, posted: lag, line: [`POS PURCHASE ${this.#ft()}`, `${cut(shop, 25)} CAIRO N 07AEG`, 'Purchase With Card -', '5264390000001111'],
      text: left => o.phone ? `تم خصم EGP ${amt(cents)}  من بطاقة الخصم المباشر # **1111 باستخدام Apple Pay عند  ${cut(shop, 22)} في  ${short(at)} ${hour(at)}الرصيد المتاح  EGP${amt(left)}.`
        : `تم خصم مبلغ  EGP ${amt(cents)} من بطاقة الخصم المباشر المنتهية بـ **1111 عند ${cut(shop, 22)} في ${short(at)} ${hour(at)} ، الرصيد المتاح ${amt(left)} EGP` });
  }
  /** A shop gives back what was paid on the debit card. */
  back(at: string, cents: number, shop: string) {
    return this.#add({ at, acc: 'current', cents, what: 'shop', who: shop, posted: workday(plus(at, 1)), line: [`POS PURCHASE ${this.#ft()}`, `${cut(shop, 25)} CAIRO N 07AEG`, 'Purchase With Card -', '5264390000001111'],
      text: left => `تم اضافة المعاملة من ${cut(shop, 22)} بقيمة ${amt(cents)} EGP إلى بطاقتك المنتهية بـ **1111 . الرصيد المتاح EGP ${amt(left)}` });
  }
  /** A card check or a deposit: taken, given back minutes later, and never on a statement. */
  hold(at: string, cents: number, shop: string, min = 5, acc: Fact['acc'] = 'current') {
    if (acc === 'credit') {
      this.#add({ at, acc, cents, what: 'hold', who: shop, posted: null, text: left => `Your credit card ending with#3333 was charged for EGP ${amt(cents)} at ${cut(shop, 15)} on ${short(at)}  at ${hour(at)}. Card available limit is EGP ${amt(left)}.` });
      const t = later(at, min);
      return this.#add({ at: t, acc, cents: -cents, what: 'hold', who: shop, posted: null, text: () => `The transaction on your credit card#3333 from ${cut(shop, 15)} with EGP ${amt(cents)} on ${short(at)}  at ${hour(at)} has been refunded.` });
    }
    this.#add({ at, acc, cents: -cents, what: 'hold', who: shop, posted: null, text: left => `تم خصم مبلغ  EGP ${amt(cents)} من بطاقة الخصم المباشر المنتهية بـ **1111 عند ${cut(shop, 22)} في ${short(at)} ${hour(at)} ، الرصيد المتاح ${amt(left)} EGP` });
    return this.#add({ at: later(at, min), acc, cents, what: 'hold', who: shop, posted: null, text: left => `تم اضافة المعاملة من ${cut(shop, 22)} بقيمة ${amt(cents)} EGP إلى بطاقتك المنتهية بـ **1111 . الرصيد المتاح EGP ${amt(left)}` });
  }
  send(at: string, cents: number, to: Person) {
    const fee = Math.min(2000, Math.max(50, Math.ceil(cents / 1000 - 1e-9))), posted = workday(at.slice(0, 10)), ref = `s${(this.#n * 7919 + 1e6).toString(16)}`;
    const f = this.#add({ at, acc: 'current', cents: -cents, what: 'sent', who: to.name, posted, line: [`IPN Outward ${this.#ft()} Payee`, `Name: ${cut(to.name, 23)} Payer Name: TEST`, 'OWNER NAME Living Expenses'],
      text: () => `يرجى العلم انه تم تنفيذ تحويل لحظي بمبلغ ${amt(cents)} جم من حسابك المنتهي بـ ********2222 برقم مرجعي ${ref} بتاريخ ${long(at)} ${hour(at)}` });
    this.#add({ at, acc: 'current', cents: -fee, what: 'fee', posted });
    return f;
  }
  receive(at: string, cents: number, from: Person) {
    const ref = `r${(this.#n * 7919 + 1e6).toString(16)}`;
    return this.#add({ at, acc: 'current', cents, what: 'got', who: from.name, posted: workday(at.slice(0, 10)), line: [`IPN Inward ${this.#ft()}`, 'PayerMobNo:00201000000000 Payer', `Name: ${cut(from.name, 23)} Living Exp`],
      text: () => `يرجى العلم انه تم تنفيذ تحويل لحظي بمبلغ ${amt(cents)} جم إلى حسابك المنتهي بـ ********2222 من ${from.name} برقم مرجعي ${ref} بتاريخ ${long(at)} ${hour(at)}` });
  }
  recharge(at: string, cents: number) {
    return this.#add({ at, acc: 'current', cents: -cents, what: 'shop', who: 'Mobile Recharge', posted: workday(at.slice(0, 10)), line: [`IPN P2M Outward ${this.#ft()}`, 'Payee Name: Mobile Recharge Payer', 'Name: TEST OWNER NAME Pur'],
      text: left => `يرجى العلم انه تم تنفيذ عملية شراء لحظي من حسابك المنتهي بـ ********2222 بمبلغ ${amt(cents)} جم من Mobile Recharge برقم مرجعي p${(this.#n * 31).toString(16)}${cents} بتاريخ ${long(at)} ${hour(at)} الرصيد المتاح ${amt(left)} جم` });
  }
  atm(at: string, cents: number, own = false) {
    const name = own ? 'CIB TEST UNIT 4' : 'OTHER BANK 12 GIZA', posted = workday(at.slice(0, 10));
    const f = this.#add({ at, acc: 'current', cents: -cents, what: 'atm', who: name, posted, line: [`ATM WITHDRAWAL ${this.#ft()}`, `${name} CAIRO`, 'ATM ID # 12345678 CARD#', '5264390000001111'],
      text: left => `تم سحب مبلغ  EGP ${amt(cents)}  من بطاقة الخصم المباشر المنتهية بـ **1111 من ${name} في ${short(at)} ${hour(at)} ، الرصيد المتاح EGP ${amt(left)}` });
    if (!own) this.#add({ at, acc: 'current', cents: -500, what: 'fee', posted });
    return f;
  }
  deposit(at: string, cents: number) {
    return this.#add({ at, acc: 'current', cents, what: 'deposit', posted: workday(at.slice(0, 10)), line: [`ATM DEPOSIT ${this.#ft()} CIB`, 'TEST UNIT CAIRO ATM ID', '# 12345678 CARD# 5264390000001111'],
      text: left => `تم إيداع مبلغ ${amt(cents)} EGP  في CIB TEST UNIT في بطاقتك المنتهية بـ **1111 بتاريخ ${short(at)} ${hour(at)} ،الرصيد المتاح ${amt(left)} EGP` });
  }
  salary(day: string, cents: number, texted = false) {
    const at = `${day}T03:10`;
    return this.#add({ at, acc: 'current', cents, what: 'salary', posted: day, line: [`Account Transfer ${this.#ft()}`, `SALARY ${M3[+day.slice(5, 7) - 1]} ${day.slice(0, 4)}`],
      ...(texted ? { text: () => `عميلنا العزيز لقد تم تحويل مبلغ EGP${big(cents)} على حسابكم لدينا من جهة العمل` } : {}) });
  }
  interest(day: string, cents: number) { return this.#add({ at: `${day}T00:40`, acc: 'current', cents, what: 'interest', posted: day, line: ['Credit Interest', `100000002222-${day.replace(/-/g, '')}`] }); }
  fee(day: string, cents: number, name: 'Minimum Balance' | 'Quarterly Administration') { return this.#add({ at: `${day}T02:00`, acc: 'current', cents: -cents, what: 'fee', posted: day, line: ['Fees Account Transfer', `${this.#ft()} ${name}`, 'Fees'] }); }

  // ---------- the credit card ----------
  charge(at: string, cents: number, shop: string, o: { phone?: boolean; foreign?: boolean; shared?: boolean; posted?: string; usd?: number } = {}) {
    const posted = o.posted ?? workday(plus(at, 2));
    const said = o.usd ? `USD ${amt(o.usd)}` : `EGP ${amt(cents)}`;
    const f = this.#add({ at, acc: 'credit', cents, what: o.shared ? 'shared' : 'shop', who: shop, posted, line: [`${cut(shop, 25)} CAIRO E 07`], ...(o.usd ? { usd: o.usd } : {}),
      text: left => `Your credit card ending with#3333 ${o.phone ? 'using Apple Pay ' : ''}was charged for ${said} at ${cut(shop, 15)} on ${short(at)}  at ${hour(at)}. Card available limit is EGP ${amt(left)}.` });
    const fx = o.foreign && !o.usd ? Math.floor((cents * 3) / 100 + 1e-9) : 0;
    if (fx) this.#add({ at: later(at, 1500), acc: 'credit', cents: fx, what: 'fee', posted: workday(plus(later(at, 1500), 0)) > posted ? workday(plus(later(at, 1500), 0)) : posted, line: ['FOREIGN EXCHANGE FEES'], who: at.slice(0, 10) });
    return f;
  }
  returned(at: string, cents: number, shop: string, shared = false) {
    return this.#add({ at, acc: 'credit', cents: -cents, what: shared ? 'shared' : 'shop', who: shop, posted: workday(plus(at, 2)), line: [`${cut(shop, 25)} CAIRO E 07`],
      text: () => `لقد تم رد EGP${amt(cents)} على بطاقتكم الائتمانية المنتهية بـ# 3333 من ${cut(shop, 15)}>  .` });
  }
  insurance(day: string) { return this.#add({ at: `${day}T01:00`, acc: 'credit', cents: 2500, what: 'fee', posted: day, line: ['SOLIDARITY INSURANCE FEE'] }); }
  /** The bank turns a purchase into installments: it's still owed in full, but billed a part at a time. */
  installments(f: Fact, months: number) {
    const first = this.statementOf(f.posted!), due = `${pad(this.start.due)}-${nextMonth(first, this.start.due > this.start.closes ? 0 : 1)}`.split('-');
    this.plans.push({ key: f.key, cents: f.cents, months, first });
    this.notes.push({ at: later(f.at, 900), text: `لقد تم تقسيط مبلغ ${amt(f.cents)} جم من ${cut(f.who!, 15)} على بطاقتكم الائتمانية المنتهية بـ 3333 بقسط شهري ${amt(Math.floor(f.cents / months))} جم على ${months} شهر و سيتم سداد أول قسط يوم ${due[0]}/${due[2]}/${due[1]}` });
  }
  /** The card's bill is paid. texted: from the app, with the bank's two messages. Not: by itself, with a notice days before. */
  pay(at: string, cents: number, o: { texted?: boolean; notice?: boolean; elsewhere?: boolean } = {}) {
    const day = at.slice(0, 10);
    if (o.notice) this.notes.push({ at: later(at, -3 * 1440), text: `عميلنا العزيز، سيتم خصم ${amt(cents)} جم من حسابكم لسداد بطاقتك المنتهية بـ 3333  في ${at.slice(8, 10)}/${at.slice(5, 7)}` });
    const card = this.#add({ at, acc: 'credit', cents: -cents, what: 'pay', posted: day, line: ['PAYMENT RECEIVED - THANK YOU'], ...(o.texted ? { text: () => `تم سداد مبلغ ${amt(cents)} جم فى بطاقتكم الائتمانية المنتهية بـ 3333 بتاريخ ${long(at).slice(0, 6)}${at.slice(2, 4)}` } : {}) });
    if (!o.elsewhere) this.#add({ at, acc: 'current', cents: -cents, what: 'pay', posted: day, line: [`Online Transfer ${this.#ft()} -`, 'Settlement of My Credit Card'], ...(o.texted ? { text: () => `Your account ending with ********2222 is debited with amount EGP ${big(cents)}DR On ${at.slice(8, 10)} ${M3[+at.slice(5, 7) - 1]} ${at.slice(0, 4)} with transfer to  another account.` } : {}) });
    return card;
  }

  // ---------- what the bank knows ----------
  statementOf(posted: string) { return +posted.slice(8, 10) <= this.start.closes ? posted.slice(0, 7) : nextMonth(posted.slice(0, 7)); }
  #opening(acc: Fact['acc']) { return acc === 'current' ? this.start.opening : this.start.owed; }
  /** What the account really has (or what's really owed) at a moment. */
  really(acc: Fact['acc'], at: string) { return this.facts.reduce((t, f) => t + (f.acc === acc && f.at <= at ? f.cents : 0), this.#opening(acc)); }
  bill(month: string) {
    const until = `${month}-${pad(this.start.closes)}`, closing = this.facts.reduce((t, f) => t + (f.acc === 'credit' && f.posted && f.posted <= until ? f.cents : 0), this.start.owed);
    let waiting = 0;
    for (const p of this.plans) if (p.first <= month) { let k = 0; for (let m = p.first; m <= month; m = nextMonth(m)) k++; waiting += k >= p.months ? 0 : p.cents - Math.floor(p.cents / p.months) * k; }
    return { closing, waiting, due: Math.max(0, closing - waiting), minimum: Math.round(Math.max(0, closing - waiting) / 20) };
  }
  /** "Your statement is out", on that day. */
  announce(month: string, at: string) {
    const b = this.bill(month), due = `${pad(this.start.due)}/${nextMonth(month, this.start.due > this.start.closes ? 0 : 1).slice(5)}`;
    if (b.due > 0) this.notes.push({ at, text: `كشف حساب شهر ${AR[+month.slice(5) - 1]} ${month.slice(0, 4)}  لبطاقتك الائتمانية المنتهية بـ 3333 هو ${amt(b.due)} جم ، الحد الأدنى للسداد قبل  ${due} هو ${amt(b.minimum)} جم` });
  }
  /** Every message until a moment, in the order the bank sends them. */
  messages(until = '9999'): Message[] {
    const left = { current: this.start.opening, credit: this.start.owed }, out: Message[] = [], sorted = [...this.facts].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.key - b.key));
    sorted.forEach((f, i) => {
      left[f.acc] += f.cents;
      if (!f.text || f.at > until) return;
      const fee = sorted[i + 1]?.key === f.key + 1 && sorted[i + 1].what === 'fee' && !sorted[i + 1].line ? sorted[i + 1].cents : 0;   // taken with it
      out.push({ at: f.at, text: f.text(f.acc === 'current' ? left.current + fee : this.start.limit - left.credit), fact: f });
    });
    return [...out, ...this.notes.filter(n => n.at <= until)].map((m, i) => ({ m, i })).sort((a, b) => (a.m.at < b.m.at ? -1 : a.m.at > b.m.at ? 1 : a.i - b.i)).map(x => x.m);
  }

  // ---------- on paper ----------
  /** The account's lines for some months, by the day each was posted. */
  lines(from: string, until: string): Line[] {
    const out: (Line & { key: number })[] = [], mine = this.facts.filter(f => f.acc === 'current' && f.posted);
    for (const f of mine) if (f.line) { const next = this.facts.find(x => x.key === f.key + 1), fee = next?.what === 'fee' && !next.line && next.acc === 'current' ? next.cents : 0; out.push({ date: f.posted!, amount: (f.cents + fee) / 100, text: f.line, key: f.key }); }
    return out.filter(l => l.date >= from && l.date <= until).sort((a, b) => a.date.localeCompare(b.date) || a.key - b.key);
  }
  accountStatement(first: string, last = first): string {
    const from = `${first}-01`, before = this.lines('0000', plus(from, -1)).reduce((t, l) => t + Math.round(l.amount * 100), this.start.opening);
    return debitPages(from, monthEnd(last), before / 100, this.lines(from, monthEnd(last)), { account: '100000002222' }).map(p => layoutPage(toPdfItems(p))).join('\f');
  }
  cardStatement(month: string): string {
    const until = `${month}-${pad(this.start.closes)}`, from = plus(`${nextMonth(month, -1)}-${pad(this.start.closes)}`, 1), b = this.bill(month), before = this.bill(nextMonth(month, -1)).closing;
    const lines = this.facts.filter(f => f.acc === 'credit' && f.posted && f.posted >= from && f.posted <= until).sort((a, c) => a.posted!.localeCompare(c.posted!) || a.key - c.key)
      .map((f): CardLine => ({ date: f.line![0].startsWith('FOREIGN') ? f.who! : f.at.slice(0, 10), posted: f.posted!, amount: f.cents / 100, text: f.line![0] }));
    return creditPages(month, before / 100, lines, { card: '3333', limit: this.start.limit / 100, notBilled: b.waiting / 100, due: `${nextMonth(month, this.start.due > this.start.closes ? 0 : 1)}-${pad(this.start.due)}` }).map(p => layoutPage(toPdfItems(p))).join('\f');
  }
}
export { random, monthEnd };
