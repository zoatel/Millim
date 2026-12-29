// After a parser change: re-read every stored SMS with the current parser and list what would change.
//   node scripts/check_reparse.ts
// SMS edited on purpose (their stored `parsed` has a `note`, e.g. a balance removed because it included a temporary hold)
// are listed separately: re-parsing would undo that edit, so keep them as stored.
import { execFileSync } from 'node:child_process';
import { parseCib } from '../src/parser/cib.ts';
const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--remote', '--json', '--command', 'SELECT id, text, parsed FROM sms'], { encoding: 'utf8', maxBuffer: 64 << 20 });
const rows = JSON.parse(out)[0].results as { id: string; text: string; parsed: string }[];
const keys = ['kind', 'effect', 'amount', 'currency', 'card', 'merchant', 'counterparty', 'balance', 'availableLimit', 'occurredAt', 'reference', 'extra', 'applePay', 'accountCurrency', 'loose'];
let same = 0; const diff: string[] = [], edited: string[] = [];
for (const r of rows) {
  const a = JSON.parse(r.parsed), b = parseCib(r.text) as unknown as Record<string, unknown>;
  const d = keys.filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  if (!d.length) { same++; continue; }
  if (a.note) { edited.push(`${r.id}: ${d.join(', ')} (${a.note})`); continue; }
  diff.push(`${r.id}: ${d.map(k => `${k} ${JSON.stringify(a[k])} → ${JSON.stringify(b[k])}`).join(', ')}`);
}
console.log(`${rows.length} SMS · ${same} identical · ${diff.length} different · ${edited.length} edited on purpose`);
if (diff.length) console.log('Different:\n' + diff.join('\n'));
if (edited.length) console.log('Edited on purpose (keep as stored):\n' + edited.join('\n'));
