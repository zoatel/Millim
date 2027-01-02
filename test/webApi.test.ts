// The web app's side of the API (web/src/api.ts), with a server that is late, away, or answers half.
import './setup.ts';
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

const kept = new Map<string, string>(), bus = new EventTarget(), away: string[] = [];
const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } };
Object.assign(globalThis, { localStorage: store, sessionStorage: store, location: { hash: '#/people', reload: () => away.push('reload') },
  addEventListener: bus.addEventListener.bind(bus), removeEventListener: bus.removeEventListener.bind(bus), dispatchEvent: bus.dispatchEvent.bind(bus) });
const load = (f: string) => import(new URL(`../web/src/${f}`, import.meta.url).href);
const { api, checkToken, clearToken, loaded, openLast, ownToken, setToken, signOut } = await load('api.ts'), { wholeSigned } = await load('format.ts');

type Answer = { status?: number; body: string };
let answers: (() => Answer | Promise<Answer>)[] = [], asked = 0;
globalThis.fetch = (async () => { asked++; const a = await answers.shift()!(); return new Response(a.body, { status: a.status ?? 200 }); }) as typeof fetch;
const later = () => { let done!: (a: Answer) => void; const p = new Promise<Answer>(r => { done = r; }); return { p, done }; };
const refresh = () => bus.dispatchEvent(new Event('millim:refresh'));
beforeEach(() => { answers = []; asked = 0; away.length = 0; kept.set('millim.token', 'test'); });

test('an answer asked for before a change is never used after it, however late it comes', async () => {
  const old = later(), fresh = later();
  answers = [() => old.p, () => fresh.p];
  const first = api('people'); refresh(); const second = api('people');
  fresh.done({ body: '{"n":2}' }); assert.deepEqual(await second, { n: 2 });
  old.done({ body: '{"n":1}' }); assert.deepEqual(await first, { n: 2 });
  assert.deepEqual(loaded('people'), { n: 2 }); assert.equal(asked, 2);
  // the old one can also fail (a request the iPhone left hanging): that's no news either
  const stuck = later(); answers = [() => stuck.p, () => ({ body: '{"n":3}' })];
  const third = api('people'); refresh(); await api('people'); stuck.done({ status: 503, body: '{"error":"away"}' });
  assert.deepEqual(await third, { n: 3 });
});

test('half an answer, or a page that is not Millim, is an error and not empty numbers', async () => {
  answers = [() => ({ body: '{"places":[{"na' }), () => ({ body: '<html>Sign in to this Wi-Fi' })];
  await assert.rejects(api('places'), /didn't arrive completely/);
  await assert.rejects(api('places'), /didn't arrive completely/);
  assert.equal(loaded('places'), undefined);
});

test('the server away keeps you signed in and says so; only a refused token signs out', async () => {
  const words = "Millim's database isn't answering right now. Try again in a minute.";
  answers = [() => ({ status: 503, body: JSON.stringify({ error: words }) }), () => ({ status: 502, body: 'bad gateway' })];
  await assert.rejects(api('people'), { status: 503, message: words });
  await assert.rejects(api('people', { body: {} }), { status: 502, message: /isn't working right now/ });
  assert.equal(kept.get('millim.token'), 'test'); assert.deepEqual(away, []);
  const about = ['millim.token', 'millim.own', 'millim.last', 'millim.config', 'millim.setup', 'millim.setup.files'];   // a setup that wasn't finished holds statements
  for (const k of about.slice(1)) kept.set(k, '{}');
  answers = [() => ({ status: 401, body: '{"error":"unauthorized"}' })];
  await assert.rejects(api('people'), { status: 401 });
  assert.deepEqual(about.filter(k => kept.has(k)), []); assert.deepEqual(away, ['reload']);
  // signing in: nobody knows whether a token is right while the server is away
  answers = [() => ({ status: 503, body: '{}' }), () => ({ status: 401, body: '{}' }), () => ({ body: '{}' })];
  await assert.rejects(checkToken('x')); assert.equal(await checkToken('x'), false); assert.equal(await checkToken('x'), true);
});

test('a token of its own: asked for once, kept when it comes, and never in the way', async () => {
  const sent: string[] = [], says = (body: string, status = 200) => () => { sent.push(kept.get('millim.token')!); return { status, body }; };
  kept.clear(); await ownToken(); assert.deepEqual(sent, []);   // not signed in
  setToken('shared'); answers = [says('{"error":"away"}', 503), says('{"token":"mine"}')];
  await assert.rejects(ownToken()); assert.deepEqual([kept.get('millim.token'), kept.has('millim.own')], ['shared', false]);   // the next start asks again
  await ownToken(); assert.equal(kept.get('millim.token'), 'mine'); await ownToken(); assert.deepEqual(sent, ['shared', 'shared']);
  setToken('from a QR code'); assert.ok(!kept.has('millim.own')); answers = [says('{}')]; await ownToken(); assert.equal(kept.get('millim.token'), 'from a QR code'); await ownToken();
  answers = [says('{"token":"new"}')]; await ownToken(true); assert.equal(kept.get('millim.token'), 'new');   // a phone was lost
  // signed out while it was asked for: it stays signed out
  answers = [() => { clearToken(); return { body: '{"token":"late"}' }; }]; await ownToken(true); assert.ok(!kept.has('millim.token'));
  // signing out works without a connection too
  setToken('mine'); answers = [() => { throw new TypeError('offline'); }]; await signOut(); assert.ok(!kept.has('millim.token')); assert.deepEqual(away, ['reload']);
});

test('two changes that collide: the screen behind loads again', async () => {
  let again = 0; const count = () => { again++; }; bus.addEventListener('millim:refresh', count);
  answers = [() => ({ status: 409, body: '{"error":"Try again."}' }), () => ({ status: 400, body: '{"error":"No."}' })];
  await assert.rejects(api('people', { body: {} }), { status: 409 }); assert.equal(again, 1);
  await assert.rejects(api('people', { body: {} }), { status: 400 }); assert.equal(again, 1);
  bus.removeEventListener('millim:refresh', count);
});

test("last month's numbers are not shown as this month's", () => {
  kept.set('millim.last', JSON.stringify({ shape: 2, month: '2020-01', data: { month: '2020-01' } }));
  openLast(); assert.equal(loaded('summary'), undefined);
});

test('whole amounts, also below zero', () => {
  assert.deepEqual([-350.2, -0.2, 0.05, 0, 1250000].map(wholeSigned), ['−350', '−0.20', '0.05', '0', '1,250,000']);
});
