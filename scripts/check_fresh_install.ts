// Does a brand-new Millim work? Starts a throwaway copy (empty local database, made-up cards) and walks through it:
// signing in, setup, the first messages, a debit-only user. Nothing here touches a real install.
//   npm run check:fresh            KEEP=1 checks nothing and leaves an empty Millim running, to look at the screens
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync, readFileSync, symlinkSync, cpSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PARTS, pieces, readCopy, writeCopy } from '../src/backup.ts';

/** A port nobody is using, so that two copies can run at once without talking to each other. */
const freePort = () => new Promise<number>(done => { const s = createServer().listen(0, () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });
const root = resolve(import.meta.dirname, '..'), dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'millim-fresh-')), port = await freePort(), inspector = await freePort(), PASSWORD = 'a-test-password';
for (const d of ['worker', 'src', 'public', 'migrations']) cpSync(join(root, d), join(dir, d), { recursive: true });
symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
writeFileSync(join(dir, 'wrangler.jsonc'), readFileSync(join(root, existsSync(join(root, 'wrangler.example.jsonc')) ? 'wrangler.example.jsonc' : 'wrangler.jsonc'), 'utf8'));
writeFileSync(join(dir, '.dev.vars'), `SETUP_PASSWORD="${PASSWORD}"\n`);
const wrangler = join(root, 'node_modules/.bin/wrangler');
execFileSync(wrangler, ['d1', 'migrations', 'apply', 'DB', '--local'], { cwd: dir, stdio: 'ignore' });
const server = spawn(wrangler, ['dev', '--local', '--port', String(port), '--inspector-port', String(inspector)], { cwd: dir, stdio: 'ignore', detached: true });
const stop = () => { try { process.kill(-server.pid!); } catch { /* already gone */ } rmSync(dir, { recursive: true, force: true }); };
const U = `http://localhost:${port}`;
let token = '', failed = 0;
const call = async (method: string, path: string, body?: unknown, t = token) => {
  const r = await fetch(`${U}/api/${path}`, { method, headers: { ...(t ? { authorization: `Bearer ${t}` } : {}), 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10_000) });
  return { status: r.status, j: await r.json() as any };
};
const ok = (name: string, pass: boolean, got?: unknown) => { if (!pass) failed++; console.log(`${pass ? '✓' : '✗'} ${name}${pass ? '' : `  → ${JSON.stringify(got)?.slice(0, 200)}`}`); };
const debitSms = (amount: string, card: string, place: string, day: string, balance: string) =>
  `تم خصم مبلغ  EGP ${amount} من بطاقة الخصم المباشر المنتهية بـ **${card} عند ${place} في ${day.slice(8)}/${day.slice(5, 7)}/${day.slice(2, 4)} 08:30 ، الرصيد المتاح ${balance} EGP`;
try {
  for (let i = 0; i < 60; i++) { try { await fetch(`${U}/api/health`, { signal: AbortSignal.timeout(1000) }); break; } catch { await new Promise(r => setTimeout(r, 250)); } }
  if (process.env.KEEP) { console.log(`${U} ${PASSWORD} ${server.pid} ${dir}`); server.unref(); process.exit(0); }
  const day = new Date().toISOString().slice(0, 10);
  let r = await call('GET', 'setup'); ok('says it signs in with a password', r.j.password === true && r.j.token === false, r.j);
  for (const p of ['summary', 'config', 'settings', 'close/inputs']) { r = await call('GET', p); ok(`${p} is closed to strangers`, r.status === 401, r); }
  r = await call('POST', 'setup', { password: 'wrong' }); ok('a wrong password is refused', r.status === 403 && !r.j.token, r);
  r = await call('POST', 'setup', { password: PASSWORD }); token = r.j.token ?? ''; ok('the password gives a token', /^[0-9a-f]{64}$/.test(token), r);
  r = await call('GET', 'summary', undefined, token.replace(/.$/, c => (c === '0' ? '1' : '0'))); ok('a nearly right token is refused', r.status === 401, r);
  for (const p of ['config', 'settings', 'summary', 'coming', 'history', 'review', 'people', 'places', 'subscriptions', 'budgets', 'weekly', 'groups', 'entries', 'household/deposits', 'close/inputs']) { r = await call('GET', p); ok(`empty: ${p}`, r.status === 200, r); }
  r = await call('POST', 'prices/refresh', {}); ok('empty: prices', r.status === 200, r);
  r = await call('POST', 'sms', { text: debitSms('40.00', '1111', 'TEST CAFE', day, '960.00'), receivedAt: `${day}T00:01:00` }); ok('a message before setup is kept, and says the card is missing', r.j.ok && /1111/.test(r.j.title ?? ''), r.j);
  r = await call('GET', 'settings'); ok('settings lists the missing card', r.j.unknownCards?.[0]?.last4 === '1111', r.j.unknownCards);
  r = await call('POST', 'config', { accounts: [{ id: 'current', numbers: ['1111', '2222'] }] }); ok('setup with only a debit card', r.status === 200 && r.j.accounts[0].numbers.length === 2, r);
  r = await call('GET', 'summary'); ok('that first message now counts', r.j.spent === 40 && r.j.hasCard === false && r.j.accounts.current.balance === 960, r.j);
  r = await call('POST', 'sms', { text: debitSms('60.00', '1111', 'Talabat', day, '900.00'), receivedAt: `${day}T00:02:00` }); ok('the next message: no empty comparison', /60.00/.test(r.j.title) && !/usual/.test(r.j.body), r.j);
  r = await call('GET', 'weekly'); ok('weekly: no empty comparison', /^This week: 100 EGP$/.test(r.j.title) && !/ of 0/.test(r.j.body), r.j);
  r = await call('POST', 'sms', { text: 'Millim test EGP' }); const seen = (await call('GET', 'settings')).j; ok('the test message is noticed', r.j.title === 'Millim is connected ✓' && !!seen.lastTest, seen.lastTest);
  // the ready-made shortcut: a private link that delivers messages and opens nothing else
  const link = (await call('GET', 'phone')).j.link as string, key = link?.split('/').at(-1)!;
  ok('the phone gets a private link', new RegExp(`^${U}/api/sms/[0-9a-f]{40}$`).test(link), link);
  ok('...the same one each time', (await call('GET', 'phone')).j.link === link);
  r = await call('GET', 'phone', undefined, ''); ok('...only for someone signed in', r.status === 401 && !r.j.link, r);
  r = await call('POST', `sms/${key}`, {}, ''); ok('run by hand, the shortcut says it is connected', r.j.message?.startsWith('Millim is connected ✓'), r.j);
  const tea = debitSms('25.00', '1111', 'TEA HOUSE', day, '875.00');
  const [a, b] = [await call('POST', `sms/${key}`, { text: tea }, ''), await call('POST', `sms/${key}`, { text: tea }, '')];
  ok('a message through the link is saved, with no token', /25.00/.test(a.j.title ?? ''), a.j); ok('...once, when both automations fire', b.j.duplicate === true && b.j.message === null, b.j);
  r = await call('GET', 'summary'); ok('...and counted once', r.j.spent === 125, r.j.spent);
  for (const [m, p] of [['GET', `sms/${key}`], ['POST', `sms/${key}/x`], ['GET', `summary/${key}`], ['POST', 'sms/' + '0'.repeat(40)]]) { r = await call(m, p, m === 'POST' ? {} : undefined, ''); ok(`the link opens nothing else: ${m} ${p.replace(key, '<key>')}`, r.status === (p === `sms/${key}` ? 405 : 401), r); }
  r = await call('GET', 'summary', undefined, key); ok('the key is not a token', r.status === 401, r);
  const next = (await call('POST', 'phone', {})).j.link as string; r = await call('POST', `sms/${key}`, { text: tea }, ''); ok('a new link stops the old one, which says so', next !== link && r.status === 401 && /no longer works/.test(r.j.message), r.j);
  // the QR code: signs in one more device, once
  r = await call('POST', 'pair', {}, ''); ok('only a signed-in device can make a sign-in code', r.status === 401, r);
  const old = (await call('POST', 'pair', {})).j.code as string, code = (await call('POST', 'pair', {})).j.code as string;
  ok('a sign-in code', /^[0-9a-f]{32}$/.test(code) && (await call('GET', 'pair')).j.open === true, code);
  r = await call('POST', 'setup', { code: old }, ''); ok('...a newer code replaces it', r.status === 403, r);
  const twice = await Promise.all([call('POST', 'setup', { code }, ''), call('POST', 'setup', { code }, '')]);
  ok('...signs in one device, even when used twice at once', twice.filter(x => x.j.token).length === 1 && twice.some(x => x.status === 403), twice);
  const phoneToken = twice.find(x => x.j.token)?.j.token; r = await call('GET', 'summary', undefined, phoneToken); ok('...which can then open Millim', r.status === 200, r);
  ok('...and the code is spent', (await call('GET', 'pair')).j.open === false); r = await call('GET', 'summary', undefined, code); ok('the code is not a token', r.status === 401, r);
  const list = (await call('GET', 'devices')).j, second = (await call('GET', 'devices', undefined, phoneToken)).j.devices.find((d: any) => d.here)?.id;
  ok('both devices are listed', list.devices.length === 2 && list.devices[0].here === true && list.shared === null && list.password === true, list);
  r = await call('DELETE', `devices?id=${second}`); ok('one is signed out from the other', r.status === 200 && (await call('GET', 'summary', undefined, phoneToken)).status === 401 && (await call('GET', 'summary')).status === 200, r);
  const was = token, mine = (await call('GET', 'phone')).j.link.split('/').at(-1); token = (await call('POST', 'devices/own', { fresh: true })).j.token; r = await call('POST', 'devices/lost', {});
  ok('a lost phone: everything else stops', r.status === 200 && (await call('GET', 'summary', undefined, was)).status === 401 && (await call('POST', `sms/${mine}`, {}, '')).status === 401 && (await call('GET', 'devices')).j.devices.length === 1, r);
  r = await call('POST', 'settings', { salary: 10000 }); ok('salary saved', r.j.policy?.salary === 10000, r);
  r = await call('POST', 'review', { date: `${day}T08:30`, amount: 40, category: 'Food & Drinks' }); ok('a review choice saved', r.j.ok, r);
  // places: branch numbers are one place, several named at once, and one kept apart
  for (const [i, at] of ['TEST COPY CANTEEN 9', 'TEST - COPY CANTEEN 2', 'TESTING BAKERY WINDMILL', 'TESTING BAKERY WINDM' /* cut where the bank cuts */].entries()) await call('POST', 'sms', { text: debitSms('10.00', '1111', at, day, `${865 - 10 * i}.00`), receivedAt: `${day}T1${i}:30:00` });
  const at = async (name: string) => (await call('GET', 'places')).j.places.find((p: any) => p.name === name);
  ok('numbered names are one place', (await at('Test Copy Canteen'))?.count === 2, (await call('GET', 'places')).j.places); r = await call('GET', 'places'); ok('...and cut names are asked about', r.j.same?.length === 1, r.j.same);
  await call('POST', 'places/apart', { key: r.j.same[0].key }); ok('...once', (await call('GET', 'places')).j.same.length === 0);
  r = await call('POST', 'places', { places: [{ label: 'The canteen', names: ['Test Copy Canteen 9'], category: 'Food & Drinks' }, { label: 'Bakery', names: ['Testing Bakery Windmill'], patterns: ['TESTINGBAKERY*'], category: 'Groceries' }] });
  ok('several places named at once', r.j.places === 2 && (await at('The canteen'))?.count === 2 && (await at('Bakery'))?.count === 2, r);
  await call('POST', 'places', { label: 'Test Copy Canteen 2', names: ['Test Copy Canteen 2'], exact: true }); ok('one number kept apart', (await at('The canteen'))?.count === 1 && !!(await at('Test Copy Canteen 2')));
  r = await call('POST', 'places', { places: [{ label: 'X', names: ['X'], category: 'Nonsense' }] }); ok('a wrong category is refused', r.status === 400, r);
  // a credit card added later, with a purchase in installments
  r = await call('GET', 'card'); ok('no card yet: the card screen has nothing, and says so without failing', r.status === 200 && r.j.plans.length === 0 && r.j.owed === 0, r);
  await call('POST', 'config', { accounts: [{ id: 'credit', numbers: ['3333'], creditLimit: 50000, cycleStartDay: 11, dueDay: 5, autopay: 'minimum', yearlyFee: { amount: 300, month: 4 } }] });
  const cfg = (await call('GET', 'config')).j.accounts.find((a: any) => a.id === 'credit'); ok('card details saved', cfg.autopay === 'minimum' && cfg.yearlyFee?.month === 4, cfg);
  await call('POST', 'sms', { text: `Your credit card ending with#3333 was charged for EGP 6000.00 at TEST SOFAS on ${day.slice(8)}/${day.slice(5, 7)}/${day.slice(2, 4)}  at 10:00. Card available limit is EGP  44000.00. For more details`, receivedAt: `${day}T10:00:00` });
  const sofa = (await call('GET', 'card/purchases')).j.purchases?.[0]; ok('the purchase can be chosen', sofa?.amount === 6000, sofa);
  const before = (await call('GET', 'summary')).j.spent, first = (await call('GET', 'card')).j.next.month;
  const plan = { merchant: 'Sofa', total: 6000, months: 6, monthly: 1000, first, purchase: sofa && { date: sofa.date, amount: 6000 } };
  const id = (await call('POST', 'card/plans', plan)).j.id; r = await call('GET', 'card');
  ok('installments: only the first one is on the next bill', r.j.plans?.[0]?.left === 6000 && r.j.next.installments === 1000 && r.j.next.purchases === 0 && r.j.owed === 6000, r.j);
  ok('...and all of it still counts this month', (await call('GET', 'summary')).j.spent === before);
  await call('POST', 'card/plans', { ...plan, id, spread: true }); ok('...unless it is counted month by month', (await call('GET', 'summary')).j.spent === before - 6000);
  r = await call('POST', 'card/plans', { ...plan, monthly: 900 }); ok('installments that add up to less than the price are refused', r.status === 400, r);
  await call('DELETE', `card/plans?id=${id}`); ok('removed: everything is as before', (await call('GET', 'summary')).j.spent === before && (await call('GET', 'card')).j.plans.length === 0);
  // a copy of everything: downloaded, then put back after the data was changed
  const readCopyNow = async () => { const info = (await call('GET', 'copy')).j, got: any = { sms: [], entries: [], kv: [] };
    for (const part of PARTS) for (let after: string | null = ''; after !== null;) { const page: any = (await call('GET', `copy/rows?part=${part}&after=${encodeURIComponent(after)}`)).j; got[part].push(...page.rows); after = page.next; }
    return { info, text: writeCopy({ made: info.now, ...got }) }; };
  const send = async (c: any, counts?: any, lastMessage?: string) => { const id = [...crypto.getRandomValues(new Uint8Array(8))].map(x => x.toString(16).padStart(2, '0')).join('');
    for (const part of PARTS) for (const [n, rows] of pieces(c[part], 2000).entries()) await call('POST', 'restore', { id, part, n, rows });
    return call('POST', 'restore/commit', { id, counts: counts ?? { sms: c.sms.length, entries: c.entries.length, kv: c.kv.length }, lastMessage }); };
  r = await call('POST', 'coming', { name: 'Car insurance', amount: 1200, date: new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10) }); const due = (await call('GET', 'coming')).j;
  ok('something you know is coming is in the list', r.status === 200 && [...due.before, ...due.after].some((i: { name: string }) => i.name === 'Car insurance'), due);
  const today = new Date().toISOString().slice(0, 10); await call('POST', 'subscriptions', { name: 'Rent', amount: 900, cadence: 'monthly', day: +today.slice(8), from: today });
  const rent = async () => { const c = (await call('GET', 'coming')).j; return [...c.before, ...c.after].find((i: { name: string }) => i.name === 'Rent'); }, open = await rent(); r = await call('POST', 'coming', { id: open?.id, due: open?.date, paid: today });
  ok('rent said to be paid moves to next month', r.status === 200 && open?.date === today && (await rent())?.date > today, open);
  const screens = async () => JSON.stringify(await Promise.all(['summary', 'coming', 'history', 'places', 'config', 'budgets', 'card', 'entries'].map(async p => (await call('GET', p)).j)), (k, v) => (k === 'updatedAt' ? undefined : v));
  const file = await readCopyNow(), { copy, info } = readCopy(file.text), then = await screens(), theLink = (await call('GET', 'phone')).j.link;
  ok('a copy holds every message and no way to sign in', copy.sms.length === file.info.counts.sms && copy.sms.length > 5 && !/"(auth|phone|pair:|cache:)/.test(file.text) && !file.text.includes(theLink.split('/').at(-1)), file.info);
  await call('POST', 'budgets', { category: 'total', amount: 123 }); await call('DELETE', 'places?label=Bakery'); const later = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  r = await send(copy, { sms: copy.sms.length + 1, entries: copy.entries.length, kv: copy.kv.length }, info.lastMessage); ok('a copy that arrived incomplete changes nothing', r.status === 409 && (await call('GET', 'budgets')).j.total === 123, r);
  const thief = { ...copy, kv: [...copy.kv, ['auth', '{"tokens":["x"]}'], ['phone', '{"key":"x"}'], ['cache:summary', '{}']] };
  r = await send(thief, undefined, info.lastMessage); ok('restored', r.j.ok, r); ok('...every screen is as it was', await screens() === then);
  ok("...and the file can't change who is signed in, or the phone's link", (await call('GET', 'phone')).j.link === theLink && (await call('GET', 'config')).status === 200);
  await call('POST', 'sms', { text: debitSms('15.00', '1111', 'LATE SHOP', later, '800.00'), receivedAt: `${later}T09:00:00` }); const more = (await call('GET', 'copy')).j.counts.sms;
  await send(copy, undefined, info.lastMessage); ok('a message newer than the copy stays', more === copy.sms.length + 1 && (await call('GET', 'copy')).j.counts.sms === more);
  // updating: only with a link from Cloudflare, which never leaves the server (no build is started here)
  r = await call('GET', 'update'); ok('no update link yet', r.j.ready === false, r); r = await call('POST', 'update', {}); ok('...so it asks for one', r.status === 400, r);
  r = await call('POST', 'update', { hook: `${U}/api/health` }); ok('...and takes only a deploy hook', r.status === 400 && /deploy_hooks/.test(r.j.error), r); r = await call('POST', 'update', {}, ''); ok('strangers cannot update it', r.status === 401, r);
  r = await call('GET', 'copy', undefined, ''); ok('strangers get no copy', r.status === 401, r); r = await call('POST', 'restore/commit', { id: "x' OR 1", counts: {} }); ok('a wrong id is refused', r.status === 400, r);
  r = await call('POST', 'setup', { password: PASSWORD }); ok('a second device gets its own token', r.j.token && r.j.token !== token, r); r = await call('GET', 'config'); ok('the first token still works', r.status === 200, r);
  for (let i = 0; i < 5; i++) r = await call('POST', 'setup', { password: `guess${i}` }); r = await call('POST', 'setup', { password: PASSWORD }); ok('five wrong passwords lock it', r.status === 429, r);
  r = await call('GET', 'config'); ok('...but signed-in devices keep working', r.status === 200, r);
  const w = await (await fetch(`${U}/widget.js`)).text(); ok('the widget knows its address', w.includes(`"${U}"`), w.slice(0, 60));
  console.log(failed ? `\n${failed} failed` : '\nall good');
} finally { if (!process.env.KEEP) stop(); }
process.exit(failed ? 1 : 0);
