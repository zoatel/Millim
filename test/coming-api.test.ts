// What's coming up, as the app and the notifications get it: the real Worker, a made-up person (debit 1111, card 3333).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { setClock, startServer } from './server.ts';

after(() => setClock());
const TODAY = '2026-07-05', dmy = (d: string, by = '/') => `${d.slice(8)}${by}${d.slice(5, 7)}${by}${d.slice(2, 4)}`;
const debit = (amount: string, at: string, balance: string, day = TODAY, time = '08:30') => `تم خصم مبلغ  EGP ${amount} من بطاقة الخصم المباشر المنتهية بـ **1111 عند ${at} في ${dmy(day)} ${time} ، الرصيد المتاح ${balance} EGP`;
const credit = (amount: string, at: string, limit: string, day = TODAY) => `Your credit card ending with#3333 was charged for EGP ${amount} at ${at} on ${dmy(day)}  at 10:00. Card available limit is EGP  ${limit}. For more details`;
const paidIn = (amount: string, from: string, day: string) => `يرجى العلم انه تم تنفيذ تحويل لحظي بمبلغ ${amount} جم إلى حسابك المنتهي بـ ********1111 من ${from} برقم مرجعي ${day.replace(/-/g, '')} بتاريخ ${day.slice(8)}-${day.slice(5, 7)}-${day.slice(0, 4)} 09:00 للمزيد`;

/** A debit card and a credit card, and a salary on 25 May and 25 June. */
async function start(cards = true) {
  setClock(`${TODAY}T10:00:00Z`);
  const s = await startServer();
  const post = async (path: string, body: unknown = {}) => { const r = await s.call('POST', path, body); assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.j)}`); return r.j; };
  const get = async (path = 'coming') => { const r = await s.call('GET', path); assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.j)}`); return r.j; };
  const sms = (text: string, receivedAt?: string) => post('sms', { text, ...(receivedAt ? { receivedAt } : {}) });
  await post('config', { accounts: [{ id: 'current', numbers: ['1111'] }, ...(cards ? [{ id: 'credit', numbers: ['3333'], creditLimit: 50000, cycleStartDay: 11, dueDay: 5 }] : [])] });
  for (const day of ['2026-05-25', '2026-06-25']) { await sms(paidIn('9000.00', 'TEST COMPANY', day), `${day}T09:00:00`); await post('review', { date: `${day}T09:00`, amount: 9000, type: 'income', category: 'Salary', label: 'Salary' }); }
  return { s, get, post, sms };
}

test('free until the salary, with the card and what you added taken off', async () => {
  const { get, post, sms } = await start();
  await sms(debit('100.00', 'TEST CAFE', '10000.00')); await sms(credit('500.00', 'Test Shop', '49500.00'));
  const { id } = await post('coming', { name: 'Car insurance', amount: 1200, date: '2026-07-20' });
  await post('subscriptions', { name: 'Gym', amount: 300, cadence: 'monthly', day: 10, from: '2026-07-10' });
  const c = await get();
  assert.deepEqual(c.until, { day: '2026-07-25', salary: true });
  assert.deepEqual(c.free, { left: 8000, balance: 10000, bill: 0, next: 500, before: 1500 });
  assert.deepEqual(c.before.map((i: { name: string; date: string }) => `${i.name} ${i.date}`), ['Gym 2026-07-10', 'Car insurance 2026-07-20']);
  assert.deepEqual(c.after.map((i: { kind: string; date: string }) => `${i.kind} ${i.date}`), ['salary 2026-07-25', 'next 2026-08-05']);
  assert.equal(c.month, null); assert.equal(c.owed, 0);                                                    // no closed month to go by yet
  // changed, then removed
  await post('coming', { id, amount: 1000 }); assert.equal((await get()).free.left, 8200);
  assert.equal((await get()).before[1].date, '2026-07-20');
});

test('the day you set for your salary is the one counted to, until you take it off', async () => {
  const { s, get, post, sms } = await start(false), until = async () => (await get()).until;
  await sms(debit('100.00', 'TEST CAFE', '10000.00')); await post('settings', { salary: 9000 });
  assert.deepEqual(await until(), { day: '2026-07-25', salary: true });
  await post('settings', { salaryDays: [28] }); assert.deepEqual(await until(), { day: '2026-07-28', salary: true, set: true });
  await post('settings', { salaryDays: [31] }); assert.equal((await until()).day, '2026-07-31');
  assert.equal((await s.call('POST', 'settings', { salaryDays: [32] })).status, 400); assert.equal((await until()).day, '2026-07-31');
  await post('settings', { salaryDays: [0] }); assert.deepEqual(await until(), { day: '2026-07-25', salary: true });
});
test('someone new has no salary from before: the day and the amount they type are enough', async () => {
  setClock(`${TODAY}T10:00:00Z`); const s = await startServer(), post = (p: string, b: unknown) => s.call('POST', p, b);
  await post('config', { accounts: [{ id: 'current', numbers: ['1111'] }] }); await post('anchor', { account: 'current', value: 7400 });
  assert.equal((await s.call('GET', 'coming')).j.until.salary, false);
  await post('settings', { salary: 9000, salaryDays: [28] }); const { j } = await s.call('GET', 'coming');
  assert.deepEqual([j.until, j.came], [{ day: '2026-07-28', salary: true, set: true }, []]); assert.deepEqual(j.after, [{ kind: 'salary', name: 'Salary', amount: 9000, date: '2026-07-28' }]);
});

test('a payment of the same amount ticks it off; "not this payment" brings it back; and it can be marked by hand', async () => {
  const { s, get, post, sms } = await start(false);
  await sms(debit('100.00', 'TEST CAFE', '10000.00'));
  const { id } = await post('coming', { name: 'Car insurance', amount: 1200, date: '2026-07-08' }), names = async () => (await get()).before.map((i: { name: string }) => i.name);
  assert.deepEqual(await names(), ['Car insurance']);
  await sms(debit('1200.00', 'TEST INSURANCE', '8800.00', TODAY, '09:30'));
  const c = await get(); assert.deepEqual([c.before, c.free.left], [[], 8800]);   // not taken off twice
  assert.deepEqual([c.paid[0].name, c.paid[0].done.day, !!c.paid[0].done.by], ['Car insurance', TODAY, true]);
  await post('coming', { id, not: TODAY }); assert.deepEqual(await names(), ['Car insurance']);
  await post('coming', { id, paid: TODAY }); assert.deepEqual(await names(), []);
  await post('coming', { id, paid: null }); assert.deepEqual(await names(), ['Car insurance']);
  assert.equal((await s.call('DELETE', `coming?id=${id}`)).status, 200); assert.deepEqual([await names(), (await get()).paid], [[], []]);
});

test('rent paid by transfer moves to the next month once it is paid', async () => {
  const { get, post, sms } = await start();
  await sms(debit('100.00', 'TEST CAFE', '10000.00'));
  await post('subscriptions', { name: 'Rent', amount: 2500, cadence: 'monthly', day: 5, from: TODAY });
  const due = async () => (await get('subscriptions')).subscriptions.find((x: { name: string }) => x.name === 'Rent').next;
  assert.equal(await due(), TODAY); assert.equal((await get()).before[0].amount, 2500);
  await sms(debit('2500.00', 'TEST LANDLORD', '7500.00', TODAY, '09:30'));
  assert.equal(await due(), '2026-08-05');
  const c = await get(); assert.deepEqual(c.before, []); assert.deepEqual(c.paid.map((p: { name: string; repeats: string; done: { day: string } }) => [p.name, p.repeats, p.done.day]), [['Rent', 'monthly', TODAY]]);
});

test('one time of something that repeats: paid in cash, taken back, and a payment that is not it', async () => {
  const { s, get, post, sms } = await start(false);
  await sms(debit('100.00', 'TEST CAFE', '10000.00'));
  await post('subscriptions', { name: 'Rent', amount: 2500, cadence: 'monthly', day: 7, from: '2026-07-07' });
  const c = await get(), { id, date, kind, repeats } = c.before[0], dates = async () => { const x = await get(); return [...x.before, ...x.after].filter((i: { name: string }) => i.name === 'Rent').map((i: { date: string }) => i.date); };
  assert.deepEqual([date, kind, repeats, c.free.left], ['2026-07-07', 'planned', 'monthly', 7500]);
  await post('coming', { id, due: date, paid: TODAY }); assert.deepEqual(await dates(), ['2026-08-07']); assert.equal((await get()).free.left, 10000);
  await post('coming', { id, due: date, paid: null }); assert.deepEqual(await dates(), ['2026-07-07', '2026-08-07'].slice(0, 1));
  assert.match((await sms(debit('2500.00', 'TEST SHOP', '7500.00', TODAY, '09:30'))).body, /\nTicked off as paid: Rent$/); assert.deepEqual(await dates(), ['2026-08-07']);
  await post('coming', { id, due: date, not: TODAY }); assert.deepEqual(await dates(), ['2026-07-07']);
  // changing its amount keeps what was said about it
  await post('coming', { id, due: date, paid: TODAY }); await post('subscriptions', { id, name: 'Rent', amount: 2600, cadence: 'monthly', day: 7 }); assert.deepEqual(await dates(), ['2026-08-07']);
  assert.equal((await s.call('POST', 'coming', { id, paid: TODAY, due: 'soon' })).status, 400); assert.equal((await s.call('POST', 'coming', { id: 'gone', due: date, paid: TODAY })).status, 404);
});

test('one that was removed comes back as it was', async () => {
  const { s, get, post } = await start(false);
  setClock('2026-07-01T10:00:00Z'); await post('coming', { name: 'School', amount: 700, date: '2026-07-03' });
  setClock('2026-07-05T10:00:00Z'); const i = (await get()).before[0]; assert.equal(i.added, '2026-07-01');
  await s.call('DELETE', `coming?id=${i.id}`); await post('coming', { name: i.name, amount: i.amount, date: i.date, added: i.added });
  assert.deepEqual([(await get()).before[0].date, (await get()).before[0].added], ['2026-07-03', '2026-07-01']);
});

test('without a name, an amount or a day it is not saved, nor a day in the past', async () => {
  const { s, get } = await start(false);
  for (const b of [{}, { name: 'X', amount: 5 }, { name: 'X', amount: 0, date: '2026-07-09' }, { amount: 5, date: '2026-07-09' }, { name: 'X', amount: 5, date: '2026-07-01' }, { name: 'X', amount: 5, date: '2099-07-01' }]) {
    const r = await s.call('POST', 'coming', b); assert.equal(r.status, 400, JSON.stringify(b)); assert.match(r.j.error, /\.$/);
  }
  assert.equal((await s.call('POST', 'coming', { id: 'gone', name: 'X', amount: 5, date: '2026-07-09' })).status, 404);
  const c = await get(); assert.deepEqual(c.before, []); assert.ok(!c.after.some((i: { kind: string }) => i.kind === 'next'));   // no card, no bill
});

test("the day's first notification says what's due within three days, and only the first", async () => {
  const { post, sms } = await start();
  await sms(debit('100.00', 'TEST CAFE', '10000.00', '2026-07-04'), '2026-07-04T08:30:00');
  await post('coming', { name: 'Car insurance', amount: 1200, date: '2026-07-07' }); await post('coming', { name: 'School', amount: 700, date: '2026-07-09' });
  await post('subscriptions', { name: 'Rent', amount: 2500, cadence: 'monthly', day: 8, from: '2026-07-08' });
  const first = await sms(debit('50.00', 'TEST CAFE', '9950.00')); assert.match(first.body, /\nComing up: Car insurance 1,200 on Tue · Rent 2,500 on Wed$/); assert.equal(first.message, `${first.title}\n${first.body}`);
  assert.doesNotMatch((await sms(debit('50.00', 'TEST CAFE', '9900.00', TODAY, '09:30'))).body, /Coming up/);
  setClock('2026-07-06T10:00:00Z');
  assert.match((await sms(debit('1200.00', 'TEST CAFE', '8700.00', '2026-07-06', '09:30'))).body, /\nTicked off as paid: Car insurance\nComing up: Rent 2,500 on Wed · School 700 on Thu$/);
});

test("the card's bill: in the list and the notification until it's paid", async () => {
  const { get, sms } = await start();
  await sms(debit('100.00', 'TEST CAFE', '10000.00')); await sms(credit('500.00', 'Test Shop', '49500.00', '2026-07-02'), '2026-07-02T10:00:00');
  assert.equal((await get()).free.left, 9500);
  setClock('2026-07-12T10:00:00Z');
  const said = await sms('كشف حساب شهر يوليو 2026  لبطاقتك الائتمانية المنتهية بـ 3333 هو 500.00 جم ، الحد الأدنى للسداد قبل  05/08 هو 50.00 جم .يمكنك الاطلاع'); assert.doesNotMatch(said.body, /Coming up/);
  const c = await get(); assert.deepEqual([c.free.bill, c.free.next, c.free.left], [500, 0, 9500]);   // out now: the same money, once
  assert.deepEqual(c.after.map((i: { kind: string; date: string }) => `${i.kind} ${i.date}`), ['salary 2026-07-25', 'bill 2026-08-05']);
  setClock('2026-08-03T10:00:00Z');
  assert.match((await sms(debit('50.00', 'TEST CAFE', '9950.00', '2026-08-03'))).body, /\nComing up: Card bill 500 on Wed$/);
});

test('what isn\'t known is said, and no number is made up', async () => {
  const { get, sms } = await start();
  assert.deepEqual([(await get()).free, (await get()).unknown], [null, 'account']);
  await sms(debit('100.00', 'TEST CAFE', '10000.00')); assert.deepEqual([(await get()).free, (await get()).unknown], [null, 'card']);
  await sms(credit('500.00', 'Test Shop', '49500.00')); const c = await get(); assert.equal(c.unknown, undefined); assert.ok(c.free);
});

test('the Sunday summary has the days ahead in one line', async () => {
  const { get, post, sms } = await start();
  await sms(debit('100.00', 'TEST CAFE', '10000.00'));
  assert.doesNotMatch((await get('weekly')).body, /Coming up/);
  await post('coming', { name: 'School', amount: 700, date: '2026-07-06' }); await post('coming', { name: 'Car insurance', amount: 1200, date: '2026-07-11' }); await post('coming', { name: 'Far', amount: 1, date: '2026-07-12' });
  assert.match((await get('weekly')).body, /\nComing up: School 700 tomorrow · Car insurance 1,200 on Sat(\n|$)/);
});
