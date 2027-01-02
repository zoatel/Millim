/**
 * One file with everything in Millim, to keep somewhere else or to move to another Cloudflare account.
 * Made and read in the browser; the Worker only hands out rows and puts them back (see "a copy of your data" in worker/index.ts).
 */
import { KINDS } from './assets/holdings.ts';

export const FORMAT = 1;               // raise it when older versions of Millim couldn't read the file
export const PARTS = ['sms', 'entries', 'kv'] as const;
export type Part = (typeof PARTS)[number];

/**
 * Never in the file, and never taken from one: how devices and the phone sign in, and what is worked out again anyway.
 * A file could come from anywhere, so restoring one must not be able to add a way in.
 */
export const PRIVATE_KEYS = ['auth', 'phone', 'deployHook', 'lastTest', 'lastCopy', 'sorted'];
export const PRIVATE_PREFIXES = ['pair:', 'try:', 'cache:', 'count:', 'restore:'];
export const isPrivateKey = (k: string) => PRIVATE_KEYS.includes(k) || PRIVATE_PREFIXES.some(p => k.startsWith(p));

type SmsRow = [id: string, receivedAt: string, text: string, parsed: string, consumed: number, createdAt: string];
export interface Copy {
  app: 'millim'; format: number; made: string;                 // made: local time, YYYY-MM-DDTHH:MM
  sms: SmsRow[];
  entries: string[];                                           // closed months: each entry as it's stored
  kv: [key: string, value: string][];                          // settings, rules, statements
}
export interface CopyInfo { made: string; messages: number; entries: number; months: string[]; bank: string; lastMessage: string }

// ---------- is a stored value whole? ----------

/** What a value must look like: a test of its own, a list of one shape, or an object ("name?" may be missing, "*" is every name). */
type Shape = ((x: any) => boolean) | [Shape] | { [name: string]: Shape };
const fits = (x: any, s: Shape): boolean => (typeof s === 'function' ? s(x) : Array.isArray(s) ? Array.isArray(x) && x.every(y => fits(y, s[0]))
  : !!x && typeof x === 'object' && !Array.isArray(x) && Object.entries(s).every(([k, t]) => (k === '*' ? Object.values(x).every(y => fits(y, t)) : k.endsWith('?') ? x[k.slice(0, -1)] == null || fits(x[k.slice(0, -1)], t) : fits(x[k], t))));
const text = (x: unknown) => typeof x === 'string', amount = (x: unknown) => x == null || typeof x === 'number' /* no amount shows as none */, yes = (x: unknown) => typeof x === 'boolean';
const day = (x: unknown) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}/.test(x) && !isNaN(Date.parse(x.slice(0, 10))), month = (x: unknown) => typeof x === 'string' && /^\d{4}-\d{2}$/.test(x);
export const isTimeZone = (x: unknown) => { try { return text(x) && !!new Intl.DateTimeFormat('en', { timeZone: x as string }); } catch { return false; } };
// an account's id becomes a key in many places, and a plan is walked month by month
const id = (x: unknown) => typeof x === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/i.test(x), length = (x: unknown) => x == null || (typeof x === 'number' && x >= 0 && x <= 600);
/** A day of the month, or 0 for none. */
export const isMonthDay = (x: unknown) => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 31;
const names: Shape = x => text(x) || fits(x, [text]), owed: Shape = [{ date: day, merchant: text, left: amount }];
const STATE: Shape = {
  coverage: { '*': day }, anchors: [{ account: text, at: day, value: amount }], creditPlans: [{ merchant: text, total: amount, monthly: amount, months: length, billed: length, remaining: amount, 'first?': month }],
  carry: { open: owed, plans: [{ merchant: text, monthly: amount, months: length, billed: length, remaining: amount }], 'prepaid?': owed, 'cash?': { '*': [{ date: day, merchant: text, paid: amount }] } },
  'lastStatement?': { month, amount, minimumDue: amount, due: day, at: day }, 'incomplete?': [month], 'closing?': { '*': { value: amount, at: day } }, 'startedAt?': day, 'policy?': { 'salary?': amount, 'salaryParts?': [amount], 'salaryDays?': [x => isMonthDay(x)], 'oneOffThreshold?': amount },
  rules: {
    people: [{ label: text, as: text, match: names, 'tags?': [text], 'category?': text }],
    overrides: [{ date: day, amount, 'time?': text, 'label?': text, 'category?': text, 'type?': x => ['expense', 'income', 'transfer'].includes(x), 'oneOff?': yes }],
    // (a pattern with a long row of "*" takes forever to compare)
    'places?': [{ label: text, match: [text], 'category?': text, 'patterns?': [x => text(x) && x.length <= 200 && x.split(/\*+/).length <= 9], 'exact?': yes, 'amount?': amount, 'was?': text }],
    'groups?': [{ id: text, name: text, spending: yes, 'category?': text, entries: [{ date: day, amount, 'time?': text }] }],
    'householdCash?': [{ id: text, date: day, amount, 'items?': [{ date: day, merchant: text }], 'deposit?': { date: day, amount, 'time?': text } }],
    'installments?': [{ id: text, merchant: text, total: amount, months: length, monthly: amount, first: month, 'purchase?': { date: day, amount, 'time?': text }, 'category?': text, 'replaces?': text, 'paidOff?': day }],
    'apart?': [text], 'skipped?': [text], 'salaryFrom?': { name: text, 'least?': amount },
  },
};
const VALUES: Record<string, Shape> = {
  state: STATE,
  config: {
    'bank?': text, 'currency?': text, 'timeZone?': isTimeZone, 'widget?': {},
    'accounts?': [{ id, kind: x => x === 'current' || x === 'credit', name: text, short: text, numbers: [text], 'creditLimit?': amount, 'cycleStartDay?': amount, 'dueDay?': amount, 'yearlyFee?': { amount, month: amount } }],
    'household?': { 'who?': text, 'account?': text, 'categories?': [text] },
    'fees?': { 'instapay?': { 'percent?': amount, 'min?': amount, 'max?': amount }, 'otherBankAtm?': amount, 'foreignPercent?': amount, 'foreignMerchants?': [text], 'knownFees?': [{ amount, name: text }], 'cardInsurance?': amount },
    'guess?': { 'depositFrom?': amount, 'salaryFromDay?': amount, 'interestUpTo?': amount, 'smallCardFeeUnder?': amount }, 'prices?': { 'market?': text, 'hour?': amount, 'days?': [amount] },
  },
  budgets: { 'total?': amount, categories: { '*': amount } },
  holdings: { holdings: [{ symbol: text, shares: amount, avgCost: amount, 'market?': text, 'id?': text, 'kind?': x => (KINDS as readonly unknown[]).includes(x), 'paid?': amount, 'name?': text, 'currency?': text, 'purity?': amount, 'rate?': amount, 'until?': day }],
    prices: { '*': { price: amount, at: text, 'currency?': text } }, 'gaps?': { '*': { ratio: amount, at: day } } },
  subscriptions: { added: [{ id: text, name: text, amount, cadence: text, day: amount, 'month?': amount, 'match?': text, 'from?': day, 'added?': day, 'paid?': [{ due: day, on: day }], 'not?': [day] }], hidden: [text] },
  planned: [{ id: text, name: text, amount, date: day, added: day, 'paid?': day, 'not?': [day] }],
};
export const isState = (x: unknown) => fits(x, STATE);
/** A row of settings as it's stored: JSON, and for what every screen reads, of the right kind. */
export function isWhole(key: string, value: unknown): boolean {
  try { const v = JSON.parse(value as string); return Object.hasOwn(VALUES, key) ? fits(v, VALUES[key]) : true; } catch { return false; }
}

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
  if (!c.kv.every(r => Array.isArray(r) && str(r[0]) && (isPrivateKey(r[0]) || isWhole(r[0], r[1])))) throw damaged;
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
