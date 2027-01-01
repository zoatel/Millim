/** Personal rules (people, one-off labels). Stored in D1 (`state.rules`), editable from the web app. */
import type { Entry } from './build.ts';
import type { CashPayback } from './household.ts';
import type { ManualPlan } from './installments.ts';
import { PLAIN } from '../categorize/chains.ts';
import { categorize, cleanMerchant, isChain, ownText, titleCase } from '../categorize/merchants.ts';
import { shownName } from '../categorize/names.ts';
import { household } from '../config.ts';
import type { PayFrom } from './salary.ts';

export interface PersonRule {
  /** Name as it appears in InstaPay (the start of it is enough; several spellings allowed, Arabic too). */
  match: string | string[];
  /**
   * wallet = your own wallet app (moving money, not spending)
   * family = parents and siblings (household paybacks, family income)
   * friend = trusted friend: money they send you is paying you back, not income
   * own    = your account at another bank (money you move, not spending or income)
   * other  = a known person with no special treatment (their transfers stay income / spending)
   */
  as: 'wallet' | 'family' | 'friend' | 'own' | 'other'; // other = just a name (renamed / merged), no effect on the money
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
  by?: 'ai';                             // sorted by Millim, not by you (src/categorize/ai.ts). Changing anything makes it yours
  maybe?: string[];                      // ...and when it couldn't tell: what it might be
  named?: number;                        // its name was cleaned by this version of the cleaning (NAMING in ai.ts), or typed by you: it stays
  was?: string;                          // the category the AI gave it, when you changed that: for the report (src/report.ts)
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

export interface Rules { people: PersonRule[]; overrides: Override[]; places?: PlaceRule[]; groups?: EntryGroup[]; householdCash?: CashPayback[]; installments?: ManualPlan[]; apart?: string[]; skipped?: string[]; salaryFrom?: PayFrom } // skipped: names you didn't want to be asked about (who.ts); salaryFrom: who pays you, when the bank doesn't say (salary.ts); apart: places you said are not the same (similar.ts)

export const NO_RULES: Rules = { people: [], overrides: [], places: [] };

export const norm = (s: string) => s.toUpperCase().replace(/[^\p{L}]/gu, '');
/** Letters and digits: tells "Test Canteen 4" from "Test Canteen 9". */
export const normExact = (s: string) => s.toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
/** Names compared by their letters only: spaces, digits, punctuation and case don't matter. */
export const sameName = (a?: string, b?: string) => !!a && !!b && norm(a) === norm(b);

// ---------- people's names, as the bank writes them ----------
// What a transfer was for can follow the name on a statement ("TEST PERSON NAME نفقات المعيشة"): it isn't part of the name
const PURPOSE = /\s(?:-\s*)?(?:نفقات|مصاريف|تبرعات|living exp|donations?\b).*$/iu;
/** A name without the transfer's purpose. */
export const bareName = (name: string) => name.replace(PURPOSE, '').trim();
/** A person's name by its letters; the spellings of one Arabic letter count as the same (أحمد and احمد, هبة and هبه). */
export const nameLetters = (name: string) => norm(bareName(name)).replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ـ/g, '');

interface BankName { text: string; ends: Set<number>; cut: boolean; short: boolean }   // its letters, where its words end, and whether the bank may have cut it
const CUT_FROM = 19, CUT_AT = [19, 20, 22, 23];                       // the bank cuts names at 20 or 23 characters (one less when that's a space)
/** Is this name as long as the bank lets one be? Then its last word may be only the beginning of one. */
export const mayBeCut = (name: string) => CUT_AT.includes(bareName(name).length);
const bankNames = new Map<string, BankName>();
function bankName(raw: string): BankName {
  let n = bankNames.get(raw);
  if (!n) {
    const ends = new Set<number>(), name = bareName(raw); let text = '';
    for (const w of name.split(/[^\p{L}]+/u)) ends.add((text += nameLetters(w)).length);
    if (bankNames.size > 5000) bankNames.clear();
    bankNames.set(raw, n = { text, ends, cut: name.length >= CUT_FROM, short: CUT_AT.includes(name.length) });
  }
  return n;
}

/**
 * Whose name is it? A person is known by how their name starts: "TEST FRIEND" is also "TEST FRIEND NAME A", but not
 * "SOMEONE TEST FRIEND" (a child's name ends with the parent's) and not "TEST FRIENDLY". When two people fit, the longer
 * name wins, whichever was added first. A statement cuts the names its messages give in full, so a cut name is also the
 * person whose name goes on from there, when that's only one.
 */
export function personFor(rules: Rules, name?: string): PersonRule | undefined {
  if (!name) return undefined;
  const n = bankName(name);
  let best: PersonRule | undefined, length = 0; const goesOn = new Set<PersonRule>();
  for (const p of rules.people) for (const m of Array.isArray(p.match) ? p.match : [p.match]) {
    const { text, cut } = bankName(m);
    if (text.length > length && n.text.startsWith(text) && (cut || n.ends.has(text.length))) { best = p; length = text.length; }
    else if (n.short && text.length > n.text.length && text.startsWith(n.text)) goesOn.add(p);
  }
  return goesOn.size && length < n.text.length ? (goesOn.size === 1 ? [...goesOn][0] : undefined) : best;
}

/** Categories an InstaPay transfer with a person can end up in (before netting / household). */
export const PERSON_CATEGORIES = new Set(['Received via InstaPay', 'Paid back by friends', 'Sent via InstaPay', 'Family', 'Wallet top-ups', 'Bills & Phone']);

/** "To my other account" */
export const toOwn = (label: string) => `To ${label.replace(/^My /, 'my ')}`;
/**
 * Classify one InstaPay transfer with a person by the CURRENT rules. Works from scratch on entries
 * that were classified before (e.g. frozen months), so adding or removing a friend re-classifies the past too.
 */
export function classifyPerson(e: Entry, rules: Rules): void {
  const name = e.counterparty ?? e.merchant;
  const incoming = e.direction ? e.direction === 'in' : e.type === 'income' || e.category === 'Paid back by friends' || (e.type === 'transfer' && e.merchant.startsWith('From '));
  const amount = Math.abs(e.amount);
  const who = personFor(rules, name);
  const display = who?.label ?? titleCase(bareName(name));
  if (incoming) {
    if (who?.as === 'wallet' || who?.as === 'own') Object.assign(e, { type: 'transfer', amount, category: 'Transfer', merchant: `From ${who.as === 'own' ? who.label.replace(/^My /, 'my ') : who.label}` });
    else if (who?.as === 'family') Object.assign(e, { type: 'income', amount, category: 'Family', merchant: display });
    else if (who?.as === 'friend') Object.assign(e, { type: 'expense', amount: -amount, category: 'Paid back by friends', merchant: display });
    else Object.assign(e, { type: 'income', amount, category: 'Received via InstaPay', merchant: display });
  } else {
    if (e.type === 'transfer' && e.category === 'Transfer') e.type = 'expense';   // it was your own account until now
    if (who?.as === 'own') Object.assign(e, { type: 'transfer', amount, category: 'Transfer', merchant: toOwn(who.label) });
    else if (who?.as === 'wallet') Object.assign(e, { category: who.category ?? 'Wallet top-ups', merchant: `${who.label} top-up` });
    else if (who?.as === 'family') Object.assign(e, { category: 'Family', merchant: display });
    else Object.assign(e, { category: 'Sent via InstaPay', merchant: display });
  }
  if (who) e.needsReview = false;
}

/** Was this classified by a people rule, or by nothing yet? (Not a payback, a settled pair, or shared shopping.) */
const byPerson = (e: Entry) => PERSON_CATEGORIES.has(e.category) ? !e.merchant.endsWith(' (paid back)')
  : e.direction === 'out' && e.merchant.endsWith(' top-up') || (e.category === 'Transfer' && e.merchant.startsWith(e.direction === 'out' ? 'To ' : 'From '));   // your own wallets and accounts
/** Apply people rules to every InstaPay transfer that names a person. */
export function applyPeople(entries: Entry[], rules: Rules): number {
  let n = 0;
  for (const e of entries) {
    if (!e.counterparty || e.source === 'fee') continue;
    const b = e.fixBase, was = b ? { ...e, type: b.type, amount: b.amount, merchant: b.merchant, category: b.category } : e;
    if (!byPerson(was)) continue;
    classifyPerson(was, rules);
    if (b) {                                               // a closed month's fix: it only says what it changed, the rest follows the person
      if (e.type === b.type) { e.type = was.type; e.amount = was.amount; }
      if (e.merchant === b.merchant) e.merchant = was.merchant;
      if (e.category === b.category) e.category = was.category;
      Object.assign(b, { type: was.type, amount: was.amount, merchant: was.merchant, category: was.category });
    }
    n++;
  }
  return n;
}

// categories set later by the household / payback steps: a place rule never overwrites them
const DERIVED = new Set(['Household', 'Household payback', 'Paid back by friends']);

interface PlaceIndex { exact: Map<string, PlaceRule>; byName: Map<string, PlaceRule>; patterns: { r: PlaceRule; re: RegExp }[] }
function placeIndex(places: PlaceRule[]): PlaceIndex {
  const byName = new Map<string, PlaceRule>(), exact = new Map<string, PlaceRule>();
  for (const r of places) for (const m of r.match) if (r.exact || !norm(m)) exact.set(normExact(m), r); else byName.set(norm(m), r);
  return { byName, exact, patterns: places.flatMap(r => (r.patterns ?? []).map(p => ({ r, re: placePattern(p) }))) };
}

// a place without a rule of its own, worked out once per name, text and category
const known = new Map<string, { name: string; category: string }>();
/**
 * A place nobody has named yet: what the bank added to its name goes (names.ts), branch numbers too ("Test Canteen 9" and
 * "Test - Canteen 2" are one place), and a chain
 * that Millim has learned since the month was closed gets its name and category. Whether it needs a review only changes
 * with its category.
 */
function plainPlace(e: Entry): void {
  if (e.source === 'inferred' || e.source === 'derived' || PERSON_CATEGORIES.has(e.category) && e.category !== 'Bills & Phone' || ['Cash', 'Bank Fees', 'Transfer'].includes(e.category)) return;
  const open = e.category === 'Uncategorized';
  if (!open && isChain(e.merchant) && !(e.merchant in PLAIN)) return;
  const text = e.raw ?? e.merchant, key = `${e.merchant}|${text}|${e.category}`;
  let k = known.get(key);
  if (!k) {
    // (a name that came from the bank's text is read again: the bank cuts names, and Millim has learned to clean them better)
    const c = categorize(text), learned = open && c.category !== 'Uncategorized';
    // what has a category already only takes the chain's name, when it's a chain of that category ("Costa Test Branch" → "Costa")
    const chain = isChain(c.name) && (open || c.category === e.category || (e.category === 'Household' && household().categories.includes(c.category)));
    k = { name: shownName(learned || chain || (open && e.raw && textNames(e.raw).includes(norm(e.merchant))) ? c.name : e.merchant, e.raw), category: learned ? c.category : e.category };
    if (known.size > 5000) known.clear();
    known.set(key, k);
  }
  if (k.name !== e.merchant) { e.baseName = e.merchant; e.merchant = k.name; }
  if (k.category !== e.category) { e.baseCategory = e.category; e.category = k.category; e.needsReview = false; }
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

/** The bank's text without its extras, as Millim cleaned it at first and as it does now: a rule or a subscription made before it knew a chain's name still finds the place. */
const cleaned = new Map<string, string[]>();
export function textNames(raw: string): string[] {
  let n = cleaned.get(raw);
  if (!n) { if (cleaned.size > 5000) cleaned.clear(); cleaned.set(raw, n = [...new Set([norm(cleanMerchant(raw)), norm(ownText(raw))])].filter(Boolean)); }
  return n;
}
/** A card's messages carry only the first letters of the name its statement prints: a rule made from a message still finds the place once the month is closed. */
const CUT = 15;
export function applyPlaces(entries: Entry[], rules: Rules): number {
  const all = rules.places ?? [], any = placeIndex(all.filter(r => r.amount === undefined));
  const priced = all.filter(r => r.amount !== undefined).map(r => ({ r, by: placeIndex([r]) }));   // one price at a place says more than the place
  // a cleaned name that's one of a rule's: the same place, when what it counts as agrees
  const clean = new Map<string, PlaceRule | null>();
  for (const r of all) if (r.amount === undefined && !r.exact) for (const n of new Set([...r.match, ...(r.by ? [r.label] : [])].map(norm))) if (n) clean.set(n, clean.has(n) && clean.get(n) !== r ? null : r);
  const find = (by: PlaceIndex, e: Entry, names: string[]): PlaceRule | undefined => {
    const exact = by.exact.get(normExact(e.merchant)); if (exact) return exact;
    for (const n of names) { const r = by.byName.get(n); if (r) return r; }
    const r = by.patterns.find(x => names.some(n => x.re.test(n)))?.r; if (r || !e.raw || e.raw.length <= CUT || !by.byName.size) return r;
    for (const n of textNames(e.raw.slice(0, CUT))) { const r = by.byName.get(n); if (r) return r; }
  };
  let n = 0;
  for (const e of entries) {
    if (e.baseName !== undefined) { e.merchant = e.baseName; delete e.baseName; }
    if (e.baseCategory !== undefined) { if (!DERIVED.has(e.category)) e.category = e.baseCategory; delete e.baseCategory; }
    if (e.type !== 'expense' || e.counterparty || e.source === 'fee') continue;
    const names = [norm(e.merchant), ...(e.raw && all.length ? textNames(e.raw) : [])];
    let r = priced.find(x => Math.abs(Math.abs(e.amount) - x.r.amount!) < 0.01 && find(x.by, e, names))?.r ?? find(any, e, names);
    if (!r) {
      if (e.fixBase && e.merchant !== e.fixBase.merchant) continue;   // (a name you gave one entry stays as you wrote it)
      plainPlace(e); r = clean.get(norm(e.merchant)) ?? undefined;
      if (!r || (r.category && r.category !== e.category && e.category !== 'Uncategorized')) continue;
    }
    e.baseName ??= e.merchant;
    e.merchant = r.label;
    if (r.category && r.category !== e.category && !DERIVED.has(e.category)) {
      e.baseCategory ??= e.category;
      e.category = r.category;
      if (e.category !== 'Uncategorized') e.needsReview = false;
    }
    n++;
  }
  return n;
}

// ---------- fixes and groups: which entry is each one about? ----------
type About = { date: string; time?: string; amount: number };
const minuteOf = (e: Entry) => e.date.slice(11, 16);
const minutes = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
/**
 * A fix knows its entry by day, amount and, when the entry had one, the minute. Each entry is taken once, the surest first:
 * the one that has this fix already (`had`: a closed month), the same minute, a line without a time (a statement line that
 * never had a message). A fix without a time was made on such a line, or before fixes kept the time: then any entry of that
 * day will do. A minute that belongs to no entry is never given to one of another hour: that's a different payment.
 */
function pair<T extends About>(list: T[], entries: Entry[], had?: (x: T, e: Entry) => boolean): Map<T, Entry> {
  const out = new Map<T, Entry>(), days = new Map<string, Entry[]>(list.map(x => [x.date, []]));
  if (!list.length) return out;
  for (const e of entries) if (e.source !== 'fee' && e.merchant !== 'InstaPay fee') days.get(e.date.slice(0, 10))?.push(e);
  for (const d of days.values()) d.sort((a, b) => Number(a.category === 'Bank Fees') - Number(b.category === 'Bank Fees'));   // a payment before a fee of the same amount
  const used = new Set<Entry>(), left = new Set(list);
  const take = (fits: (x: T, e: Entry) => boolean) => { for (const x of left) {
    const e = days.get(x.date)!.find(y => !used.has(y) && Math.abs(Math.abs(y.amount) - x.amount) < 0.01 && fits(x, y));
    if (e) { out.set(x, e); used.add(e); left.delete(x); }
  } };
  if (had) take(had);
  take((x, e) => !!x.time && minuteOf(e) === x.time);
  take((x, e) => !x.time && !minuteOf(e));
  take((x, e) => !!x.time && !minuteOf(e));
  take(x => !x.time);
  for (const d of [1, 2]) take((x, e) => Math.abs(minutes(x.time!) - minutes(minuteOf(e))) === d);   // the time inside the message, and the time it arrived
  return out;
}

const fixAbout = (o: Override) => `${o.date}|${o.time ?? ''}|${o.amount}`;   // how months closed before 2027 wrote it
const fixKey = (o: Override) => `${fixAbout(o)}|${o.category ?? ''}|${o.type ?? ''}|${o.oneOff ?? ''}|${o.label ?? ''}|${o.note ?? ''}`;
const hasFix = (o: Override, e: Entry) => !!e.fixBase && (e.fixBase.key === fixKey(o) || e.fixBase.key === fixAbout(o));
// what an entry became after your fix, while its month was closed: part of a payback, or of a settled pair
const SETTLED = new Set(['Household payback', 'Settled with people']);
/** An entry as it was before its fix. */
export function undoFix(e: Entry): void {
  const b = e.fixBase!;
  e.type = b.type; e.amount = b.amount; e.merchant = b.merchant; e.category = b.category; e.needsReview = b.needsReview;
  if (b.oneOff === undefined) delete e.oneOff; else e.oneOff = b.oneOff;
  if (b.note === undefined) delete e.note; else e.note = b.note;
  delete e.fixBase; delete e.baseName; delete e.baseCategory; delete e.group; delete e.groupName; delete e.groupBase;
}
/**
 * Closed months are stored with your fixes in them. When a fix is gone from the rules, or says something else now, its
 * entry goes back to how it was. Run before the other rules. Entries that later became part of a payback or a settled
 * pair stay.
 */
export function undoFixes(entries: Entry[], rules: Rules): number {
  const kept = new Set((rules.overrides ?? []).flatMap(o => [fixKey(o), fixAbout(o)]));
  let n = 0;
  for (const e of entries) {
    const b = e.fixBase;
    if (!b || kept.has(b.key) || Math.abs(Math.abs(e.amount) - Math.abs(b.amount)) > 0.005 || SETTLED.has(e.category)) continue;
    undoFix(e);
    n++;
  }
  return n;
}

/** Your fixes, each on its entry. `done`: the ones already used on other entries. Says which entry each one found. */
export function applyOverrides(entries: Entry[], rules: Rules, done?: Map<Override, Entry>): Map<Override, Entry> {
  const list = (rules.overrides ?? []).filter(o => !done?.has(o)), found = pair(list, entries, hasFix);
  const places = placeIndex(rules.places ?? []);
  for (const [o, e] of found) {
    // a closed month: what the fix led to stays (a payback, a settled pair, shared shopping)
    if (SETTLED.has(e.category)) continue;
    const shared = e.category === 'Household' && hasFix(o, e) && !!o.category && household().categories.includes(o.category);
    // the entry before this fix (kept from the first time: a closed month already has the fix in it)
    e.fixBase ??= { key: fixKey(o), type: e.type, amount: e.amount, merchant: e.baseName ?? e.merchant, category: e.baseCategory ?? e.category, needsReview: e.needsReview,
      ...(e.oneOff !== undefined ? { oneOff: e.oneOff } : {}), ...(e.note !== undefined ? { note: e.note } : {}) };
    // a name you gave one entry can itself be covered by a place rule ("The bakery" → "Corner Bakery")
    const place = o.label && e.type === 'expense' && !e.counterparty ? places.exact.get(normExact(o.label)) ?? places.byName.get(norm(o.label)) : undefined;
    if (place) {
      e.baseName = o.label; e.merchant = place.label;
      if (!o.category && place.category && place.category !== e.category && !DERIVED.has(e.category)) { e.baseCategory ??= e.category; e.category = place.category; }
    } else if (o.label) e.merchant = o.label;
    if (o.category && !shared) e.category = o.category;
    // money in is income, or spending that came back (negative); an income or a transfer is never negative
    if (o.type) { e.amount = o.type !== 'expense' ? Math.abs(e.amount) : e.type === 'income' ? -e.amount : e.amount; e.type = o.type; }
    if (o.oneOff !== undefined) e.oneOff = o.oneOff;
    if (o.note) e.note = o.note;
    e.needsReview = false;
  }
  return found;
}

/** Take entries out of their groups, back to how they were (closed months are stored already grouped). */
export function undoGroups(entries: Entry[]): void {
  for (const e of entries) if (e.groupBase) {
    e.type = e.groupBase.type; e.category = e.groupBase.category;
    if (e.groupBase.oneOff === undefined) delete e.oneOff; else e.oneOff = e.groupBase.oneOff;
    delete e.groupBase; delete e.group; delete e.groupName;
  }
}

/** Put grouped entries in their group. Works from scratch. `done`: entries of groups already found elsewhere; the ones found here are added. */
export function applyGroups(entries: Entry[], rules: Rules, done = new Set<About>()): number {
  undoGroups(entries);
  const groupOf = new Map<About, EntryGroup>((rules.groups ?? []).flatMap(g => g.entries.map(k => [k, g] as const)));
  const found = pair([...groupOf.keys()].filter(k => !done.has(k)), entries);
  for (const [k, e] of found) {
    const g = groupOf.get(k)!;
    done.add(k);
    e.groupBase = { type: e.type, category: e.category, ...(e.oneOff !== undefined ? { oneOff: e.oneOff } : {}) };
    e.group = g.id; e.groupName = g.name; e.oneOff = true; e.needsReview = false;
    if (!g.spending) e.type = 'transfer';
    else if (g.category && !(e.category === 'Household' && household().categories.includes(g.category))) e.category = g.category;   // (shared shopping of a closed month stays shared)
  }
  return found.size;
}
