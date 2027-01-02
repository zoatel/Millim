// The iPhone widget: the real script (public/widget.template.js) in a stand-in for Scriptable, with the real Worker's answers.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { setClock, startServer } from './server.ts';
import { runWidget, words, type Phone } from './scriptable.ts';

after(() => setClock());
const TOKEN = 'a'.repeat(64), HOME = ['small', 'medium', 'large', 'extraLarge'], LOCK = ['accessoryInline', 'accessoryRectangular', 'accessoryCircular'], ALL = [...HOME, ...LOCK], FILE = '/documents/millim-summary.json';
const debit = (amount: string, at: string, balance: string, time: string) => `تم خصم مبلغ  EGP ${amount} من بطاقة الخصم المباشر المنتهية بـ **1111 عند ${at} في 05/07/26 ${time} ، الرصيد المتاح ${balance} EGP`;

/** A made-up person's answer on 5 July: 340 spent, on a debit card and a credit card. */
async function answer(change: object = {}): Promise<any> {
  setClock('2026-07-05T10:00:00Z');
  const s = await startServer();
  await s.call('POST', 'config', { accounts: [{ id: 'current', numbers: ['1111'] }, { id: 'credit', numbers: ['3333'], creditLimit: 50000, cycleStartDay: 11, dueDay: 5 }] });
  await s.call('POST', 'sms', { text: debit('240.00', 'Talabat', '5760.00', '09:00') }); await s.call('POST', 'sms', { text: debit('100.00', 'مطعم جديد', '5660.00', '12:30') });
  return { ...(await s.call('GET', 'summary')).j, ...change };
}
const usual = { target: 3100, typical: 3100, pace: 500 };   // 100 a day
const phone = (d: unknown, o: Partial<Phone> & { status?: number } = {}): Phone => ({ keychain: new Map([['millim.api-token', TOKEN]]), files: new Map(), net: async () => ({ status: o.status ?? 200, body: typeof d === 'string' ? d : JSON.stringify(d) }), ...o });
const drawn = async (p: Phone, family: string) => { const { widget } = await runWidget(p, family); assert.ok(widget, family); return widget; };
const says = async (p: Phone, family: string) => words(await drawn(p, family)).join(' | ');
const offline = async (): Promise<never> => { throw new Error('The Internet connection appears to be offline.'); };
const kept = (d: unknown, hours: number) => new Map([[FILE, { text: typeof d === 'string' ? d : JSON.stringify(d), at: new Date(Date.now() - hours * 3_600_000) }]]);

test('every size says what you spent, and compares it the way the Overview does', async () => {
  const d = await answer(usual);
  for (const f of ALL) assert.match(await says(phone(d), f), f === 'accessoryCircular' ? /^11% \| of usual$/ : /340/, f);
  assert.match(await says(phone(d), 'medium'), /^July \| · 26 days left \| 340 \| EGP \| ▼ \| 160 under usual \|.*Balance 5,660/);
  assert.match(await says(phone({ ...d, spent: 510 }), 'small'), /As usual by today/); assert.match(await says(phone({ ...d, spent: 510 }), 'accessoryRectangular'), /● as usual$/);
  assert.match(await says(phone({ ...d, spent: 900 }), 'small'), /▲ \| 400 over usual \| Usual month 3,100/);
  const budget = { ...d, targetKind: 'budget' };
  assert.match(await says(phone({ ...budget, spent: 900 }), 'small'), /400 over pace \| Budget 3,100/); assert.match(await says(phone({ ...budget, spent: 510 }), 'accessoryRectangular'), /● on pace$/);
  assert.match(await says(phone({ ...budget, spent: 3150, pace: 3050, day: 30 }), 'accessoryInline'), /^Jul 3,150 · 50 over budget$/);   // over it is over it, also by a little
});

test('the first day, no usual month and days nobody told us about: nothing is compared, nothing is made up', async () => {
  setClock('2026-07-05T10:00:00Z');
  const s = await startServer(); await s.call('POST', 'config', { accounts: [{ id: 'current', numbers: ['1111'] }] });
  const empty = (await s.call('GET', 'summary')).j;
  assert.equal(await says(phone(empty), 'small'), 'July | · 26 days left | 0 | EGP | spent so far');
  assert.doesNotMatch(await says(phone(empty), 'large'), /Balance|Card/);   // not "Balance 0": nobody knows it yet
  assert.equal(await says(phone(empty), 'accessoryRectangular'), 'Jul | 0 | spent so far');
  assert.match(await says(phone(await answer({ target: 0, pace: 0, missing: { from: '2026-07-01', to: '2026-07-03' } })), 'medium'), /spent so far.*Jul 1 to Jul 3 missing/);
});

test('the card: what is still to pay of a statement, and that its day has passed', async () => {
  const d = await answer(usual), card = (statement: object, o = {}) => ({ ...d, ...o, accounts: { ...d.accounts, credit: { owed: 5000, at: '2026-07-05T10:00', statement: { month: '2026-06', amount: 4000, unpaid: 1500, minimumDue: 100, due: '2026-08-05', paid: false, ...statement } } } });
  assert.match(await says(phone(card({})), 'medium'), /Card 1,500 due Aug 5/); assert.match(await says(phone(card({ due: '2026-07-04' })), 'medium'), /Card 1,500 was due Jul 4/);
  assert.match(await says(phone(card({ paid: true, unpaid: 0 })), 'medium'), /Card owed 5,000/); assert.doesNotMatch(await says(phone(card({}, { hasCard: false })), 'medium'), /Card/);
});

test('what others owe shows only when it is switched on, and an Arabic name keeps its number', async () => {
  const d = await answer({ ...usual, household: { dueNow: 700, who: 'ماما' }, groups: [{ id: 'a', name: 'سيارة', amount: 50000 }] });
  for (const f of HOME) assert.doesNotMatch(await says(phone(d), f), /Owed by/);
  const w = await drawn(phone(d), 'medium'), raw = JSON.stringify(w); assert.ok(raw.includes('Kept out: \u2068سيارة\u2069 50.0k'));
  for (const f of HOME) assert.match(await says(phone({ ...d, widget: { showOwed: true } }), f), /Owed by ماما: 700/);
});

test('without an answer it shows the last numbers and when they are from, on the Lock Screen too', async () => {
  const d = await answer(usual), p = phone(d); setClock('2026-07-05T10:00:00Z');
  await runWidget(p, 'medium');   // the first time there is a connection
  for (const f of HOME) assert.match(await says({ ...p, net: offline }, f), /340.*Offline · Jul 5, \d\d:\d\d/, f);
  assert.match(await says({ ...p, net: offline }, 'accessoryRectangular'), /340 \| Offline · Jul 5/); assert.match(await says({ ...p, net: offline }, 'accessoryInline'), /from \d\d:\d\d$/);
  assert.match(await says({ ...p, net: async () => ({ status: 503, body: '{"error":"x"}' }) }, 'small'), /340.*No answer · Jul 5/);
  assert.match(await says({ ...p, net: async () => ({ status: 200, body: '<html>Sign in to this Wi-Fi</html>' }) }, 'small'), /340.*No answer/);
  assert.match(await says(phone(d), 'large'), /Today 12:30/);
  const later = await says(phone(d, { net: offline, files: kept(d, 24 * 3) }), 'large');   // three days on: "today" was then
  assert.doesNotMatch(later, /Today|days left/); assert.match(later, /Offline · Jul 2,/);
});

test('a token that is refused is not "offline", and a tap opens the script that asks for a new one', async () => {
  const d = await answer(usual);
  for (const f of ALL) { const w = await drawn(phone({ error: 'unauthorized' }, { status: 401, files: kept(d, 1) }), f); assert.match(words(w).join(' '), /Open Scriptable/, f); assert.doesNotMatch(words(w).join(' '), /340|Offline/); assert.equal(w.url, 'scriptable:///run/Millim'); }
  const lost = phone({ error: 'unauthorized' }, { status: 401, files: kept(d, 1) }); await drawn(lost, 'small'); assert.equal(lost.files!.size, 0);   // signed out from another device: no last numbers without a connection either
  assert.equal((await drawn(phone(d), 'small')).url, 'https://millim.test');
  assert.match(await says(phone(d, { keychain: new Map() }), 'small'), /Open Scriptable/);
  assert.match(await says(phone(d, { keychain: new Map(), files: kept(d, 2) }), 'small'), /340/);   // the Keychain is closed while the iPhone is locked: not a reason to forget today
});

test('nothing the server sends, or leaves out, shows an error, an empty widget or a number that is not one', async () => {
  const d = await answer({ ...usual, review: 2, groups: [{ id: 'a', name: 'Trip', amount: 900 }], widget: { showOwed: true }, household: { dueNow: 50, who: 'family' } }), wrong = /undefined|null|NaN|JSON|Error|Infinity|\[object|stopped|Invalid/;
  const check = async (x: unknown, what: string, status = 200) => { for (const f of ALL) { const t = await says(phone(x, { status }), f); assert.ok(t.length > 5, `${what}, ${f}: empty`); assert.doesNotMatch(t, wrong, `${what}, ${f}`); } };
  for (const [x, status] of [['', 200], ['<html>Error 1101</html>', 500], ['{"month":', 200], ['null', 200], ['[]', 200], [{ error: 'x' }, 500], [{ month: '2026-07' }, 200], [{ month: '2026-13', spent: 5 }, 200], [{}, 200], [{ month: '2026-07', spent: 5 }, 200]] as const) await check(x, JSON.stringify(x), status);
  const strange = [undefined, null, 'text', [], {}, -1];
  for (const k of Object.keys(d)) for (const v of strange) await check({ ...d, [k]: v }, `${k} = ${JSON.stringify(v)}`);
  for (const k of ['current', 'credit']) for (const v of strange) await check({ ...d, accounts: { ...d.accounts, [k]: v } }, `accounts.${k}`);
  for (const v of strange) { await check({ ...d, recent: [v, { ...d.recent[0], merchant: v, category: v }] }, 'a payment'); await check({ ...d, categories: [v, { name: v, amount: 5 }] }, 'a category'); }
  assert.match(await says(phone(d, { net: offline, files: kept('{"month":', 1) }), 'small'), /No connection/);
});

test('the first run in Scriptable: the token is tried before it is kept, and the old one stays until a new one works', async () => {
  const d = await answer(usual), keychain = new Map<string, string>(), net: Phone['net'] = async (_, h) => (h.Authorization === `Bearer ${TOKEN}` ? { status: 200, body: JSON.stringify(d) } : { status: 401, body: '{"error":"unauthorized"}' });
  const run = (o: Partial<Phone>) => runWidget({ net, keychain, files: new Map(), ...o });
  const first = await run({ copied: 'hello', taps: ['Use copied token', 'Try again', 'Use copied token', 'Cancel'] }); assert.equal(keychain.size, 0); assert.equal(first.shown, null); assert.match(first.asked[1], /this has 5 characters/);
  await run({ copied: 'b'.repeat(64), taps: ['Use copied token', 'Cancel'] }); assert.equal(keychain.size, 0);
  await run({ net: offline, copied: TOKEN, taps: ['Use copied token', 'Cancel'] }); assert.equal(keychain.size, 0);
  const ok = await run({ copied: ` Bearer ${TOKEN}\n`, taps: ['Use copied token', 'Show me'] }); assert.equal(keychain.get('millim.api-token'), TOKEN); assert.match(words(ok.shown).join(' '), /340/);
  await run({ taps: ['Change token', 'Cancel'] }); assert.equal(keychain.get('millim.api-token'), TOKEN);
  assert.equal((await run({ taps: ['Cancel'] })).shown, null);
});
