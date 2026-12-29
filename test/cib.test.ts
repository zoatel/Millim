// Fixtures follow CIB's real layouts, with made-up amounts, merchants, references and names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCib } from '../src/parser/cib.ts';
import { accountOf } from '../src/ledger/accounts.ts';
import { categorize } from '../src/categorize/merchants.ts';
import { useConfig } from '../src/config.ts';
import { TEST_CONFIG } from './setup.ts';

const cases: [string, Record<string, unknown>][] = [
  ['Your credit card ending with#1111 was charged for EGP 310.00 at GEIDEA TEST SHOP on 12/06/26  at 17:20. Card available limit is EGP  41250.00. For more details, please visit https://cib.eg/mb',
    { kind: 'card_purchase', effect: 'spend', card: '1111', amount: 310, currency: 'EGP', merchant: 'GEIDEA TEST SHOP', occurredAt: '2026-06-12T17:20', availableLimit: 41250, applePay: false }],
  ['Your credit card ending with#1111 using Apple Pay was charged for EGP 1,240.50 at PAYMOB CAFE on 22/06/26  at 10:15. Card available limit is EGP  38200.50. For more details',
    { kind: 'card_purchase', amount: 1240.5, applePay: true, merchant: 'PAYMOB CAFE' }],
  ['Your credit card #1111 was charged for USD 2.50 at SPACESHIP.COM on 14/09/26  at 15:40. Available limit is  37100.25 and the available international limit to use is EGP 120000',
    { kind: 'card_purchase', currency: 'USD', amount: 2.50, availableLimit: 37100.25 }],
  ['The transaction on your credit card#1111  from Uber  with EGP 5.00 on 05/08/26  at 20:10 has been refunded. Please try again. Thank you',
    { kind: 'refund', effect: 'refund', amount: 5, merchant: 'Uber', occurredAt: '2026-08-05T20:10' }],
  ['لقد تم رد EGP1.00 على بطاقتكم الائتمانية المنتهية بـ# 1111 من talabat.com>  . يرجى ملاحظة أن هذا المبلغ سيتم إضافته إلى رصيد بطاقتك',
    { kind: 'refund', amount: 1, merchant: 'talabat.com', card: '1111' }],
  ['لقد تم رد مبلغ 700.00 جم من رسوم الإصدار الخاصة ببطاقتكم الائتمانية المنتهية بـ1111',
    { kind: 'fee_refund', effect: 'refund', amount: 700 }],
  ['تم خصم EGP 260.00  من بطاقة الخصم المباشر # **2222 باستخدام Apple Pay عند  TEST CAFE في  02/02/26 19:25الرصيد المتاح  EGP1840.60.',
    { kind: 'card_purchase', applePay: true, amount: 260, card: '2222', merchant: 'TEST CAFE', occurredAt: '2026-02-02T19:25', balance: 1840.6 }],
  ['تم خصم مبلغ  EGP 425.00 من بطاقة الخصم المباشر المنتهية بـ **2222 عند Amazon Marketplace في 30/01/26 08:30 ، الرصيد المتاح 2950.40 EGP',
    { kind: 'card_purchase', amount: 425, merchant: 'Amazon Marketplace', balance: 2950.4 }],
  ['تم سحب مبلغ  EGP 600.00  من بطاقة الخصم المباشر المنتهية بـ **2222 من      HDB ATM1234 في 09/06/26 17:45 ، الرصيد المتاح EGP 21480.35',
    { kind: 'atm_withdrawal', effect: 'cash_withdrawal', amount: 600, merchant: 'HDB ATM1234', balance: 21480.35 }],
  ['تم اضافة المعاملة الخاصة بـ TEST CAFE 9 على بطاقة# **2222 باستخدام Apple Pay بقيمة 120.00 EGP بتاريخ 10/06/26 الرصيدالمتاح EGP 21480.35',
    { kind: 'refund', amount: 120, merchant: 'TEST CAFE 9', balance: 21480.35 }],
  ['تم اضافة المعاملة من Uber بقيمة 5.00 EGP إلى بطاقتك المنتهية بـ **2222 . الرصيد المتاح EGP 18320.45',
    { kind: 'refund', amount: 5, merchant: 'Uber', balance: 18320.45 }],
  ['تم إيداع مبلغ 1000.00 EGP  في CIB TEST BRANCH في بطاقتك المنتهية بـ **2222 بتاريخ 02/06/26 09:12 ،الرصيد المتاح 19320.45 EGP',
    { kind: 'cash_deposit', effect: 'internal', amount: 1000 }],
  ['يرجى العلم انه تم تنفيذ عملية شراء لحظي من حسابك المنتهي بـ ********3333 بمبلغ 31.15 جم من Mobile Recharge برقم مرجعي 1a2b3c4d بتاريخ 09-05-2026 11:05 الرصيد المتاح 18320.45 جم للمزيد، برجاء الاتصال بـ 19666.',
    { kind: 'instapay_purchase', effect: 'spend', amount: 31.15, merchant: 'Mobile Recharge', occurredAt: '2026-05-09T11:05', balance: 18320.45 }],
  ['يرجى العلم انه تم تنفيذ معاملة استرداد نقدي من خلال شبكة المدفوعات اللحظية من التاجر InstaPay topup بمبلغ 37.38 جم إلى حسابك المنتهي بـ ********3333 برقم مرجعي 1a2b3c4d بتاريخ 23-06-2026 11:30 للمزيد',
    { kind: 'refund', amount: 37.38, merchant: 'InstaPay topup' }],
  ['يرجى العلم انه تم تنفيذ تحويل لحظي بمبلغ 1,500.00 جم إلى حسابك المنتهي بـ ********3333 من TEST PERSON NAME برقم مرجعي 1a2b3c4d بتاريخ 02-02-2026 21:30 للمزيد، برجاء الاتصال بـ 19666',
    { kind: 'instapay_in', effect: 'transfer_in', amount: 1500, counterparty: 'TEST PERSON NAME' }],
  ['يرجى العلم انه تم تنفيذ تحويل لحظي بمبلغ 240.00 جم من حسابك المنتهي بـ ********3333 برقم مرجعي 1a2b3c4d بتاريخ 30-01-2026 21:05 للمزيد، برجاء الاتصال بـ 19666',
    { kind: 'instapay_out', effect: 'transfer_out', amount: 240, occurredAt: '2026-01-30T21:05' }],
  ['عميلنا العزيز لقد تم تحويل مبلغ EGP15,000.00 على حسابكم لدينا من جهة العمل',
    { kind: 'salary', effect: 'income', amount: 15000 }],
  ['تم سداد مبلغ 5420.00 جم فى بطاقتكم الائتمانية المنتهية بـ 1111 بتاريخ 01-08-26',
    { kind: 'card_payment', effect: 'internal', amount: 5420, card: '1111' }],
  ['Your account ending with ********3333 is debited with amount EGP 5,420.00DR On 02 AUG 2026 with transfer to  another account.  For more information, please contact 19666.',
    { kind: 'account_transfer_out', effect: 'internal', amount: 5420 }],
  ['لقد تم تقسيط مبلغ 12000.00 جم من TEST STORE على بطاقتكم الائتمانية المنتهية بـ 1111 بقسط شهري 1000.00 جم على 12 شهر / أشهر',
    { kind: 'installment_plan', effect: 'info', amount: 12000 }],
  ['كشف حساب شهر يوليو 2026  لبطاقتك الائتمانية المنتهية بـ 1111 هو 5431.75 جم ، الحد الأدنى للسداد قبل  05/08 هو 270.94 جم .يمكنك الاطلاع',
    { kind: 'card_statement', effect: 'info', amount: 5431.75 }],
  ['عميلنا العزيز، سيتم خصم 5380.60 جم من حسابكم لسداد بطاقتك المنتهية بـ 1111  في 05/09, في حالة',
    { kind: 'autopay_notice', effect: 'info', amount: 5380.6 }],
  ['لقد تم رفض المعاملة من APPLE.COM BILL على بطاقتكم الائتمانية المنتهية بـ 1111 بقيمة 39.99 EGP نظراً لتخطى حد الاستخدام',
    { kind: 'declined', effect: 'ignore', amount: 39.99, merchant: 'APPLE.COM BILL' }],
  ['الرقم السري المتغير الخاص بعملية الشراء الالكترونية من  TESTSHOP لبطاقة رقم 2222 بمبلغ EGP 50.00 و سينتهي صلاحيته خلال10  دقائق. OTP: 123456',
    { kind: 'otp', effect: 'ignore' }],
  ['متفوتش فرصة الحصول على 150000 نقطة BONUS لما توصل قيمة مشترياتك إلى 60 ألف جم .تُطبّق الشروط والأحكام.',
    { kind: 'promo', effect: 'ignore' }],
  ['تم خصم مبلغ EGP 99.00 من حسابك بطريقة جديدة لم نرها من قبل',
    { kind: 'unknown' }],
];

// Wordings no real message was seen for. They're read by their parts (`loose`), or kept as "unknown": never dropped, never guessed
const own = 'حسابك المنتهي بـ ********2222', left = 'الرصيد المتاح 900.00 جم';
const others: typeof cases = [
  // other customers' messages
  ['Your EGP account No ********2222 was charged for EGP 1000.00 being check No 000000001 at TEST BRANCH on 01 OCT 2030',
    { kind: 'account_debit', effect: 'spend', amount: 1000, merchant: 'Cheque', reference: '000000001', occurredAt: '2030-10-01T00:00' }],
  ['Your account ending with ********2222 is debited with amount EGP 250.00DR On 02 AUG 2026 with fees. For more information, please contact 19666.',
    { kind: 'account_debit', effect: 'spend', amount: 250, merchant: 'Bank fee', loose: true }],
  [`عميلنا العزيز، تم خصم قسط القرض بمبلغ 1500.00 جم من ${own} بتاريخ 05-01-2026، ${left}`,
    { kind: 'account_debit', effect: 'spend', amount: 1500, merchant: 'Loan installment', balance: 900, occurredAt: '2026-01-05T00:00' }],
  [`تم سداد فاتورة الكهرباء بمبلغ 350.00 جم من ${own}. ${left}`, { kind: 'account_debit', effect: 'spend', amount: 350, merchant: 'Bill payment', balance: 900 }],
  [`تم إضافة مبلغ 5000.00 جم إلى ${own}. ${left}`, { kind: 'account_credit', effect: 'income', amount: 5000, loose: true }],
  [`تم تحويل مبلغ 750.00 جم من ${own} إلى حساب TEST PERSON. ${left}`, { effect: 'transfer_out', amount: 750, counterparty: 'TEST PERSON' }],
  [`تم تحويل مبلغ 750.00 جم إلى ${own} من TEST PERSON. ${left}`, { effect: 'transfer_in', amount: 750, counterparty: 'TEST PERSON' }],
  ['تم سحب مبلغ EGP 500.00 من بطاقتكم الائتمانية المنتهية بـ 3333 من TEST ATM في 10/01/26 09:00 ، الحد المتاح EGP 1000.00',
    { kind: 'card_purchase', effect: 'cash_withdrawal', amount: 500, availableLimit: 1000 }],
  ['CIB: EGP 75.00 was charged to your card ending with 3333 for annual fees on 05/07/26. Available limit EGP 40,000.00',
    { kind: 'card_purchase', effect: 'spend', amount: 75, merchant: 'Bank fee', availableLimit: 40000 }],
  ['Your debit card ending with#1111 was charged for EGP 20.00 at TEST SHOP on 12/06/26  at 17:20. Available balance is EGP 500.00. For more details',
    { kind: 'card_purchase', effect: 'spend', card: '1111', amount: 20, merchant: 'TEST SHOP', balance: 500, loose: undefined }],
  ['تم زيادة الحد الائتماني لبطاقتكم المنتهية بـ 3333 من 50,000 جم إلى 75,000 جم', { kind: 'limit_change', effect: 'info', amount: 75000 }],
  ['تم خصم مبلغ USD 20.00 من بطاقة الخصم المباشر المنتهية بـ **4444 عند TEST SHOP في 30/01/26 08:30 ، الرصيد المتاح 480.00 USD',
    { amount: 20, currency: 'USD', accountCurrency: 'USD', balance: undefined }],
  // it didn't happen, or hasn't yet, or was undone, or it's about two accounts: kept, never booked
  [`لم يتم خصم مبلغ EGP 425.00 من ${own} ، ${left}`, { kind: 'unknown', effect: 'ignore' }],
  ['سيتم سداد مبلغ 5000.00 جم فى بطاقتكم الائتمانية المنتهية بـ 3333 بتاريخ 01-08-26', { kind: 'unknown', effect: 'ignore' }],
  [`تم خصم مبلغ 500.00 جم من ${own} ولم يتم صرف النقدية. CIB`, { kind: 'unknown', effect: 'ignore' }],
  ['Your account ending with ********2222 was debited EGP 250.00 and the amount was reversed. CIB', { kind: 'unknown', effect: 'ignore' }],
  [`تم تحويل مبلغ 750.00 جم من ${own} إلى حسابك المنتهي بـ ********4444. CIB`, { kind: 'unknown', effect: 'ignore' }],
  ['Dear customer, your HSBC account ****4444 was debited with EGP 500.00. Available balance is EGP 1,000.00', { kind: 'unknown', effect: 'ignore' }],
  // the advice at the end of a message doesn't make it a code or an advert
  ['تم خصم مبلغ 300.00 جم من حسابكم المنتهي بـ ********2222 لصالح TEST. لا تشارك الرقم السري OTP مع أحد. CIB', { effect: 'spend', amount: 300, merchant: 'TEST' }],
  ['تم خصم مبلغ 300.00 جم من حسابكم المنتهي بـ ********2222 لصالح TEST. للمزيد https://cib.eg/mb', { effect: 'spend', amount: 300, merchant: 'TEST' }],
  // what's left: cut off by the end of the text, below zero, a date that can't be, evening
  ['تم سحب مبلغ EGP 500.00 من بطاقة الخصم المباشر المنتهية بـ **2222 من TEST ATM في 10/01/26 09:00 ، الرصيد المتاح EGP 213', { amount: 500, balance: undefined }],
  ['تم سحب مبلغ EGP 500.00 من بطاقة الخصم المباشر المنتهية بـ **2222 من TEST ATM في 45/99/26 09:00 م ، الرصيد المتاح EGP -213.50', { amount: 500, balance: -213.5, occurredAt: undefined }],
  ['تم سحب مبلغ EGP 500.00 من بطاقة الخصم المباشر المنتهية بـ **2222 من TEST ATM في 10/01/26 09:00 م ، الرصيد المتاح EGP 213.50', { occurredAt: '2026-01-10T21:00' }],
  // chats, shops and strangers: the shortcut sends every message with "EGP" in it
  ['EGP 500 debited from my account lol', { kind: 'info' }],
  ['تم تحويل EGP 500 لحسابك يا باشا', { kind: 'info' }],
  ['my card was declined for EGP 500', { kind: 'info' }],
  ['Thank you for shopping at Test Mart. Total EGP 245.50. Visit again!', { kind: 'info' }],
];

for (const [sms, expected] of [...cases, ...others]) {
  test(`${expected.kind ?? expected.effect ?? 'parts'}: ${sms.slice(0, 50)}`, () => {
    const got = parseCib(sms) as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(expected)) assert.equal(got[k], v, `${k}`);
  });
}

test('which account a message is about', () => {
  const at = (x: Partial<ReturnType<typeof parseCib>>) => accountOf({ kind: 'unknown', effect: 'ignore', ...x })?.id;
  assert.equal(at({ card: '2222' }), 'current');
  assert.equal(at({ card: '3333' }), 'credit');
  assert.equal(at({}), undefined);                                                  // no digits
  assert.equal(at({ card: '4444' }), undefined);                                    // a card that isn't set up
  assert.equal(at({ card: '2222', accountCurrency: 'USD' }), undefined);            // a dollar account isn't the one that's kept
  assert.equal(at({ kind: 'salary', effect: 'income' }), 'current');                // the salary's message names no account
  assert.equal(at({ kind: 'salary', effect: 'income', card: '4444' }), undefined);
  useConfig({ ...TEST_CONFIG, accounts: TEST_CONFIG.accounts.map(a => ({ ...a, numbers: ['3333'] })) });   // both cards end the same
  assert.equal(at({ kind: 'card_purchase', effect: 'spend', card: '3333', availableLimit: 100 }), 'credit');
  assert.equal(at({ kind: 'card_purchase', effect: 'spend', card: '3333', balance: 100 }), 'current');
  assert.equal(at({ kind: 'card_payment', effect: 'internal', card: '3333' }), 'credit');
  useConfig(TEST_CONFIG);
});

test('categorize strips gateways and groups variants', () => {
  assert.deepEqual(categorize('PAYMOB- Bosta'), { name: 'Bosta', category: 'Shipping' });
  assert.equal(categorize('Bill Payment Vo').category, 'Bills & Phone');
  assert.equal(categorize('Uber').category, 'Transport');
  assert.equal(categorize('PAYMOB- Talabat CAIRO').name, categorize('Talabat').name);
  assert.equal(categorize('SOMETHING NEW').category, 'Uncategorized');
});

test('CIB: InstaPay sent from internet banking names the recipient; OTP is a whole word; ".93" amounts; the Arabic letter mark', () => {
  const ipn = 'يرجى العلم أنه تم خصم مبلغ EGP 750.00 من حساب ********2222 عبر شبكة المدفوعات اللحظية (IPN) من خلال خدمات الإنترنت البنكية بتاريخ 05-01-2026 14:30 إلى TEST PERSON برقم مرجعي FT26005TEST1';
  assert.deepEqual(parseCib(ipn), { kind: 'instapay_out', effect: 'transfer_out', amount: 750, currency: 'EGP', card: '2222', occurredAt: '2026-01-05T14:30', counterparty: 'TEST PERSON', reference: 'FT26005TEST1' });
  // "وتم", a payee whose name contains "otp", and the invisible Arabic letter mark before the amount
  assert.equal(parseCib('وتم خصم مبلغ EGP 100.00 من حساب ********2222 عبر شبكة المدفوعات اللحظية (IPN) بتاريخ 05-01-2026 14:30 إلى TEST SHOP برقم مرجعي FT1').kind, 'instapay_out');
  assert.equal(parseCib('تم خصم مبلغ EGP 100.00 من حساب ********2222 عبر شبكة المدفوعات اللحظية (IPN) بتاريخ 05-01-2026 14:30 إلى HOTPOINT TEST برقم مرجعي FT2').counterparty, 'HOTPOINT TEST');
  assert.equal(parseCib('تم خصم مبلغ EGP ؜100.00 من حساب ********2222 عبر شبكة المدفوعات اللحظية (IPN) بتاريخ 05-01-2026 14:30 إلى TEST SHOP برقم مرجعي FT3').amount, 100);
  assert.equal(parseCib('Your OTP is 123456').kind, 'otp');
  const refund = parseCib('The transaction on your credit card#3333  from TEST SHOP IE  with EUR .93 on 15/11/25  at 05:14 has been refunded. Please try again. Thank you');
  assert.deepEqual([refund.kind, refund.amount, refund.currency], ['refund', 0.93, 'EUR']);
});
