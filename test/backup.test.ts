import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPrivateKey, pieces, readCopy, writeCopy, type Copy } from '../src/backup.ts';

const made: Omit<Copy, 'app' | 'format'> = {
  made: '2026-05-20T10:00',
  sms: [['a', '2026-05-02T09:00:00', 'تم خصم "10" \\ EGP', '{"kind":"card_purchase"}', 1, '2026-05-02 07:00:00'], ['b', '2026-05-19T09:00:00', 'EGP 5', '{}', 0, '']],
  entries: [JSON.stringify({ id: 'f0', date: '2026-03-05', account: 'current', type: 'expense', amount: 10 }), JSON.stringify({ id: 'f1', date: '2026-04-05', account: 'current', type: 'expense', amount: 20 })],
  kv: [['config', '{"bank":"CIB"}'], ['state', '{"coverage":{},"anchors":[],"rules":{"people":[],"overrides":[]},"carry":{"open":[],"plans":[]},"creditPlans":[]}'], ['auth', '{"tokens":["x"]}'], ['pair:abc', '1'], ['cache:summary', '{}']],
};

test('a copy reads back the same, without anything that signs in', () => {
  const { copy, info } = readCopy(writeCopy(made));
  assert.deepEqual(copy.sms, made.sms);
  assert.deepEqual(copy.entries, made.entries);
  assert.deepEqual(copy.kv.map(([k]) => k), ['config', 'state']);
  assert.deepEqual(info, { made: '2026-05-20T10:00', messages: 2, entries: 2, months: ['2026-03', '2026-04'], bank: 'CIB', lastMessage: '2026-05-19T09:00:00' });
  assert.ok(isPrivateKey('phone') && isPrivateKey('deployHook') && isPrivateKey('restore:x') && !isPrivateKey('stmt:debit:2026-05'));
});

test("a file that isn't a whole copy is refused, in words", () => {
  const text = writeCopy(made), change = (f: (c: any) => void) => { const c = JSON.parse(text); f(c); return JSON.stringify(c); };
  assert.throws(() => readCopy(text.slice(0, -40)), /wasn't downloaded completely/);
  assert.throws(() => readCopy('[1, 2]'), /isn't a Millim copy/);
  assert.throws(() => readCopy(change(c => { c.format = 99; })), /newer Millim/);
  assert.throws(() => readCopy(change(c => { c.sms.pop(); })), /damaged/);
  assert.throws(() => readCopy(change(c => { c.entries[0] = '{'; })), /damaged/);
  assert.throws(() => readCopy(change(c => { c.kv[1][1] = 'x'; })), /damaged/);
  assert.throws(() => readCopy(change(c => { c.kv.shift(); c.counts.kv--; })), /no accounts/);
});

test('pieces: every row once, in order, none too big', () => {
  const rows = Array.from({ length: 50 }, (_, i) => [i, 'x'.repeat(i * 3)]);
  const all = pieces(rows, 400);
  assert.ok(all.length > 5 && all.every(p => p.length < 450));
  assert.deepEqual(all.flatMap(p => JSON.parse(p)), rows);
  assert.deepEqual(pieces([]), []);
});
