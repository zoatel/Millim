import type { Effect, Kind, ParsedSms } from './types.ts';

// How a message is read:
//   1. the bank's own wordings, word for word (RULES);
//   2. any other wording about money that moved, by its parts: what happened, whose card or account, how much (byParts).
//      It's booked (marked `loose`) only when every part is certain and the message is the bank's. Otherwise it's 'unknown':
//      kept and never booked. Its card and balance still let the ledger find the real amount.
//   3. codes, ads, chats and notices, which aren't kept.

// The Worker has about 10 ms of CPU for a whole request, and preparing a pattern for the first time costs far more than running
// it. So patterns stay simple (amounts, digits and dates are only cut out by them, and checked in code), none has the "i" flag
// or \p{L} (150 ms together), and each rule names a word (`has`) that must be there before its pattern is touched.

// ---------- the text ----------

const MAX = 3000; // the longest real message is about 600 letters
/** One form for every way the same message can arrive: Arabic digits, invisible marks, stretched letters, line breaks. */
export function normalize(text: string): string {
  return text.slice(0, MAX * 2).normalize('NFKC')
    .replace(/[\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/g, '') // invisible marks: removed, not spaces, because one can sit inside a number
    .replace(/[\u0640\u064b-\u0652\u0670]+/g, '')                                 // stretching (ـ) and vowel marks
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0))
    .replace(/٫/g, '.').replace(/٬/g, ',')
    .replace(/جنيها? ?(?:ال)?مصر[يى]/g, 'جم').replace(/ج ?\. ?م(?:\.|(?![\u0621-\u064a.]))/g, 'جم ').replace(/\bL\.E(?:\.|\b)/gi, 'EGP ') // so that a point is always part of a number
    .replace(/\s+/g, ' ').trim().slice(0, MAX);
}
/** The same text, letter for letter, with one spelling: lower case, and أ إ آ ا, ى ي, ة ه as one. Patterns run on this one; names are cut from the original. */
const plain = (t: string) => t.replace(/[A-Z]+/g, x => x.toLowerCase()).replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');

// ---------- the pieces of a pattern ----------

/** Patterns are written as the bank writes, in lower case. A space matches a gap or none. */
const R = (s: string, flags = 'd') => new RegExp(s.replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ /g, ' ?'), flags);

const L = '[a-z\\u0621-\\u064a\\u0671-\\u06d3]';        // a letter
const NUM = String.raw`\.?\d[\d,]*(?:\.\d+)?`;           // also ".93" (no digit before the point)
const MONEY = String.raw`((?:[^\s\d]{2,6} )?${NUM}(?: [^\s\d]{2,6})??)`;   // "EGP 1,500.00", "1500.00 جم": money() checks it
const MONEY_END = MONEY.replace('??)', '?)');             // the same, when nothing follows it in the pattern
const LAST4 = String.raw`[\s:]*([\d*#x•][\d*#x•\s-]{3,30})`;               // "**1111", "# 1111", "541234******1111": last4() checks it
const DATE = String.raw`\d{1,4}[\/.\s-]?[\da-z]{1,9}[\/.\s-]?\d{2,4}(?!:|\d:)`;
const TIME = String.raw`\d{1,2}:\d{2}(?::\d{2})?(?: (?:am|pm|[صم](?!${L})))?`;
const WHEN = `(${DATE})(?: (?:at|الساعة|[,،-])? (${TIME}))?`;
const NAME = '(.{1,120}?)';                              // a place or a person: never long enough to swallow a second message
const DONE = '(?<![\\u0621-\\u064a])[وف]?تم';             // "تم", not the "تم" in "لم يتم" (wasn't) or "سيتم" (will be)

const num = (s?: string) => {
  if (!s || !/^(?:\d{1,3}(?:,\d{3})+|\d*)(?:\.\d+)?$/.test(s)) return undefined; // "12,34.50" isn't a number we understand
  const n = Number(s.replace(/,/g, ''));
  return n < 1e9 ? n : undefined;
};
// every currency a card can be charged in (ISO 4217)
const CODES = new Set(`AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XOF XPF YER ZAR ZMW ZWG`.split(' '));
const unit = (s = '') => { const u = s.trim().toUpperCase(); return !u ? undefined : /^(?:جم|جنيه(?:ا|ات)?|LE)$/.test(u) ? 'EGP' : CODES.has(u) ? u : '?'; };
/** An amount and its currency. Neither is ever guessed: no currency, or two different ones, isn't an amount. */
function money(s?: string): { amount: number; currency: string } | undefined {
  const m = s?.match(/^([^\d]*?)(\.?\d[\d,]*(?:\.\d+)?)([^\d]*)$/), amount = num(m?.[2]), a = unit(m?.[1]), b = unit(m?.[3]), currency = a ?? b;
  return amount === undefined || !currency || currency === '?' || (a && b && a !== b) ? undefined : { amount, currency };
}
/** The last 4 digits, when the number is hidden the way a bank hides it ("**1111"). A whole number is something a person typed. */
const last4 = (s?: string) => s?.match(/^(?:[\d\s-]{0,10}[*#x•][*#x•\s-]*)?(\d{4})[\s-]*$/i)?.[1];
const clean = (s?: string) => s?.replace(/[>\s.]+$/, '').trim() || undefined;

const EN_MONTH = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const two = (n: number | string) => String(n).padStart(2, '0');
/** "02/02/26" or "30-01-2026" + "20:16" → "2026-02-02T20:16". A day that doesn't exist is no date: the time it arrived is used. */
function toLocal(date?: string, time?: string): string | undefined {
  const p = date?.toLowerCase().match(/\d+|[a-z]+/g);
  if (p?.length !== 3) return undefined;
  let [d, m, y] = /[a-z]/.test(p[1]) ? [+p[0], EN_MONTH.indexOf(p[1].slice(0, 3)) + 1, +p[2]] : p[0].length === 4 ? [+p[2], +p[1], +p[0]] : p.map(Number);
  if (y < 100) y += 2000;
  if (m > 12 && d <= 12) [d, m] = [m, d]; // month first: certain only when the other order is impossible
  if (!(y >= 2000 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate())) return undefined;
  let [h, min] = (time ?? '0:00').split(':').map(x => parseInt(x));
  if (/م|pm/i.test(time ?? '') && h < 12) h += 12; else if (/ص|am/i.test(time ?? '') && h === 12) h = 0;
  return `${y}-${two(m)}-${two(d)}T${h < 24 && min < 60 ? `${two(h)}:${two(min)}` : '00:00'}`;
}

const LEFT_NUM = String.raw`([^\d]{0,14}?)(${NUM})(?! ?\d)([^\d]{0,5})`;
const BALANCE = R(`(?:الرصيد المتاح|رصيدكم? المتاح|available balance)${LEFT_NUM}`), LIMIT = R(`(?:available limit|الحد (?:الائتماني )?المتاح)${LEFT_NUM}`);
/** What the message (in its plain form) says is left. A number cut off by the end of the text ("EGP 213" of 21,380.35) isn't used. */
function left(p: string, re: RegExp): { value?: number; currency?: string } {
  const m = p.includes('متاح') || p.includes('available') ? p.match(re) : null, n = num(m?.[2]);
  if (!m || n === undefined || (/^[\s.,]*$/.test(p.slice(m.indices![2]![1])) && !/\.\d\d$/.test(m[2]))) return {};
  const minus = /-$|-(?:egp|جم) ?$/.test(m[1]) || m[3][0] === '-', words = m[1].replace(/هو|\bis\b|[:-]/g, '');
  if ((m[1].includes('-') && !minus) || /^ ?(?:dr|cr)\b/.test(m[3])) return {};
  return { value: minus ? -n : n, currency: unit(words) ?? unit(m[3].match(/^ ?([a-z]{3}|جم|جنيه)(?![a-z\u0621-\u064a])/)?.[1]) };
}
/** The balance. An account whose balance is in another currency isn't the one Millim keeps: its number is never used as yours. */
function balanceOf(p: string): Partial<ParsedSms> {
  const b = left(p, BALANCE);
  return b.currency && b.currency !== 'EGP' ? { accountCurrency: b.currency } : { balance: b.value };
}
const limitOf = (p: string) => left(p, LIMIT).value;

// ---------- 1. the bank's own wordings (order matters: the first match wins) ----------

type Read = Partial<ParsedSms> | undefined;
/** `m`: what the pattern cut out, from the original text. `p`: the whole message in its plain form. */
interface Rule { kind: Kind; effect: Effect; has: string; re: RegExp; map: (m: (string | undefined)[], p: string) => Read }

const CREDIT = `بطاقتكم الائتمانية المنتهية ب${LAST4}`, DEBIT = `بطاقة الخصم المباشر(?: المنتهية ب)?${LAST4}`, ACCOUNT = `حسابك المنتهي ب${LAST4}`;
const dayMonth = (s = '') => s.split('/').map(two).join('/');
// the months whose spelling varies, as CIB writes them
const MONTHS: [RegExp, string][] = [[/^يوني/, 'يونيو'], [/^يولي/, 'يوليو'], [/^.بريل/, 'أبريل'], [/^.غسطس/, 'أغسطس'], [/^.كتوبر/, 'أكتوبر']];
/** An account (not a card) charged in another currency is an account in that currency. */
const foreignAccount = (m?: { currency: string }) => (m && m.currency !== 'EGP' ? { accountCurrency: m.currency } : {});

const RULES: Rule[] = [
  // Card purchase (English; a debit card's says the balance). Two layouts:
  //  "Your credit card ending with#3333 [using Apple Pay] was charged for EGP 123.45 at X on 12/06/26  at 18:34. Card available limit is EGP 12345.67."
  //  "Your credit card #3333 was charged for USD 1.23 at X on 14/09/26  at 16:18. Available limit is  12345.67 and ..."
  {
    kind: 'card_purchase', effect: 'spend', has: 'charged',
    re: R(`your (?:credit|debit) card (?:ending with)?${LAST4} (using apple pay )?was charged for ${MONEY} at ${NAME} on ${WHEN}`),
    map: (m, p) => ({ card: last4(m[1]), applePay: !!m[2], ...money(m[3]), merchant: clean(m[4]), occurredAt: toLocal(m[5], m[6]), ...balanceOf(p), availableLimit: limitOf(p) }),
  },
  // Credit card refund (English)
  {
    kind: 'refund', effect: 'refund', has: 'refunded',
    re: R(`the transaction on your credit card${LAST4} from ${NAME} with ${MONEY} on ${WHEN} has been refunded`),
    map: m => ({ card: last4(m[1]), merchant: clean(m[2]), ...money(m[3]), occurredAt: toLocal(m[4], m[5]) }),
  },
  // Bank fee refund: "لقد تم رد مبلغ 123.45 جم من رسوم الإصدار الخاصة ببطاقتكم الائتمانية المنتهية بـ3333"
  {
    kind: 'fee_refund', effect: 'refund', has: 'رسوم',
    re: R(`${DONE} رد مبلغ ${MONEY} من (رسوم.{1,60}?) الخاصة ب${CREDIT}`),
    map: m => ({ ...money(m[1]), merchant: `CIB (${clean(m[2])})`, card: last4(m[3]) }),
  },
  // Credit card refund (Arabic): "لقد تم رد EGP1.23 على بطاقتكم الائتمانية المنتهية بـ# 3333 من talabat.com>  ."
  {
    kind: 'refund', effect: 'refund', has: 'رد',
    re: R(String.raw`${DONE} رد ${MONEY} على ${CREDIT} من ${NAME}>?(?:\s\.|\.?\sيرجى)`),
    map: m => ({ ...money(m[1]), card: last4(m[2]), merchant: clean(m[3]) }),
  },
  // Debit card, paid with the card or with Apple Pay:
  //  "تم خصم مبلغ  EGP 123.45 من بطاقة الخصم المباشر المنتهية بـ **1111 عند X في 30/01/26 08:30 ، الرصيد المتاح 1234.56 EGP"
  //  "تم خصم EGP 123.45  من بطاقة الخصم المباشر # **1111 باستخدام Apple Pay عند  X في  02/02/26 20:16الرصيد المتاح  EGP1234.56."
  {
    kind: 'card_purchase', effect: 'spend', has: 'خصم',
    re: R(`${DONE} خصم (?:مبلغ )?${MONEY} من ${DEBIT}(باستخدام apple pay )?عند ${NAME} في ${WHEN}`),
    map: (m, p) => ({ ...money(m[1]), card: last4(m[2]), applePay: m[3] ? true : undefined, merchant: clean(m[4]), occurredAt: toLocal(m[5], m[6]), ...balanceOf(p) }),
  },
  // ATM: "تم سحب مبلغ  EGP 123.45  من بطاقة الخصم المباشر المنتهية بـ **1111 من CIB BRANCH 1 في 24/04/26 17:33 ، الرصيد المتاح EGP 12345.67"
  {
    kind: 'atm_withdrawal', effect: 'cash_withdrawal', has: 'سحب',
    re: R(`${DONE} سحب (?:مبلغ )?${MONEY} من ${DEBIT}(?:من ${NAME} )?في ${WHEN}`),
    map: (m, p) => ({ ...money(m[1]), card: last4(m[2]), merchant: clean(m[3]), occurredAt: toLocal(m[4], m[5]), ...balanceOf(p) }),
  },
  // Debit refund A: "تم اضافة المعاملة الخاصة بـ X على بطاقة# **1111 باستخدام Apple Pay بقيمة 123.45 EGP بتاريخ 10/06/26 الرصيدالمتاح EGP 12345.67"
  {
    kind: 'refund', effect: 'refund', has: 'الخاصه',
    re: R(`${DONE} إضافة المعاملة الخاصة ب ${NAME} على بطاقة${LAST4}(باستخدام apple pay )?بقيمة ${MONEY} بتاريخ ${WHEN}`),
    map: (m, p) => ({ merchant: clean(m[1]), card: last4(m[2]), applePay: !!m[3], ...money(m[4]), occurredAt: toLocal(m[5], m[6]), ...balanceOf(p) }),
  },
  // Debit refund B: "تم اضافة المعاملة من Uber بقيمة 1.23 EGP إلى بطاقتك المنتهية بـ **1111 . الرصيد المتاح EGP 12345.67"
  {
    kind: 'refund', effect: 'refund', has: 'المعامله',
    re: R(`${DONE} إضافة المعاملة من ${NAME} بقيمة ${MONEY} إلى بطاقتك المنتهية ب${LAST4}`),
    map: (m, p) => ({ merchant: clean(m[1]), ...money(m[2]), card: last4(m[3]), ...balanceOf(p) }),
  },
  // Cash deposit: "تم إيداع مبلغ 1234.56 EGP  في CIB BRANCH 2 في بطاقتك المنتهية بـ **1111 بتاريخ 02/06/26 07:37 ،الرصيد المتاح 12345.67 EGP"
  {
    kind: 'cash_deposit', effect: 'internal', has: 'ايداع',
    re: R(`${DONE} إيداع مبلغ ${MONEY} في ${NAME} في بطاقتك المنتهية ب${LAST4} بتاريخ ${WHEN}`),
    map: (m, p) => ({ ...money(m[1]), merchant: clean(m[2]), card: last4(m[3]), occurredAt: toLocal(m[4], m[5]), ...balanceOf(p) }),
  },
  // InstaPay purchase: "تم تنفيذ عملية شراء لحظي من حسابك المنتهي بـ ********2222 بمبلغ 12.34 جم من Mobile Recharge برقم مرجعي 58ac09b2 بتاريخ 09-05-2026 06:47 الرصيد المتاح ..."
  {
    kind: 'instapay_purchase', effect: 'spend', has: 'شراء',
    re: R(String.raw`${DONE} تنفيذ عملية شراء لحظي من ${ACCOUNT}بمبلغ ${MONEY} من ${NAME} برقم مرجعي ([\w-]+) بتاريخ ${WHEN}`),
    map: (m, p) => ({ card: last4(m[1]), ...money(m[2]), merchant: clean(m[3]), reference: clean(m[4]), occurredAt: toLocal(m[5], m[6]), ...balanceOf(p) }),
  },
  // InstaPay cashback: "تم تنفيذ معاملة استرداد نقدي من خلال شبكة المدفوعات اللحظية من التاجر X بمبلغ 12.34 جم إلى حسابك المنتهي بـ ****2222 برقم مرجعي ..."
  {
    kind: 'refund', effect: 'refund', has: 'استرداد',
    re: R(String.raw`${DONE} تنفيذ معاملة استرداد نقدي .{0,80}?من التاجر ${NAME} بمبلغ ${MONEY} إلى ${ACCOUNT}برقم مرجعي ([\w-]+) بتاريخ ${WHEN}`),
    map: m => ({ merchant: clean(m[1]), ...money(m[2]), card: last4(m[3]), reference: clean(m[4]), occurredAt: toLocal(m[5], m[6]) }),
  },
  // InstaPay received: "تم تنفيذ تحويل لحظي بمبلغ X جم إلى حسابك المنتهي بـ ****2222 من NAME برقم مرجعي ref بتاريخ 30-01-2026 22:17"
  {
    kind: 'instapay_in', effect: 'transfer_in', has: 'الي',
    re: R(String.raw`${DONE} تنفيذ تحويل لحظي بمبلغ ${MONEY} إلى ${ACCOUNT}من ${NAME} برقم مرجعي ([\w-]+) بتاريخ ${WHEN}`),
    map: m => ({ ...money(m[1]), card: last4(m[2]), counterparty: clean(m[3]), reference: clean(m[4]), occurredAt: toLocal(m[5], m[6]) }),
  },
  // InstaPay sent: "تم تنفيذ تحويل لحظي بمبلغ X جم من حسابك المنتهي بـ ****2222 برقم مرجعي ref بتاريخ 30-01-2026 22:17" (and the recipient, if it's ever named)
  {
    kind: 'instapay_out', effect: 'transfer_out', has: 'لحظي',
    re: R(String.raw`${DONE} تنفيذ تحويل لحظي بمبلغ ${MONEY} من ${ACCOUNT}(?:إلى ${NAME} )?برقم مرجعي ([\w-]+) بتاريخ ${WHEN}`),
    map: m => ({ ...money(m[1]), card: last4(m[2]), counterparty: clean(m[3]), reference: clean(m[4]), occurredAt: toLocal(m[5], m[6]) }),
  },
  // InstaPay sent from internet banking, recipient named: "تم خصم مبلغ EGP 123.45 من حساب ********2222 عبر شبكة المدفوعات اللحظية (IPN)
  //   [من خلال خدمات الإنترنت البنكية] بتاريخ 30-01-2026 22:17 إلى NAME برقم مرجعي FT…" (sometimes after "يرجى العلم أنه" or as "وتم")
  {
    kind: 'instapay_out', effect: 'transfer_out', has: '(ipn)',
    re: R(String.raw`${DONE} خصم مبلغ ${MONEY} من حساب${LAST4}عبر شبكة المدفوعات اللحظية \(ipn\).{0,80}?بتاريخ ${WHEN} إلى ${NAME} برقم مرجعي ([\w-]+)`),
    map: m => ({ ...money(m[1]), card: last4(m[2]), occurredAt: toLocal(m[3], m[4]), counterparty: clean(m[5]), reference: clean(m[6]) }),
  },
  // Salary: "عميلنا العزيز لقد تم تحويل مبلغ EGP12,345.67 على حسابكم لدينا من جهة العمل" (names no account)
  {
    kind: 'salary', effect: 'income', has: 'العمل',
    re: R(`${DONE} تحويل مبلغ ${MONEY} على حسابكم لدينا من جهة العمل`),
    map: m => ({ ...money(m[1]), merchant: 'Salary' }),
  },
  // Credit card payment: "تم سداد مبلغ 1234.56 جم فى بطاقتكم الائتمانية المنتهية بـ 3333 بتاريخ 01-08-26"
  {
    kind: 'card_payment', effect: 'internal', has: 'سداد',
    re: R(`${DONE} سداد مبلغ ${MONEY} في ${CREDIT}(?:بتاريخ ${WHEN})?`),
    map: m => ({ ...money(m[1]), card: last4(m[2]), occurredAt: toLocal(m[3], m[4]) }),
  },
  // English twin of the card payment: "Your account ending with ****2222 is debited with amount EGP 1,234.56DR On 02 AUG 2026 with transfer to  another account."
  // (Any other reason after "with" isn't a transfer: it's read by its parts.)
  {
    kind: 'account_transfer_out', effect: 'internal', has: 'debited',
    re: R(`your account ending with${LAST4}is debited with amount ${MONEY} dr(?: on (${DATE}))? with transfer to another account`),
    map: m => ({ card: last4(m[1]), ...money(m[2]), occurredAt: toLocal(m[3]), ...foreignAccount(money(m[2])) }),
  },
  // Cheque: "Your EGP account No ********2222 was charged for EGP 123.00 being check No 000000001 at A BRANCH on 01 OCT 2030"
  {
    kind: 'account_debit', effect: 'spend', has: 'being',
    re: R(String.raw`your (?:[a-z]{3} )?account (?:no\.? |ending with )?${LAST4}was charged for ${MONEY} being che(?:ck|que) (?:no\.? )?(\d{1,20})(?: at .{1,120}? on ${WHEN})?`),
    map: m => ({ card: last4(m[1]), ...money(m[2]), merchant: 'Cheque', reference: clean(m[3]), occurredAt: toLocal(m[4], m[5]), ...foreignAccount(money(m[2])) }),
  },
  // Installment conversion (purchase was already charged in full)
  {
    kind: 'installment_plan', effect: 'info', has: 'تقسيط',
    re: R(String.raw`${DONE} تقسيط مبلغ ${MONEY} من ${NAME} على ${CREDIT}بقسط شهري ${MONEY} على (\d{1,3}) (?:شهر|أشهر)(?:.{0,60}?أول قسط يوم (\d{2}\/\d{2}\/\d{4}))?`),
    map: m => { const each = money(m[4]); return each && { ...money(m[1]), merchant: clean(m[2]), card: last4(m[3]), extra: { monthly: each.amount, months: Number(m[5]), ...(m[6] ? { firstDue: m[6] } : {}) } }; },
  },
  // Statement: "كشف حساب شهر يوليو 2026  لبطاقتك الائتمانية المنتهية بـ 3333 هو 1234.56 جم ، الحد الأدنى للسداد قبل  05/08 هو 123.45 جم"
  {
    kind: 'card_statement', effect: 'info', has: 'كشف',
    re: R(String.raw`كشف حساب شهر (${L}{3,10}) (\d{4}) لبطاقتك الائتمانية المنتهية ب${LAST4}هو ${MONEY} [,،.]? الحد الأدنى للسداد قبل (\d{1,2}\/\d{1,2})(?:\/\d{2,4})? هو ${MONEY_END}`),
    map: m => { const least = money(m[6]), name = m[1]!; return least && { card: last4(m[3]), ...money(m[4]), extra: { month: `${MONTHS.find(([re]) => re.test(name))?.[1] ?? name} ${m[2]}`, dueDate: dayMonth(m[5]), minimumDue: least.amount } }; },
  },
  // Autopay notice: "سيتم خصم 1234.56 جم من حسابكم لسداد بطاقتك المنتهية بـ 3333  في 05/09"
  {
    kind: 'autopay_notice', effect: 'info', has: 'سيتم',
    re: R(String.raw`سيتم خصم (?:مبلغ )?${MONEY} من حسابكم لسداد بطاقتك المنتهية ب${LAST4}في (\d{1,2}\/\d{1,2})`),
    map: m => ({ ...money(m[1]), card: last4(m[2]), extra: { dueDate: dayMonth(m[3]) } }),
  },
];

/** Something happened: "تم …" or "was …". Without it, no money has moved. */
const HAPPENED = /(?<![\u0621-\u064a])[وف]?تمت?[^\u0621-\u064a]|\b(?:was|is|were|been) /;
const RAN_ON = /(?<![\u0621-\u064a])تم ?(?:خصم|سحب|رد|ايداع|اضافه|سداد|تحويل|تنفيذ)|\b(?:was|is|been) (?:charged|debited|credited|refunded)/;

/** What a pattern found, cut from the original text (the plain one has the same length). */
const cut = (m: RegExpMatchArray, t: string) => m.indices!.map(i => i && t.slice(i[0], i[1]));

function exact(t: string, p: string): { read: ParsedSms; rest: [string, string] } | undefined {
  for (const rule of RULES) {
    const m = p.includes(rule.has) ? p.match(rule.re) : null, read = m && rule.map(cut(m, t), p);
    if (!m || !read || read.amount === undefined || !(read.card || rule.kind === 'salary')) continue;
    // a name with "was charged" in it isn't a name: the message ran into the next one. And "hadn't been charged" isn't a charge
    if (RAN_ON.test(plain(read.merchant ?? read.counterparty ?? '')) || /(?:^| )(?:لم|لن|عدم) (?:[^ ]+ ){0,2}$/.test(p.slice(0, m.index))) continue;
    const from = m.index!, without = (s: string) => `${s.slice(0, from)} | ${s.slice(from + m[0].length)}`;
    return { read: { kind: rule.kind, effect: rule.effect, ...read }, rest: [without(t), without(p)] };
  }
}

// ---------- 2. any other wording, by its parts ----------

// what happened, only when it has happened: "تم خصم", "was charged"
const AR_VERB = R(`${DONE}ت? (?:بنجاح )?(?:تنفيذ |إجراء |إتمام )?(?:عملية |معاملة |أمر )?(?:ال)?(خصم|سحب|دفع|سداد|شراء|إيداع|إضافة|رد|استرداد|استرجاع|تحويل|حوالة)(?!${L})`, 'dg');
const EN_VERB = /\b(?:was|is|were|been) (?:successfully )?(charged|debited|deducted|withdrawn|credited|deposited|refunded|reversed|transferred)\b/dg;
const OUT = /^(?:خصم|سحب|دفع|سداد|شراء|charged|debited|deducted|withdrawn)$/, MOVE = /^(?:تحويل|حواله|transferred)$/;
// whose: a card or an account and its last digits, with the word before it ("from", "to")
const OWNER = R(String.raw`(?:(?<!${L})(من|إلى|في|على|ل|ب|from|to|into|in|on) (?:your |the )?)?((?:egp |usd |eur |gbp |credit |debit |prepaid |current |savings )*(?:ال)?(?:حساب|بطاق|account|card)(?:(?!حساب|بطاق|account|card)[^\d.*#•]){0,40}?)(?:(?:المنتهية?|تنتهي)(?: ب)?(?:رقم)?|رقم|ending(?: with| in)?|ends with|no\.?|(?=[*#•]))${LAST4}(?![.,]?\d)`, 'dg');
const CURRENCY = '(?:جم|جنيه(?:ا|ات)?|le|egp|usd|eur|gbp|sar|aed|kwd|qar|bhd|omr|jod|chf|cad|aud|try)'; // named ones only: "AUG 2026" is a date
const AMOUNTS = R(String.raw`(?<![\d.,/:-])((?<![a-z])${CURRENCY} ${NUM}|(?<![a-z])${NUM} ${CURRENCY}(?!${L}))(?![\d/:-])`, 'dg');
const FEE = R(String.raw`(?:رسوم|مصاريف|عمولة|fees?|commission)[^\d.]{0,30}?${NUM}(?: ${CURRENCY}(?!${L}))?`, 'dg');
// words that mean it hasn't happened, or was undone: nothing is booked
const NOT_DONE = R(String.raw`(?<!${L})[وف]?(?:سيتم|سوف|لم|لن|تعذر|فشل|رفض|إلغاء|عكس|حجز|تعليق|طلب(?:ك|كم)?|الطلب|غير كاف|قيد|تحت التنفيذ)(?!${L})|\b(?:will|not|failed|unsuccessful|declined|cancell?ed|revers[a-z]*|pending|request[a-z]*|insufficient|hold|attempt[a-z]*)\b`);
// what follows the facts: "if you did not make this transaction…", "do not share…"
const ADVICE = /(?:\bif\b|\bin case\b|\bnever\b|\bdo not\b|في حاله|اذا |(?:يرجي|برجاء) عدم|لا تشارك).*$/;
const THE_BANK = /\bcib|(?<!\d)19666(?!\d)/, OTHER_BANK = /\b(?:hsbc|nbe|qnb|aaib|adib|fab|enbd|alexbank|mashreq|banque|arab bank|vodafone cash|orange cash)\b|البنك الاهلي|بنك (?:مصر|القاهره|الاسكندريه)|فودافون كاش|محفظت/;
const PLACE = [R(String.raw`(?<!${L})(?:عند|لدى|لصالح) (?!\d)(.{2,60}?)(?=\s(?:في|بتاريخ|يوم|برقم|الساعة)(?!${L})|\s?[،,(]|\.(?:\s|$)|$)`), /\b(?:at|in favou?r of) (?!\d)(.{2,60}?)(?=\s(?:on|dated)\s|\s?[,(]|\.(?:\s|$)|$)/d];
// who a transfer went to or came from: a name, not another account
const [TO, FROM] = ['(?:إلى|to)', '(?:من|from)'].map(w => R(String.raw`(?<!${L})${w}\s(?:حساب\s)?(?!(?:ال)?(?:حساب|بطاق|خلال|جهة|آخر(?!${L})|another|your|account)|[a-z]{3}\s?\d)([a-zء-ي][^\d*#،,.]{2,59}?)(?=\s(?:برقم|بتاريخ|في|with|on|via)\s|\s?[،,.]|$)`));
const PURPOSE: [RegExp, string][] = [[/شيك|\bche(?:que|ck)\b/, 'Cheque'], [/قسط|قرض|\bloan\b|installment/, 'Loan installment'], [/شهاد|certificate/, 'Savings certificate'], [/وديع|(?:time|term) deposit/, 'Term deposit'],
  [/فاتور|فواتير|\bbills?\b|فوري|fawry/, 'Bill payment'], [/رسوم|مصاريف|عمول|دمغ|ضريب|\bfees?\b|commission|stamp|\btax\b/, 'Bank fee'], [/فائد|فوائد|عائد|\binterest\b/, 'Interest'],
  [/مستديم|standing order|direct debit/, 'Standing order'], [/تحويل|حوال|transfer|swift|\bach\b/, 'Bank transfer']];
const BACK = /(?:^|[^a-z\u0621-\u064a])(?:رد|استرداد|استرجاع)(?![\u0621-\u064a])|\b(?:refunded|cashback)\b/, CASH = /سحب|نقد|\b(?:withdrawn|cash|atm)\b/;

const only = <T,>(xs: T[]) => (new Set(xs).size === 1 ? xs[0] : undefined);
const all = (s: string, re: RegExp) => [...s.matchAll(re)];
const amountsIn = (p: string) => all(p, AMOUNTS).map(m => money(m[1])).filter(m => !!m);
const same = (l: { amount: number; currency: string }[]) => only(l.map(m => `${m.currency} ${m.amount}`)) !== undefined;

/** The parts of a message that says money moved on a card or an account. undefined: it doesn't say that. */
function byParts(t: string, p: string): ParsedSms | undefined {
  if (!HAPPENED.test(p)) return undefined;
  const happened = [...all(p, AR_VERB), ...all(p, EN_VERB)], owners = happened.length ? all(p, OWNER).filter(m => last4(m[3])) : [];
  if (!owners.length) return undefined;

  // How much. It's said with the verb: before the sentence ends, and before what's left (the balance, the limits). It has its
  // piastres, as the bank writes it ("10 APR" and "24 جم" don't), and there's no other number that looks like an amount.
  const first = happened[0].index, stop = p.slice(first).search(/available|limit|balance|متاح|رصيد|(?<!\bno)\.\s/), moved = stop < 0 ? p : p.slice(0, first + stop);
  const every = amountsIn(moved), withFee = !same(every), sums = withFee ? moved.replace(FEE, ' | ') : moved, found = withFee ? amountsIn(sums) : every; // "500.00 …, fees 5.00"
  if (!every.length) return undefined;
  const exactly = all(sums, /\d[\d,]*\.\d+/g).map(m => num(m[0])), what = same(found) && only(exactly) === found[0].amount ? found[0] : undefined;

  // Whose
  const owner = owners[0], card = only(owners.map(m => last4(m[3]))), isAccount = /حساب|account/.test(owner[2]);
  const known: Partial<ParsedSms> = { card, ...what, ...(card ? { ...balanceOf(p), availableLimit: limitOf(p) } : {}) };
  const unsure = (): ParsedSms => ({ kind: 'unknown', effect: 'ignore', ...known });
  if (!what || !card || (happened.length > 1 && owners.length > 1)) return unsure();   // (two messages run together, or one about two accounts)

  // Is it the bank's, and did it happen? A shop's name and the advice at the end aren't part of what's said
  const at = PLACE.map(re => p.match(re)).find(Boolean), place = at ? clean(cut(at, t)[1]) : undefined;
  const end = Math.max(...[...happened, ...owners, ...all(p, AMOUNTS)].map(m => m.index + m[0].length)), whole = p.slice(0, end) + p.slice(end).replace(ADVICE, '');
  const said = place ? whole.replace(plain(place), ' ') : whole;
  const ofBank = THE_BANK.test(p) || known.balance !== undefined || known.availableLimit !== undefined || !!known.accountCurrency;
  if (!ofBank || OTHER_BANK.test(said) || NOT_DONE.test(said)) return unsure();

  const date = all(p, ANY_DATE).map(m => toLocal(m[1], m[2])).find(Boolean);
  const done = (kind: Kind, effect: Effect, x: Partial<ParsedSms> = {}): ParsedSms =>
    ({ kind, effect, ...known, occurredAt: date, ...x, ...(isAccount ? foreignAccount(what) : {}), ...(p.includes('apple pay') ? { applePay: true } : {}), loose: true });
  const way = only(happened.map(m => (OUT.test(m[1]) ? 'out' : MOVE.test(m[1]) ? 'move' : 'in'))), before = owner[1] ?? '';
  const credit = /ائتمان|credit card/.test(owner[2]), paying = /سداد|payment/.test(said);
  // Money from the account that pays the card. It's booked on the card, so the card must be the one that's named
  const settles = /(?:سداد|دفع) ?(?:مديونيه |مستحقات )?(?:ال)?بطاق|payment (?:of|to|for) (?:your )?(?:credit )?card/.test(said);
  if (isAccount ? settles || /ائتمان|credit card/.test(said) : !credit && !settles && /ائتمان|credit card/.test(said)) return unsure();
  if (settles && way === 'out') return done('card_payment', 'internal');

  // In or out: the verb and the word before the account must agree
  const from = /^(?:من|from)$/.test(before), to = /^(?:الي|في|ل|ب|to|into|in)$/.test(before), onto = /^(?:علي|on)$/.test(before);
  const charged = happened.every(m => m[1] === 'charged');                             // "charged to your card" is money out
  const out = way === 'out' ? (!to || charged) && !(credit && paying) : way === 'move' && from;
  const into = way === 'in' ? !from : way === 'move' ? to || onto : way === 'out' && credit && paying && (to || onto);
  if (out === into) return unsure();

  const about = withFee ? said.replace(FEE, ' ') : said, purpose = PURPOSE.find(([re]) => re.test(about))?.[1], name = { merchant: place ?? purpose };
  const cash = CASH.test(said), back = BACK.test(said);
  if (into && !back && purpose === 'Bank fee') return unsure();                        // fees "added" to an account are taken from it
  if (credit) return out ? done('card_purchase', cash ? 'cash_withdrawal' : 'spend', name) : back ? done('refund', 'refund', name) : paying ? done('card_payment', 'internal') : unsure();
  const person = way === 'move' ? p.match(out ? TO : FROM) : null, counterparty = person ? clean(cut(person, t)[1]) : undefined;
  if (out) return way === 'move' ? done('account_debit', 'transfer_out', { counterparty }) : done(isAccount ? 'account_debit' : 'card_purchase', cash ? 'cash_withdrawal' : 'spend', cash ? {} : name);
  if (back) return done('refund', 'refund', name);
  if (/جهه العمل|مرتب|راتب|salary/.test(said)) return done('salary', 'income', { merchant: 'Salary' });
  if (counterparty) return done('instapay_in', 'transfer_in', { counterparty });       // money from a person, whichever way it came
  return cash || (!isAccount && said.includes('ايداع')) ? done('cash_deposit', 'internal') : done('account_credit', 'income', { merchant: place ?? purpose ?? 'Deposit' });
}
const ANY_DATE = R(String.raw`(?<![\d.,/-])(\d{1,2}(?:[\/-]\d{1,2}[\/-]\d{2,4}|[\s-]?[a-z]{3}[\s-]?\d{4}))(?: (?:at|الساعة|[,،-])? (${TIME}))?`, 'dg');

/** The credit limit was changed. Until it's changed in the setup too, what's owed is worked out from the old one. */
function limitChange(p: string): ParsedSms | undefined {
  if (!/تم ?(?:زياده|رفع|تعديل|تغيير|تخفيض|خفض|تحديث) ?(?:ال)?حد .{0,20}ائتمان/.test(p) && !/credit limit\b.{0,80}\b(?:increased|raised|changed|updated|decreased|reduced)\b/.test(p)) return undefined;
  const now = amountsIn(p.split(/available|متاح/)[0]).at(-1), card = only(all(p, OWNER).map(m => last4(m[3])));
  return now && card ? { kind: 'limit_change', effect: 'info', card, ...now } : undefined;
}

// ---------- 3. the rest ----------

const CODE = /\botp(?: is)? ?:? ?\d{4,8}\b|الرقم السري المتغير الخاص|activation code|invalid ipn pin|رقمك السري هو/;
const CODE_TALK = /\botp(?![a-z])|الرقم السري|رقمك السري/;
const TERMS = /تطبق ?الشروط|الشروط ?و ?الاحكام/, OFFER = /cib\.eg\/|عروض|خصم يصل|قرض/;
const DECLINED = /تم رفض|لم تتم|تعذر|فشلت?(?![\u0621-\u064a])|\b(?:declined|unsuccessful|failed)\b/;
// the bank speaking to its customer, in a message that names no card
const BANK_VOICE = /\bcib\b|(?<!\d)19666(?!\d)|cib\.?eg|عميلنا|عزيزنا|حسابكم|بطاقتكم|dear customer|الرصيد ?المتاح|available (?:balance|limit)/;
const ABOUT_MONEY = /خصم|سحب|تحويل|ايداع|اضافه|سداد|(?:^| )رد |\b(?:charged|debited|credited|refunded|deposited|withdrawn|transferred|deducted)\b/;

export function parseCib(raw: string): ParsedSms {
  const t = normalize(raw), p = plain(t), known = exact(t, p);
  // a second message in the same text (see splitSms): half of it would be lost, so neither half is booked
  const read = known ? (exact(...known.rest) || byParts(...known.rest) ? { kind: 'unknown', effect: 'ignore' } as ParsedSms : known.read) : other(t, p);
  for (const k of Object.keys(read) as (keyof ParsedSms)[]) if (read[k] === undefined) delete read[k];
  return read;
}

function other(t: string, p: string): ParsedSms {
  const ignore = (kind: Kind, x: Partial<ParsedSms> = {}): ParsedSms => ({ kind, effect: 'ignore', ...x });
  if (CODE.test(p)) return ignore('otp');
  const amounts = amountsIn(p), owned = all(p, OWNER).map(m => last4(m[3])).filter(Boolean), voice = BANK_VOICE.test(p), happened = all(p, AR_VERB).length + all(p, EN_VERB).length > 0;
  if (DECLINED.test(p) && (owned.length || voice) && !happened) {
    const place = p.match(/المعامله من (.{1,120}?) علي/d) ?? p.match(/\b(?:at|from) (.{1,60}?) (?:on|for|with|was|has)\b/d);
    return ignore('declined', { ...amounts[0], merchant: place ? clean(cut(place, t)[1]) : undefined });
  }
  const read = limitChange(p) ?? byParts(t, p);
  if (read) return read;
  if (CODE_TALK.test(p)) return ignore('otp');
  if (/قسيمه/.test(p)) return ignore('voucher');
  // It names a card or sounds like the bank, and it's about an amount: kept, in case it matters
  // (or it says "your account" and writes the piastres, which people don't)
  const moves = ABOUT_MONEY.test(p), card = only(owned), formal = voice || (happened && /(?:حساب|بطاقت)ك|your (?:[a-z]+ )?(?:account|card)/.test(p) && /\d\.\d\d(?!\d)/.test(p));
  if (amounts.length && (happened || !TERMS.test(p)) && (owned.length ? formal || moves : formal && moves)) return ignore('unknown', card ? { card, ...balanceOf(p), availableLimit: limitOf(p) } : {});
  return ignore(TERMS.test(p) || OFFER.test(p) ? 'promo' : 'info');
}

/** The messages in a text: usually one. Several that arrive together can be handed over as a single text. */
export function splitSms(raw: string): string[] {
  const isMoney = (s: string) => { const r = parseCib(s); return r.effect !== 'ignore' || r.kind === 'unknown' || r.kind === 'declined'; };
  const parts: string[] = [];
  for (const line of raw.split(/[\r\n]+/)) if (!parts.length || (isMoney(line) && isMoney(parts.at(-1)!))) parts.push(line); else parts[parts.length - 1] += `\n${line}`;
  if (parts.length > 1) return parts.flatMap(splitSms);
  const t = normalize(raw), p = plain(t), starts = new Set<number>();
  for (const r of RULES) if (p.includes(r.has)) for (const m of p.matchAll(new RegExp(r.re.source, 'g'))) starts.add(m.index);
  if (starts.size < 2) return [raw];
  const at = [...starts].sort((a, b) => a - b);
  return at.map((x, i) => t.slice(i ? x : 0, at[i + 1]).trim());
}
