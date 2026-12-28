/**
 * One file with everything in Millim, to keep somewhere else or to move to another Cloudflare account.
 * Made and read in the browser; the Worker only hands out rows and puts them back (see "a copy of your data" in worker/index.ts).
 */
export const FORMAT = 1;               // raise it when older versions of Millim couldn't read the file
export const PARTS = ['sms', 'entries', 'kv'] as const;
export type Part = (typeof PARTS)[number];

/**
 * Never in the file, and never taken from one: how devices and the phone sign in, and what is worked out again anyway.
 * A file could come from anywhere, so restoring one must not be able to add a way in.
 */
export const PRIVATE_KEYS = ['auth', 'phone', 'deployHook', 'lastTest', 'lastCopy'];
export const PRIVATE_PREFIXES = ['pair:', 'cache:', 'restore:'];
export const isPrivateKey = (k: string) => PRIVATE_KEYS.includes(k) || PRIVATE_PREFIXES.some(p => k.startsWith(p));

type SmsRow = [id: string, receivedAt: string, text: string, parsed: string, consumed: number, createdAt: string];
export interface Copy {
  app: 'millim'; format: number; made: string;                 // made: local time, YYYY-MM-DDTHH:MM
  sms: SmsRow[];
  entries: string[];                                           // closed months: each entry as it's stored
  kv: [key: string, value: string][];                          // settings, rules, statements
}
export interface CopyInfo { made: string; messages: number; entries: number; months: string[]; bank: string; lastMessage: string }

const isJson = (s: unknown) => { try { return typeof s === 'string' && (JSON.parse(s), true); } catch { return false; } };

/** Read a file someone chose. Throws a sentence they can act on when it isn't a whole, readable copy. */
export function readCopy(text: string): { copy: Copy; info: CopyInfo } {
  let c: Copy & { counts?: Record<Part, number> };
  try { c = JSON.parse(text); } catch { throw new Error("This file isn't a Millim copy, or it wasn't downloaded completely."); }
  if (c?.app !== 'millim' || !(c.format >= 1) || !PARTS.every(p => Array.isArray(c[p]))) throw new Error("This file isn't a Millim copy.");
  if (c.format > FORMAT) throw new Error('This copy is from a newer Millim. Update this one first, then restore it.');
  const damaged = new Error('This copy is damaged, so nothing was changed. Try another one.');
  if (c.counts && PARTS.some(p => c.counts![p] !== c[p].length)) throw damaged;
  const str = (x: unknown) => typeof x === 'string';
  if (!c.sms.every(r => Array.isArray(r) && str(r[0]) && r[0] && /^\d{4}-\d{2}-\d{2}T/.test(r[1]) && str(r[2]) && isJson(r[3]))) throw damaged;
  if (!c.kv.every(r => Array.isArray(r) && str(r[0]) && isJson(r[1]))) throw damaged;
  const kv = c.kv.filter(([k]) => !isPrivateKey(k)), config = kv.find(([k]) => k === 'config');
  if (!config || !kv.some(([k]) => k === 'state')) throw new Error('This copy has no accounts in it, so there is nothing to restore.');
  let days: string[];
  try { days = c.entries.map(e => { const { id, date, account, type, amount } = JSON.parse(e); if (!str(id) || !/^\d{4}-\d{2}-\d{2}/.test(date) || !str(account) || !str(type) || typeof amount !== 'number') throw damaged; return date; }); } catch { throw damaged; }
  return {
    copy: { app: 'millim', format: c.format, made: String(c.made ?? ''), sms: c.sms, entries: c.entries, kv },
    info: { made: String(c.made ?? ''), messages: c.sms.length, entries: c.entries.length, months: [...new Set(days.map(d => d.slice(0, 7)))].sort(), bank: String(JSON.parse(config[1]).bank ?? ''),
      lastMessage: c.sms.reduce((t, r) => (r[1] > t ? r[1] : t), '') },
  };
}

export const writeCopy = (c: Omit<Copy, 'app' | 'format'>) =>
  JSON.stringify({ app: 'millim', format: FORMAT, made: c.made, counts: { sms: c.sms.length, entries: c.entries.length, kv: c.kv.length }, sms: c.sms, entries: c.entries, kv: c.kv });

/** Rows as pieces small enough to send one by one. */
export function pieces(rows: unknown[], max = 250_000): string[] {
  const out: string[] = [];
  let now: string[] = [], size = 0;
  for (const r of rows) {
    const s = JSON.stringify(r);
    if (now.length && size + s.length > max) { out.push(`[${now.join(',')}]`); now = []; size = 0; }
    now.push(s); size += s.length + 1;
  }
  if (now.length) out.push(`[${now.join(',')}]`);
  return out;
}
