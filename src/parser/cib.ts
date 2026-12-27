import type { Effect, Kind, ParsedSms } from './types.ts';

// ---------- helpers ----------

const NUM = String.raw`(\d[\d,]*(?:\.\d+)?|\.\d+)`;   // also ".93" (no digit before the point)
const CUR = String.raw`([A-Z]{3})`;
const DMY = String.raw`(\d{2}[\/-]\d{2}[\/-]\d{2,4})`;
const HM = String.raw`(\d{1,2}:\d{2})`;
const LAST4 = String.raw`[#*\s]*(\d{4})`;
const FI = '(?:في|فى)';

const num = (s?: string) => (s == null ? undefined : Number(s.replace(/,/g, '')));
const clean = (s?: string) => s?.replace(/\s+/g, ' ').replace(/[>\s.]+$/, '').trim();

/** "02/02/26" or "30-01-2026" + "20:16" → "2026-02-02T20:16" */
function toLocal(date?: string, time?: string): string | undefined {
  if (!date) return undefined;
  const [d, m, y] = date.split(/[\/-]/);
  const yyyy = y.length === 2 ? `20${y}` : y;
  const hm = time ? time.padStart(5, '0') : '00:00';
  return `${yyyy}-${m}-${d}T${hm}`;
}

function balanceOf(t: string) {
  return num(t.match(new RegExp(String.raw`الرصيد\s*المتاح\s*(?:EGP|جم)?\s*` + NUM))?.[1]);
}
function limitOf(t: string) {
  return num(t.match(new RegExp(String.raw`available limit is\s*(?:EGP)?\s*` + NUM, 'i'))?.[1]);
}

/** Bidi marks and NBSPs show up in bank SMS and break regexes. */
export function normalize(text: string): string {
  return text
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\u061c\u00a0]/g, ' ') // direction marks (incl. the Arabic letter mark) and no-break spaces
    .replace(/[ \t]+/g, ' ')
    .trim();
}

// ---------- rules (order matters: first match wins) ----------

interface Rule {
  kind: Kind;
  effect: Effect;
  re: RegExp;
  map: (m: RegExpMatchArray, t: string) => Partial<ParsedSms>;
}

const R = (s: string, flags = '') => new RegExp(s, flags);

const rules: Rule[] = [
  // Credit card purchase (English). Two layouts:
  //  "Your credit card ending with#3333 [using Apple Pay] was charged for EGP 123.45 at X on 12/06/26  at 18:34. Card available limit is EGP 12345.67."
  //  "Your credit card #3333 was charged for USD 1.23 at X on 14/09/26  at 16:18. Available limit is  12345.67 and ..."
  {
    kind: 'card_purchase', effect: 'spend',
    re: R(String.raw`Your credit card (?:ending with)?${LAST4}\s+(using Apple Pay\s+)?was charged for ${CUR}\s*${NUM} at (.+?) on ${DMY}\s+at ${HM}`, 'i'),
    map: (m, t) => ({ card: m[1], applePay: !!m[2], currency: m[3], amount: num(m[4]), merchant: clean(m[5]),
      occurredAt: toLocal(m[6], m[7]), availableLimit: limitOf(t) }),
  },
  // Credit card refund (English)
  {
    kind: 'refund', effect: 'refund',
    re: R(String.raw`The transaction on your credit card${LAST4}\s+from\s+(.+?)\s+with\s+${CUR}\s*${NUM} on ${DMY}\s+at ${HM} has been refunded`, 'i'),
    map: m => ({ card: m[1], merchant: clean(m[2]), currency: m[3], amount: num(m[4]), occurredAt: toLocal(m[5], m[6]) }),
  },
  // Bank fee refund: "لقد تم رد مبلغ 123.45 جم من رسوم الإصدار الخاصة ببطاقتكم الائتمانية المنتهية بـ3333"
  {
    kind: 'fee_refund', effect: 'refund',
    re: R(String.raw`لقد تم رد مبلغ ${NUM} جم من (رسوم.+?) الخاصة ببطاقتكم الائتمانية المنتهية بـ${LAST4}`),
    map: m => ({ amount: num(m[1]), currency: 'EGP', merchant: `CIB (${clean(m[2])})`, card: m[3] }),
  },
  // Credit card refund (Arabic): "لقد تم رد EGP1.23 على بطاقتكم الائتمانية المنتهية بـ# 3333 من talabat.com>  ."
  {
    kind: 'refund', effect: 'refund',
    re: R(String.raw`لقد تم رد\s*${CUR}\s*${NUM} على بطاقتكم الائتمانية المنتهية بـ${LAST4} من (.+?)>?\s+(?:\.|يرجى)`),
    map: m => ({ currency: m[1], amount: num(m[2]), card: m[3], merchant: clean(m[4]) }),
  },
  // Debit card + Apple Pay: "تم خصم EGP 123.45  من بطاقة الخصم المباشر # **1111 باستخدام Apple Pay عند  X في  02/02/26 20:16الرصيد المتاح  EGP1234.56."
  {
    kind: 'card_purchase', effect: 'spend',
    re: R(String.raw`تم خصم\s*${CUR}\s*${NUM}\s+من بطاقة الخصم المباشر${LAST4} باستخدام Apple Pay عند\s+(.+?)\s+${FI}\s+${DMY}\s+${HM}`),
    map: (m, t) => ({ currency: m[1], amount: num(m[2]), card: m[3], applePay: true, merchant: clean(m[4]),
      occurredAt: toLocal(m[5], m[6]), balance: balanceOf(t) }),
  },
  // Debit card: "تم خصم مبلغ  EGP 123.45 من بطاقة الخصم المباشر المنتهية بـ **1111 عند X في 30/01/26 08:30 ، الرصيد المتاح 1234.56 EGP"
  {
    kind: 'card_purchase', effect: 'spend',
    re: R(String.raw`تم خصم مبلغ\s+${CUR}\s*${NUM}\s+من بطاقة الخصم المباشر المنتهية بـ${LAST4}\s+عند\s+(.+?)\s+${FI}\s+${DMY}\s+${HM}`),
    map: (m, t) => ({ currency: m[1], amount: num(m[2]), card: m[3], merchant: clean(m[4]),
      occurredAt: toLocal(m[5], m[6]), balance: balanceOf(t) }),
  },
  // ATM: "تم سحب مبلغ  EGP 123.45  من بطاقة الخصم المباشر المنتهية بـ **1111 من CIB BRANCH 1 في 24/04/26 17:33 ، الرصيد المتاح EGP 12345.67"
  {
    kind: 'atm_withdrawal', effect: 'cash_withdrawal',
    re: R(String.raw`تم سحب مبلغ\s+${CUR}\s*${NUM}\s+من بطاقة الخصم المباشر المنتهية بـ${LAST4}\s+من\s+(.+?)\s+${FI}\s+${DMY}\s+${HM}`),
    map: (m, t) => ({ currency: m[1], amount: num(m[2]), card: m[3], merchant: clean(m[4]),
      occurredAt: toLocal(m[5], m[6]), balance: balanceOf(t) }),
  },
  // Debit refund A: "تم اضافة المعاملة الخاصة بـ X على بطاقة# **1111 باستخدام Apple Pay بقيمة 123.45 EGP بتاريخ 10/06/26 الرصيدالمتاح EGP 12345.67"
  {
    kind: 'refund', effect: 'refund',
    re: R(String.raw`تم اضافة المعاملة الخاصة بـ\s*(.+?)\s+على بطاقة${LAST4}(\s+باستخدام Apple Pay)? بقيمة ${NUM} ${CUR} بتاريخ ${DMY}`),
    map: (m, t) => ({ merchant: clean(m[1]), card: m[2], applePay: !!m[3], amount: num(m[4]), currency: m[5],
      occurredAt: toLocal(m[6]), balance: balanceOf(t) }),
  },
  // Debit refund B: "تم اضافة المعاملة من Uber بقيمة 1.23 EGP إلى بطاقتك المنتهية بـ **1111 . الرصيد المتاح EGP 12345.67"
  {
    kind: 'refund', effect: 'refund',
    re: R(String.raw`تم اضافة المعاملة من\s+(.+?)\s+بقيمة ${NUM} ${CUR} إلى بطاقتك المنتهية بـ${LAST4}`),
    map: (m, t) => ({ merchant: clean(m[1]), amount: num(m[2]), currency: m[3], card: m[4], balance: balanceOf(t) }),
  },
  // Cash deposit: "تم إيداع مبلغ 1234.56 EGP  في CIB BRANCH 2 في بطاقتك المنتهية بـ **1111 بتاريخ 02/06/26 07:37 ،الرصيد المتاح 12345.67 EGP"
  {
    kind: 'cash_deposit', effect: 'internal',
    re: R(String.raw`تم إيداع مبلغ ${NUM} ${CUR}\s+${FI} (.+?) ${FI} بطاقتك المنتهية بـ${LAST4} بتاريخ ${DMY}\s+${HM}`),
    map: (m, t) => ({ amount: num(m[1]), currency: m[2], merchant: clean(m[3]), card: m[4],
      occurredAt: toLocal(m[5], m[6]), balance: balanceOf(t) }),
  },
  // InstaPay purchase: "تم تنفيذ عملية شراء لحظي من حسابك المنتهي بـ ********2222 بمبلغ 12.34 جم من Mobile Recharge برقم مرجعي 58ac09b2 بتاريخ 09-05-2026 06:47 الرصيد المتاح ..."
  {
    kind: 'instapay_purchase', effect: 'spend',
    re: R(String.raw`تم تنفيذ عملية شراء لحظي من حسابك المنتهي بـ${LAST4} بمبلغ ${NUM} جم من (.+?) برقم مرجعي (\S+) بتاريخ ${DMY}\s+${HM}`),
    map: (m, t) => ({ card: m[1], amount: num(m[2]), currency: 'EGP', merchant: clean(m[3]), reference: m[4],
      occurredAt: toLocal(m[5], m[6]), balance: balanceOf(t) }),
  },
  // InstaPay cashback: "تم تنفيذ معاملة استرداد نقدي من خلال شبكة المدفوعات اللحظية من التاجر X بمبلغ 12.34 جم إلى حسابك المنتهي بـ ****2222 برقم مرجعي ..."
  {
    kind: 'refund', effect: 'refund',
    re: R(String.raw`معاملة استرداد نقدي .*?من التاجر (.+?) بمبلغ ${NUM} جم إلى حسابك المنتهي بـ${LAST4} برقم مرجعي (\S+) بتاريخ ${DMY}\s+${HM}`),
    map: m => ({ merchant: clean(m[1]), amount: num(m[2]), currency: 'EGP', card: m[3], reference: m[4], occurredAt: toLocal(m[5], m[6]) }),
  },
  // InstaPay received: "تم تنفيذ تحويل لحظي بمبلغ X جم إلى حسابك المنتهي بـ ****2222 من NAME برقم مرجعي ref بتاريخ 30-01-2026 22:17"
  {
    kind: 'instapay_in', effect: 'transfer_in',
    re: R(String.raw`تم تنفيذ تحويل لحظي بمبلغ ${NUM} جم إلى حسابك المنتهي بـ${LAST4} من (.+?) برقم مرجعي (\S+) بتاريخ ${DMY}\s+${HM}`),
    map: m => ({ amount: num(m[1]), currency: 'EGP', card: m[2], counterparty: clean(m[3]), reference: m[4], occurredAt: toLocal(m[5], m[6]) }),
  },
  // InstaPay sent: "تم تنفيذ تحويل لحظي بمبلغ X جم من حسابك المنتهي بـ ****2222 برقم مرجعي ref بتاريخ 30-01-2026 22:17"
  {
    kind: 'instapay_out', effect: 'transfer_out',
    re: R(String.raw`تم تنفيذ تحويل لحظي بمبلغ ${NUM} جم من حسابك المنتهي بـ${LAST4} برقم مرجعي (\S+) بتاريخ ${DMY}\s+${HM}`),
    map: m => ({ amount: num(m[1]), currency: 'EGP', card: m[2], reference: m[3], occurredAt: toLocal(m[4], m[5]) }),
  },
  // InstaPay sent from internet banking, recipient named: "تم خصم مبلغ EGP 123.45 من حساب ********2222 عبر شبكة المدفوعات اللحظية (IPN)
  //   [من خلال خدمات الإنترنت البنكية] بتاريخ 30-01-2026 22:17 إلى NAME برقم مرجعي FT…" (sometimes after "يرجى العلم أنه" or as "وتم")
  {
    kind: 'instapay_out', effect: 'transfer_out',
    re: R(String.raw`تم خصم مبلغ\s*${CUR}\s*${NUM}\s*من حساب${LAST4}\s*عبر شبكة المدفوعات اللحظية\s*\(IPN\).*?بتاريخ\s*${DMY}\s+${HM}\s*إلى\s+(.+?)\s+برقم مرجعي\s*(\S+)`),
    map: m => ({ amount: num(m[2]), currency: m[1], card: m[3], occurredAt: toLocal(m[4], m[5]), counterparty: clean(m[6]), reference: m[7] }),
  },
  // Salary: "عميلنا العزيز لقد تم تحويل مبلغ EGP12,345.67 على حسابكم لدينا من جهة العمل"
  {
    kind: 'salary', effect: 'income',
    re: R(String.raw`تم تحويل مبلغ\s*${CUR}\s*${NUM} على حسابكم لدينا من جهة العمل`),
    map: m => ({ currency: m[1], amount: num(m[2]), merchant: 'Salary' }),
  },
  // Credit card payment: "تم سداد مبلغ 1234.56 جم فى بطاقتكم الائتمانية المنتهية بـ 3333 بتاريخ 01-08-26"
  {
    kind: 'card_payment', effect: 'internal',
    re: R(String.raw`تم سداد مبلغ ${NUM} جم ${FI} بطاقتكم الائتمانية المنتهية بـ${LAST4}(?: بتاريخ ${DMY})?`),
    map: m => ({ amount: num(m[1]), currency: 'EGP', card: m[2], occurredAt: toLocal(m[3]) }),
  },
  // English twin of the card payment: "Your account ending with ****2222 is debited with amount EGP 1,234.56DR On 02 AUG 2026 with transfer to  another account."
  {
    kind: 'account_transfer_out', effect: 'internal',
    re: R(String.raw`Your account ending with${LAST4} is debited with amount ${CUR}\s*${NUM}\s*DR`, 'i'),
    map: m => ({ card: m[1], currency: m[2], amount: num(m[3]) }),
  },
  // Installment conversion (purchase was already charged in full)
  {
    kind: 'installment_plan', effect: 'info',
    re: R(String.raw`تم تقسيط مبلغ ${NUM} جم من (.+?) على بطاقتكم الائتمانية المنتهية بـ${LAST4} بقسط شهري ${NUM} جم على (\d+) شهر(?:.*?أول قسط يوم (\d{2}\/\d{2}\/\d{4}))?`),
    map: m => ({ amount: num(m[1]), currency: 'EGP', merchant: clean(m[2]), card: m[3],
      extra: { monthly: num(m[4])!, months: Number(m[5]), ...(m[6] ? { firstDue: m[6] } : {}) } }),
  },
  // Statement: "كشف حساب شهر يوليو 2026  لبطاقتك الائتمانية المنتهية بـ 3333 هو 1234.56 جم ، الحد الأدنى للسداد قبل  05/08 هو 123.45 جم"
  {
    kind: 'card_statement', effect: 'info',
    re: R(String.raw`كشف حساب شهر (\S+) (\d{4})\s+لبطاقتك الائتمانية المنتهية بـ${LAST4} هو ${NUM} جم ، الحد الأدنى للسداد قبل\s+(\d{2}\/\d{2}) هو ${NUM} جم`),
    map: m => ({ card: m[3], amount: num(m[4]), currency: 'EGP',
      extra: { month: `${m[1]} ${m[2]}`, dueDate: m[5], minimumDue: num(m[6])! } }),
  },
  // Autopay notice: "سيتم خصم 1234.56 جم من حسابكم لسداد بطاقتك المنتهية بـ 3333  في 05/09"
  {
    kind: 'autopay_notice', effect: 'info',
    re: R(String.raw`سيتم خصم ${NUM} جم من حسابكم لسداد بطاقتك المنتهية بـ${LAST4}\s+${FI} (\d{2}\/\d{2})`),
    map: m => ({ amount: num(m[1]), currency: 'EGP', card: m[2], extra: { dueDate: m[3] } }),
  },
  // Declined (any layout)
  {
    kind: 'declined', effect: 'ignore',
    re: R(String.raw`تم رفض المعاملة|declined`, 'i'),
    map: (_m, t) => {
      const a = t.match(new RegExp(String.raw`بقيمة ${NUM}\s*${CUR}`));
      const mer = t.match(/المعاملة من (.+?) على/);
      return { amount: num(a?.[1]), currency: a?.[2], merchant: clean(mer?.[1]) };
    },
  },
  { kind: 'otp', effect: 'ignore', re: /\bOTP\b|الرقم السري|رقمك السري|Activation Code|invalid IPN PIN/i, map: () => ({}) }, // whole word: "HOTPOINT" is a shop
  { kind: 'voucher', effect: 'ignore', re: /قسيمة/, map: () => ({}) },
];

// Marketing / service notices. Checked only after every transaction rule failed.
const PROMO = /تُ?طب[ّ]?ق الشروط|الشروط والأحكام|الشروط والاحكام|cib\.eg\/|عروض|خصم يصل|قرض/;
// Looks like money moved but no rule matched → surface for review instead of silently dropping it.
const MONEY_MOVED = /(خصم|سحب|تحويل|إيداع|اضافة|سداد|charged|debited|credited|refunded)[^.]*?(EGP|USD|جم)\s*[\d,.]+|(EGP|USD)\s*[\d,.]+[^.]*?(charged|debited|credited)/i;

export function parseCib(raw: string): ParsedSms {
  const t = normalize(raw);
  for (const rule of rules) {
    const m = t.match(rule.re);
    if (m) {
      const out: ParsedSms = { kind: rule.kind, effect: rule.effect };
      for (const [k, v] of Object.entries(rule.map(m, t))) if (v !== undefined) (out as any)[k] = v;
      return out;
    }
  }
  if (MONEY_MOVED.test(t) && !PROMO.test(t)) return { kind: 'unknown', effect: 'ignore' };
  if (PROMO.test(t)) return { kind: 'promo', effect: 'ignore' };
  return { kind: 'info', effect: 'ignore' };
}
