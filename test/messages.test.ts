// Bank messages made up by the thousand: every wording Millim knows, with random values, arriving in every untidy way.
// Then the same messages damaged: a damaged message may go unread, but it's never read as another amount or the other way round.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCib, splitSms } from '../src/parser/cib.ts';
import { accountOf } from '../src/ledger/accounts.ts';
import { useConfig, DEFAULT_CONFIG, config } from '../src/config.ts';
import type { ParsedSms } from '../src/parser/types.ts';

/** The same random numbers on every run, so a failure can be repeated. */
function random(seed: number) {
  const next = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)), pick = <T,>(xs: T[]) => xs[int(0, xs.length - 1)];
  return { next, int, pick };
}
type Rnd = ReturnType<typeof random>;

// places and people whose names could be taken for something else
const PLACES = ['TEST SHOP', 'Test Cafe 24', 'HOTPOINT', 'EGP STORE', 'SHOP 12/7', 'ON TIME', 'AT HOME 2020', 'SHOP.COM', 'A', 'WAS IT GOOD', 'CREDIT CARD SERVICES', 'Bill 500', 'مطعم تجربة', 'PAYMOB- Test', '24 SEVEN', 'THE REFUND', "TEST'S & CO", 'CASH ATM'];
const PEOPLE = ['TEST PERSON', 'شخص تجربة أحمد', 'TEST ALI M', 'مها يحيى'];

interface Made { text: string; want: ParsedSms }
/** One message of each wording. */
function make(r: Rnd): Made[] {
  const n = r.pick([r.int(1, 99), r.int(100, 99_999), r.int(100_000, 99_999_999)]) / 100, left = r.int(100, 9_999_999) / 100, each = r.int(100, 999_999) / 100;
  const commas = r.next() < 0.5, num = (x: number) => { const s = x.toFixed(2); return commas ? s.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : s; };
  const p2 = (x: number) => String(x).padStart(2, '0'), y = r.int(2024, 2031), m = r.int(1, 12), d = r.int(1, 28), h = r.int(0, 23), min = r.int(0, 59);
  const yy = `${p2(d)}/${p2(m)}/${y % 100}`, full = `${p2(d)}-${p2(m)}-${y}`, hm = `${p2(h)}:${p2(min)}`, at = `${y}-${p2(m)}-${p2(d)}T${hm}`, day = `${y}-${p2(m)}-${p2(d)}T00:00`;
  const shop = r.pick(PLACES), who = r.pick(PEOPLE), ref = r.pick(['1a2b3c4d', '12345678', 'FT26005TEST1', 'e3']), months = r.pick([3, 6, 12, 24]);
  const base = { amount: n, currency: 'EGP' };
  const [MON, month] = [['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][m - 1], ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'][m - 1]];
  return [
    { text: `Your credit card ending with#1111 was charged for EGP ${num(n)} at ${shop} on ${yy}  at ${hm}. Card available limit is EGP  ${num(left)}. For more details, please visit https://cib.eg/mb`,
      want: { kind: 'card_purchase', effect: 'spend', ...base, card: '1111', applePay: false, merchant: shop, occurredAt: at, availableLimit: left } },
    { text: `Your credit card ending with#1111 using Apple Pay was charged for EGP ${num(n)} at ${shop} on ${yy}  at ${hm}. Card available limit is EGP  ${num(left)}. For more details, please visit https://cib.eg/mb`,
      want: { kind: 'card_purchase', effect: 'spend', ...base, card: '1111', applePay: true, merchant: shop, occurredAt: at, availableLimit: left } },
    { text: `Your credit card #1111 was charged for USD ${num(n)} at ${shop} on ${yy}  at ${hm}. Available limit is  ${num(left)} and the available international limit to use is EGP 90000`,
      want: { kind: 'card_purchase', effect: 'spend', ...base, currency: 'USD', card: '1111', applePay: false, merchant: shop, occurredAt: at, availableLimit: left } },
    { text: `The transaction on your credit card#1111  from ${shop}  with EUR ${num(n).replace(/^0/, '')} on ${yy}  at ${hm} has been refunded. Please try again. Thank you`,
      want: { kind: 'refund', effect: 'refund', ...base, currency: 'EUR', card: '1111', merchant: shop, occurredAt: at } },
    { text: `لقد تم رد EGP${num(n)} على بطاقتكم الائتمانية المنتهية بـ# 1111 من ${shop}>  . يرجى ملاحظة أن هذا المبلغ سيتم إضافته إلى رصيد بطاقتك`,
      want: { kind: 'refund', effect: 'refund', ...base, card: '1111', merchant: shop } },
    { text: `لقد تم رد مبلغ ${num(n)} جم من رسوم الإصدار الخاصة ببطاقتكم الائتمانية المنتهية بـ1111`,
      want: { kind: 'fee_refund', effect: 'refund', ...base, card: '1111', merchant: 'CIB (رسوم الإصدار)' } },
    { text: `تم خصم EGP ${num(n)}  من بطاقة الخصم المباشر # **2222 باستخدام Apple Pay عند  ${shop} في  ${yy} ${hm}الرصيد المتاح  EGP${num(left)}.`,
      want: { kind: 'card_purchase', effect: 'spend', ...base, card: '2222', applePay: true, merchant: shop, occurredAt: at, balance: left } },
    { text: `تم خصم مبلغ  EGP ${num(n)} من بطاقة الخصم المباشر المنتهية بـ **2222 عند ${shop} في ${yy} ${hm} ، الرصيد المتاح ${num(left)} EGP`,
      want: { kind: 'card_purchase', effect: 'spend', ...base, card: '2222', merchant: shop, occurredAt: at, balance: left } },
    { text: `تم سحب مبلغ  EGP ${num(n)}  من بطاقة الخصم المباشر المنتهية بـ **2222 من      TEST ATM12 في ${yy} ${hm} ، الرصيد المتاح EGP ${num(left)}`,
      want: { kind: 'atm_withdrawal', effect: 'cash_withdrawal', ...base, card: '2222', merchant: 'TEST ATM12', occurredAt: at, balance: left } },
    { text: `تم سحب مبلغ  EGP ${num(n)}  من بطاقة الخصم المباشر المنتهية بـ **2222 في ${yy} ${hm} ، الرصيد المتاح EGP ${num(left)}`,
      want: { kind: 'atm_withdrawal', effect: 'cash_withdrawal', ...base, card: '2222', occurredAt: at, balance: left } },
    { text: `تم اضافة المعاملة الخاصة بـ ${shop} على بطاقة# **2222 باستخدام Apple Pay بقيمة ${num(n)} EGP بتاريخ ${yy} الرصيدالمتاح EGP ${num(left)}`,
      want: { kind: 'refund', effect: 'refund', ...base, card: '2222', applePay: true, merchant: shop, occurredAt: day, balance: left } },
    { text: `تم اضافة المعاملة من ${shop} بقيمة ${num(n)} EGP إلى بطاقتك المنتهية بـ **2222 . الرصيد المتاح EGP ${num(left)}`,
      want: { kind: 'refund', effect: 'refund', ...base, card: '2222', merchant: shop, balance: left } },
    { text: `تم إيداع مبلغ ${num(n)} EGP  في CIB TEST BRANCH في بطاقتك المنتهية بـ **2222 بتاريخ ${yy} ${hm} ،الرصيد المتاح ${num(left)} EGP`,
      want: { kind: 'cash_deposit', effect: 'internal', ...base, card: '2222', merchant: 'CIB TEST BRANCH', occurredAt: at, balance: left } },
    { text: `يرجى العلم انه تم تنفيذ عملية شراء لحظي من حسابك المنتهي بـ ********3333 بمبلغ ${num(n)} جم من ${shop} برقم مرجعي ${ref} بتاريخ ${full} ${hm} الرصيد المتاح ${num(left)} جم للمزيد، برجاء الاتصال بـ 19666.`,
      want: { kind: 'instapay_purchase', effect: 'spend', ...base, card: '3333', merchant: shop, reference: ref, occurredAt: at, balance: left } },
    { text: `يرجى العلم انه تم تنفيذ معاملة استرداد نقدي من خلال شبكة المدفوعات اللحظية من التاجر ${shop} بمبلغ ${num(n)} جم إلى حسابك المنتهي بـ ********3333 برقم مرجعي ${ref} بتاريخ ${full} ${hm} للمزيد، برجاء الاتصال بـ 19666`,
      want: { kind: 'refund', effect: 'refund', ...base, card: '3333', merchant: shop, reference: ref, occurredAt: at } },
    { text: `يرجى العلم انه تم تنفيذ تحويل لحظي بمبلغ ${num(n)} جم إلى حسابك المنتهي بـ ********3333 من ${who} برقم مرجعي ${ref} بتاريخ ${full} ${hm} للمزيد، برجاء الاتصال بـ 19666`,
      want: { kind: 'instapay_in', effect: 'transfer_in', ...base, card: '3333', counterparty: who, reference: ref, occurredAt: at } },
    { text: `يرجى العلم انه تم تنفيذ تحويل لحظي بمبلغ ${num(n)} جم من حسابك المنتهي بـ ********3333 برقم مرجعي ${ref} بتاريخ ${full} ${hm} للمزيد، برجاء الاتصال بـ 19666`,
      want: { kind: 'instapay_out', effect: 'transfer_out', ...base, card: '3333', reference: ref, occurredAt: at } },
    { text: `يرجى العلم أنه تم خصم مبلغ EGP ${num(n)} من حساب ********3333 عبر شبكة المدفوعات اللحظية (IPN) من خلال خدمات الإنترنت البنكية بتاريخ ${full} ${hm} إلى ${who} برقم مرجعي ${ref}`,
      want: { kind: 'instapay_out', effect: 'transfer_out', ...base, card: '3333', counterparty: who, reference: ref, occurredAt: at } },
    { text: `عميلنا العزيز لقد تم تحويل مبلغ EGP${num(n)} على حسابكم لدينا من جهة العمل`, want: { kind: 'salary', effect: 'income', ...base, merchant: 'Salary' } },
    { text: `تم سداد مبلغ ${num(n)} جم فى بطاقتكم الائتمانية المنتهية بـ 1111 بتاريخ ${full.slice(0, 6)}${y % 100}`, want: { kind: 'card_payment', effect: 'internal', ...base, card: '1111', occurredAt: day } },
    { text: `Your account ending with ********3333 is debited with amount EGP ${num(n)}DR On ${p2(d)} ${MON} ${y} with transfer to  another account.  For more information, please contact 19666.`,
      want: { kind: 'account_transfer_out', effect: 'internal', ...base, card: '3333', occurredAt: day } },
    { text: `Your EGP account No ********3333 was charged for EGP ${num(n)} being check No 000012345 at TEST BR. on ${p2(d)} ${MON} ${y}`,
      want: { kind: 'account_debit', effect: 'spend', ...base, card: '3333', merchant: 'Cheque', reference: '000012345', occurredAt: day } },
    { text: `لقد تم تقسيط مبلغ ${num(n)} جم من ${shop} على بطاقتكم الائتمانية المنتهية بـ 1111 بقسط شهري ${num(each)} جم على ${months} شهر / أشهر على أن يتم سداد أول قسط يوم ${p2(d)}/${p2(m)}/${y}ولمزيد من المعلومات`,
      want: { kind: 'installment_plan', effect: 'info', ...base, card: '1111', merchant: shop, extra: { monthly: each, months, firstDue: `${p2(d)}/${p2(m)}/${y}` } } },
    { text: `كشف حساب شهر ${month} ${y}  لبطاقتك الائتمانية المنتهية بـ 1111 هو ${num(n)} جم ، الحد الأدنى للسداد قبل  ${p2(d)}/${p2(m)} هو ${num(each)} جم .يمكنك الاطلاع على تفاصيل كشف الحساب`,
      want: { kind: 'card_statement', effect: 'info', ...base, card: '1111', extra: { month: `${month} ${y}`, dueDate: `${p2(d)}/${p2(m)}`, minimumDue: each } } },
    { text: `عميلنا العزيز، سيتم خصم ${num(n)} جم من حسابكم لسداد بطاقتك المنتهية بـ 1111  في ${p2(d)}/${p2(m)}, في حالة أن يوم السداد يزامن عطلة رسمية سوف يتم الخصم قبل العطلات الرسمية.`,
      want: { kind: 'autopay_notice', effect: 'info', ...base, card: '1111', extra: { dueDate: `${p2(d)}/${p2(m)}` } } },
  ];
}

const same = (r: Rnd, s: string, re: RegExp, f: (x: string) => string, p: number) => s.replace(re, x => (r.next() < p ? f(x) : x));
/** Ways a message can look different and still be the same message. */
const NOISE: Record<string, (s: string, r: Rnd) => string> = {
  'invisible marks anywhere': (s, r) => same(r, s, /./gs, x => x + r.pick(['\u200e', '\u200f', '\u061c', '\u200b', '\u202b', '\ufeff', '\u2069']), 0.15),
  'other spaces': (s, r) => same(r, s, / /g, () => r.pick(['\u00a0', '\u202f', '  ', '\t', ' \u200f ']), 0.6),
  'line breaks': (s, r) => same(r, s, / /g, () => r.pick(['\n', '\r\n']), 0.15),
  'Arabic digits': s => s.replace(/(?<=\d),(?=\d)/g, '٬').replace(/(?<=\d)\.(?=\d)/g, '٫').replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[+d]),
  'Persian digits': s => s.replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[+d]),
  'stretched letters': (s, r) => same(r, s, /[بتسلم](?=[ا-ي])/g, x => `${x}ـ`, 0.4),
  'vowel marks': (s, r) => same(r, s, /[تمصخ]/g, x => `${x}${r.pick(['َ', 'ُ', 'ّ'])}`, 0.3),
  'EGP next to its number': s => s.replace(/EGP +(?=[\d.])/g, 'EGP'),
  'EGP in Arabic': s => s.replace(/EGP *([\d,]+\.\d\d)/g, '$1 جم').replace(/([\d,]+\.\d\d) *EGP/g, '$1 ج.م'),
  'ج.م': s => s.replace(/جم(?![ا-ي])/g, 'ج.م.'),
  'جنيه': s => s.replace(/ جم(?![ا-ي])/g, ' جنيه مصري'),
  'words around it': s => `CIB: ${s} شكرا`,
};

test('every wording, with any values and any untidiness, is read exactly', () => {
  const r = random(1);
  for (let i = 0; i < 60; i++) for (const { text, want } of make(r)) {
    assert.deepEqual(parseCib(text), want, text);
    for (const [name, f] of Object.entries(NOISE)) {
      if (/^(?:ج\.م|جنيه|EGP)/.test(name) && /EGP STORE/.test(text)) continue;            // this shop's own name would change too
      const noisy = f(text, r);
      assert.deepEqual(parseCib(noisy), want, `${name}: ${noisy}`);
    }
  }
});

// what a reading does to the account (or, for a card payment, to what's owed on the card)
const SIGN: Record<string, number> = { spend: -1, cash_withdrawal: -1, transfer_out: -1, refund: 1, income: 1, transfer_in: 1 };
const sign = (p: ParsedSms) => SIGN[p.effect] ?? (p.effect === 'internal' ? (p.kind === 'account_transfer_out' ? -1 : 1) : undefined);
test('a damaged message is never read as another amount, balance, account or direction', () => {
  const r = random(+(process.env.SEED ?? 2)); let unread = 0, count = 0;
  for (let i = 0; i < +(process.env.ROUNDS ?? 60); i++) for (const { text, want } of make(r)) for (let k = 0; k < 6; k++) {
    // damage: up to three letters lost, doubled, swapped or replaced (never inside a number), words lost, or the end cut off
    let chars = [...text]; const numbers = new Set<number>(); for (const m of text.matchAll(/\d[\d.,:/-]*|[*#]+|[.,-]\d/g)) for (let j = m.index - 1; j <= m.index + m[0].length; j++) numbers.add(j);
    const free = chars.map((_, j) => j).filter(j => !numbers.has(j));
    for (let e = r.int(1, 3); e > 0; e--) { const j = r.pick(free); const how = r.int(0, 4); chars[j] = how === 0 ? '' : how === 1 ? chars[j] + chars[j] : how === 2 ? r.pick(['x', 'م', ' ', '.', 'ا']) : how === 3 ? `${chars[j]}\u200f` : ' '; }
    let s = chars.join('');
    if (r.next() < 0.3) { const w = s.split(' '), a = r.int(0, w.length - 1); w.splice(a, r.int(1, 3)); s = w.join(' '); }
    if (r.next() < 0.3) s = s.slice(0, r.int(10, s.length));
    const got = parseCib(s); count++;
    const why = `${JSON.stringify(got)}\n${s}\n${text}`;
    if (got.balance !== undefined) assert.equal(got.balance, want.balance, why);
    if (got.availableLimit !== undefined) assert.equal(got.availableLimit, want.availableLimit, why);
    if (got.card !== undefined) assert.equal(got.card, want.card, why);
    if (sign(got) === undefined) { unread++; continue; }
    assert.equal(got.amount, want.amount, why); assert.equal(got.currency, want.currency, why);
    assert.equal(sign(got), sign(want), why);
  }
  assert.ok(unread < count * 0.75, `${unread} of ${count} unread`);
});

test('two messages in one text: neither is half read, and they can be separated', () => {
  const r = random(3);
  for (let i = 0; i < 300; i++) {
    const a = r.pick(make(r)), b = r.pick(make(r)), glue = r.pick(['\n', ' ', '\n\n', '. ', /[\u0621-\u064a]$/.test(a.text) ? ' ' : '']), text = a.text + glue + b.text;
    assert.equal(parseCib(text).kind, 'unknown', text);
    assert.deepEqual(splitSms(text).map(parseCib), [a.want, b.want], text);
  }
  for (const { text } of make(r)) assert.deepEqual(splitSms(text), [text]);
  assert.equal(splitSms('hello\nI sent you EGP 500\nbye').length, 1);
});
