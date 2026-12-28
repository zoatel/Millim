/** Personal rules (people, one-off labels). Stored in D1 (`state.rules`), editable from the web app. */
import type { Entry } from './build.ts';
import type { CashPayback } from './household.ts';
import type { ManualPlan } from './installments.ts';
import { categorize, cleanMerchant, tidyName } from '../categorize/merchants.ts';

export interface PersonRule {
  /** Name as it appears in InstaPay (any part of it; several spellings allowed, Arabic too). */
  match: string | string[];
  /**
   * wallet = your own wallet app (moving money, not spending)
   * family = parents and siblings (household paybacks, family income)
   * friend = trusted friend: money they send you is paying you back, not income
   * other  = a known person with no special treatment (their transfers stay income / spending)
   */
  as: 'wallet' | 'family' | 'friend' | 'other'; // other = just a name (renamed / merged), no effect on the money
  label: string;
  category?: string;                     // what money sent to them is usually for (wallets)
  tags?: string[];                       // your own labels: "uni", "work", "football"…
}

/** Fix one specific transaction: matched by day and amount. */
export interface Override {
  date: string;                          // YYYY-MM-DD
  time?: string;                         // HH:MM, when known: picks the right one of two same-day, same-amount entries
  amount: number;
  label?: string;
  category?: string;
  type?: Entry['type'];
  oneOff?: boolean;
  note?: string;
}

/**
 * Your name (and optionally category) for a place, applied to every transaction from it, past and future.
 * `match` holds the built-in names it covers (what the app called the place before), so several can merge into one.
 */
export interface PlaceRule {
  match: string[];
  label: string;
  category?: string;
  /**
   * Spellings the bank varies: "*TEST*CANTEEN*" catches "TEST CANTEEN 9" and "ANY TEST - CANTEEN 2".
   * `*` is anything; letters are compared without spaces, digits or punctuation, ignoring case.
   */
  patterns?: string[];
  exact?: boolean;                       // digits count too: "Test Canteen 4" as a place of its own, apart from the other numbers
  amount?: number;                       // only charges of exactly this amount (APPLE.COM at 999.99 = one subscription)
}

/**
 * Transactions you grouped for one reason ("Car deposit": five ATM withdrawals). A group is always a one-off and is
 * left out of the month's spending. `spending: false` means the money wasn't spent (kept as cash, moved, lent):
 * its entries become transfers. Entries are matched like overrides: by day, amount and, when known, the minute.
 */
export interface EntryGroup {
  id: string;
  name: string;
  spending: boolean;
  category?: string;                     // for spending groups: what it counts as (default: what each entry was)
  entries: { date: string; time?: string; amount: number }[];
}

export interface Rules { people: PersonRule[]; overrides: Override[]; places?: PlaceRule[]; groups?: EntryGroup[]; householdCash?: CashPayback[]; installments?: ManualPlan[]; apart?: string[] } // apart: places you said are not the same (similar.ts)

export const NO_RULES: Rules = { people: [], overrides: [], places: [] };

export const norm = (s: string) => s.toUpperCase().replace(/[^\p{L}]/gu, '');
/** Letters and digits: tells "Test Canteen 4" from "Test Canteen 9". */
export const normExact = (s: string) => s.toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
/** Names compared by their letters only: spaces, digits, punctuation and case don't matter. */
export const sameName = (a?: string, b?: string) => !!a && !!b && norm(a) === norm(b);

export function personFor(rules: Rules, name?: string): PersonRule | undefined {
  if (!name) return undefined;
  const n = norm(name);
  return rules.people.find(p => (Array.isArray(p.match) ? p.match : [p.match]).some(m => norm(m) && n.includes(norm(m))));
}

/** Categories an InstaPay transfer with a person can end up in (before netting / household). */
export const PERSON_CATEGORIES = new Set(['Received via InstaPay', 'Paid back by friends', 'Sent via InstaPay', 'Family', 'Wallet top-ups', 'Bills & Phone']);

/**
 * Classify one InstaPay transfer with a person by the CURRENT rules. Works from scratch on entries
 * that were classified before (e.g. frozen months), so adding or removing a friend re-classifies the past too.
 */
export function classifyPerson(e: Entry, rules: Rules): void {
  const name = e.counterparty ?? e.merchant;
  const incoming = e.direction ? e.direction === 'in' : e.type === 'income' || e.category === 'Paid back by friends' || (e.type === 'transfer' && e.merchant.startsWith('From '));
  const amount = Math.abs(e.amount);
  const who = personFor(rules, name);
  const display = who?.label ?? titleCase(name);
  if (incoming) {
    if (who?.as === 'wallet') Object.assign(e, { type: 'transfer', amount, category: 'Transfer', merchant: `From ${who.label}` });
    else if (who?.as === 'family') Object.assign(e, { type: 'income', amount, category: 'Family', merchant: display });
    else if (who?.as === 'friend') Object.assign(e, { type: 'expense', amount: -amount, category: 'Paid back by friends', merchant: display });
    else Object.assign(e, { type: 'income', amount, category: 'Received via InstaPay', merchant: display });
  } else {
    if (who?.as === 'wallet') Object.assign(e, { category: who.category ?? 'Wallet top-ups', merchant: `${who.label} top-up` });
    else if (who?.as === 'family') Object.assign(e, { category: 'Family', merchant: display });
    else Object.assign(e, { category: 'Sent via InstaPay', merchant: display });
  }
  if (who) e.needsReview = false;
}

/** Apply people rules to every InstaPay transfer that names a person. */
export function applyPeople(entries: Entry[], rules: Rules): number {
  let n = 0;
  for (const e of entries) {
    if (!e.counterparty || !PERSON_CATEGORIES.has(e.category) || e.source === 'fee') continue;
    classifyPerson(e, rules);
    n++;
  }
  return n;
}

// categories set later by the household / payback steps: a place rule never overwrites them
const DERIVED = new Set(['Household', 'Household payback', 'Paid back by friends']);

function placeIndex(rules: Rules): { byName: Map<string, PlaceRule>; exact: Map<string, PlaceRule> } {
  const byName = new Map<string, PlaceRule>(), exact = new Map<string, PlaceRule>();
  for (const r of rules.places ?? []) for (const m of r.match) if (r.exact || !norm(m)) exact.set(normExact(m), r); else byName.set(norm(m), r);
  return { byName, exact };
}

// a place without a rule of its own, worked out once per name
const known = new Map<string, { name: string; category: string }>();
/**
 * A place nobody has named yet: branch numbers go ("Test Canteen 9" and "Test - Canteen 2" are one place), and a chain
 * that Millim has learned since the month was closed gets its name and category.
 */
function plainPlace(e: Entry): void {
  if (e.source === 'inferred' || e.source === 'derived' || PERSON_CATEGORIES.has(e.category) && e.category !== 'Bills & Phone' || ['Cash', 'Bank Fees', 'Transfer'].includes(e.category)) return;
  const text = e.category === 'Uncategorized' ? e.raw ?? e.merchant : '', key = `${e.merchant}|${text}`;
  let k = known.get(key);
  if (!k) {
    const c = text ? categorize(text) : undefined, found = c && c.category !== 'Uncategorized';
    k = { name: tidyName(found ? c.name : e.merchant), category: found ? c.category : e.category };
    if (known.size > 5000) known.clear();
    known.set(key, k);
  }
  if (k.name !== e.merchant) { e.baseName = e.merchant; e.merchant = k.name; }
  if (text && k.category !== e.category) { e.baseCategory = e.category; e.category = k.category; e.needsReview = false; }
}

/**
 * Your names for places. Works from scratch every time (closed months are stored already renamed):
 * first back to the built-in name, then the current rules. Person transfers and fees are left alone.
 */
/** "*TEST*CANTEEN*" → a test on a name's letters. */
export function placePattern(p: string): RegExp {
  const parts = p.toUpperCase().replace(/[^\p{L}*]/gu, '').split('*').map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${parts.join('.*')}$`, 'u');
}
const amountOk = (r: PlaceRule, e: Entry) => r.amount === undefined || Math.abs(Math.abs(e.amount) - r.amount) < 0.01;

// the bank's text without its extras: a rule made before Millim knew a chain's name still finds it
const cleaned = new Map<string, string>();
function cleanText(raw: string): string {
  let n = cleaned.get(raw);
  if (n === undefined) { if (cleaned.size > 5000) cleaned.clear(); cleaned.set(raw, n = norm(cleanMerchant(raw))); }
  return n;
}

export function applyPlaces(entries: Entry[], rules: Rules): number {
  const { byName, exact } = placeIndex(rules);
  const patterns = (rules.places ?? []).flatMap(r => (r.patterns ?? []).map(p => ({ r, re: placePattern(p) })));
  let n = 0;
  for (const e of entries) {
    if (e.baseName !== undefined) { e.merchant = e.baseName; delete e.baseName; }
    if (e.baseCategory !== undefined) { if (!DERIVED.has(e.category)) e.category = e.baseCategory; delete e.baseCategory; }
    if (e.type !== 'expense' || e.counterparty || e.source === 'fee') continue;
    const name = norm(e.merchant);
    const r = [exact.get(normExact(e.merchant)), byName.get(name), e.raw && byName.size ? byName.get(cleanText(e.raw)) : undefined].find(x => x && amountOk(x, e)) ?? patterns.find(x => x.re.test(name) && amountOk(x.r, e))?.r;
    if (!r) { if (!e.fixBase) plainPlace(e); continue; }
    e.baseName = e.merchant;
    e.merchant = r.label;
    if (r.category && r.category !== e.category && !DERIVED.has(e.category)) {
      e.baseCategory = e.category;
      e.category = r.category;
      if (e.category !== 'Uncategorized') e.needsReview = false;
    }
    n++;
  }
  return n;
}

const fixKey = (o: Override) => `${o.date}|${o.time ?? ''}|${o.amount}`;
/**
 * Closed months are stored with your fixes in them. When a fix is gone from the rules (you undid it), its entry goes
 * back to how it was. Run before the other rules. Entries that later became part of a payback or a settled pair stay.
 */
export function undoFixes(entries: Entry[], rules: Rules): number {
  const kept = new Set((rules.overrides ?? []).map(fixKey));
  let n = 0;
  for (const e of entries) {
    const b = e.fixBase;
    if (!b || kept.has(b.key) || Math.abs(e.amount - b.amount) > 0.005 || ['Household payback', 'Settled with people'].includes(e.category)) continue;
    e.type = b.type; e.merchant = b.merchant; e.category = b.category; e.needsReview = b.needsReview;
    if (b.oneOff === undefined) delete e.oneOff; else e.oneOff = b.oneOff;
    if (b.note === undefined) delete e.note; else e.note = b.note;
    delete e.fixBase; delete e.baseName; delete e.baseCategory; delete e.group; delete e.groupName; delete e.groupBase;
    n++;
  }
  return n;
}

export function applyOverrides(entries: Entry[], rules: Rules): number {
  let n = 0;
  const places = placeIndex(rules);
  const used = new Set<Entry>();
  // overrides with a time first, so an older time-less one can't take their entry
  const list = [...(rules.overrides ?? [])].sort((a, b) => Number(!!b.time) - Number(!!a.time));
  for (const o of list) {
    const candidates = entries.filter(x => !used.has(x) && x.source !== 'fee' && x.merchant !== 'InstaPay fee' && x.date.slice(0, 10) === o.date && Math.abs(Math.abs(x.amount) - o.amount) < 0.01);
    const e = (o.time && candidates.find(x => x.date.slice(11, 16) === o.time)) || candidates[0];
    if (!e) continue;
    used.add(e);
    // the entry before this fix (kept from the first time: a closed month already has the fix in it)
    if (e.fixBase) e.fixBase.key = fixKey(o);
    else e.fixBase = { key: fixKey(o), type: e.type, amount: e.amount, merchant: e.baseName ?? e.merchant, category: e.baseCategory ?? e.category, needsReview: e.needsReview,
      ...(e.oneOff !== undefined ? { oneOff: e.oneOff } : {}), ...(e.note !== undefined ? { note: e.note } : {}) };
    // a name you gave one entry can itself be covered by a place rule ("The bakery" → "Corner Bakery")
    const place = o.label && e.type === 'expense' && !e.counterparty ? places.exact.get(normExact(o.label)) ?? places.byName.get(norm(o.label)) : undefined;
    if (place) {
      e.baseName = o.label; e.merchant = place.label;
      if (!o.category && place.category && place.category !== e.category && !DERIVED.has(e.category)) { e.baseCategory ??= e.category; e.category = place.category; }
    } else if (o.label) e.merchant = o.label;
    if (o.category) e.category = o.category;
    if (o.type) e.type = o.type;
    if (o.oneOff !== undefined) e.oneOff = o.oneOff;
    if (o.note) e.note = o.note;
    e.needsReview = false;
    n++;
  }
  return n;
}

/** Take entries out of their groups, back to how they were (closed months are stored already grouped). */
export function undoGroups(entries: Entry[]): void {
  for (const e of entries) if (e.groupBase) {
    e.type = e.groupBase.type; e.category = e.groupBase.category;
    if (e.groupBase.oneOff === undefined) delete e.oneOff; else e.oneOff = e.groupBase.oneOff;
    delete e.groupBase; delete e.group; delete e.groupName;
  }
}

/** Put grouped entries in their group. Works from scratch. */
export function applyGroups(entries: Entry[], rules: Rules): number {
  undoGroups(entries);
  let n = 0;
  const used = new Set<Entry>();
  for (const g of rules.groups ?? []) for (const k of g.entries) {
    const candidates = entries.filter(x => !used.has(x) && x.source !== 'fee' && x.merchant !== 'InstaPay fee' && x.date.slice(0, 10) === k.date && Math.abs(Math.abs(x.amount) - k.amount) < 0.01);
    const e = (k.time && candidates.find(x => x.date.slice(11, 16) === k.time)) || candidates[0];
    if (!e) continue;
    used.add(e);
    e.groupBase = { type: e.type, category: e.category, ...(e.oneOff !== undefined ? { oneOff: e.oneOff } : {}) };
    e.group = g.id; e.groupName = g.name; e.oneOff = true; e.needsReview = false;
    if (!g.spending) e.type = 'transfer';
    else if (g.category) e.category = g.category;
    n++;
  }
  return n;
}

function titleCase(s: string) {
  return s.toLowerCase().replace(/\b\p{L}/gu, c => c.toUpperCase()).trim();
}
