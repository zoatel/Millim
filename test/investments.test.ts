// What you hold: shares, gold, silver, cash, coins, funds, certificates and the rest. The prices, and everything held, are made up.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import './setup.ts';
import { gramPrice, keysOf, SHOPS, usedPrices, valuePositions, type Holding, type Prices } from '../src/assets/holdings.ts';
import { findQuestions, isKey, longestWord, priceQuestion, readFound, readPrices, SHOP_PRICES, shopRatio, type Row } from '../src/assets/quotes.ts';
import { readCopy, writeCopy } from '../src/backup.ts';
import { setClock, startServer } from './server.ts';

after(() => setClock());
const AT = '2026-07-05 15:00';
// a dollar is 50 pounds, a gram of pure gold 100 dollars, a gram of silver 1 dollar
const WORLD: Record<string, [number, string]> = {
  'TVC:GOLD': [3110.34768, 'USD'], 'TVC:SILVER': [31.1034768, 'USD'], 'FX_IDC:USDEGP': [50, 'EGP'], 'FX_IDC:USDEUR': [0.8, 'EUR'], 'FX_IDC:USDGBP': [0.5, 'GBP'], 'FX_IDC:USDKWD': [0.25, 'KWD'],
  'CRYPTO:BTCUSD': [60000, 'USD'], 'EGX:AAAA': [20, 'EGP'], 'NASDAQ:BBBB': [200, 'USD'], 'LSE:CCCC': [400, 'GBX'], 'KSE:DDDD': [500, 'KWF'],
};
const answer = (tickers: string[], world = WORLD): Row[] => tickers.filter(t => world[t]).map(s => ({ s, d: world[s] }));
const prices = (keys: string[], world = WORLD) => readPrices(answer(priceQuestion(keys, 'EGP').symbols.tickers, world), keys, 'EGP', AT);
const H = (x: Partial<Holding>): Holding => ({ id: 'h-1', symbol: '', shares: 1, avgCost: 0, ...x });
const one = (x: Partial<Holding>, more: Prices = {}, gaps = {}) => { const h = H(x); return valuePositions([h], { ...prices(keysOf(h)), ...more }, gaps).positions[0]; };

test('prices are read in the currency they come in, with what one of it is in yours', () => {
  assert.deepEqual(prices(['EGX:AAAA', 'NASDAQ:BBBB', 'LSE:CCCC', 'KSE:DDDD', 'XAU', 'FX:EUR']), {
    'EGX:AAAA': { price: 20, at: AT }, 'NASDAQ:BBBB': { price: 200, at: AT, currency: 'USD' }, 'FX:USD': { price: 50, at: AT },
    'LSE:CCCC': { price: 4, at: AT, currency: 'GBP' }, 'FX:GBP': { price: 100, at: AT },            // pence
    'KSE:DDDD': { price: 0.5, at: AT, currency: 'KWD' }, 'FX:KWD': { price: 200, at: AT },          // fils
    XAU: { price: 3110.34768, at: AT, currency: 'USD' }, 'FX:EUR': { price: 62.5, at: AT },
  });
  // nothing is made up for what didn't come, or came as nonsense
  assert.deepEqual(readPrices([{ s: 'EGX:AAAA', d: [0, 'EGP'] }, { s: 'NASDAQ:BBBB', d: ['x'] }, null as unknown as Row, { s: 'TVC:GOLD', d: [1e400] }], ['EGX:AAAA', 'NASDAQ:BBBB', 'XAU', 'FX:USD', 'EGX:GONE'], 'EGP', AT), {});
  // somebody whose own currency is the dollar
  assert.deepEqual(readPrices(answer(['FX_IDC:USDEUR', 'TVC:GOLD']), ['XAU', 'FX:EUR'], 'USD', AT), { XAU: { price: 3110.34768, at: AT }, 'FX:EUR': { price: 1.25, at: AT } });
});

test('only names are asked about, and only names that look like one', () => {
  const q = JSON.stringify(priceQuestion(['XAU', 'EGX:AAAA', 'FX:USD', 'CRYPTO:BTC'], 'EGP'));
  for (const t of ['TVC:GOLD', 'EGX:AAAA', 'CRYPTO:BTCUSD', 'FX_IDC:USDEGP', 'FX_IDC:USDSAR']) assert.ok(q.includes(`"${t}"`), t);
  for (const k of ['XAU', 'XAG', 'FX:USD', 'CRYPTO:BTC', 'EGX:AAAA', 'TADAWUL:2222', 'NYSE:BRK.B']) assert.ok(isKey(k), k);
  for (const k of ['', 'h-1', 'FX:XXX', 'EGX:', 'egx:aaaa', 'EGX:A A', 'EGX:"}', 'toString']) assert.ok(!isKey(k), k);
});

test('gold and silver: grams, how pure, the dollar, and what shops pay', () => {
  const worth = (x: Partial<Holding>, gaps = {}) => { const p = one(x, {}, gaps); return [p.price, p.value, p.currency]; };
  assert.deepEqual(worth({ kind: 'gold', purity: 24, shares: 10 }), [5000, 50000, undefined]);
  assert.deepEqual(worth({ kind: 'gold', purity: 21, shares: 8 }), [4375, 35000, undefined]);        // a gold pound
  assert.deepEqual(worth({ kind: 'gold', purity: 18, shares: 1 }), [3750, 3750, undefined]);
  assert.deepEqual(worth({ kind: 'silver', purity: 925, shares: 100 }), [46.25, 4625, undefined]);
  const gaps = { gold: { ratio: 1.04, at: '2026-07-01' } };
  assert.deepEqual(worth({ kind: 'gold', purity: 21, shares: 8 }, gaps), [4550, 36400, undefined]);
  assert.deepEqual(worth({ kind: 'silver', purity: 999, shares: 100 }, gaps), [49.95, 4995, undefined]);   // gold's has nothing to do with silver
  assert.equal(gramPrice('gold', 24, { XAU: prices(['XAU']).XAU }), undefined);                     // without the dollar there is no price
});

test('each kind: what it is worth, and what was paid', () => {
  const see = (x: Partial<Holding>, more: Prices = {}) => { const p = one(x, more); return [p.value, p.cost, p.pl, p.plPct]; };
  assert.deepEqual(see({ symbol: 'AAAA', market: 'EGX', shares: 10, avgCost: 16 }), [200, 160, 40, 25]);                        // added before there were kinds
  assert.deepEqual(see({ kind: 'share', symbol: 'BBBB', market: 'NASDAQ', currency: 'USD', shares: 2, avgCost: 100 }), [20000, 10000, 10000, 100]);
  assert.deepEqual(see({ kind: 'share', symbol: 'CCCC', market: 'LSE', currency: 'GBP', shares: 10, avgCost: 5 }), [4000, 5000, -1000, -20]);
  assert.deepEqual(see({ kind: 'cash', symbol: 'USD', shares: 100, paid: 4000 }), [5000, 4000, 1000, 25]);
  assert.deepEqual(see({ kind: 'cash', symbol: 'EGP', shares: 700 }), [700, 700, undefined, undefined]);
  assert.deepEqual(see({ kind: 'crypto', symbol: 'BTC', shares: 0.001 }), [3000, undefined, undefined, undefined]);              // a gift: no profit is claimed
  assert.deepEqual(see({ kind: 'fund', name: 'Test fund', shares: 100, paid: 1000 }, { 'h-1': { price: 12.5, at: '2026-07-01' } }), [1250, 1000, 250, 25]);
  assert.deepEqual(see({ kind: 'certificate', name: 'Test', shares: 9000, rate: 16 }), [9000, 9000, undefined, undefined]);
  assert.deepEqual(see({ kind: 'certificate', name: 'Test', currency: 'USD', shares: 100 }), [5000, 5000, undefined, undefined]);
  assert.deepEqual(see({ kind: 'other', name: 'Watch', paid: 300 }, { 'h-1': { price: 400, at: '2026-07-01' } }), [400, 300, 100, 33.33]);
  assert.deepEqual(see({ kind: 'other', name: 'Land', currency: 'EUR' }, { 'h-1': { price: 10, at: '2026-07-01', currency: 'EUR' } }), [625, undefined, undefined, undefined]);
});

test('the total counts everything, and the profit only what you said you paid for', () => {
  const list = [H({ id: 'a', kind: 'gold', purity: 24, shares: 1, paid: 4000 }), H({ id: 'b', kind: 'gold', purity: 24, shares: 1 }), H({ id: 'c', kind: 'cash', symbol: 'EUR', shares: 10, paid: 600 }), H({ id: 'd', kind: 'certificate', shares: 1000 })];
  const all = valuePositions(list, prices(list.flatMap(h => keysOf(h))));
  assert.deepEqual([all.value, all.cost, all.pl], [11625, 5600, 1025]);
  // no prices at all: what was paid stands in, and a gift counts as nothing yet
  const none = valuePositions(list, {}); assert.deepEqual([none.value, none.cost, none.pl], [5600, 5600, 0]);
  assert.ok(none.positions.slice(0, 3).every(p => p.value === undefined && p.pl === undefined));
});

test('prices of what you no longer hold are dropped, and an old share keeps the price it had', () => {
  const old: Holding = { symbol: 'AAAA', market: 'EGX', shares: 1, avgCost: 1 }, was = { AAAA: { price: 9, at: '2026-07-01' } };
  assert.equal(valuePositions([old], was).value, 9);
  assert.deepEqual(usedPrices([old], { ...was, XAU: { price: 1, at: AT } }), was);
  const both = { ...was, ...prices(['EGX:AAAA', 'NASDAQ:BBBB']) }; assert.equal(valuePositions([old], both).value, 20);
  assert.deepEqual(Object.keys(usedPrices([old], both)), ['EGX:AAAA']);
  assert.deepEqual(Object.keys(usedPrices([H({ kind: 'share', symbol: 'BBBB', market: 'NASDAQ' })], both)).sort(), ['FX:USD', 'NASDAQ:BBBB']);   // also with no currency kept
});

test('finding a share: your own market first, then the US, then what is traded most', () => {
  const row = (s: string, name: string, cap: number, d: [number, string] = [10, 'USD']): Row => ({ s, d: [s.split(':')[1], name, ...d, s.split(':')[0], cap] });
  const rows = [row('XETR:TST', 'Test Foods Inc', 9e12, [9, 'EUR']), row('NASDAQ:TSTX', 'Test Foods Inc', 9e12), row('EGX:TFOD', 'Test Foods Egypt', 1e6, [3, 'EGP']), row('NYSE:MNOP', 'The Test Group', 8e12), row('LSE:TEST', 'Something Else', 1, [250, 'GBX']), row('OTC:TEST', 'Test', 1e13), { s: 'EGX:BROKEN', d: [] }];
  assert.deepEqual(readFound(rows, 'Test', 'EGX').map(f => `${f.market}:${f.symbol}`), ['EGX:TFOD', 'LSE:TEST', 'NASDAQ:TSTX', 'XETR:TST', 'NYSE:MNOP']);
  assert.deepEqual(readFound(rows, 'test', 'EGX')[1], { symbol: 'TEST', market: 'LSE', name: 'Something Else', currency: 'GBP', price: 2.5 });
  // words that aren't next to each other in the name, or are only the start of one
  assert.deepEqual(readFound([row('EGX:AAAA', 'Testian Foodi Holding', 5), row('EGX:CCCC', 'Foodi Test', 9), row('EGX:BBBB', 'Testian Holding', 5)], 'test food', 'EGX').map(f => f.symbol), ['CCCC', 'AAAA']);
  assert.equal(readFound([row('NYSE:TSB', 'Something', 9), row('EGX:AAAA', 'Test Bank - Egypt (TSB) S.A.E.', 5)], 'tsb', 'EGX')[0].symbol, 'AAAA');
  assert.deepEqual([longestWord('test  foods'), longestWord('foods')], ['foods', '']);
  const [mine, others] = findQuestions('test', 'EGX'); assert.deepEqual(mine.filter[1].right, ['EGX']); assert.ok(!others.filter[1].right.includes('EGX'));
});

/** What shops pay and ask, as Gramaty says it: 4% more than the world price for 21K. */
const shopSays = (x: object = {}, sell: unknown = 4550, buy: unknown = 4600) => ({ currency: 'EGP', unit: 'gram', checked_at: '2026-07-05T09:59:00Z', prices: { 21: { buy, sell }, 24: { buy: 5257, sell: 5200 } }, ...x });

test('what shops pay: only an answer that is recent, in your currency and near the world price', () => {
  const p = prices(['XAU', 'FX:USD']), at = new Date('2026-07-05T10:00:00Z'), ratio = (a: unknown, home = 'EGP', now = at) => shopRatio(a, p, home, now);
  assert.equal(ratio(shopSays()), 1.04); assert.equal(ratio(shopSays(), 'EGP', new Date('2026-07-07T10:00:00Z')), 1.04);
  const no: unknown[] = [null, 'x', {}, [], shopSays({ currency: 'USD' }), shopSays({ unit: 'ounce' }), shopSays({ checked_at: '' }), shopSays({ prices: null }), shopSays({}, 0), shopSays({}, '4550'), shopSays({}, 45500, 46000), shopSays({}, 1000, 1100), shopSays({}, 4700, 4600), shopSays({}, NaN)];
  for (const a of no) assert.equal(ratio(a), undefined, JSON.stringify(a));
  assert.equal(ratio(shopSays(), 'EGP', new Date('2026-07-09T10:00:00Z')), undefined);              // days old
  assert.equal(ratio(shopSays(), 'USD'), undefined); assert.equal(shopRatio(shopSays(), {}, 'EGP', at), undefined);
  assert.ok(keysOf(H({ kind: 'gold' }), 'EGP').includes(SHOPS)); assert.ok(!keysOf(H({ kind: 'gold' }), 'SAR').includes(SHOPS)); assert.ok(!keysOf(H({ kind: 'silver' }), 'EGP').includes(SHOPS));
  assert.ok(!JSON.stringify(priceQuestion(['XAU', SHOPS], 'EGP')).includes('SHOP'));
});

// ---------- in the app ----------

const CARDS = { accounts: [{ id: 'current', numbers: ['1111'] }] };
async function start(world: Record<string, [number, string]> | null = WORLD, at = '2026-07-05T10:00:00Z') {
  setClock(at);
  const asked: string[][] = [], source: { world: typeof world; shops: unknown } = { world, shops: null };
  const net = (async (url: string, init: { body: string }) => {
    if (url === SHOP_PRICES) { assert.equal(init.body, undefined); return source.shops ? Response.json(source.shops) : new Response('no', { status: 503 }); }
    const q = JSON.parse(init.body); if (!source.world) return new Response('no', { status: 503 });
    if (q.filter) return Response.json({ data: q.filter[1].right.includes('EGX') ? [{ s: 'EGX:AAAA', d: ['AAAA', 'Test Foods Egypt', 20, 'EGP', 'EGX', 5] }] : null });
    asked.push(q.symbols.tickers.filter((t: string) => !t.startsWith('FX_IDC'))); return Response.json({ data: answer(q.symbols.tickers, source.world) });
  }) as unknown as typeof fetch;
  const s = await startServer({ net });
  const post = async (path: string, body: unknown = {}) => { const r = await s.call('POST', path, body); assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.j)}`); return r.j; };
  const refused = async (body: unknown, why: RegExp, status = 400) => { const r = await s.call('POST', 'holdings', body); assert.equal(r.status, status, JSON.stringify(r.j)); assert.match(r.j.error, why); };
  const inv = async () => (await s.call('GET', 'summary')).j.investments;
  await post('config', CARDS);
  return { s, post, refused, inv, asked, source };
}

test('adding one of each: priced at once, counted in net worth, and there again after a copy', async () => {
  const { s, post, inv } = await start();
  await post('holdings', { kind: 'share', symbol: 'aaaa', market: 'EGX', shares: 10, avgCost: 16 });
  await post('holdings', { kind: 'share', symbol: 'BBBB', market: 'NASDAQ', shares: 1, avgCost: 100 });
  await post('holdings', { kind: 'gold', purity: 21, shares: 8, paid: 30000 });
  await post('holdings', { kind: 'silver', purity: 999, shares: 10 });
  await post('holdings', { kind: 'cash', symbol: 'usd', shares: 100, paid: 4000 });
  await post('holdings', { kind: 'crypto', symbol: 'BTC', shares: 0.00012345 });
  await post('holdings', { kind: 'fund', name: 'Test fund', shares: 10, price: 12.5 });
  await post('holdings', { kind: 'certificate', name: 'Test bank', shares: 9000, rate: 16, until: '2029-07-05' });
  await post('holdings', { kind: 'other', name: 'Watch', price: 400, currency: 'USD', paid: 10000 });
  const now = await inv();
  assert.deepEqual(now.positions.map((p: { kind: string; value: number }) => [p.kind, p.value]), [['share', 200], ['share', 10000], ['gold', 35000], ['silver', 499.5], ['cash', 5000], ['crypto', 370.35], ['fund', 125], ['certificate', 9000], ['other', 20000]]);
  const all = (await s.call('GET', 'summary')).j; assert.equal(all.netWorth, all.investments.value); assert.equal(now.value, 80194.85);
  assert.equal(new Set(now.positions.map((p: { id: string }) => p.id)).size, 9);
  // the copy's own check takes it
  const kv = s.sql("SELECT key, value FROM kv WHERE key IN ('holdings', 'config')").map(r => [String(r.key), String(r.value)] as [string, string]);
  const made = { made: '2026-07-05', sms: [], entries: [], kv: [...kv, ['state', JSON.stringify({ coverage: {}, anchors: [], creditPlans: [], carry: { open: [], plans: [] }, rules: { people: [], overrides: [] } })] as [string, string]] };
  assert.equal(readCopy(writeCopy(made)).copy.kv.length, 3);
});

test('changing and removing one leaves the others alone', async () => {
  const { s, post, inv, refused } = await start();
  const gold = (await post('holdings', { kind: 'gold', purity: 21, shares: 8, paid: 30000 })).id, more = (await post('holdings', { kind: 'gold', purity: 24, shares: 1 })).id;
  await post('holdings', { kind: 'share', symbol: 'AAAA', market: 'EGX', shares: 10, avgCost: 16 });
  await refused({ kind: 'share', symbol: 'AAAA', market: 'EGX', shares: 5, avgCost: 1 }, /already in your list/, 409);
  await refused({ id: 'h-gone', kind: 'gold', purity: 21, shares: 1 }, /isn't in your list/, 404); await refused({ id: gold, kind: 'silver', purity: 999, shares: 1 }, /something else/);
  await post('holdings', { id: gold, kind: 'gold', purity: 18, shares: 4 });
  await post('holdings', { id: 'EGX:AAAA', kind: 'share', shares: 20, avgCost: 15 });
  assert.deepEqual((await inv()).positions.map((p: Holding) => [p.id, p.purity, p.shares, p.paid, p.avgCost]), [[gold, 18, 4, undefined, 0], [more, 24, 1, undefined, 0], ['EGX:AAAA', undefined, 20, undefined, 15]]);
  assert.equal((await s.call('DELETE', `holdings?id=${gold}`)).status, 200); assert.equal((await s.call('DELETE', `holdings?id=${more}`)).status, 200);
  assert.deepEqual(Object.keys(JSON.parse(String(s.sql("SELECT value FROM kv WHERE key = 'holdings'")[0].value)).prices), ['EGX:AAAA']);
});

test("what a shop pays for a gram: kept as a difference, for all your gold, and taken back", async () => {
  const { post, inv, refused, source } = await start();
  const id = (await post('holdings', { kind: 'gold', purity: 21, shares: 10, gram: 4550 })).id; await post('holdings', { kind: 'gold', purity: 24, shares: 1 });
  assert.deepEqual((await inv()).positions.map((p: { price: number; value: number }) => [p.price, p.value]), [[4550, 45500], [5200, 5200]]);
  source.world = { ...WORLD, 'TVC:GOLD': [3110.34768 * 1.1, 'USD'] }; await post('prices/refresh');
  assert.equal((await inv()).positions[0].price, 5005);                                             // 4% above the new world price
  await refused({ id, kind: 'gold', purity: 21, shares: 10, gram: 45500 }, /one gram/); await refused({ id, kind: 'gold', purity: 21, shares: 10, gram: 50 }, /one gram/);
  await post('holdings', { id, kind: 'gold', purity: 21, shares: 10 }); assert.equal((await inv()).positions[0].price, 5005);   // not mentioned: stays
  await post('holdings', { id, kind: 'gold', purity: 21, shares: 10, gram: null }); assert.equal((await inv()).positions[0].price, 4812.5);
});

test('gold is worth what shops pay, keeps that difference when nobody says it, and gives way to what you type', async () => {
  const { s, post, inv, source } = await start(), gold = async () => { const p = (await inv()).positions.find((x: Holding) => x.kind === 'gold'); return [p.price, p.value, p.shops]; };
  source.shops = shopSays();
  const id = (await post('holdings', { kind: 'gold', purity: 21, shares: 8 })).id; await post('holdings', { kind: 'silver', purity: 999, shares: 1 });
  assert.deepEqual(await gold(), [4550, 36400, true]); assert.equal((await inv()).positions[1].value, 49.95);
  // the world moves and the shops don't answer, then answer with rubbish: the difference stays
  source.world = { ...WORLD, 'TVC:GOLD': [3110.34768 * 1.1, 'USD'] };
  for (const a of [null, { prices: {} }, shopSays({}, 99)]) { source.shops = a; await post('prices/refresh'); assert.deepEqual(await gold(), [5005, 40040, true]); }
  source.shops = shopSays({}, 4900, 5000); await post('prices/refresh'); assert.deepEqual(await gold(), [4900, 39200, true]);
  await post('holdings', { id, kind: 'gold', purity: 21, shares: 8, gram: 4812.5 }); assert.deepEqual(await gold(), [4812.5, 38500, undefined]);
  await post('prices/refresh'); assert.deepEqual(await gold(), [4812.5, 38500, undefined]);
  await post('holdings', { id, kind: 'gold', purity: 21, shares: 8, gram: null }); assert.deepEqual(await gold(), [4900, 39200, true]);
  // looked at before it's added, also when only the shops' part is missing
  const look = (await s.call('GET', 'prices?keys=XAU,FX:USD,SHOP:XAU&kept=1')).j.prices; assert.ok(Math.abs(gramPrice('gold', 21, look)! * look[SHOPS].price - 4900) < 0.01);
  await s.call('DELETE', `holdings?id=${id}`); assert.ok(!(SHOPS in JSON.parse(String(s.sql("SELECT value FROM kv WHERE key = 'holdings'")[0].value)).prices));
  const again = (await s.call('GET', 'prices?keys=XAU,FX:USD,SHOP:XAU&kept=1')).j.prices; assert.ok(again[SHOPS].price > 1);
});

test('the source is away: it is saved all the same, and priced when the source is back', async () => {
  const { s, post, inv, refused, source } = await start(null);
  await post('holdings', { kind: 'gold', purity: 24, shares: 1, paid: 4000 }); await post('holdings', { kind: 'share', symbol: 'AAAA', shares: 1, avgCost: 16 });
  await refused({ kind: 'gold', purity: 24, shares: 1, gram: 5100 }, /isn't here yet/, 502);
  assert.deepEqual([(await inv()).value, (await inv()).pl], [4016, 0]);
  for (const r of [await s.call('POST', 'prices/refresh', {}), await s.call('GET', 'prices/find?q=test')]) { assert.equal(r.status, 502); assert.match(r.j.error, /isn't answering/); }
  source.world = WORLD; await post('prices/refresh'); assert.deepEqual([(await inv()).value, (await inv()).pl], [5020, 1004]);
  // it answers now, and has never heard of this one
  await refused({ kind: 'share', symbol: 'NOPE', market: 'EGX', shares: 1, avgCost: 1 }, /No price was found for NOPE in Egypt/); await refused({ kind: 'crypto', symbol: 'NOPE', shares: 1 }, /No price was found/);
  await post('holdings', { kind: 'share', symbol: 'NOPE', market: 'EGX', shares: 2, avgCost: 1, price: 3 }); assert.equal((await inv()).positions.at(-1).value, 6);
});

test('looking before saving changes nothing', async () => {
  const { s, inv } = await start(), get = async (p: string) => (await s.call('GET', p)).j;
  const r = await get('prices?keys=XAU,FX:USD,rubbish,EGX:AAAA'); assert.equal(r.prices.XAU.price, 3110.34768); assert.equal(r.prices['FX:USD'].price, 50); assert.equal(r.prices['EGX:AAAA'].price, 20); assert.deepEqual(r.gaps, {});
  assert.deepEqual((await get('prices/find?q=foods')).shares, [{ symbol: 'AAAA', market: 'EGX', name: 'Test Foods Egypt', price: 20, currency: 'EGP' }]);
  assert.deepEqual((await get('prices/find?q=a')).shares, []); assert.deepEqual((await inv()).positions, []);
});

test('every day has new prices, except for shares on a day your market is closed', async () => {
  const { s, post, asked } = await start();
  for (const h of [{ kind: 'share', symbol: 'AAAA', market: 'EGX', shares: 1, avgCost: 1 }, { kind: 'gold', purity: 24, shares: 1 }, { kind: 'share', symbol: 'BBBB', market: 'NASDAQ', shares: 1, avgCost: 1 }]) await post('holdings', h);
  asked.length = 0;
  setClock('2026-07-05T11:30:00Z'); await s.cron(); assert.equal(asked.length, 0);                  // 14:30
  setClock('2026-07-05T12:30:00Z'); await s.cron(); assert.deepEqual(asked.pop(), ['EGX:AAAA', 'TVC:GOLD', 'NASDAQ:BBBB']);
  setClock('2026-07-10T12:30:00Z'); await s.cron(); assert.deepEqual(asked.pop(), ['TVC:GOLD', 'NASDAQ:BBBB']);    // a Friday
});

test('a part that is missing or wrong is said in a sentence, and no screen breaks', async () => {
  const bad: unknown[] = [null, -5, '', 1e13, true, { a: 1 }, [null], '__proto__', '2026-99-99', 'L'.repeat(5000)];
  const good: Record<string, Record<string, unknown>> = {
    share: { symbol: 'AAAA', market: 'EGX', shares: 1, avgCost: 1, price: 2, currency: 'EGP' }, gold: { purity: 21, shares: 8, paid: 1, gram: 4400 }, cash: { symbol: 'USD', shares: 1, paid: 1 }, crypto: { symbol: 'BTC', shares: 1, paid: 1 },
    fund: { name: 'x', shares: 1, price: 1, paid: 1 }, certificate: { name: 'x', shares: 1, rate: 1, until: '2028-01-01', currency: 'USD' }, other: { name: 'x', price: 1, currency: 'USD', paid: 1 },
  };
  await Promise.all(Object.entries(good).map(async ([kind, body]) => {
    const { s } = await start();
    for (const b of [{}, ...Object.keys(body).flatMap(k => bad.map(v => ({ ...body, [k]: v })))]) {
      const r = await s.call('POST', 'holdings', { kind, ...b }), what = `${kind} ${JSON.stringify(b).slice(0, 160)}`;
      assert.ok(r.status === 200 || ([400, 409].includes(r.status) && /^[A-Z].*\.$/.test(r.j.error) && !/undefined|TypeError|NaN/.test(r.j.error)), `${r.status} ${what} → ${JSON.stringify(r.j)}`);
      if (r.status === 200) { const x = await s.call('GET', 'summary'); assert.equal(x.status, 200, what); assert.ok(Number.isFinite(x.j.netWorth) && x.j.investments.positions.every((p: { value?: number }) => p.value === undefined || p.value >= 0), what); await s.call('DELETE', `holdings?id=${encodeURIComponent(r.j.id)}`); }
    }
    for (const k of ['toString', 'house', 5]) assert.equal((await s.call('POST', 'holdings', { ...body, kind: k })).status, 400);
  }));
});
