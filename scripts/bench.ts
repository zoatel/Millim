// Millim on this computer only, in memory: nothing is saved and nothing leaves. For looking at screens and comparing numbers.
//   node scripts/bench.ts serve 8800 --db export.sql           open http://localhost:8800, token "bench" (without --db: an empty Millim)
//   node scripts/bench.ts snap OUT --db export.sql             write every GET answer into the folder OUT
//   node scripts/bench.ts compare OUT --db export.sql          ...and say what's different from an earlier snap
//   node scripts/bench.ts reclose - --db export.sql          close every closed month again from the stored statements: what would change
//   node scripts/bench.ts reparse - --db export.sql          read every stored message again: what would change
//   --now 2026-12-28T15:00:00+02:00   the clock (default: now)      --root ../other-copy   run that copy's code instead of this one's
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setClock, startServer } from '../test/server.ts';
import { realAi } from './realAi.ts';

const [what, arg, ...rest] = process.argv.slice(2), opt = (k: string) => { const i = rest.indexOf(`--${k}`); return i < 0 ? undefined : rest[i + 1]; };
if (!what || !arg) { console.log(readFileSync(import.meta.filename, 'utf8').split('\n').filter(l => l.startsWith('//')).join('\n')); process.exit(1); }
const now = opt('now'); if (now) setClock(now);
// --prices: investments ask the real price source (never with your own data: the names of what you hold would be sent)
const net = rest.includes('--prices') ? globalThis.fetch : undefined;
// --ai: sorting places asks the real AI, in the account wrangler is signed in to (it uses the day's free allowance)
const s = await startServer({ root: opt('root'), file: opt('db'), password: 'a-test-password', net, ai: rest.includes('--ai') ? await realAi(true) : undefined });

if (what === 'serve') {
  createServer(async (q, a) => {
    const body: Buffer[] = []; for await (const c of q) body.push(c as Buffer);
    const r = await s.fetch(new Request(`http://${q.headers.host}${q.url}`, { method: q.method, headers: q.headers as Record<string, string>, ...(body.length ? { body: Buffer.concat(body) } : {}) })).catch(e => new Response(String(e?.stack ?? e), { status: 500 }));
    a.writeHead(r.status, Object.fromEntries(r.headers)); a.end(Buffer.from(await r.arrayBuffer()));
  }).listen(Number(arg), '127.0.0.1', () => console.log(`http://localhost:${arg}  token: bench`));
} else if (what === 'reclose') {
  const inputs = (await s.call('GET', 'close/inputs')).j, src = (f: string) => import(pathToFileURL(resolve(opt('root') ?? join(import.meta.dirname, '..'), f)).href);
  const { useConfig } = await src('src/config.ts'), { freeze } = await src('src/close/freeze.ts');
  useConfig((await s.call('GET', 'config')).j);
  const statements: any = { debit: {}, credit: {} };
  for (const [k, v] of Object.entries(inputs.statements)) { const [, kind, m] = k.split(':'); statements[kind][m] = v; }
  const result = freeze({ sms: inputs.sms, statements, rules: inputs.rules, anchors: inputs.anchors, policy: inputs.policy ?? undefined });
  const stored = s.sql('SELECT data FROM frozen_entries').map(r => JSON.parse(r.data));
  const line = (e: any) => [e.date, e.account, e.type, Math.round(e.amount * 100) / 100, e.category, e.merchant, e.oneOff ? 'one-off' : ''].join(' | ');
  const added = result.frozen.map(line) as string[], gone: string[] = [];
  for (const l of stored.map(line)) { const i = added.indexOf(l); if (i >= 0) added.splice(i, 1); else gone.push(l); }
  console.log(`stored ${stored.length}, now ${result.frozen.length}, closed to ${JSON.stringify(result.coverage)} (was ${JSON.stringify(inputs.coverage)})`);
  for (const l of gone) console.log(`- ${l}`); for (const l of added) console.log(`+ ${l}`);
  console.log(gone.length + added.length ? `${gone.length} gone, ${added.length} new` : 'every entry is the same');
} else if (what === 'reparse') {
  const { parseCib } = await import(pathToFileURL(resolve(opt('root') ?? join(import.meta.dirname, '..'), 'src/parser/cib.ts')).href);
  const rows = s.sql('SELECT id, received_at, text, parsed FROM sms ORDER BY received_at'); let n = 0;
  const flat = (o: any) => JSON.stringify(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))));
  for (const r of rows) { const was = JSON.parse(r.parsed), is = JSON.parse(JSON.stringify(parseCib(r.text))); if (flat(was) === flat(is)) continue; n++; console.log(`${r.received_at} ${r.id}${was.note ? ' (edited on purpose)' : ''}\n  - ${flat(was)}\n  + ${flat(is)}`); }
  console.log(`${n} of ${rows.length} messages read differently`);
} else {
  const months = s.sql("SELECT DISTINCT month FROM frozen_entries UNION SELECT DISTINCT substr(received_at, 1, 7) FROM sms ORDER BY 1").map(r => r.month as string);
  const paths = ['summary', 'history', ...months.map(m => `entries?month=${m}`), 'review', 'people', 'places', 'subscriptions', 'subscriptions/charges', 'budgets', 'weekly', 'groups', 'holdings', 'card', 'card/purchases', 'household/deposits', 'config', 'settings', 'close/inputs'];
  const out: Record<string, string> = {};
  const sorted = (_: string, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);
  for (const p of paths) { const r = await s.call('GET', p); if (r.status === 404) continue; if (r.j && typeof r.j === 'object') delete r.j.updatedAt; out[p.replace(/[?=]/g, '-').replace(/\//g, '_')] = `${r.status}\n${JSON.stringify(r.j, sorted, 1)}\n`; }
  if (what === 'snap') { mkdirSync(arg, { recursive: true }); for (const [k, v] of Object.entries(out)) writeFileSync(join(arg, `${k}.json`), v); console.log(`${Object.keys(out).length} answers in ${arg}`); }
  else {
    let bad = 0;
    for (const [k, v] of Object.entries(out)) {
      const f = join(arg, `${k}.json`), was = existsSync(f) ? readFileSync(f, 'utf8') : '';
      if (was === v) continue;
      bad++; const a = was.split('\n'), b = v.split('\n'), count = (l: string[]) => { const m = new Map<string, number>(); for (const x of l) m.set(x, (m.get(x) ?? 0) + 1); return m; }, [ca, cb] = [count(a), count(b)];
      const gone = [...ca].filter(([l, n]) => (cb.get(l) ?? 0) < n).map(([l]) => l), added = [...cb].filter(([l, n]) => (ca.get(l) ?? 0) < n).map(([l]) => l);
      console.log(`≠ ${k}${gone.length + added.length ? '' : ' (only the order)'}`); for (const l of gone.slice(0, 15)) console.log(`   - ${l.trim()}`); for (const l of added.slice(0, 15)) console.log(`   + ${l.trim()}`);
    }
    console.log(bad ? `${bad} of ${Object.keys(out).length} answers differ` : `all ${Object.keys(out).length} answers are the same`);
  }
}
