// The API itself: the real Worker on an in-memory database (test/server.ts). A made-up person: debit 1111 and 2222, credit card 3333.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setClock, startServer, type Server } from './server.ts';
import { isPrivateKey, PARTS, pieces, readCopy, writeCopy, type Copy } from '../src/backup.ts';
import { deviceName } from '../src/devices.ts';
import { freeze } from '../src/close/freeze.ts';
import type { DebitTxn } from '../src/statements/cibDebit.ts';

after(() => setClock());
const PASSWORD = 'a-test-password', TODAY = '2026-07-05';
const CARDS = { accounts: [{ id: 'current', numbers: ['1111', '2222'] }, { id: 'credit', numbers: ['3333'], creditLimit: 50000, cycleStartDay: 11, dueDay: 5 }] };
const dmy = (day: string, by = '/') => `${day.slice(8)}${by}${day.slice(5, 7)}${by}${day.slice(2, 4)}`;
const debit = (amount: string, at: string, balance: string, { day = TODAY, time = '08:30', card = '1111' } = {}) =>
  `تم خصم مبلغ  EGP ${amount} من بطاقة الخصم المباشر المنتهية بـ **${card} عند ${at} في ${dmy(day)} ${time} ، الرصيد المتاح ${balance} EGP`;
const credit = (amount: string, at: string, limit: string, { day = TODAY, currency = 'EGP' } = {}) =>
  `Your credit card ending with#3333 was charged for ${currency} ${amount} at ${at} on ${dmy(day)}  at 10:00. Card available limit is EGP  ${limit}. For more details`;
const paidIn = (amount: string, from: string, day = TODAY, time = '09:00') =>
  `يرجى العلم انه تم تنفيذ تحويل لحظي بمبلغ ${amount} جم إلى حسابك المنتهي بـ ********1111 من ${from} برقم مرجعي 1a2b3c4d بتاريخ ${dmy(day, '-').replace(/-(\d\d)$/, '-20$1')} ${time} للمزيد`;
const sentOut = (amount: string, time = '09:00') => `يرجى العلم انه تم تنفيذ تحويل لحظي بمبلغ ${amount} جم من حسابك المنتهي بـ ********1111 برقم مرجعي 5e6f7a8b بتاريخ 05-07-2026 ${time} للمزيد`;

/** An empty Millim on 5 July, 13:00 in Cairo; `cards`: with the setup done. */
async function start(o: Parameters<typeof startServer>[0] & { cards?: boolean; at?: string } = {}) {
  setClock(o.at ?? `${TODAY}T10:00:00Z`);
  const s = await startServer(o);
  const post = async (path: string, body: unknown = {}) => { const r = await s.call('POST', path, body); assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.j)}`); return r.j; };
  const get = async (path: string) => { const r = await s.call('GET', path); assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.j)}`); return r.j; };
  const sms = (text: string, receivedAt?: string) => post('sms', { text, ...(receivedAt ? { receivedAt } : {}) });
  if (o.cards !== false) await post('config', CARDS);
  return { s, get, post, sms };
}
const SCREENS = ['summary', 'coming', 'history', 'review', 'people', 'places', 'subscriptions', 'budgets', 'weekly', 'groups', 'card', 'card/purchases', 'household/deposits', 'holdings/payments', 'entries', 'config', 'settings', 'close/inputs', 'report', 'copy', 'update'];
const screens = async (s: Server) => { for (const p of SCREENS) { const r = await s.call('GET', p); assert.equal(r.status, 200, `${p}: ${JSON.stringify(r.j)}`); } };
const quiet = async <T,>(f: () => Promise<T>): Promise<T> => { const e = console.error; console.error = () => {}; try { return await f(); } finally { console.error = e; } };

// ---------- a new install ----------

test('an empty Millim answers every screen, and only to someone signed in', async () => {
  const { s, post } = await start({ cards: false });
  for (const p of SCREENS) assert.equal((await s.call('GET', p, undefined, { token: '' })).status, 401, p);
  await screens(s); await post('prices/refresh'); await s.cron();
  assert.equal((await s.call('GET', 'nothing')).status, 404);
});

test('the first messages: before the setup, with only a debit card, and no comparison with nothing', async () => {
  const { get, post, sms } = await start({ cards: false });
  assert.match((await sms(debit('40.00', 'TEST CAFE', '960.00'))).title, /1111 isn't set up/);
  assert.deepEqual((await get('settings')).unknownCards, [{ last4: '1111', count: 1 }]);
  await post('config', { accounts: [{ id: 'current', numbers: ['1111', '1111', '2222'] }] });
  const now = await get('summary'); assert.deepEqual([now.spent, now.hasCard, now.accounts.current.balance, now.finding], [40, false, 960, null]);
  const r = await sms(debit('60.00', 'Talabat', '900.00', { time: '09:30' })); assert.equal(r.title, '−60.00 EGP · Talabat'); assert.doesNotMatch(r.body, /usual|budget/);
  const w = await get('weekly'); assert.equal(w.title, 'This week: 100 EGP'); assert.doesNotMatch(w.body, / of 0/);
});

// ---------- two things at once ----------

test('changes made at the same moment are all kept', async () => {
  const { s, get } = await start(); let n = 0;
  s.before = () => new Promise(r => setTimeout(r, (n++ * 7) % 4));   // every query waits a little, so the requests mix
  const all = await Promise.all([
    ...['Amal', 'Badr', 'Celia'].map(x => s.call('POST', 'people', { label: x, as: 'friend', match: [`${x} TEST`] })),
    ...['Cafe', 'Books'].map(x => s.call('POST', 'places', { label: x, names: [`Test ${x} Main`] })),
    s.call('POST', 'budgets', { category: 'Shopping', amount: 100 }), s.call('POST', 'budgets', { category: 'total', amount: 900 }), s.call('POST', 'settings', { salary: 5000 }),
    s.call('POST', 'sms', { text: debit('40.00', 'TEST CAFE', '960.00') }), s.call('POST', 'config', { bank: 'Test Bank' }),
  ]);
  s.before = undefined;
  assert.deepEqual(all.map(r => r.status), all.map(() => 200));
  assert.deepEqual((await get('people')).people.map((p: { label: string }) => p.label).sort(), ['Amal', 'Badr', 'Celia']);
  assert.equal(s.sql("SELECT json_array_length(value, '$.rules.places') AS n FROM kv WHERE key = 'state'")[0].n, 2);
  const b = await get('budgets'); assert.deepEqual([b.total, b.categories.Shopping], [900, 100]);
  assert.equal((await get('settings')).policy.salary, 5000); assert.equal((await get('config')).bank, 'Test Bank'); assert.equal((await get('summary')).spent, 40);
});

test('an answer worked out before a change is not kept after it', async () => {
  for (const path of ['summary', 'history', 'places', 'subscriptions']) {
    const { s, get, sms } = await start(); await sms(debit('40.00', 'TEST CAFE', '960.00'));
    s.sql("DELETE FROM kv WHERE key LIKE 'cache:%'"); let once = false;
    s.before = async sql => { if (!once && /DELETE FROM kv WHERE key >= \?/.test(sql)) { once = true; await sms(debit('60.00', 'TEST SHOP', '900.00', { time: '09:00' })); } };   // just before it's kept
    await get(path); s.before = undefined; assert.ok(once, path);
    assert.match(JSON.stringify(await get(path)), path === 'subscriptions' ? /./ : path === 'places' ? /Test Shop/ : /"spent":100/, path);
  }
});

test('two requests with different setups do not mix them', async () => {
  const { s, get, sms } = await start(); await sms(debit('40.00', 'TEST CAFE', '960.00'));
  let once = false;
  s.before = async sql => { if (!once && /FROM sms WHERE received_at/.test(sql)) { once = true; await (await startServer()).call('GET', 'summary'); } };   // an install with no cards, in the same isolate
  s.sql("DELETE FROM kv WHERE key LIKE 'cache:%'");
  assert.equal((await get('summary')).spent, 40); assert.ok(once);
});

test('nothing is saved when a save keeps failing, and the answer says so', async () => {
  const { s, get } = await start();
  s.before = sql => { if (/INSERT INTO kv/.test(sql)) throw new Error('D1_ERROR: network'); };
  const r = await quiet(() => s.call('POST', 'people', { label: 'Amal', as: 'friend', match: ['AMAL'] })); s.before = undefined;
  assert.equal(r.status, 500); assert.equal((await get('people')).people.length, 0);
});

// ---------- values that would break a screen ----------

test('a value of the wrong kind is refused or cleaned, and every screen still opens', async () => {
  const bad: unknown[] = [null, -5, '', 1e12, true, { a: 1 }, [null], [{}], '__proto__', '2026-99-99', 'L'.repeat(5000)];
  const good: Record<string, Record<string, unknown>> = {
    review: { date: `${TODAY}T08:30`, amount: 40, category: 'Shopping', label: 'Cafe', type: 'expense', oneOff: true }, anchor: { account: 'current', value: 900, at: `${TODAY}T09:00` },
    people: { label: 'Amal', as: 'friend', match: ['AMAL TEST'], tags: ['uni'], category: 'Shopping', previousLabel: 'Amal' }, 'people/merge': { into: 'Amal', from: ['OTHER NAME'] },
    places: { label: 'Cafe', names: ['Test Cafe'], add: 'Test Cafes', category: 'Food & Drinks', previousLabel: 'Cafe', patterns: ['*TEST*CAFE*'], exact: true, amount: 40 }, 'places/apart': { key: 'a|b' },
    groups: { id: 'x', name: 'Trip', spending: true, category: 'Shopping', entries: [{ date: `${TODAY}T08:30`, amount: 40 }] }, budgets: { category: 'Shopping', amount: 100 },
    subscriptions: { id: 'x', name: 'Gym', amount: 50, cadence: 'yearly', day: 31, month: 2, fx: true, match: 'Test Cafe' }, 'subscriptions/hide': { name: 'Gym', hidden: true },
    coming: { name: 'Car insurance', amount: 400, date: '2026-07-09', paid: TODAY, not: TODAY },
    settings: { salary: 5000, oneOffThreshold: 9000 }, holdings: { symbol: 'TEST', market: 'EGX', shares: 5, avgCost: 10, price: 11, since: TODAY },
    'household/cash': { amount: 5, date: `${TODAY}T09:00`, note: 'n', items: [{ date: TODAY, merchant: 'Test' }], deposit: { date: TODAY, amount: 40 } },
    'card/plans': { merchant: 'Sofa', total: 6000, months: 6, monthly: 1000, first: '2026-08', purchase: { date: TODAY, amount: 6000 }, replaces: 'x', paidOff: TODAY, spread: true },
    config: { bank: 'CIB', timeZone: 'Africa/Cairo', currency: 'EGP', accounts: CARDS.accounts, household: { enabled: true, who: 'family', categories: ['Groceries'] }, widget: { showOwed: true }, fees: { instapay: { percent: 1 }, foreignMerchants: ['x'], knownFees: [{ amount: 1, name: 'x' }] }, guess: { depositFrom: 1 }, prices: { market: 'EGX', hour: 3, days: [1] } },
    sms: { text: debit('10.00', 'TEST SHOP', '950.00', { time: '09:00' }), receivedAt: `${TODAY}T09:00:00` }, restore: { id: 'a'.repeat(16), part: 'kv', n: 0, rows: '[]' }, 'restore/commit': { id: 'a'.repeat(16), counts: { sms: 0, entries: 0, kv: 1 } },
    'close/commit': { frozenChunks: ['[]'], consumed: [], state: {}, stats: {}, statements: {} }, update: { hook: 'x' },
  };
  await quiet(async () => {
    for (const [path, body] of Object.entries(good)) {
      const { s, sms } = await start(); await sms(debit('40.00', 'TEST CAFE', '960.00')); await sms(paidIn('75.00', 'AMAL TEST'));
      const tries: unknown[] = [...['null', '[1', '', '5', '"x"', '[]'], ...Object.keys(body).flatMap(k => bad.map(v => ({ ...body, [k]: v }))), ...Object.keys(body).map(k => { const { [k]: _, ...rest } = body; return rest; })];
      for (const b of tries) {
        const r = await s.call('POST', path, b), what = `${path} ${JSON.stringify(b).slice(0, 200)}`;
        assert.ok([200, 400, 404, 409].includes(r.status) && (r.status === 200 || (typeof r.j.error === 'string' && !/undefined|TypeError|SQL|not a function/.test(r.j.error))), `${r.status} ${what} → ${JSON.stringify(r.j)}`);
        if (r.status === 200) for (const p of ['summary', 'coming', 'places', 'people', 'card']) { const x = await s.call('GET', p); assert.equal(x.status, 200, `${p} after ${what}: ${JSON.stringify(x.j)}`); }
      }
      await screens(s);
    }
  });
});

test('names and amounts are kept as typed, within reason', async () => {
  const { s, get, post, sms } = await start(); await sms(debit('40.00', 'TEST CAFE', '960.00'));
  await post('places', { label: '  My   café 🍵\n', names: ['Test Cafe'], category: 'Food & Drinks' });
  assert.equal((await get('places')).places[0].name, 'My café 🍵');
  assert.equal((await s.call('POST', 'places', { places: [{ label: 'Good', names: ['Test Cafe'] }, { label: 'X', names: ['X'], category: 'Nonsense' }] })).j.error, 'There is no category called "Nonsense".');
  assert.equal((await get('places')).places[0].name, 'My café 🍵');   // all of them, or none
  await post('settings', { salary: 0 }); assert.equal((await get('settings')).policy.salary, 0);
  await post('subscriptions', { name: 'Domain', amount: 100, cadence: 'yearly', day: 31, month: 2 }); assert.equal((await get('subscriptions')).subscriptions[0].next, '2027-02-28');
  await post('subscriptions', { name: 'Gym', amount: 100, cadence: 'monthly', day: 5 }); assert.equal((await get('subscriptions')).subscriptions[1].next, TODAY);
  // items that can't be read: refused, because without items the cash would pay whatever is oldest
  assert.equal((await s.call('POST', 'household/cash', { amount: 5, items: [{ date: 'x' }] })).status, 400);
});

test('two subscriptions at one shop: adding one keeps the other', async () => {
  const { get, post, sms } = await start({ at: '2026-07-25T10:00:00Z' });
  let left = 50000;
  for (const m of ['04', '05', '06', '07']) for (const [price, d] of [[100, '08'], [300, '20']] as const) { left -= price; await sms(credit(price.toFixed(2), 'NETFLIX.COM', left.toFixed(2), { day: `2026-${m}-${d}` }), `2026-${m}-${d}T10:00:00`); }
  const list = async () => (await get('subscriptions')).subscriptions.map((x: any) => [x.source, x.amount]).sort((a: any, b: any) => a[1] - b[1]);
  assert.deepEqual(await list(), [['found', 100], ['found', 300]]);
  await post('subscriptions', { name: 'Films', amount: 100, cadence: 'monthly', day: 8, match: 'Netflix' });
  assert.deepEqual(await list(), [['added', 100], ['found', 300]]);
  await post('subscriptions', { name: 'Netflix', amount: 9, cadence: 'monthly', day: 8 }); // paid another way: known by its name only
  assert.deepEqual(await list(), [['added', 9], ['added', 100]]);
});

// ---------- bank messages ----------

test('one message is saved once: both automations, a retry, or sent again days later', async () => {
  const { s, get, sms } = await start(), cafe = debit('40.00', 'TEST CAFE', '960.00', { time: '12:59' });
  const [a, b] = await Promise.all([sms(cafe), sms(cafe)]);
  assert.deepEqual([a.duplicate, b.duplicate].sort(), [false, true]); assert.equal([a, b].find(x => x.duplicate).message, null);   // one notification
  setClock('2026-07-07T10:00:00Z'); s.sql("UPDATE sms SET created_at = '2026-07-05 10:00:00'");
  const again = await sms(cafe); assert.equal(again.title, 'Already saved'); assert.match(again.body, /Jul 5, 13:00/);
  // the same amount at the same place twice within a minute: two balances, so two payments
  await sms(debit('10.00', 'TEST KIOSK', '950.00', { day: '2026-07-07', time: '12:58' })); await sms(debit('10.00', 'TEST KIOSK', '940.00', { day: '2026-07-07', time: '12:58' }));
  assert.equal((await get('summary')).spent, 60); assert.equal((await get('copy')).counts.sms, 3);
});

test('a message that comes late belongs to the day it happened', async () => {
  const { get, sms } = await start(); await sms(debit('10.00', 'TEST KIOSK', '890.00', { time: '12:00' })); await sms(debit('20.00', 'TEST KIOSK', '870.00', { time: '12:10' }));
  // the phone was offline on the 2nd: its old balance must not look like money that came in
  await sms(debit('100.00', 'TEST SHOP', '900.00', { day: '2026-07-02', time: '20:00' }));
  const { entries } = await get('entries'); assert.deepEqual(entries.map((e: { date: string; amount: number }) => [e.date.slice(0, 10), e.amount]), [[TODAY, 20], [TODAY, 10], ['2026-07-02', 100]]);
  assert.equal((await get('summary')).accounts.current.balance, 870);
});

test('a message the phone wraps badly is still saved, and never taken for the test message', async () => {
  const cafe = debit('40.00', 'TEST CAFE', '960.00');
  for (const [type, body] of [['application/json', `{"text": "${cafe.slice(0, 60)}\n${cafe.slice(60)}"}`], ['text/plain', cafe], ['application/json', JSON.stringify({ text: [cafe] })], ['application/json', JSON.stringify(cafe)],
    ['application/x-www-form-urlencoded', new URLSearchParams({ text: cafe }).toString()], ['application/json', JSON.stringify({ text: cafe, receivedAt: 'yesterday' })], ['application/json', JSON.stringify({ text: cafe, receivedAt: { a: 1 } })]] as const) {
    const { s } = await start(), r = await s.fetch(new Request('http://millim.test/api/sms', { method: 'POST', headers: { authorization: 'Bearer bench', 'content-type': type }, body }));
    assert.equal(r.status, 200, body); assert.equal(s.sql('SELECT COUNT(*) AS n FROM sms')[0].n, 1, body); assert.equal((await r.json() as { kind: string }).kind, 'card_purchase', body);
  }
  const { s, sms } = await start();
  assert.equal((await sms('')).kind, 'test'); assert.equal((await sms('Millim test EGP')).title, 'Millim is connected ✓'); assert.equal((await s.call('POST', 'sms', { message: cafe })).status, 400);
  const lost = await sms('تم خصم مبلغ EGP 99.00 من حسابك بطريقة جديدة لم نرها من قبل'); assert.equal(lost.kind, 'unknown'); assert.match(lost.title, /can't read this message yet/);
  await sms(`${cafe}${' x'.repeat(50_000)}`); assert.ok(s.sql('SELECT MAX(length(text)) AS n FROM sms')[0].n <= 4000); await screens(s);
});

test('when the database is away: a message is tried again, and nobody is signed out', async () => {
  const { s, get } = await start({ password: PASSWORD }), token = (await s.call('POST', 'setup', { password: PASSWORD })).j.token, text = debit('40.00', 'TEST CAFE', '960.00'); let fails = 1;
  s.before = sql => { if (/INSERT INTO sms/.test(sql) && fails-- > 0) throw new Error('D1_ERROR: Network connection lost.'); };
  assert.equal((await s.call('POST', 'sms', { text })).j.duplicate, false);
  s.before = sql => { if (/FROM frozen_entries/.test(sql)) throw new Error('D1_ERROR: Network connection lost.'); };   // saved, but the totals can't be worked out
  const half = await quiet(() => s.call('POST', 'sms', { text: debit('10.00', 'TEST KIOSK', '950.00', { time: '09:00' }) })); assert.deepEqual([half.status, half.j.title], [200, 'Message saved']);
  s.before = () => { throw new Error('D1_ERROR: Network connection lost.'); };
  await quiet(async () => {
    assert.equal((await s.call('GET', 'summary', undefined, { token })).status, 503);   // 401 would sign the app out
    const r = await s.call('POST', 'sms', { text }); assert.equal(r.status, 503); assert.match(r.j.message, /wasn't saved/);
    assert.equal((await s.call('POST', `sms/${'0'.repeat(40)}`, { text }, { token: '' })).status, 503);   // not "this link no longer works"
  });
  s.before = undefined; assert.equal((await get('summary')).spent, 50);
});

test('what the notification says, for each kind of message', async () => {
  const { post, sms } = await start(), say = async (text: string, at?: string) => { const r = await sms(text, at); assert.equal(r.message, r.title && `${r.title}\n${r.body}`); return [r.title, r.body]; };
  await post('budgets', { category: 'Food Delivery', amount: 100 });
  assert.deepEqual(await say(debit('120.00', 'Talabat', '4880.00', { time: '08:00' })), ['−120.00 EGP · Talabat', 'Food Delivery\nJuly: 120 spent\nFood Delivery: 120 of 100 · 20 over budget']);
  assert.match((await say(debit('30.00', 'NOBODY KNOWS', '4850.00', { time: '08:10' })))[1], /^What was it for\? Choose in Review\.\nJuly: 150 spent$/);
  await post('people', { label: 'Amal', as: 'friend', match: ['AMAL TEST'] });
  assert.deepEqual(await say(paidIn('75.00', 'AMAL TEST', TODAY, '08:20')), ['+75.00 EGP · Amal paid you back', 'July: 75 spent']);
  assert.match((await say(sentOut('200.00', '08:30')))[1], /^Who was it for\? Choose in Review\.\n/);
  assert.deepEqual(await say(credit('9.99', 'SOMEWHERE.COM', '49500.00', { currency: 'USD' })), ['−9.99 USD · Somewhere.Com', 'Uncategorized\nIt counts once the bank says how much it is in EGP.']);
  assert.match((await say('تم إيداع مبلغ 1000.00 EGP  في CIB TEST BRANCH في بطاقتك المنتهية بـ **1111 بتاريخ 05/07/26 09:12 ،الرصيد المتاح 5725.00 EGP'))[1], /^Balance 5,725\.00$/);
  assert.deepEqual(await say('كشف حساب شهر يونيو 2026  لبطاقتك الائتمانية المنتهية بـ 3333 هو 5431.75 جم ، الحد الأدنى للسداد قبل  05/08 هو 270.94 جم .يمكنك الاطلاع'), ['Card statement: 5,431.75 EGP', 'Due Aug 5 · minimum 270.94']);
  assert.deepEqual(await say('لقد تم رفض المعاملة من APPLE.COM BILL على بطاقتكم الائتمانية المنتهية بـ 3333 بقيمة 39.99 EGP نظراً لتخطى حد الاستخدام'), ['Declined: 39.99 EGP · APPLE.COM BILL', 'Nothing was taken.']);
  assert.deepEqual(await say(debit('5.00', 'TEST', '10.00', { card: '9999' })), ["Card ••9999 isn't set up", '5.00 EGP is saved but not counted. Add ••9999 in Millim: Settings, Current account.']);
  await post('budgets', { category: 'total', amount: 3100 });   // 100 a day: 500 by the 5th
  assert.equal((await say(debit('40.00', 'Uber', '5685.00', { time: '10:30' })))[1], 'Transport\nJuly: 315 spent · 185 less than your budget by today');
  assert.deepEqual(await say('الرقم السري المتغير الخاص بعملية الشراء الالكترونية من  TESTSHOP لبطاقة رقم 2222 بمبلغ EGP 50.00 OTP: 123456'), [null, null]);   // a code: never stored, no notification
});

test("a name the bank only writes in Arabic is shown in English letters, and what the bank wrote is kept", async () => {
  const { get, post, sms } = await start(), ARABIC = 'رامي فوزي التجربة';
  const said = await sms(paidIn('75.00', ARABIC, TODAY, '08:20')); assert.match(said.title, /^\+75\.00 EGP · Ramy Fawzy El /); assert.doesNotMatch(said.message, /رامي/);
  const e = (await get('entries?month=2026-07')).entries.find((x: { amount: number }) => x.amount === 75);
  assert.match(e.merchant, /^Ramy Fawzy El /); assert.equal(e.counterparty, ARABIC);
  assert.match((await get('summary')).recent[0].merchant, /^Ramy Fawzy El /);
  await post('people', { label: 'رامي', as: 'friend', match: [ARABIC] });   // a name you typed stays as you typed it
  assert.equal((await get('entries?month=2026-07')).entries.find((x: { amount: number }) => Math.abs(x.amount) === 75).merchant, 'رامي');
});

test('a payback bigger than what was owed says all of it', async () => {
  const { post, sms } = await start();
  await post('config', { household: { enabled: true, who: 'parents', categories: ['Groceries'] } }); await post('people', { label: 'Mum', as: 'family', match: ['MONA TEST'] });
  assert.match((await sms(credit('300.00', 'Carrefour', '49700.00'))).body, /owed by parents 300\.00$/);
  const r = await sms(paidIn('350.00', 'MONA TEST', TODAY, '11:00')); assert.equal(r.title, '+350.00 EGP · Mum (payback)'); assert.match(r.body, /all paid back ✓\n50\.00 was more than they owed/);
});

test('the Sunday summary compares with a usual week, and says nothing about days nobody told it about', async () => {
  const summary = async (startedAt?: string) => {   // messages start today, unless it's said
    const x = await start({ cards: false }); await x.post('config', { accounts: [{ id: 'current', numbers: ['1111'] }] });
    await x.post('close/commit', await plan(x.get, { '2026-06': JUNE }));   // 150 in the month: 34 a week
    if (startedAt) x.s.sql("UPDATE kv SET value = json_set(value, '$.startedAt', ?) WHERE key = 'state'", startedAt);
    await x.post('review', { date: '2026-06-20', amount: 50, category: 'Shopping' });
    await x.sms(debit('300.00', 'TEST CAFE', '750.00'));
    const c = await x.get('coming'), s = await x.get('summary'); assert.equal(c.month?.spent, s.missing ? undefined : s.spent); if (c.month) assert.ok(c.month.about > s.spent);   // the two screens agree
    return x.get('weekly');
  };
  const w = await summary('2026-06-01T00:00'); assert.equal(w.title, 'This week: 300 EGP · 266 more than a usual week'); assert.match(w.body, /^Most on: Uncategorized 300\nJuly: 300 spent · \d+ more than usual\n1 to review in Millim$/); assert.equal(w.message, `${w.title}\n${w.body}`);
  const gap = await summary(); assert.equal(gap.title, 'This week: 300 EGP'); assert.match(gap.body, /\nJuly: 300 spent\n/);
});

// ---------- signing in ----------

test('wrong passwords: counted before they are compared, per address, and never against devices already signed in', async () => {
  const { s, get } = await start({ password: PASSWORD });
  const guess = async (password: unknown, address = '10.0.0.1', origin?: string) => { const r = await s.fetch(new Request('http://millim.test/api/setup', { method: 'POST', headers: { 'cf-connecting-ip': address, ...(origin ? { origin } : {}) }, body: JSON.stringify({ password }) })); return { status: r.status, j: await r.json() as { token?: string } }; };
  const many = await Promise.all(Array.from({ length: 30 }, (_, i) => guess(`guess${i}`)));
  assert.equal(many.filter(r => r.status === 403).length, 5); assert.equal(many.filter(r => r.status === 429).length, 25);
  assert.equal((await guess(PASSWORD)).status, 429); await get('config');
  const home = await guess(PASSWORD, '10.0.0.2'); assert.match(home.j.token!, /^[0-9a-f]{64}$/);   // a stranger's guesses don't lock out the person
  assert.equal((await s.call('GET', 'summary', undefined, { token: home.j.token })).status, 200); assert.equal((await s.call('GET', 'summary', undefined, { token: home.j.token!.replace(/.$/, c => (c === '0' ? '1' : '0')) })).status, 401);
  for (let i = 0; i < 60; i++) await guess('x', `10.0.1.${i}`); assert.equal((await guess(PASSWORD, '10.0.0.3')).status, 429);   // someone with many addresses
  setClock('2026-07-05T10:16:00Z'); assert.equal((await guess(PASSWORD)).status, 200);
  assert.equal((await guess(PASSWORD, '10.0.0.9', 'https://elsewhere.test')).status, 403);   // another site's page
  assert.ok(!JSON.stringify(s.sql('SELECT value FROM kv')).includes(home.j.token!));   // only its hash is kept
});

test('the QR code signs in one device, once; the phone link delivers messages and opens nothing else', async () => {
  const { s, get, post } = await start(), anon = { token: '' };
  const old = (await post('pair')).code, { code } = await post('pair'); assert.equal((await get('pair')).open, true);
  assert.equal((await s.call('POST', 'setup', { code: old }, anon)).status, 403);
  const twice = await Promise.all([s.call('POST', 'setup', { code }, anon), s.call('POST', 'setup', { code }, anon)]); assert.deepEqual(twice.map(r => r.status).sort(), [200, 403]);
  assert.equal((await get('pair')).open, false); assert.equal((await s.call('GET', 'summary', undefined, { token: code })).status, 401);
  const late = (await post('pair')).code; setClock('2026-07-05T10:11:00Z'); assert.equal((await s.call('POST', 'setup', { code: late }, anon)).status, 403);
  // many devices at once are all signed in, and past 50 the oldest goes
  const tokens = await Promise.all(Array.from({ length: 4 }, async () => { s.sql("INSERT INTO kv (key, value) SELECT 'pair:' || hex(randomblob(4)), '1'"); return (await post('pair')).code; })); assert.equal(new Set(tokens).size, 4);
  const [a, b] = await Promise.all([get('phone'), get('phone')]); assert.equal(a.link, b.link);
  const key = a.link.split('/').at(-1); assert.match(key, /^[0-9a-f]{40}$/);
  assert.match((await s.call('POST', `sms/${key}`, {}, anon)).j.title, /connected/);
  const opened = await s.call('GET', `sms/${key}`, undefined, anon); assert.equal(opened.status, 405); assert.match(opened.j.message, /link works[^]*set Method to POST/);   // a shortcut made by hand, half finished
  for (const [m, p] of [['GET', `sms/${key.slice(0, -1)}`], ['POST', `sms/${key}/x`], ['POST', `sms/${key}x`], ['GET', `summary/${key}`], ['POST', `sms/${'0'.repeat(40)}`], ['POST', 'sms']]) assert.equal((await s.call(m, p, m === 'POST' ? {} : undefined, anon)).status, 401, `${m} ${p}`);
  assert.equal((await s.call('GET', 'summary', undefined, { token: key })).status, 401);
  assert.notEqual((await post('phone')).link, a.link); assert.match((await s.call('POST', `sms/${key}`, {}, anon)).j.title, /no longer works/);
});

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148', CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
/** Requests as a browser sends them, with its name. */
const browser = (s: Awaited<ReturnType<typeof startServer>>, agent: string, token = '') => async (method: string, path: string, body?: unknown) => {
  const r = await s.fetch(new Request(`http://millim.test/api/${path}`, { method, headers: { 'user-agent': agent, ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  return { status: r.status, j: await r.json() as any };
};

test('signed-in devices: who they are and when they were used, and signing out only one of them', async () => {
  const { s } = await start({ password: PASSWORD }), signIn = async (agent: string) => (await browser(s, agent)('POST', 'setup', { password: PASSWORD })).j.token as string;
  const phone = await signIn(IPHONE); setClock(`${TODAY}T10:20:00Z`); const laptop = await signIn(CHROME), at = browser(s, CHROME, laptop), on = browser(s, IPHONE, phone);
  const list = async () => (await at('GET', 'devices')).j, writes = () => s.sql("SELECT value FROM kv WHERE key = 'auth'")[0].value;
  const first = await list(); assert.deepEqual(first.devices.map((d: any) => [d.name, d.here, d.at, d.seen]), [['Chrome on Linux', true, `${TODAY}T13:20`, `${TODAY}T13:20`], ['iPhone', undefined, `${TODAY}T13:00`, `${TODAY}T13:00`]]);
  const text = JSON.stringify(first); assert.ok(!text.includes(phone) && !/[0-9a-f]{13}/.test(text), 'neither a token nor its hash is sent');
  // "last used" moves at most once an hour, and a shortcut or widget with the same token doesn't rename its phone
  const before = writes(); setClock(`${TODAY}T10:40:00Z`); await on('GET', 'config'); assert.equal(writes(), before);
  setClock(`${TODAY}T11:30:00Z`); await Promise.all([1, 2, 3].map(() => browser(s, 'Scriptable/1.7 CFNetwork/3826 Darwin/24.0', phone)('GET', 'summary')));
  assert.deepEqual((await list()).devices.map((d: any) => [d.name, d.seen]), [['Chrome on Linux', `${TODAY}T14:30`], ['iPhone', `${TODAY}T14:30`]]);
  // a device from before this version has no name yet: it gets one the next time it's used
  s.sql("UPDATE kv SET value = json_remove(value, '$.tokens[0].name', '$.tokens[0].seen') WHERE key = 'auth'"); assert.equal((await list()).devices[1].name, undefined);
  await on('GET', 'config'); assert.equal((await list()).devices[1].name, 'iPhone');
  // signing one out, while others sign in and are used
  const money = s.sql("SELECT value FROM kv WHERE key = 'count:all'")[0]?.value, id = (await list()).devices[1].id, { code } = (await on('POST', 'pair', {})).j;
  const [out, tablet] = await Promise.all([at('DELETE', `devices?id=${id}`), signIn(IPHONE), at('GET', 'config')]); assert.equal(out.status, 200);
  for (const [m, p] of [['GET', 'summary'], ['GET', 'devices'], ['POST', 'sms'], ['POST', 'pair'], ['POST', 'devices/own'], ['POST', 'devices/lost'], ['DELETE', 'devices?id=me']]) assert.equal((await on(m, p, m === 'POST' ? {} : undefined)).status, 401, `${m} ${p}`);
  assert.equal((await browser(s, IPHONE)('POST', 'setup', { code })).status, 403, 'a QR code it made is no way back in');
  assert.equal((await browser(s, IPHONE, tablet)('GET', 'config')).status, 200); assert.equal((await list()).devices.length, 2);
  assert.equal((await at('DELETE', `devices?id=${id}`)).status, 200); assert.equal((await at('DELETE', 'devices')).status, 400); assert.equal((await list()).devices.length, 2);
  assert.equal(s.sql("SELECT value FROM kv WHERE key = 'count:all'")[0]?.value, money, 'nothing about the money moved');
  // signing out yourself: the code you made for your next device still works
  const next = (await at('POST', 'pair', {})).j.code; assert.equal((await at('DELETE', 'devices?id=me')).status, 200); assert.equal((await at('GET', 'config')).status, 401);
  assert.equal((await browser(s, IPHONE)('POST', 'setup', { code: next })).status, 200);
});

test('a lost phone: everything on it stops, whatever it was signed in with, and only the device that asks stays', async () => {
  const { s, get } = await start(), anon = { token: '' }, text = debit('40.00', 'TEST CAFE', '960.00'), link = (await get('phone')).link.split('/api/')[1];
  const shared = browser(s, CHROME, s.token); assert.equal((await get('devices')).shared.here, true);
  for (const [m, p] of [['DELETE', 'devices?id=shared'], ['POST', 'devices/lost']]) { const r = await shared(m, p, m === 'POST' ? {} : undefined); assert.equal(r.status, 409); assert.match(r.j.error, /Reload Millim/); }
  // the app takes a token of its own, once; the shared one goes on for the shortcut and the widget
  const laptop = (await shared('POST', 'devices/own', {})).j.token, at = browser(s, CHROME, laptop); assert.match(laptop, /^[0-9a-f]{64}$/); assert.deepEqual((await at('POST', 'devices/own', {})).j, {});
  const phone = (await browser(s, IPHONE, s.token)('POST', 'devices/own', {})).j.token, { code } = (await at('POST', 'pair', {})).j;
  const was = (await at('GET', 'devices')).j; assert.deepEqual([was.devices.map((d: any) => d.name), was.shared], [['Chrome on Linux', 'iPhone'], { seen: `${TODAY}T13:00` }]);
  assert.deepEqual((await s.call('GET', 'setup', undefined, anon)).j, { password: false, token: true });
  const fresh = (await at('POST', 'devices/own', { fresh: true })).j.token; assert.notEqual(fresh, laptop);   // a widget may have been given the laptop's
  assert.equal((await browser(s, CHROME, fresh)('POST', 'devices/lost', {})).status, 200);
  for (const t of [s.token, phone, laptop]) { assert.equal((await s.call('GET', 'summary', undefined, { token: t })).status, 401); const r = await s.call('POST', 'sms', { text }, { token: t }); assert.equal(r.status, 401); assert.match(r.j.message, /wasn't saved\n.*set the shortcut up again/); }
  assert.match((await s.call('POST', link, { text }, anon)).j.title, /no longer works/); assert.equal((await s.call('POST', 'setup', { code }, anon)).status, 403);
  const mine = browser(s, CHROME, fresh), now = (await mine('GET', 'devices')).j; assert.deepEqual([now.devices.length, now.devices[0].here, now.shared, now.password], [1, true, null, false]);
  assert.equal((await s.call('GET', 'setup', undefined, anon)).j.token, false, 'the sign-in screen doesn\'t ask for a token that no longer works');
  // the new phone: a new link, and it delivers
  const again = (await mine('GET', 'phone')).j.link.split('/api/')[1]; assert.notEqual(again, link); assert.match((await s.call('POST', again, { text }, anon)).j.title, /Spent|40/);
  const next = (await mine('POST', 'pair', {})).j.code; assert.equal((await browser(s, IPHONE)('POST', 'setup', { code: next })).status, 200); assert.equal((await mine('GET', 'devices')).j.devices.length, 2);
  // another device signing in doesn't bring the stopped token back; another value of the secret works
  assert.equal((await s.call('GET', 'summary')).status, 401);
  s.sql("UPDATE kv SET value = json_set(value, '$.shared.stopped', 'the hash of an older one') WHERE key = 'auth'"); assert.equal((await s.call('GET', 'summary')).status, 200); assert.equal((await mine('GET', 'devices')).j.shared.here, undefined);
});

test('the shared token alone can be stopped, and a database that is away signs nobody out', async () => {
  const { s, get } = await start(), mine = (await s.call('POST', 'devices/own', {})).j.token, as = { token: mine };
  assert.equal((await s.call('DELETE', 'devices?id=shared', undefined, as)).status, 200); assert.equal((await s.call('GET', 'config')).status, 401); assert.equal((await s.call('GET', 'config', undefined, as)).status, 200);
  const other = await start(), own = { token: (await other.s.call('POST', 'devices/own', {})).j.token };
  other.s.before = sql => { if (/'auth'|key = \?/.test(sql)) throw new Error('D1_ERROR: Network connection lost.'); };
  for (const [m, p] of [['GET', 'summary'], ['GET', 'devices'], ['DELETE', 'devices?id=me'], ['GET', 'setup']]) assert.equal((await other.s.call(m, p, undefined, own)).status, 503, `${m} ${p}`);
  other.s.before = undefined; assert.equal((await other.s.call('GET', 'config', undefined, own)).status, 200);
  // "last used" can't be written: the answer comes all the same
  setClock(`${TODAY}T14:00:00Z`); other.s.before = sql => { if (/^\s*UPDATE kv SET value = json_set/.test(sql)) throw new Error('D1_ERROR: Network connection lost.'); };
  assert.equal((await other.s.call('GET', 'config', undefined, own)).status, 200);
  void get;
});

test('what a device is called', () => {
  for (const [agent, name] of [[IPHONE, 'iPhone'], [`${IPHONE.replace(' Mobile', ' Version/26.0 Mobile')} Safari/604.1`, 'Safari on iPhone'], [`${IPHONE.replace(' Mobile', ' CriOS/140.0 Mobile')} Safari/604.1`, 'Chrome on iPhone'], [CHROME, 'Chrome on Linux'],
    [CHROME.replace('X11; Linux x86_64', 'Windows NT 10.0; Win64; x64') + ' Edg/140.0', 'Edge on Windows'], [CHROME.replace('X11; Linux x86_64', 'Linux; Android 15; K'), 'Chrome on Android'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 'Firefox on Linux'], ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15', 'Safari on Mac'],
    ['Scriptable/1.7 CFNetwork/3826.600 Darwin/24.6.0', undefined], ['node', undefined], ['', undefined]] as const) assert.equal(deviceName(agent), name);
});

test('fifty devices at most: the oldest is signed out', async () => {
  const { s } = await start({ password: PASSWORD }), first = (await s.call('POST', 'setup', { password: PASSWORD }, { token: '' })).j.token;
  const more = await Promise.all(Array.from({ length: 50 }, () => s.call('POST', 'setup', { password: PASSWORD }, { token: '' }).then(r => r.j.token)));
  const inside = more.filter(Boolean); assert.ok(inside.length >= 4);
  for (let i = inside.length; i < 50; i++) { setClock(new Date(Date.parse(`${TODAY}T11:00:00Z`) + i * 16 * 60_000).toISOString()); inside.push((await s.call('POST', 'setup', { password: PASSWORD }, { token: '' })).j.token); }
  assert.equal(s.sql("SELECT json_array_length(value, '$.tokens') AS n FROM kv WHERE key = 'auth'")[0].n, 50);
  assert.equal((await s.call('GET', 'config', undefined, { token: first })).status, 401); assert.equal((await s.call('GET', 'config', undefined, { token: inside.at(-1) })).status, 200);
});

test('updating: only with a deploy hook, which is never shown again', async () => {
  const hook = `https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/${'a'.repeat(36)}`, asked: string[] = []; let status = 200;
  const { s, get, post } = await start({ net: (async (u: string) => { asked.push(String(u)); return new Response('{"success":true}', { status }); }) as typeof fetch });
  assert.equal((await s.call('POST', 'update', '')).status, 400); assert.equal((await s.call('POST', 'update', { hook: 'https://elsewhere.test/deploy_hooks/x' })).status, 400); assert.equal(asked.length, 0);
  const { DEPLOY_HOOK } = await import('../src/version.ts'); if (!DEPLOY_HOOK.test(hook)) return assert.fail('the made-up hook must look like a real one');
  await post('update', { hook }); await post('update'); assert.deepEqual(asked, [hook, hook]);
  assert.deepEqual(await get('update'), { ready: true }); for (const p of ['copy/rows?part=kv', 'settings', 'config']) assert.ok(!JSON.stringify(await get(p)).includes('deploy_hooks'), p);
  status = 404; assert.equal((await s.call('POST', 'update', {})).j.ready, false); assert.deepEqual(await get('update'), { ready: false });
});

// ---------- closing months ----------

const txn = (date: string, amount: number, merchant: string, balance: number): DebitTxn => ({ date, amount, balance, description: `POS PURCHASE ${merchant}`, kind: 'purchase' as DebitTxn['kind'], merchant });
/** What the browser does with a statement (web/src/statementFiles.tsx): `lines` a month's transactions. */
async function plan(get: (p: string) => Promise<any>, debitMonths: Record<string, DebitTxn[]>) {
  const { sms, rules, anchors, policy, statements } = await get('close/inputs'), stored = Object.fromEntries(Object.entries(statements).map(([k, v]) => [k.split(':')[2], v])) as Record<string, DebitTxn[]>;
  const r = freeze({ sms, statements: { debit: { ...stored, ...debitMonths }, credit: {} }, rules, anchors, policy: policy ?? undefined }), frozenChunks: string[] = [];
  for (let i = 0; i < r.frozen.length || !i; i += 250) frozenChunks.push(JSON.stringify(r.frozen.slice(i, i + 250)));
  return { frozenChunks, consumed: r.consumed, state: r.state, stats: r.stats, statements: Object.fromEntries(Object.entries(debitMonths).map(([m, l]) => [`stmt:debit:${m}`, JSON.stringify(l)])) };
}
const JUNE = [txn('2026-06-03', -100, 'TEST SHOP CAIRO', 1100), txn('2026-06-20', -50, 'TEST CAFE CAIRO', 1050)];

test('closing a month: its lines replace its messages, and a late message about it counts once', async () => {
  const { s, get, post, sms } = await start({ cards: false }); await post('config', { accounts: [{ id: 'current', numbers: ['1111'] }] });
  await sms(debit('50.00', 'TEST CAFE', '1050.00', { day: '2026-06-20' }), '2026-06-20T08:30:00');
  assert.equal((await post('close/commit', await plan(get, { '2026-06': JUNE }))).frozen, 2);
  const june = async () => (await get('history')).months.find((m: { month: string }) => m.month === '2026-06').spent;
  assert.equal(await june(), 150); assert.equal((await get('summary')).typical, 150);
  const r = await sms(debit('100.00', 'TEST SHOP', '1100.00', { day: '2026-06-03' })); assert.equal(r.title, 'Already in your history'); assert.equal(await june(), 150);
  // one the statement doesn't have isn't counted, and says so
  const no = await sms(debit('70.00', 'TEST SHOP', '1000.00', { day: '2026-06-04' })); assert.equal(no.title, 'Message saved, not counted'); assert.equal(await june(), 150);
  // a fix in the closed month moves the usual month; one in this month doesn't touch it
  await post('review', { date: '2026-06-03', amount: 100, oneOff: true }); assert.equal((await get('summary')).typical, 50);
  await screens(s);
});

test('a late message about a closed payment that was grouped as money moved is still recognised', async () => {
  const { s, get, post, sms } = await start({ cards: false }); await post('config', { accounts: [{ id: 'current', numbers: ['1111'] }] });
  await post('groups', { name: 'Kept', spending: false, entries: [{ date: '2026-06-03', amount: 100 }] }); await post('close/commit', await plan(get, { '2026-06': JUNE }));
  assert.equal((await get('entries?month=2026-06')).entries.find((e: { amount: number }) => e.amount === 100).type, 'transfer');
  assert.equal((await sms(debit('100.00', 'TEST SHOP', '1100.00', { day: '2026-06-03' }))).title, 'Already in your history');
  await screens(s);
});

// ---------- what you hold, and the payments that bought it ----------

test('a payment that bought something you hold stops being spending, only when you say so, and can be let go of', async () => {
  const { s, get, post, sms } = await start();
  await sms(debit('300.00', 'TEST JEWELLER', '1000.00')); await sms(debit('40.00', 'TEST CAFE', '960.00', { time: '08:45' })); await sms(sentOut('500.00', '09:10'));
  const ring = { kind: 'other', name: 'Ring', price: 320, paid: 300 }, at = `${TODAY}T08:30`, spent = async () => (await get('summary')).spent, held = async () => (await get('summary')).investments.positions;
  const before = await get('entries'), full = await spent();
  const plain = (await post('holdings', ring)).id; assert.equal(await spent(), full); assert.ok(!('payments' in (await held())[0])); assert.deepEqual((await get('groups')).groups, []);   // nobody has to
  await s.call('DELETE', `holdings?id=${plain}`);

  const id = (await post('holdings', { ...ring, payments: [{ date: at, amount: 300 }] })).id;
  assert.equal(await spent(), full - 300); assert.deepEqual((await held())[0].payments, [{ date: at, amount: 300 }]);
  assert.deepEqual((await get('summary')).groups.map((g: { id: string; name: string; amount: number; spending: boolean }) => [g.id, g.name, g.amount, g.spending]), [[`bought:${id}`, 'Ring', 300, false]]);
  assert.equal((await get('entries')).entries.find((e: { amount: number }) => e.amount === 300).type, 'transfer');
  const list = (await get('holdings/payments')).payments; assert.deepEqual(list.map((x: { amount: number; holding?: string }) => [x.amount, x.holding]), [[500, undefined], [40, undefined], [300, id]]);

  // changed without a word about payments: they stay, under its new name
  await post('holdings', { ...ring, id, name: 'Wedding ring' }); assert.equal((await get('groups')).groups[0].name, 'Wedding ring'); assert.equal(await spent(), full - 300);
  // a transfer that was asked about is answered by this; what one thing takes, another lets go of
  assert.equal((await get('summary')).review, 2); await post('holdings', { ...ring, id, payments: [{ date: at, amount: 300 }, { date: `${TODAY}T09:10`, amount: 500 }] });
  assert.equal((await get('summary')).review, 1); assert.equal(await spent(), full - 800);
  const other = (await post('holdings', { kind: 'cash', symbol: 'EGP', shares: 500, payments: [{ date: `${TODAY}T09:10`, amount: 500 }] })).id;
  assert.deepEqual((await held()).map((p: { payments: { amount: number }[] }) => p.payments.map(x => x.amount)), [[300], [500]]); assert.equal(await spent(), full - 800);

  // a mistake changes nothing at all
  for (const payments of [[{ date: 'x', amount: 1 }], [{ date: at }], [null], Array.from({ length: 51 }, () => ({ date: at, amount: 1 }))]) { const r = await s.call('POST', 'holdings', { ...ring, name: 'Lost', payments }); assert.equal(r.status, 400); assert.match(r.j.error, /payment/); }
  assert.equal((await held()).length, 2);

  // removed: its money still wasn't spent, and it's a group like any other, to undo in Activity
  await s.call('DELETE', `holdings?id=${other}`); assert.equal(await spent(), full - 800);
  const left = (await get('groups')).groups.find((g: { name: string }) => g.name === 'Cash'); assert.ok(left && !left.id.startsWith('bought:')); await s.call('DELETE', `groups?id=${left.id}`);
  await post('holdings', { ...ring, id, payments: [] }); assert.equal(await spent(), full); assert.deepEqual(await get('entries'), before); assert.ok(!('payments' in (await held())[0]));
  await screens(s);
});

test('what may have bought something: money that went out, also when you called it a transfer yourself', async () => {
  const { get, post, sms } = await start(); await post('people', { label: 'Sister', as: 'own', match: ['SISTER TEST'] });
  await sms(debit('300.00', 'TEST JEWELLER', '1000.00')); await sms(debit('40.00', 'TEST CAFE', '960.00', { time: '08:45' })); await sms(paidIn('70.00', 'SOMEONE TEST')); await sms(paidIn('80.00', 'SISTER TEST', TODAY, '09:05')); await sms(sentOut('500.00', '09:10'));
  await post('review', { date: `${TODAY}T08:30`, amount: 300, category: 'Transfer', type: 'transfer' }); await post('groups', { name: 'Trip', spending: true, entries: [{ date: `${TODAY}T08:45`, amount: 40 }] });
  const list = (await get('holdings/payments')).payments; assert.deepEqual(list.map((x: { amount: number; group?: string }) => [x.amount, x.group]), [[500, undefined], [40, 'Trip'], [300, undefined]]);   // not the fee of 0.50, nor what came in
});

test('a payment of a closed month that bought something: the month and the usual month follow, before and after closing', async () => {
  const june = async (get: (p: string) => Promise<any>) => [(await get('history')).months.find((m: { month: string }) => m.month === '2026-06').spent, (await get('summary')).typical];
  for (const first of [true, false]) {
    const { s, get, post } = await start({ cards: false }); await post('config', { accounts: [{ id: 'current', numbers: ['1111'] }] });
    const buy = () => post('holdings', { kind: 'other', name: 'Ring', price: 100, payments: [{ date: '2026-06-03', amount: 100 }] }), close = async () => post('close/commit', await plan(get, { '2026-06': JUNE }));
    if (first) { await buy(); await close(); } else { await close(); assert.deepEqual(await june(get), [150, 150]); await buy(); }
    assert.deepEqual(await june(get), [50, 50]);
    const [p] = (await get('summary')).investments.positions; assert.equal((await get('holdings/payments')).payments.find((x: { amount: number }) => x.amount === 100).holding, p.id);
    await post('holdings', { id: p.id, kind: 'other', name: 'Ring', payments: [] }); assert.deepEqual(await june(get), [150, 150]);
    await screens(s);
  }
});

test('closing: only from the latest months, all of it or nothing, and writing only what changed', async () => {
  const { s, get, post } = await start({ cards: false }); await post('config', { accounts: [{ id: 'current', numbers: ['1111'] }] });
  await post('people', { label: 'Amal', as: 'friend', match: ['AMAL'] });
  const may = await plan(get, { '2026-05': [txn('2026-05-03', -30, 'TEST SHOP CAIRO', 1200)] }), june = await plan(get, { '2026-05': [txn('2026-05-03', -30, 'TEST SHOP CAIRO', 1200)], '2026-06': JUNE });
  await post('settings', { salary: 7000 });   // saved while the browser was working
  await post('close/commit', june);
  const late = await s.call('POST', 'close/commit', may); assert.equal(late.status, 409); assert.match(late.j.error, /More months were closed/);   // a page left open on another device
  const now = JSON.parse(s.sql("SELECT value FROM kv WHERE key = 'state'")[0].value); assert.equal(now.policy.salary, 7000); assert.equal(now.rules.people.length, 1);
  const rows = () => JSON.stringify(s.sql('SELECT * FROM frozen_entries ORDER BY rowid')), before = rows(), writes = () => Number(s.sql('SELECT total_changes() AS n')[0].n);
  for (const change of [(c: any) => { c.frozenChunks[0] = c.frozenChunks[0].replace('"f1"', '"f0"'); }, (c: any) => { c.frozenChunks[0] = c.frozenChunks[0].replace('"date":"2026-06-03"', '"date":"2026-06-33"'); }, (c: any) => { c.frozenChunks[0] = c.frozenChunks[0].replace(/"merchant":"[^"]*"/, '"merchant":5'); },
    (c: any) => { c.frozenChunks[0] = c.frozenChunks[0].slice(0, -9); }, (c: any) => { c.statements['stmt:debit:2026-06'] = '{'; }, (c: any) => { c.state.carry = null; }]) {
    const c = structuredClone(june); change(c); const r = await s.call('POST', 'close/commit', c); assert.equal(r.status, 400, change.toString()); assert.equal(rows(), before); }
  const n = writes(); await post('close/commit', june); assert.ok(writes() - n < 15, `${writes() - n} rows written`); assert.equal(rows(), before);
  await screens(s);
});

test('a long history can be closed: 12,000 entries', async () => {
  const { s, get, post } = await start({ cards: false }); await post('config', { accounts: [{ id: 'current', numbers: ['1111'] }] });
  const p = await plan(get, { '2026-06': JUNE }), [e] = JSON.parse(p.frozenChunks[0]);
  const frozenChunks = Array.from({ length: 48 }, (_, i) => JSON.stringify(Array.from({ length: 250 }, (_, k) => ({ ...e, id: `f${i * 250 + k}` }))));
  const queries: string[] = []; s.before = sql => { queries.push(...sql.split(';\n')); };
  assert.equal((await post('close/commit', { ...p, frozenChunks })).frozen, 12_000); s.before = undefined;
  assert.ok(queries.length <= 50, `${queries.length} queries: a free Worker has 50 for a request`);
});

// ---------- a copy of the data ----------

const copyOf = async (get: (p: string) => Promise<any>): Promise<Copy> => {
  const got: Record<string, unknown[]> = { sms: [], entries: [], kv: [] };
  for (const part of PARTS) for (let after: string | null = ''; after !== null;) { const page: { rows: unknown[]; next: string | null } = await get(`copy/rows?part=${part}&after=${encodeURIComponent(after)}`); got[part].push(...page.rows); after = page.next; }
  return readCopy(writeCopy({ made: `${TODAY}T10:00`, ...(got as Pick<Copy, 'sms' | 'entries' | 'kv'>) })).copy;
};
const send = async (s: Server, c: Pick<Copy, 'sms' | 'entries' | 'kv'>, id = 'ab'.repeat(8)) => { for (const part of PARTS) for (const [n, rows] of pieces(c[part], 2000).entries()) await s.call('POST', 'restore', { id, part, n, rows }); };
const commit = (s: Server, c: Pick<Copy, 'sms' | 'entries' | 'kv'>, id = 'ab'.repeat(8)) => s.call('POST', 'restore/commit', { id, counts: { sms: c.sms.length, entries: c.entries.length, kv: c.kv.length }, lastMessage: c.sms.map(r => r[1]).sort().at(-1) ?? '' });
const stored = (s: Server) => JSON.stringify([s.sql('SELECT * FROM sms ORDER BY rowid'), s.sql('SELECT * FROM frozen_entries ORDER BY rowid'), s.sql('SELECT key, value FROM kv ORDER BY key').filter(r => !isPrivateKey(r.key))]);
/** An install with a closed month, people, places with strange names, and messages. */
async function lived() {
  const x = await start({ cards: false }); await x.post('config', { accounts: [{ id: 'current', numbers: ['1111'] }] });
  await x.post('close/commit', await plan(x.get, { '2026-06': JUNE }));
  await x.post('places', { label: 'Café "الأصلي" \\ 🍵 \ud800 <b>', names: ['Test Cafe'] }); await x.post('people', { label: "O'Neil; DROP TABLE sms", as: 'friend', match: ['AMAL TEST'] });
  await x.sms(debit('40.00', 'TEST CAFE', '910.00')); await x.sms(`${debit('10.00', 'TEST "Q" \\ KIOSK 🍵', '900.00', { time: '09:00' })} \u2028 \u0007 \u0000 end`);
  return x;
}

test('a copy put into an empty Millim is the same to the letter, and into its own changes only what differs', async () => {
  const a = await lived(), copy = await copyOf(a.get), b = await start({ cards: false });
  await b.post('phone'); const link = (await b.get('phone')).link;
  await send(b.s, copy); assert.equal((await commit(b.s, copy)).status, 200);
  assert.equal(stored(b.s), stored(a.s)); await screens(b.s); assert.equal((await b.get('phone')).link, link);
  for (const p of ['history', 'places', 'people', 'entries']) assert.deepEqual({ ...await b.get(p), updatedAt: 0 }, { ...await a.get(p), updatedAt: 0 }, p);
  await a.post('people', { label: 'Someone', as: 'other', match: ['SOMEONE'] });
  // two that come after the copy was made: one from now, one the phone sends late
  a.s.sql("UPDATE sms SET created_at = '2026-07-05 09:00:00'"); copy.sms.forEach(r => { r[5] = '2026-07-05 09:00:00'; }); await a.sms(debit('5.00', 'TEST LATER', '895.00', { time: '12:59' })); await a.sms(debit('100.00', 'TEST LATE', '950.00', { time: '10:00', day: '2026-07-01' }));
  await send(a.s, copy); const n = a.s.sql('SELECT total_changes() AS n')[0].n; assert.equal((await commit(a.s, copy)).status, 200);
  assert.ok(a.s.sql('SELECT total_changes() AS n')[0].n - n < 40);   // a free account has a limit of rows a day
  assert.deepEqual((await a.get('people')).people.map((p: { label: string }) => p.label), ["O'Neil; DROP TABLE sms"]); assert.equal((await a.get('summary')).spent, 155);
});

test('a restore that stops half-way, or two at once, changes nothing', async () => {
  const a = await lived(), copy = await copyOf(a.get), b = await start({ cards: false }), before = stored(b.s);
  await b.s.call('POST', 'restore', { id: 'ab'.repeat(8), part: 'kv', n: 0, rows: pieces(copy.kv)[0] });
  assert.equal((await commit(b.s, copy)).status, 409); assert.equal(stored(b.s), before);
  await send(b.s, copy, 'cd'.repeat(8)); assert.equal((await commit(b.s, copy)).status, 409); assert.equal((await commit(b.s, copy, 'cd'.repeat(8))).status, 200);   // the second one took over
  assert.equal(stored(b.s), stored(a.s)); assert.equal((await commit(b.s, copy, 'cd'.repeat(8))).status, 409);
  // pieces of one that never finished go after a day
  await send(b.s, copy); b.s.sql("UPDATE kv SET updated_at = datetime('now', '-2 days') WHERE key LIKE 'restore:%'"); setClock(`${TODAY}T03:00:00Z`); await b.s.cron(); assert.equal(b.s.sql("SELECT COUNT(*) AS n FROM kv WHERE key LIKE 'restore:%'")[0].n, 0);
});

test('a copy from anywhere adds no way in, and a damaged one is refused whole', async () => {
  const a = await lived(), copy = await copyOf(a.get), b = await start({ cards: false }), before = stored(b.s);
  const evil = { ...copy, kv: [...copy.kv, ['auth', '{"tokens":[{"hash":"x"}]}'], ['phone', '{"key":"x"}'], ['deployHook', '"x"'], ['pair:x', '99999999999999'], ['count:all', '-5'], ['cache:summary', '{}']] as Copy['kv'] };
  await send(b.s, evil); assert.equal((await commit(b.s, evil)).status, 200); assert.equal(stored(b.s), stored(a.s));
  assert.ok(!b.s.sql('SELECT key, value FROM kv').some(r => ['phone', 'deployHook', 'pair:x'].includes(r.key) || r.value === '-5' || (r.key === 'auth' && JSON.parse(r.value).tokens.length)));
  // values of the right kind that would stop every screen: an id that isn't a name, a plan of a billion months
  for (const change of [(v: any) => { v.config.accounts[0].id = '__proto__'; }, (v: any) => { v.state.creditPlans = [{ merchant: 'Sofa', total: 100, monthly: 1, months: 1e9, billed: 0, remaining: 100, first: '2026-07' }]; }, (v: any) => { v.state.policy = { salary: 9000, salaryDays: [99] }; }]) {
    const v = Object.fromEntries(copy.kv.map(([k, x]) => [k, JSON.parse(x)])); change(v); const k = { ...copy, kv: Object.entries(v).map(([n, x]) => [n, JSON.stringify(x)]) as Copy['kv'] };
    await send(b.s, k); assert.equal((await commit(b.s, k)).status, 400); assert.equal(stored(b.s), stored(a.s));
  }
  // every field of the settings, one message and one entry, each of the wrong kind in turn: refused, or every screen still opens
  const c = await start({ cards: false }); let refused = 0, taken = 0;
  const holes = (x: any, path: (string | number)[] = []): (string | number)[][] => (x && typeof x === 'object' ? Object.keys(x).flatMap(k => [[...path, k], ...holes(x[k], [...path, k])]) : []);
  const tries: [string, (c: Copy) => void][] = [];
  const damage = (name: string, get: (c: Copy) => string, set: (c: Copy, v: string) => void) => { for (const [i, path] of holes(JSON.parse(get(copy))).entries()) for (const wrong of i % 2 ? [undefined, {}] : [5, 'x']) tries.push([`${name} ${path.join('.')} = ${JSON.stringify(wrong)}`, k => { const v = JSON.parse(get(k)); let at = v; for (const p of path.slice(0, -1)) at = at[p]; at[path.at(-1)!] = wrong; set(k, JSON.stringify(v)); }]); };
  for (const key of ['state', 'config']) { const i = copy.kv.findIndex(r => r[0] === key); damage(key, k => k.kv[i][1], (k, v) => { k.kv[i][1] = v; }); }
  damage('entry', k => k.entries[0], (k, v) => { k.entries[0] = v; }); damage('message', k => k.sms[0][3], (k, v) => { k.sms[0][3] = v; });
  for (const i of [0, 1, 2, 3]) for (const wrong of [null, 5, 'x', '', '[]', '{']) tries.push([`message column ${i} = ${wrong}`, k => { (k.sms[0] as unknown[])[i] = wrong; }]);
  await quiet(async () => { for (const [what, change] of tries) {
    const k = structuredClone(copy); change(k); await send(c.s, k); const r = await commit(c.s, k); assert.ok([200, 400].includes(r.status), `${what}: ${r.status} ${JSON.stringify(r.j)}`);
    if (r.status === 400) refused++; else { taken++; for (const p of ['summary', 'places', 'people', 'card', 'settings']) { const x = await c.s.call('GET', p); assert.equal(x.status, 200, `${p} after ${what}: ${JSON.stringify(x.j)}`); } }
  } });
  assert.ok(refused > 50 && taken > 10, `${refused} refused, ${taken} taken`); assert.notEqual(before, '');
});

test('every key the Worker saves is either in a copy or known to be private', () => {
  const code = readFileSync(join(import.meta.dirname, '../worker/index.ts'), 'utf8');
  const keys = new Set([...code.matchAll(/(?:put|getKv)(?:<[^>]*(?:<[^>]*>)?[^>]*>)?\(env, ['`]([\w:-]+)/g), ...code.matchAll(/VALUES \('([\w:]+)'/g), ...code.matchAll(/SELECT '([\w:]+)'/g)].map(m => m[1]));
  const inCopy = ['state', 'config', 'holdings', 'budgets', 'subscriptions', 'planned'], neverSaved = ['outdated', 'damaged'];
  assert.ok(keys.size >= 8, [...keys].join()); for (const k of keys) assert.ok(inCopy.includes(k) || neverSaved.includes(k) || isPrivateKey(k), `"${k}": put it in PRIVATE_KEYS or PRIVATE_PREFIXES (src/backup.ts) if it signs something in, or in this list`);
});

test('the app\'s files: only its own scripts may run, and no other page can hold it in a frame', async () => {
  const { s } = await start(), r = await s.fetch(new Request('http://millim.test/')), csp = r.headers.get('content-security-policy') ?? '';
  assert.match(csp, /frame-ancestors 'none'/); assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  const inline = [...(await r.text()).matchAll(/<script>([^]*?)<\/script>/g)].map(m => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
  assert.deepEqual(csp.match(/'sha256-[^']+'/g), inline, 'a script in public/index.html changed: put these in public/_headers');
  assert.equal((await s.call('GET', 'summary')).status, 200); assert.equal((await s.fetch(new Request('http://millim.test/_headers'))).status, 404);
});

// ---------- prices ----------

test('the hourly job fetches prices at the market\'s hour on its days', async () => {
  let asked = 0; const { s, post, get } = await start({ net: (async () => { asked++; return Response.json({ data: [{ s: 'EGX:TESTX', d: [20, 'EGP'] }] }); }) as typeof fetch });
  await post('holdings', { symbol: 'TESTX', shares: 5, avgCost: 10 }); assert.equal(asked, 1);     // priced as it's added
  for (const at of ['2026-07-05T10:30:00Z', '2026-07-03T12:30:00Z']) { setClock(at); await s.cron(); } assert.equal(asked, 1);   // 13:30, and a Friday
  setClock('2026-07-05T12:30:00Z'); await s.cron(); assert.equal(asked, 2); assert.equal((await get('summary')).investments.value, 100);
});

test('prices: a name without an answer does not hold up the others, and shares edited meanwhile stay', async () => {
  let during: () => Promise<unknown> = async () => {}, up = false;
  const { s, get, post } = await start({ net: (async () => { await during(); return up ? Response.json({ data: [{ s: 'NASDAQ:TESTY', d: [12.5, 'USD'] }, { s: 'FX_IDC:USDEGP', d: [50, 'EGP'] }] }) : new Response('no', { status: 500 }); }) as typeof fetch });
  await post('holdings', { symbol: 'testx', shares: 5, avgCost: 10.12345 }); await post('holdings', { symbol: 'TESTY', market: 'NASDAQ', shares: 2, avgCost: 10 });
  up = true; during = async () => { during = async () => { up = false; }; await post('holdings', { symbol: 'TESTX', shares: 9, avgCost: 10.12345 }); up = true; };
  assert.deepEqual((await post('prices/refresh')).updated, ['NASDAQ:TESTY 12.5', 'FX:USD 50']);
  const { positions } = (await get('summary')).investments; assert.deepEqual(positions.map((p: { symbol: string; shares: number; value?: number }) => [p.symbol, p.shares, p.value]).sort(), [['TESTX', 9, undefined], ['TESTY', 2, 1250]]);
  await s.call('DELETE', 'holdings?symbol=TESTY'); up = false; const r = await s.call('POST', 'prices/refresh', {}); assert.equal(r.status, 502); assert.match(r.j.error, /isn't answering/);
});

test('several bank messages in one text are each saved, once', async () => {
  const { s, sms, get } = await start(), one = debit('40.00', 'TEST CAFE', '960.00', { time: '09:00' }), two = debit('10.00', 'TEST KIOSK', '950.00', { time: '09:05' });
  const r = await sms(`${one}\n${two}`);
  assert.equal(s.sql('SELECT COUNT(*) AS n FROM sms')[0].n, 2); assert.equal(r.entries.length, 2);
  assert.match(r.title, /10\.00/); assert.match(r.body, /Also: −40\.00/);
  assert.equal((await get('summary')).spent, 50);
  assert.equal((await sms(one)).duplicate, true); assert.equal((await sms(`${two}\n${one}`)).duplicate, true);
  const three = debit('5.00', 'TEST KIOSK', '945.00', { time: '09:10' });
  const mixed = await sms(`${two}\n${three}`); assert.equal(mixed.duplicate, false); assert.match(mixed.title, /5\.00/);   // one of them is new
  assert.equal(s.sql('SELECT COUNT(*) AS n FROM sms')[0].n, 3); assert.equal((await get('summary')).spent, 55);
});
