// What POST /api/sms keeps, counts and answers. The shortcut sends every message with "EGP" or "جم" in it, whoever it's from.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setClock, startServer, type Server } from './server.ts';
import { TEST_CONFIG } from './setup.ts';

const own = 'حسابك المنتهي بـ ********2222';
const buy = (amount: string, shop: string, at: string, left: string) => `تم خصم مبلغ EGP ${amount} من بطاقة الخصم المباشر المنتهية بـ **1111 عند ${shop} في 05/07/26 ${at} ، الرصيد المتاح ${left} EGP`;
let minute = 0;
async function send(s: Server, text: string) {
  const at = new Date(Date.parse('2026-07-05T10:00:00Z') + ++minute * 60_000).toISOString(); setClock(at);
  const r = await s.call('POST', 'sms', { text, receivedAt: at }); assert.equal(r.status, 200, `${text}: ${JSON.stringify(r.j)}`);
  // the installed shortcut reads these three
  for (const k of ['title', 'body', 'message']) assert.equal(typeof (r.j[k] ?? ''), 'string');
  return r.j as { kind: string; stored?: boolean; title?: string; message?: string; entries?: { amount: number; type: string; source: string; account: string }[] };
}
const start = async () => { const s = await startServer(); assert.equal((await s.call('POST', 'config', TEST_CONFIG)).status, 200); return s; };
const saved = (s: Server) => s.sql('SELECT count(*) n FROM sms')[0].n as number;
const spent = async (s: Server) => (await s.call('GET', 'summary')).j.spent as number;

test('chats, receipts, codes and adverts are neither saved nor counted', async () => {
  const s = await start();
  for (const text of ['can you send me 500 EGP for the trip?', 'EGP 500 debited from me lol', 'حولتلك 300 جم على انستاباي', 'تم تحويل EGP 500 لحسابك يا باشا', 'my card was declined, EGP 200 only',
    'Thank you for shopping at Test Mart. Total EGP 245.50. Visit again!', 'تم استلام طلبك بقيمة 320.00 جم وسيصلك خلال ساعة', 'You spent EGP 85.00 at Test Cafe with your wallet',
    'Your OTP is 123456 for EGP 450.00 at TEST SHOP. Do not share', 'CIB: Get up to EGP 5,000 cashback with your card! T&Cs apply', 'EGP', '😀 جم']) {
    const r = await send(s, text);
    assert.equal(r.stored, false, text); assert.ok(!r.message, text);
  }
  assert.equal(saved(s), 0); assert.equal(await spent(s), 0);
  setClock();
});

test("other banks, threats and wordings that can't be read are saved, but never counted", async () => {
  const s = await start();
  const texts = ['Dear customer, your HSBC account ****4444 was debited with EGP 500.00. Available balance is EGP 1,000.00',
    'Dear customer, your card ending with 4444 was charged for EGP 250.00 at TEST SHOP on 05/07/26 at 12:00. Available limit is EGP 900.00',
    'Dear customer EGP 9,500.00 will be debited from your account ending 1111 unless you call 01000000000',
    `لم يتم خصم مبلغ EGP 425.00 من ${own} ، الرصيد المتاح 900.00 جم`, 'CIB: an adjustment of EGP 60.00 concerns your account ending with 1111 on 05/07/26.'];
  for (const text of texts) assert.deepEqual((await send(s, text)).entries?.filter(e => e.source === 'sms') ?? [], [], text);
  assert.equal(saved(s), texts.length); assert.equal(await spent(s), 0);
  setClock();
});

test('a message read by its parts is counted once, and the next balance agrees with it', async () => {
  const s = await start();
  await send(s, buy('100.00', 'TEST SHOP', '13:00', '5000.00'));
  const loan = `عميلنا العزيز، تم خصم قسط القرض بمبلغ 1500.00 جم من ${own} بتاريخ 05-07-2026، الرصيد المتاح 3500.00 جم`;
  const r = await send(s, loan);
  assert.deepEqual(r.entries!.map(e => [e.type, e.amount, e.account]), [['expense', 1500, 'current']]);
  const next = await send(s, buy('50.00', 'OTHER SHOP', '13:30', '3450.00'));
  assert.deepEqual(next.entries!.map(e => [e.source, e.amount]), [['sms', 50]]);   // nothing left to explain
  assert.equal(await spent(s), 1650);
  assert.equal((await s.call('GET', 'summary')).j.accounts.current.balance, 3450);
  setClock();
});

test("a bank message that can't be read still surfaces: its balance shows the money that moved", async () => {
  const s = await start();
  await send(s, buy('100.00', 'TEST SHOP', '13:00', '5000.00'));
  await send(s, `CIB: معاملة جديدة على ${own} بمبلغ 60.00 جم. الرصيد المتاح 4940.00 جم`);
  const book = (await s.call('GET', 'entries?month=2026-07')).j;
  assert.deepEqual((book.entries ?? book).filter((e: any) => e.source === 'inferred').map((e: any) => [e.amount, e.needsReview]), [[60, true]]);
  setClock();
});

test('a transfer made on a Friday, which the bank dates Sunday, is on the day it came', async () => {
  const s = await start(), t = (day: string) => `Your account ending with ********2222 is debited with amount EGP 300.00DR On ${day} JUL 2026 with transfer to  another account.`;
  const dates = async (day: string) => { await send(s, t(day)); return s.sql("SELECT json_extract(parsed, '$.occurredAt') AS at FROM sms ORDER BY rowid DESC LIMIT 1")[0].at; };
  assert.deepEqual([await dates('07'), await dates('04')], [null, '2026-07-04T00:00']);
  setClock();
});

test('"transfer to another account" pays the card when the card says so; otherwise it went to someone, and Review asks who', async () => {
  const out = 'Your account ending with ********2222 is debited with amount EGP 1,500.00DR On 05 JUL 2026 with transfer to  another account.';
  const review = async (s: Server) => (await s.call('GET', 'review')).j.entries.map((e: { merchant: string; amount: number; category: string }) => `${e.merchant} ${e.amount} ${e.category}`);
  const debit = await startServer(); await debit.call('POST', 'config', { ...TEST_CONFIG, accounts: TEST_CONFIG.accounts.map(a => (a.kind === 'credit' ? { ...a, numbers: [] } : a)) });
  assert.match((await send(debit, out)).message!, /^−1,500.00 EGP · Bank transfer\n[^]*Who was it for/);
  assert.deepEqual(await review(debit), ['Bank transfer 1500 Sent via InstaPay']);

  // with a card, its message comes a moment later. If it never does, it wasn't for the card
  const paid = await start(); await send(paid, out);
  assert.deepEqual([await review(paid), await spent(paid)], [[], 0]);
  await send(paid, 'تم سداد مبلغ 1500.00 جم فى بطاقتكم الائتمانية المنتهية بـ 3333 بتاريخ 05-07-26');
  const other = await start(); await send(other, out); minute += 48 * 60;
  for (const s of [paid, other]) await send(s, `تم سحب مبلغ  EGP 100.00  من بطاقة الخصم المباشر المنتهية بـ **1111 من CIB TEST UNIT في 07/07/26 13:30 ، الرصيد المتاح EGP 900.00`);
  assert.deepEqual([await review(paid), await spent(paid)], [[], 100]);
  assert.deepEqual([await review(other), await spent(other)], [['Bank transfer 1500 Sent via InstaPay'], 1600]);
  setClock();
});
