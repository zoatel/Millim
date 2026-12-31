import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { DEPLOY_HOOK, newSince, readChanges, versionOf } from '../src/version.ts';

const root = resolve(import.meta.dirname, '..');

test("this version's list of changes is in order", () => {
  const list = readChanges(JSON.parse(readFileSync(join(root, 'public/version.json'), 'utf8')));
  assert.deepEqual(list.map(c => c.version), list.map((_, i) => list.length - i));
  assert.ok(list.every(c => c.what.length > 0 && c.what.length <= 5));
});

test('what an update brings, and files that are not a list', () => {
  const list = readChanges({ changes: [{ version: 1, date: '2026-01-01', what: ['a'] }, { version: 3, date: '2026-03-01', what: ['c', 5] }, { version: 2, date: '2026-02-01', what: ['b'] }, { version: 'x' }] });
  assert.equal(versionOf(list), 3);
  assert.deepEqual(newSince(1, list).flatMap(c => c.what), ['c', 'b']);
  assert.deepEqual(newSince(3, list), []);
  for (const j of [null, [], '404', { changes: 4 }]) assert.equal(versionOf(readChanges(j)), 0);
});

test("only Cloudflare's own deploy links are accepted", () => {
  const good = 'https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/';
  assert.ok(DEPLOY_HOOK.test(good + '0123abcd-0000-4000-8000-0123456789ab'));
  for (const bad of [good, good + 'abcdefghij/../../x', good + 'abcdefghij?x=1', 'https://api.cloudflare.com.evil.test/client/v4/workers/builds/deploy_hooks/abcdefghij', 'http://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/abcdefghij']) assert.ok(!DEPLOY_HOOK.test(bad), bad);
});

// The deploy script, with a made-up "latest Millim" and someone's copy. Their npm scripts only write down that they ran.
const note = (name: string) => `node -e "require('fs').appendFileSync(process.env.LOG,'${name}\\n')"`;
function make(dir: string, version: number, config: string, more: Record<string, string> = {}) {
  const files: Record<string, string> = {
    'package.json': JSON.stringify({ name: 'x', version: '1.0.0', scripts: { 'build:web': note('build'), migrate: note('migrate'), deploy: note('deploy-latest') } }),
    'package-lock.json': JSON.stringify({ name: 'x', version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'x', version: '1.0.0' } } }),
    'wrangler.jsonc': config, 'node_modules/.bin/wrangler': '#!/bin/sh\necho "wrangler $@" >> "$LOG"\n',
    ...(version ? { 'public/version.json': JSON.stringify({ changes: [{ version, date: '2026-01-01', what: ['x'] }] }) } : {}), ...more,
  };
  for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text, { mode: 0o755 }); }
}
const config = (name: string, id: string, extra = '') => `{\n  // a comment, "quoted"\n  "name": "${name}", "main": "worker/index.ts",\n  "d1_databases": [{ "binding": "DB", "database_name": "${name}-db", "database_id": "${id}", "migrations_dir": "migrations" },],\n  ${extra}\n}`;
async function deploy(mine: number, latest: number, env: Record<string, string> = {}, { id = '11111111-2222-4333-8444-555555555555', piped = false, files = {} as Record<string, string>, newest = {} as Record<string, string> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'millim-test-')), theirs = join(dir, 'mine'), source = join(dir, 'source'), log = join(dir, 'log');
  try {
    make(theirs, mine, config('my-millim', id, '"vars": { "URL": "https://x.test//y" },'), files); make(source, latest, config('millim', '00000000-0000-0000-0000-000000000000', '"triggers": { "crons": ["5 * * * *"] }, "vars": { "NEW": "1" },'), newest);
    writeFileSync(join(source, '.gitignore'), 'node_modules\n');
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', ...a], { cwd: source, stdio: 'ignore' });
    git('init'); git('add', '-A'); git('commit', '-m', 'x');
    // keeps what the latest version was told about whose Worker and database to use
    const script = join(root, 'scripts/deploy.mjs'), clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(WORKERS_CI|MILLIM_|NODE_)/.test(k)));
    const p = spawn('node', piped ? ['--input-type=module'] : [script], { cwd: theirs, env: { ...clean, TMPDIR: dir, LOG: log, MILLIM_SOURCE: source, MILLIM_WAIT: '1', ...env } });
    p.stdin.end(piped ? readFileSync(script, 'utf8') : '');
    const [stdout, err, code] = await Promise.all([text(p.stdout), text(p.stderr), new Promise(done => p.on('close', done))]);
    const at = stdout.match(/\S+\/latest(?=\n)/)?.[0], used = at && existsSync(join(at, 'wrangler.jsonc')) ? readFileSync(join(at, 'wrangler.jsonc'), 'utf8') : '';
    return { code, err, ran: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [], used };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const OWN = ['build', 'migrate', 'wrangler deploy --keep-vars'], CI = { WORKERS_CI: '1' };

test("Cloudflare's build deploys the newest version, on the person's own Worker and database", async () => {
  // 0, piped: a copy made before there were versions
  for (const r of await Promise.all([deploy(1, 2, CI), deploy(0, 2, CI, { piped: true })])) {
    assert.equal(r.code, 0, r.err); assert.deepEqual(r.ran, ['deploy-latest']);
    const c = JSON.parse(r.used);
    assert.deepEqual([c.name, c.d1_databases[0].database_name, c.d1_databases[0].database_id], ['my-millim', 'my-millim-db', '11111111-2222-4333-8444-555555555555']);
    assert.deepEqual(c.vars, { NEW: '1', URL: 'https://x.test//y' });
    assert.deepEqual(c.triggers.crons, ['5 * * * *']);   // everything else comes from the new version
  }
});

test('the files here are deployed on a computer, when nothing is newer, and when updates are off', async () => {
  for (const r of await Promise.all([deploy(1, 2), deploy(2, 2, CI), deploy(1, 2, { ...CI, MILLIM_UPDATE: 'off' })])) assert.deepEqual(r.ran, OWN, r.err);
});

test('an update that cannot be done safely deploys nothing', async () => {
  let r = await deploy(1, 2, CI, { id: '00000000-0000-0000-0000-000000000000' });
  assert.equal(r.code, 1); assert.deepEqual(r.ran, []); assert.match(r.err, /which database is yours/);
  r = await deploy(1, 2, { ...CI, MILLIM_SOURCE: '/nowhere' });
  assert.equal(r.code, 1); assert.deepEqual(r.ran, []); assert.match(r.err, /keeps running as it was/);
  // the newest files say no version: the ones here may be older than what's running, so they aren't deployed instead
  r = await deploy(1, 2, CI, { newest: { 'public/version.json': '<html>' } });
  assert.equal(r.code, 1); assert.deepEqual(r.ran, []); assert.match(r.err, /newest Millim/);
  r = await deploy(1, 2, CI, { files: { 'wrangler.jsonc': '{ "name": ' } });
  assert.equal(r.code, 1); assert.deepEqual(r.ran, []); assert.match(r.err, /can't be read/);
  // what can't be built doesn't touch the database
  r = await deploy(1, 1, {}, { files: { 'package.json': JSON.stringify({ name: 'x', version: '1.0.0', scripts: { 'build:web': 'exit 1', migrate: note('migrate') } }) } });
  assert.equal(r.code, 1); assert.deepEqual(r.ran, []);
});

test('an update keeps what someone changed in their settings, and tries again after a hiccup', async () => {
  // both files: wrangler reads wrangler.json, so that one says whose Worker it is
  const mine = JSON.stringify({ name: 'the-real-one', triggers: { crons: [] }, routes: ['x.test/*'], kv_namespaces: [{ binding: 'X', id: '1' }],
    d1_databases: [{ binding: 'OTHER', database_id: '9' }, { binding: 'DB', database_name: 'renamed', database_id: '22222222-2222-4333-8444-555555555555', migrations_table: 'my_migrations', migrations_dir: 'old' }] });
  let r = await deploy(1, 2, CI, { files: { 'wrangler.json': mine } }); assert.equal(r.code, 0, r.err);
  const c = JSON.parse(r.used); assert.deepEqual([c.name, c.triggers.crons, c.routes, c.kv_namespaces], ['the-real-one', [], ['x.test/*'], undefined]);
  assert.deepEqual(c.d1_databases, [{ binding: 'DB', database_name: 'renamed', database_id: '22222222-2222-4333-8444-555555555555', migrations_table: 'my_migrations', migrations_dir: 'migrations' }]);
  const once = `node -e "const f=require('fs');const n=f.readFileSync(process.env.LOG,'utf8').split('migrate').length;f.appendFileSync(process.env.LOG,'migrate\\n');process.exit(n<3?1:0)"`;
  r = await deploy(1, 1, {}, { files: { 'package.json': JSON.stringify({ name: 'x', version: '1.0.0', scripts: { 'build:web': note('build'), migrate: once } }) } });
  assert.equal(r.code, 0, r.err); assert.deepEqual(r.ran, ['build', 'migrate', 'migrate', 'migrate', 'wrangler deploy --keep-vars']);
});

test('a build that may not use the AI deploys without it, and only then', async () => {
  const withAi = config('my-millim', '11111111-2222-4333-8444-555555555555', '"ai": { "binding": "AI" },');
  const refuses = '#!/bin/sh\nif grep -q \'"ai"\' wrangler.jsonc; then echo refused >> "$LOG"; exit 1; fi\necho "wrangler $@" >> "$LOG"\n';
  const files = { 'wrangler.jsonc': withAi };
  let r = await deploy(2, 2, CI, { files }); assert.equal(r.code, 0, r.err); assert.deepEqual(r.ran, OWN);
  r = await deploy(2, 2, CI, { files: { ...files, 'node_modules/.bin/wrangler': refuses } }); assert.equal(r.code, 0, r.err); assert.deepEqual(r.ran, ['build', 'migrate', 'refused', 'refused', OWN[2]]);
  // on a computer it says so instead
  r = await deploy(2, 2, {}, { files: { ...files, 'node_modules/.bin/wrangler': refuses } }); assert.equal(r.code, 1); assert.deepEqual(r.ran, ['build', 'migrate', 'refused', 'refused', 'refused']);
});
