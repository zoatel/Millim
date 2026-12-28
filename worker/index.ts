/**
 * Millim — personal spending tracker API (Cloudflare Worker + D1). The web app is served from public/.
 *
 *   POST /api/sms       { text, receivedAt? }            ← iOS Shortcut, on every bank SMS
 *   POST /api/sms/<key> { text }                          ← the same, from the ready-made shortcut: its private link, no token
 *   GET  /api/phone     · POST /api/phone                 ← that link { link } · a new one (the old one stops working)
 *   GET  /api/summary                                     ← widget, web app overview (cached)
 *   GET  /api/history                                     ← every month: spending, income, categories (cached)
 *   GET  /api/entries?month=YYYY-MM                       ← one month, newest first
 *   GET  /api/review                                      ← entries waiting for a decision
 *   POST /api/review    { date, amount, category, label?, type?, oneOff?, remove? }   ← fix one entry
 *   POST /api/anchor    { account, value, at? }           ← a balance you read in the CIB app
 *   GET  /api/people                                      ← people (with their names and totals) + unknown names
 *   POST /api/people    { label, as, match, tags?, category?, previousLabel? }        ← add, change, rename
 *   POST /api/people/merge { into, from: [label or bank name, …] }                    ← one person, many names
 *   DELETE /api/people?label=…
 *   GET  /api/places                                      ← every place you paid, with its names and your rule
 *   POST /api/places    { label, names? | add?, category?, previousLabel? } · DELETE ?label=…   ← your name for a place, everywhere
 *   POST /api/places    { places: [the same, …] } · POST /api/places/apart { key }   ← several at once · two places that aren't the same
 *   GET  /api/budgets   · POST /api/budgets { category | "total", amount | null }   ← monthly limits
 *   GET  /api/weekly                                      ← the Sunday summary (for a scheduled Shortcut)
 *   GET  /api/subscriptions                               ← recurring charges (found + added by you), with fees
 *   POST /api/subscriptions { id?, name, amount, cadence, day, month?, fx? } · DELETE ?id=…   ← add / change / remove yours
 *   POST /api/subscriptions/hide { name, hidden }         ← hide a found one that isn't a subscription
 *   POST /api/prices/refresh                              ← fetch share prices now (also runs daily after the EGX closes)
 *   POST /api/holdings  { symbol, market?, shares, avgCost, price? }  · DELETE /api/holdings?symbol=…
 *   GET  /api/close/inputs                                ← everything the browser needs to close months
 *   POST /api/close/commit                                ← the closed months it computed (see web/src/screens/Statements.tsx)
 *   POST /api/household/cash { amount, items?, deposit?, note? } · DELETE ?id=…   ← the household paid you back in cash
 *   GET  /api/household/deposits                          ← recent cash deposits a payback can be linked to
 *   GET  /api/groups · POST /api/groups { id?, name, spending, category?, entries: [{ date, amount }] } · DELETE ?id=…   ← grouped one-offs
 *   GET  /api/card                                        ← the credit card: what's due, the next bill so far, installments
 *   GET  /api/card/purchases                              ← card payments an installment plan can belong to
 *   POST /api/card/plans { id?, merchant, total, months, monthly, first, purchase?, replaces?, paidOff?, spread? } · DELETE ?id=…   ← your installments
 *   GET  /api/copy                                        ← a copy of your data: how much there is, and a stamp that changes with it
 *   GET  /api/copy/rows?part=sms|entries|kv&after=…       ← its rows, a page at a time · POST /api/copy/done (remembers when)
 *   POST /api/restore   { id, part, n, rows }             ← one piece of a copy, set aside · POST /api/restore/commit { id, counts, lastMessage }   ← swap it in
 *   GET  /api/update    · POST /api/update { hook? }       ← can it update itself { ready } · have Cloudflare deploy the newest version (scripts/deploy.mjs)
 *   GET  /api/config · POST /api/config { bank?, timeZone?, accounts? }   ← your bank, time zone and accounts (Settings → Accounts)
 *   GET  /api/settings · POST /api/settings { salary?, oneOffThreshold? }    ← your money rules + the app's status
 *   POST /api/pair · GET /api/pair                        ← a one-time code to sign in another device { code, until } · is it still unused { open }
 *   GET  /api/health                                      (no auth)
 *
 *   GET  /api/setup                                       (no auth) how this install is signed in to: { password, token }
 *   POST /api/setup { password } or { code }              (no auth) → { token }: a new token for this device
 *
 * Every other /api request needs `Authorization: Bearer <token>`: the Worker secret API_TOKEN, or a token made with the
 * setup password. The shortcut's private link is the exception: it can deliver a message, and nothing else.
 */
import { parseCib } from '../src/parser/cib.ts';
import { computeLive, missingDays, windowStart, type LiveState, type LiveResult, type WindowSms } from '../src/live/compute.ts';
import { valuePositions, type Holding, type Price } from '../src/assets/holdings.ts';
import type { Entry } from '../src/ledger/build.ts';
import { undoFixes, undoGroups, applyGroups, applyOverrides, applyPeople, applyPlaces, norm, normExact, personFor, sameName, type EntryGroup, type Override, type PersonRule, type PlaceRule, type Rules } from '../src/ledger/rules.ts';
import { computeStats, STATS_VERSION, type Stats } from '../src/live/stats.ts';
import { detectSubscriptions, trackCharges } from '../src/ledger/subscriptions.ts';
import { applyCashDeposits, type CashPayback } from '../src/ledger/household.ts';
import { applySpread, monthsBetween, statementOf, type ManualPlan } from '../src/ledger/installments.ts';
import { categorize, CATEGORIES, withoutCodes } from '../src/categorize/merchants.ts';
import { samePlaces } from '../src/ledger/similar.ts';
import { fxOf } from '../src/ledger/fees.ts';
import { accountOf } from '../src/ledger/accounts.ts';
import { FORMAT, PARTS, PRIVATE_KEYS, PRIVATE_PREFIXES, type Part } from '../src/backup.ts';
import { DEPLOY_HOOK } from '../src/version.ts';
import { isSetUp, accountById, config, cur, hasCard, household, idOf, owedBy, useConfig, type AppConfig } from '../src/config.ts';
import { POLICY } from '../src/ledger/policy.ts';

export interface Env {
  DB: D1Database; ASSETS: Fetcher;
  /** An install set up by hand: the one token, as a Worker secret. */
  API_TOKEN?: string;
  /** An install made with the Deploy button: the password chosen there. It creates the tokens (src: auth, below). */
  SETUP_PASSWORD?: string;
}
interface Holdings { holdings: Holding[]; prices: Record<string, Price> }
/** Monthly limits you set. `total`, when set, replaces the usual month as the month's target. */
interface Budgets { total?: number | null; categories: Record<string, number> }
/** Subscriptions you add yourself (paid in cash, by another card, or just to keep an eye on). */
interface ManualSub { id: string; name: string; amount: number; cadence: 'monthly' | 'yearly'; day: number; month?: number; fx?: boolean; match?: string }
interface SubPrefs { added: ManualSub[]; hidden: string[] }

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const r2 = (n: number) => Math.round(n * 100) / 100;
// Intl formatters are expensive to create: build them once per isolate.
const FMT2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const FMT0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
// local wall-clock time in the time zone from the app's setup (built once per time zone: Intl formatters are expensive)
const CLOCKS = new Map<string, Intl.DateTimeFormat>();
const clock = () => {
  const tz = config().timeZone;
  let f = CLOCKS.get(tz);
  if (!f) CLOCKS.set(tz, f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }));
  return f;
};
const egp = (n: number) => FMT2.format(Math.abs(n));
const egp0 = (n: number) => FMT0.format(Math.round(n));
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
/** For the iOS Shortcut: besides `notify`, flat `title` / `body` / `message` strings (nested dictionaries are fragile in Shortcuts). */
const smsReply = (data: Record<string, unknown> & { notify?: { title: string; body: string } | null }, status = 200) =>
  json({ ...data, title: data.notify?.title ?? null, body: data.notify?.body ?? null, message: data.notify ? `${data.notify.title}\n${data.notify.body}` : null }, status);

/** Cairo wall-clock time, YYYY-MM-DDTHH:MM:SS (that's how every date in the ledger is stored). */
function cairo(d = new Date()): string {
  const p = Object.fromEntries(clock().formatToParts(d).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}
function toCairo(s?: string): string {
  if (!s) return cairo();
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s.trim())) { const d = new Date(s); if (!isNaN(+d)) return cairo(d); }
  const m = s.trim().match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)/);
  return m ? `${m[1]}T${m[2].length === 5 ? m[2] + ':00' : m[2]}` : cairo();
}
async function hash(s: string): Promise<string> {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].slice(0, 12).map(x => x.toString(16).padStart(2, '0')).join('');
}

// ---------- signing in ----------

/** Tokens made with the setup password. Only their hashes are kept. Five wrong passwords lock it for 15 minutes. */
interface Auth { tokens: { hash: string; at: string }[]; wrong?: number; lockedUntil?: number }
const MAX_TOKENS = 10, MAX_WRONG = 5, LOCK_MS = 15 * 60_000, MIN_PASSWORD = 10;
const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(x => x.toString(16).padStart(2, '0')).join('');
/** Compared as hashes, so the time it takes says nothing about how much matched. */
const same = async (a: string, b: string) => { const [x, y] = await Promise.all([sha(a), sha(b)]); let d = 0; for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i); return d === 0; };

async function signedIn(env: Env, req: Request): Promise<boolean> {
  const token = req.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return false;
  if (env.API_TOKEN && await same(token, env.API_TOKEN)) return true;
  const auth = await getKvOr<Auth>(env, 'auth', { tokens: [] }), h = await sha(token);
  return auth.tokens.some(t => t.hash === h);
}

/** The key in the shortcut's private link. It isn't a token: it opens POST /api/sms/<key> only. Kept as it is, so the app can show the link again. */
interface Phone { key: string; at: string }
const newPhone = async (env: Env): Promise<Phone> => {
  const phone = { key: randomHex(20), at: new Date().toISOString() };
  await putKv(env, 'phone', phone);
  return phone;
};
const phoneOf = (env: Env) => getKvOr<Phone | null>(env, 'phone', null);

async function signInWithPassword(env: Env, password: string): Promise<Response> {
  if (!env.SETUP_PASSWORD) return json({ error: 'This Millim has no setup password. Add a secret called SETUP_PASSWORD to its Worker in Cloudflare.' }, 400);
  if (env.SETUP_PASSWORD.length < MIN_PASSWORD) return json({ error: `The setup password is too short: change SETUP_PASSWORD in Cloudflare to at least ${MIN_PASSWORD} characters.` }, 400);
  const auth = await getKvOr<Auth>(env, 'auth', { tokens: [] }), now = Date.now();
  if (auth.lockedUntil && auth.lockedUntil > now) return json({ error: `Too many wrong passwords. Try again in ${Math.ceil((auth.lockedUntil - now) / 60_000)} minutes.` }, 429);
  if (!await same(password, env.SETUP_PASSWORD)) {
    const wrong = (auth.wrong ?? 0) + 1;
    await putKv(env, 'auth', { tokens: auth.tokens, wrong: wrong % MAX_WRONG, ...(wrong >= MAX_WRONG ? { lockedUntil: now + LOCK_MS } : {}) } satisfies Auth);
    return json({ error: "That isn't the password you chose when you deployed Millim." }, 403);
  }
  return json({ token: await newToken(env, { tokens: auth.tokens }) });
}

const randomHex = (bytes: number) => [...crypto.getRandomValues(new Uint8Array(bytes))].map(x => x.toString(16).padStart(2, '0')).join('');
async function newToken(env: Env, auth: Auth): Promise<string> {
  const token = randomHex(32);
  await putKv(env, 'auth', { ...auth, tokens: [...auth.tokens, { hash: await sha(token), at: new Date().toISOString() }].slice(-MAX_TOKENS) } satisfies Auth);
  return token;
}

/**
 * The code behind the QR: a signed-in device makes it, another one signs in with it. It works once, for 10 minutes, and
 * a new one replaces it. Only its hash is kept.
 */
const PAIR_MS = 10 * 60_000;
async function newPair(env: Env): Promise<{ code: string; until: number }> {
  const code = randomHex(16), until = Date.now() + PAIR_MS;
  await env.DB.prepare("DELETE FROM kv WHERE key LIKE 'pair:%'").run();
  await putKv(env, `pair:${await sha(code)}`, until);
  return { code, until };
}
async function signInWithCode(env: Env, code: string): Promise<Response> {
  // taken out as it's read, so that two devices can't use the same code
  const row = await env.DB.prepare('DELETE FROM kv WHERE key = ? RETURNING value').bind(`pair:${await sha(code)}`).first<{ value: string }>();
  if (!row || Number(row.value) < Date.now()) return json({ error: 'This code was already used, or is more than 10 minutes old. Sign in here, or make a new code.' }, 403);
  return json({ token: await newToken(env, await getKvOr<Auth>(env, 'auth', { tokens: [] })) });
}

// ---------- data access ----------

/** What a new install starts from: no closed months, no rules, nothing invested. Saved the first time something changes. */
const EMPTY = {
  state: (): LiveState => ({ coverage: {}, anchors: [], rules: { people: [], overrides: [] }, carry: { open: [], plans: [] }, creditPlans: [] }),
  stats: (): Stats => ({ months: 0, average: 0, typical: 0, categories: {} }),
  holdings: (): Holdings => ({ holdings: [], prices: {} }),
};
const getKv = <T,>(env: Env, key: keyof typeof EMPTY): Promise<T> => getKvOr<T>(env, key, EMPTY[key]() as T);
async function getKvOr<T>(env: Env, key: string, fallback: T): Promise<T> {
  const row = await env.DB.prepare('SELECT value FROM kv WHERE key = ?').bind(key).first<{ value: string }>();
  return row ? (JSON.parse(row.value) as T) : fallback;
}
const putKv = (env: Env, key: string, value: unknown) =>
  env.DB.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP')
    .bind(key, JSON.stringify(value)).run();
// summary and history are cached; anything that changes the ledger drops both
const dropCache = (env: Env) => env.DB.prepare("DELETE FROM kv WHERE key LIKE 'cache:%'").run();
// Bump when a cached shape changes, so a deploy never serves an old shape.
const CACHE_VERSION = 11;
async function cached<T>(env: Env, key: string, fresh: (v: T) => boolean, build: () => Promise<T>): Promise<T> {
  const row = await env.DB.prepare('SELECT value FROM kv WHERE key = ?').bind(key).first<{ value: string }>();
  if (row) { const v = JSON.parse(row.value) as T & { v?: number }; if (v.v === CACHE_VERSION && fresh(v)) return v; }
  const v = { ...(await build()), v: CACHE_VERSION } as T;
  await putKv(env, key, v);
  return v;
}

/**
 * Closed months were finalised with the rules of the day they were closed. On read they get the
 * CURRENT people rules and your edits, so renaming, merging, a new trusted friend or a fixed
 * category shows in past months at once.
 */
function refresh(entries: Entry[], rules: Rules): Entry[] {
  undoGroups(entries);
  undoFixes(entries, rules);     // fixes you've undone since the month was closed
  applyPeople(entries, rules);
  applyPlaces(entries, rules);
  applyOverrides(entries, rules);
  applyGroups(entries, rules);
  applyCashDeposits(entries, rules.householdCash);
  return entries;
}
async function frozenEntries(env: Env, state: LiveState, month?: string): Promise<Entry[]> {
  const q = month ? env.DB.prepare('SELECT data FROM frozen_entries WHERE month = ?').bind(month) : env.DB.prepare('SELECT data FROM frozen_entries');
  const entries = refresh((await q.all<{ data: string }>()).results.map(r => JSON.parse(r.data) as Entry), state.rules);
  const until = state.coverage[idOf('credit')];                 // installments spread over closed months; later ones are in the live window
  if (until) applySpread(entries, state.rules.installments, statementOf(until), day => day <= until && (!month || day.startsWith(month)));
  return entries;
}
async function loadLive(env: Env, state: LiveState, spread = true): Promise<LiveResult> {
  const { results } = await env.DB.prepare('SELECT id, received_at, parsed, consumed FROM sms WHERE received_at >= ? ORDER BY received_at')
    .bind(windowStart(state.coverage)).all<{ id: string; received_at: string; parsed: string; consumed: number }>();
  const window: WindowSms[] = results.map(r => ({ id: r.id, receivedAt: r.received_at, parsed: JSON.parse(r.parsed), consumed: r.consumed === 1 }));
  const live = computeLive(window, state, cairo());
  applyCashDeposits(live.entries, state.rules.householdCash);   // a cash payback you deposited splits that deposit
  const until = state.coverage[idOf('credit')] ?? '';
  if (spread && state.rules.installments?.some(p => p.spread)) {
    applySpread(live.entries, state.rules.installments, live.card.latest, day => day > until);
    live.entries.sort((a, b) => a.date.localeCompare(b.date));
  }
  return live;
}

/** Card payments an installment plan can belong to, newest first: on one day, of these amounts, or the last couple of hundred. */
async function cardPurchases(env: Env, state: LiveState, { day, amounts }: { day?: string; amounts?: number[] } = {}): Promise<Pick<Entry, 'id' | 'date' | 'amount' | 'merchant' | 'category' | 'group'>[]> {
  const card = idOf('credit'), fits = (e: Entry) => (day ? e.date.startsWith(day) : amounts ? amounts.some(a => Math.abs(a - e.amount) < 0.01) : e.amount >= 300);
  const [where, args]: [string, (string | number)[]] = day ? ['substr(date, 1, 10) = ?', [day]] : amounts ? [`amount IN (${amounts.map(() => '?').join(', ')})`, amounts] : ['amount >= 300', []];
  const [frozen, live] = await Promise.all([env.DB.prepare(`SELECT data FROM frozen_entries WHERE account = ? AND ${where} ORDER BY date DESC LIMIT 200`).bind(card, ...args).all<{ data: string }>(), loadLive(env, state, false)]);
  return [...refresh(frozen.results.map(r => JSON.parse(r.data) as Entry), state.rules), ...live.entries]
    .filter(e => e.account === card && e.type === 'expense' && e.amount > 0 && e.source !== 'fee' && e.source !== 'inferred' && e.category !== 'Bank Fees' && fits(e))
    .sort((a, b) => b.date.localeCompare(a.date))
    .map(e => ({ id: e.id, date: e.date, amount: e.amount, merchant: e.merchant, category: e.category, ...(e.group ? { group: e.group } : {}) }));
}

// your month's spending: not household, not foreign currency, and not anything you grouped and kept out
const isPersonal = (e: { type: string; category: string; currency?: string; group?: string }) => e.type === 'expense' && e.category !== 'Household' && (e.currency ?? cur()) === cur() && !e.group;
const incomeKind = (c: string) => (c === 'Salary' || c === 'Extra work' ? 'work' : c === 'Family' ? 'family' : c === 'Interest' ? 'interest' : 'other');

/** Rebuild the "usual month" figures after a change to people or edits. */
async function recomputeStats(env: Env, state: LiveState): Promise<Stats> {
  const all = await frozenEntries(env, state);
  const stats = computeStats(all.map(e => ({ month: e.date.slice(0, 7), type: e.type, category: e.category, amount: e.amount, oneOff: !!e.oneOff })), state.coverage, state.incomplete);
  await putKv(env, 'stats', stats);
  return stats;
}

/** The usual month; worked out again once after an update that knows more places. */
async function usual(env: Env, state: LiveState): Promise<Stats> {
  const s = await getKv<Stats>(env, 'stats');
  return s.v === STATS_VERSION || !Object.keys(state.coverage).length ? s : recomputeStats(env, state);
}

// ---------- summary (overview + widget) ----------

async function summary(env: Env, state: LiveState, live: LiveResult) {
  const now = cairo(), month = now.slice(0, 7);
  const [stats, holdings, frozen, budgets] = await Promise.all([usual(env, state), getKv<Holdings>(env, 'holdings'),
    frozenEntries(env, state, month), getKvOr<Budgets>(env, 'budgets', { categories: {} })]);
  const rows = [...frozen, ...live.entries.filter(e => e.date.startsWith(month))];
  const day = Number(now.slice(8, 10)), days = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate();

  const cats = new Map<string, number>();
  const income = { work: 0, family: 0, interest: 0, other: 0 };
  const perDay = new Array(days).fill(0);
  for (const e of rows) {
    if (isPersonal(e)) { cats.set(e.category, (cats.get(e.category) ?? 0) + e.amount); perDay[Number(e.date.slice(8, 10)) - 1] += e.amount; }
    else if (e.type === 'income') income[incomeKind(e.category)] += e.amount;
  }
  const spent = r2([...cats.values()].reduce((t, v) => t + v, 0));
  // what you grouped and kept out of this month's spending, shown as a small line (Overview, widget)
  const byGroup = new Map<string, { id: string; name: string; amount: number; count: number; spending: boolean }>();
  for (const e of rows) if (e.group) {
    const g = byGroup.get(e.group) ?? { id: e.group, name: e.groupName ?? 'Group', amount: 0, count: 0, spending: e.type !== 'transfer' };
    g.amount = r2(g.amount + Math.abs(e.amount)); g.count++; byGroup.set(e.group, g);
  }
  let run = 0;
  const daily = perDay.slice(0, day).map(v => r2((run += v)));  // spent so far, by day
  const categories = [...cats].map(([name, amount]) => ({ name, amount: r2(amount), usual: stats.categories?.[name] ?? 0, budget: budgets.categories[name] ?? null }))
    .sort((a, b) => b.amount - a.amount);
  // budgeted categories with nothing spent yet still show, at zero
  for (const [name, budget] of Object.entries(budgets.categories)) if (!cats.has(name)) categories.push({ name, amount: 0, usual: stats.categories?.[name] ?? 0, budget });
  // the finding: the category furthest above its usual month (worth saying only when it is clearly above)
  const over = categories.filter(c => c.amount > 0 && c.name !== 'Paid back by friends').map(c => ({ ...c, excess: c.amount - c.usual }))
    .filter(c => c.excess > 300 && c.amount > c.usual * 1.5).sort((a, b) => b.excess - a.excess)[0];
  // days this month that no statement or message covers yet: comparing the rest with a whole month would mislead
  const gap = missingDays(state), missing = gap && gap.from.slice(0, 7) <= month && gap.to.slice(0, 7) >= month ? { from: gap.from.startsWith(month) ? gap.from : `${month}-01`, to: gap.to } : null;
  const target = missing ? 0 : budgets.total || stats.typical;          // your budget for the month, or your usual month
  const pace = r2((target * day) / days);                  // where the target would be by today

  const inv = valuePositions(holdings.holdings, holdings.prices);
  const current = live.balances[idOf('current')]?.value ?? 0;
  const h = live.household;
  return {
    updatedAt: now,
    month, monthName: MONTHS[+month.slice(5, 7) - 1], day, daysInMonth: days,
    spent, groups: [...byGroup.values()], typical: stats.typical, average: stats.average, target, targetKind: budgets.total ? 'budget' as const : 'usual' as const, pace, daily,
    ...(missing ? { missing } : {}),
    finding: over ? { category: over.name, amount: over.amount, usual: over.usual } : null,
    categories,
    income: Object.fromEntries(Object.entries(income).map(([k, v]) => [k, r2(v)])),
    accounts: {
      current: { balance: current, at: live.balances[idOf('current')]?.at, ...(live.balances[idOf('current')]?.fromStatement ? { fromStatement: true } : {}) },
      credit: { ...live.credit, at: live.balances[idOf('credit')]?.at, ...(live.balances[idOf('credit')]?.fromStatement ? { fromStatement: true } : {}) },
    },
    household: { dueNow: h.outstanding, later: h.scheduled, open: h.open, cash: (state.rules.householdCash ?? []).slice(-5).reverse(), who: household().who, enabled: household().enabled },
    widget: config().widget, currency: cur(), hasCard: hasCard(),
    investments: { value: inv.value, cost: inv.cost, pl: inv.pl, positions: inv.positions },
    netWorth: r2(current - live.credit.owed + inv.value + h.outstanding + h.scheduled),
    review: live.entries.filter(e => e.needsReview && e.type !== 'transfer').length,
    // Recent: what you bought (salary, extra work and interest too, if the widget setting says so)
    recent: live.entries.filter(e => e.source !== 'fee' && e.type !== 'transfer' && (config().widget.incomeInRecent || !['Interest', 'Salary', 'Extra work'].includes(e.category))).slice(-8).reverse()
      .map(e => ({ date: e.date, amount: e.amount, type: e.type, merchant: e.merchant, category: e.category, needsReview: e.needsReview })),
  };
}
type Summary = Awaited<ReturnType<typeof summary>>;
const getSummary = (env: Env, state: LiveState) =>
  cached<Summary>(env, 'cache:summary', s => s.updatedAt.slice(0, 10) === cairo().slice(0, 10), async () => summary(env, state, await loadLive(env, state)));

// ---------- history (every month) ----------

async function history(env: Env, state: LiveState) {
  const [frozen, live, stats] = await Promise.all([frozenEntries(env, state), loadLive(env, state), usual(env, state)]);
  const months = new Map<string, { month: string; spent: number; oneOff: number; grouped: number; household: number; income: Record<string, number>; categories: Record<string, number> }>();
  for (const e of [...frozen, ...live.entries]) {
    if ((e.currency ?? cur()) !== cur() || e.type === 'transfer') continue;
    const k = e.date.slice(0, 7);
    const m = months.get(k) ?? { month: k, spent: 0, oneOff: 0, grouped: 0, household: 0, income: { work: 0, family: 0, interest: 0, other: 0 }, categories: {} };
    if (e.type === 'expense' && e.category === 'Household') m.household += e.amount;
    else if (e.type === 'expense' && e.group) { m.grouped += e.amount; m.oneOff += e.amount; } // spent, but kept out of the month's spending
    else if (e.type === 'expense') { m.spent += e.amount; if (e.oneOff) m.oneOff += e.amount; m.categories[e.category] = (m.categories[e.category] ?? 0) + e.amount; }
    else if (e.type === 'income') m.income[incomeKind(e.category)] += e.amount;
    months.set(k, m);
  }
  const list = [...months.values()].sort((a, b) => a.month.localeCompare(b.month)).map(m => ({
    ...m, spent: r2(m.spent), oneOff: r2(m.oneOff), grouped: r2(m.grouped), household: r2(m.household),
    income: Object.fromEntries(Object.entries(m.income).map(([k, v]) => [k, r2(v)])),
    categories: Object.fromEntries(Object.entries(m.categories).map(([k, v]) => [k, r2(v)])),
  }));
  const gap = missingDays(state), partly = (m: string) => !!state.incomplete?.includes(m) || (!!gap && gap.from.slice(0, 7) <= m && gap.to.slice(0, 7) >= m);
  return { updatedAt: cairo(), typical: stats.typical, average: stats.average, usual: stats.categories, months: list.map(m => (partly(m.month) ? { ...m, incomplete: true } : m)) };
}

// ---------- people ----------

interface NameStats { name: string; in: number; inCount: number; out: number; outCount: number; last: string }
async function people(env: Env, state: LiveState) {
  // every bank name you've exchanged money with, from closed months (SQL) and the live window
  const [frozen, live] = await Promise.all([
    env.DB.prepare(`SELECT json_extract(data, '$.counterparty') AS name, json_extract(data, '$.direction') AS dir,
        COUNT(*) AS n, SUM(ABS(amount)) AS total, MAX(date) AS last FROM frozen_entries
      WHERE json_extract(data, '$.counterparty') IS NOT NULL AND json_extract(data, '$.source') != 'derived' GROUP BY name, dir`)
      .all<{ name: string; dir: string; n: number; total: number; last: string }>(),
    loadLive(env, state),
  ]);
  const names = new Map<string, NameStats>();
  const add = (name: string, dir: string, n: number, total: number, last: string) => {
    const s = names.get(name) ?? { name, in: 0, inCount: 0, out: 0, outCount: 0, last: '' };
    if (dir === 'in') { s.in += total; s.inCount += n; } else { s.out += total; s.outCount += n; }
    if (last > s.last) s.last = last;
    names.set(name, s);
  };
  for (const r of frozen.results) add(r.name, r.dir, r.n, r.total, r.last);
  for (const e of live.entries) if (e.counterparty && e.source !== 'derived') add(e.counterparty, e.direction ?? (e.type === 'income' ? 'in' : 'out'), 1, Math.abs(e.amount), e.date);

  const rounded = (s: NameStats) => ({ ...s, in: r2(s.in), out: r2(s.out) });
  const list = state.rules.people.map(p => {
    const mine = [...names.values()].filter(n => personFor({ people: [p], overrides: [] }, n.name));
    const sum = mine.reduce((t, n) => ({ in: t.in + n.in, inCount: t.inCount + n.inCount, out: t.out + n.out, outCount: t.outCount + n.outCount, last: n.last > t.last ? n.last : t.last }), { in: 0, inCount: 0, out: 0, outCount: 0, last: '' });
    return { ...p, match: Array.isArray(p.match) ? p.match : [p.match], tags: p.tags ?? [], names: mine.map(rounded), ...rounded({ name: p.label, ...sum }) };
  });
  const unknown = [...names.values()].filter(n => !personFor(state.rules, n.name)).map(rounded)
    .sort((a, b) => b.inCount + b.outCount - (a.inCount + a.outCount) || b.last.localeCompare(a.last));
  return { people: list, unknown };
}

async function savePeople(env: Env, state: LiveState, list: PersonRule[]) {
  const next = { ...state, rules: { ...state.rules, people: list } };
  await putKv(env, 'state', next);
  const stats = await recomputeStats(env, next);
  await dropCache(env);
  return { ok: true, usualMonth: stats.typical };
}
/** Groups statement rows into writes of up to about 400 KB (a value in D1 can't be over 2 MB). */
function pack(rows: [string, string][]): [string, string][][] {
  const out: [string, string][][] = []; let size = Infinity;
  for (const r of rows) { if (size + r[1].length > 400_000) { out.push([]); size = 0; } out.at(-1)!.push(r); size += r[1].length; }
  return out;
}
const RELATIONS = ['friend', 'family', 'wallet', 'other'];
const CATEGORY_SET = new Set<string>(CATEGORIES);
const DERIVED_CATS = new Set(['Household', 'Household payback', 'Paid back by friends']);
// a place you paid: not a person, a fee, cash, or money the bank moved by itself
const NOT_PLACES = new Set(['Sent via InstaPay', 'Received via InstaPay', 'Family', 'Wallet top-ups', 'Paid back by friends', 'Household payback', 'Cash', 'Bank Fees', 'Transfer']);
const isPlace = (e: Entry) => e.type === 'expense' && !e.counterparty && !e.group && e.merchant !== 'ATM withdrawal' && e.source !== 'fee' && e.source !== 'inferred' && e.source !== 'derived' && !NOT_PLACES.has(e.category);
interface PlaceChange { label: string; names?: string[]; add?: string; category?: string | null; previousLabel?: string; patterns?: string[]; exact?: boolean; amount?: number | null }
/** Add or change one place rule. */
function changePlace(places: PlaceRule[], b: PlaceChange): { places: PlaceRule[]; from: string; to: string } | { error: string } {
  const label = String(b?.label ?? '').replace(/\s+/g, ' ').trim(), prev = String(b?.previousLabel ?? '').trim();
  const named = places.find(x => x.label === label), existing = places.find(x => x.label === prev) ?? named, exact = b?.exact ?? existing?.exact ?? false;
  const joining = named && named.label !== prev ? named : undefined; // you gave it the name of a place you already have: they become one
  const same = exact ? (x: string, y: string) => normExact(x) === normExact(y) : (x: string, y: string) => sameName(x, y) || normExact(x) === normExact(y);
  const match: string[] = [];
  for (const n of b?.names ? asList(b.names) : [...(existing?.match ?? []), ...asList(b?.add)]) if (!match.some(m => same(m, n))) match.push(n);
  for (const n of joining?.match ?? []) if (!match.some(m => same(m, n))) match.push(n);
  if (!label || !match.length) return { error: 'label and the names it covers (names, or add) are required' };
  const category = b.category === undefined ? joining?.category ?? existing?.category : b.category || undefined;
  if (category && !CATEGORY_SET.has(category)) return { error: `unknown category "${category}"` };
  // spellings the bank varies, and a fixed amount: kept from the rule unless given
  const patterns = b.patterns === undefined && !joining ? existing?.patterns : [...new Set([...(joining?.patterns ?? []), ...asList(b.patterns ?? existing?.patterns)])].filter(p => p.length <= 60 && /^[\p{L}\p{N} *.\-]+$/u.test(p) && normExact(p).length >= 3).slice(0, 10);
  const amount = b.amount === undefined ? existing?.amount : Number(b.amount) > 0 ? r2(Number(b.amount)) : undefined;
  // a name now covered here leaves any other rule (a place kept apart by its number only takes that number)
  const next = places.filter(x => x !== existing && x.label !== label)
    .map(x => (!!x.exact !== exact ? x : { ...x, match: x.match.filter(m => !match.some(n => same(m, n))) })).filter(x => x.match.length);
  // a rule that changes nothing isn't kept
  if (exact || !(match.length === 1 && match[0] === label && !category && !patterns?.length))
    next.push({ label, match, ...(category ? { category } : {}), ...(patterns?.length ? { patterns } : {}), ...(exact ? { exact } : {}), ...(amount ? { amount } : {}) });
  return { places: next, from: existing?.label ?? '', to: label };
}
const asList = (m: unknown) => (Array.isArray(m) ? m : [m]).map(x => String(x ?? '').trim()).filter(Boolean);

// ---------- share prices (TradingView's public scanner; 15-minute delayed) ----------

async function refreshPrices(env: Env) {
  const h = await getKv<Holdings>(env, 'holdings');
  if (!h.holdings.length) return { ok: true, updated: [] as string[] };
  // TradingView's public scanner, one request per market's region (e.g. EGX → egypt, NASDAQ → america)
  const SCANNER: Record<string, string> = { EGX: 'egypt', NASDAQ: 'america', NYSE: 'america', AMEX: 'america', LSE: 'uk', TADAWUL: 'ksa', DFM: 'uae', ADX: 'uae' };
  const byScanner = new Map<string, string[]>();
  for (const x of h.holdings) { const m = (x.market || config().prices.market).toUpperCase(), sc = SCANNER[m] ?? 'global'; byScanner.set(sc, [...(byScanner.get(sc) ?? []), `${m}:${x.symbol}`]); }
  const rows: { s: string; d: [number, string] }[] = [];
  for (const [scanner, tickers] of byScanner) {
    const res = await fetch(`https://scanner.tradingview.com/${scanner}/scan`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ symbols: { tickers }, columns: ['close', 'currency'] }),
    });
    if (!res.ok) throw new Error(`price source answered ${res.status}`);
    rows.push(...((await res.json<{ data: { s: string; d: [number, string] }[] }>()).data ?? []));
  }
  const updated: string[] = [];
  for (const row of rows) {
    const sym = row.s.split(':')[1], price = row.d[0];
    if (sym && price > 0) { h.prices[sym] = { price, at: cairo().slice(0, 16).replace('T', ' ') }; updated.push(`${sym} ${price}`); }
  }
  await putKv(env, 'holdings', h);
  await dropCache(env);
  return { ok: true, updated };
}

// ---------- the weekly summary ----------

async function weekly(env: Env, state: LiveState) {
  const s = await getSummary(env, state);
  const today = cairo().slice(0, 10), from = new Date(Date.parse(today) - 6 * 864e5).toISOString().slice(0, 10);
  const months = [...new Set([from.slice(0, 7), today.slice(0, 7)])];
  const [live, ...frozen] = await Promise.all([loadLive(env, state), ...months.map(m => frozenEntries(env, state, m))]);
  const week = [...frozen.flat(), ...live.entries].filter(e => e.date.slice(0, 10) >= from && e.date.slice(0, 10) <= today && isPersonal(e));
  const spent = week.reduce((t, e) => t + e.amount, 0);
  const usualWeek = (s.target * 7) / 30.44;
  const byCat = new Map<string, number>();
  for (const e of week) byCat.set(e.category, (byCat.get(e.category) ?? 0) + e.amount);
  const top = [...byCat].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, v]) => `${c} ${egp0(v)}`).join(' · ');
  const over = s.categories.filter(c => c.budget && c.amount > c.budget).map(c => `${c.name} is ${egp0(c.amount - c.budget!)} over budget`);
  const diff = spent - usualWeek;
  const title = `This week: ${egp0(spent)} ${cur()}` + (!usualWeek ? '' : ` · ${Math.abs(diff) < usualWeek * 0.05 ? 'about a usual week' : `${egp0(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than a ${s.targetKind === 'budget' ? 'budgeted' : 'usual'} week`}`);
  const body = [top && `Most on: ${top}`, `${s.monthName}: ${egp0(s.spent)}${s.target > 0 ? ` of ${egp0(s.target)}` : ''}`, ...over, s.review ? `${s.review} to review in Millim` : ''].filter(Boolean).join('\n');
  return { ok: true, spent: r2(spent), usualWeek: r2(usualWeek), notify: { title, body } };
}

// ---------- notification text for one SMS ----------

function notification(parsed: ReturnType<typeof parseCib>, mine: Entry[], s: Summary) {
  // a transaction on a card that isn't in the setup: saved, and counted as soon as the digits are added
  if (parsed.card && parsed.effect !== 'info' && parsed.effect !== 'ignore' && !accountOf(parsed))
    return { title: `Card ••${parsed.card} isn't set up`, body: `${parsed.amount ? `${egp(parsed.amount)} ${parsed.currency ?? cur()} is saved but not counted. ` : ''}Add ••${parsed.card} in Millim: Settings → Bank and accounts.` };
  const monthLine = `${s.monthName}: ${egp0(s.spent)} spent${s.target > 0 ? ` · ${s.targetKind === 'budget' ? 'budget' : 'usual'} by today ${egp0(s.pace)}` : ''}`;
  if (parsed.kind === 'declined') return { title: `Declined: ${egp(parsed.amount ?? 0)} ${parsed.currency ?? cur()}`, body: parsed.merchant ?? 'Card transaction declined' };
  if (parsed.kind === 'card_statement') return { title: `Card statement: ${egp(parsed.amount!)} ${cur()}`, body: `Due ${s.accounts.credit.statement?.due ?? parsed.extra?.dueDate} · minimum ${egp(Number(parsed.extra?.minimumDue))}` };
  if (parsed.kind === 'autopay_notice') return { title: `Autopay: ${egp(parsed.amount!)} ${cur()}`, body: `Will be taken for the credit card on ${parsed.extra?.dueDate}` };
  const e = mine.find(x => x.source === 'sms') ?? mine[0];
  if (!e) return null;
  const fee = mine.filter(x => x.source === 'fee').reduce((t, x) => t + x.amount, 0);
  const feeNote = fee ? ` (+${egp(fee)} fee)` : '';
  if (e.category === 'Household') return { title: `🏠 ${egp(e.amount)} ${cur()} · ${e.merchant}`, body: `Bought for the household · ${owedBy()} ${egp(s.household.dueNow)}` };
  if (e.category === 'Household payback') return { title: `+${egp(e.amount)} ${cur()} · ${e.merchant}`, body: s.household.dueNow > 0 ? `Still ${owedBy()} ${egp(s.household.dueNow)}` : 'Household all paid back ✓' };
  if (e.category === 'Paid back by friends') return { title: `+${egp(-e.amount)} ${cur()} · ${e.merchant} paid you back`, body: monthLine };
  const cat = s.categories.find(c => c.name === e.category);
  const budgetLine = cat?.budget ? `\n${e.category}: ${egp0(cat.amount)} of ${egp0(cat.budget)}${cat.amount > cat.budget ? ` · ${egp0(cat.amount - cat.budget)} over budget` : ''}` : '';
  if (e.type === 'expense' && e.amount > 0) {
    const ask = !e.needsReview ? '' : e.category === 'Sent via InstaPay' ? '\nWho was this for? Review it in Millim.' : '\nNew place — pick a category in Millim.';
    return { title: `−${egp(e.amount)} ${cur()} · ${e.merchant}${feeNote}`, body: `${e.category}${e.applePay ? ' · Apple Pay' : ''}\n${monthLine}${budgetLine}${ask}` };
  }
  if (e.type === 'expense') return { title: `+${egp(e.amount)} ${cur()} refund · ${e.merchant}`, body: monthLine };
  if (e.type === 'income') return { title: `+${egp(e.amount)} ${cur()} · ${e.merchant}`, body: `${e.category} · balance ${s.accounts.current.balance < 0 ? '−' : ''}${egp(s.accounts.current.balance)}` };
  return { title: `${egp(e.amount)} ${cur()} · ${e.merchant}`, body: e.category };
}

// ---------- a copy of your data (src/backup.ts) ----------

// keys that never leave in a copy and never come from one (constants, so they can sit in the SQL)
const PUBLIC_KEY = [...PRIVATE_KEYS.map(k => `key != '${k}'`), ...PRIVATE_PREFIXES.map(p => `substr(key, 1, ${p.length}) != '${p}'`)].join(' AND ');
// messages and entries go in the order they were saved: two messages of the same second are read in that order
const COPY_SQL: Record<Part, { rows: string; page: number }> = {
  sms: { page: 400, rows: "SELECT rowid AS at, json_array(id, received_at, text, parsed, consumed, created_at) AS row FROM sms WHERE rowid > CAST(?1 AS INTEGER) ORDER BY rowid LIMIT ?2" },
  entries: { page: 400, rows: 'SELECT rowid AS at, json_quote(data) AS row FROM frozen_entries WHERE rowid > CAST(?1 AS INTEGER) ORDER BY rowid LIMIT ?2' },
  kv: { page: 12, rows: `SELECT key AS at, json_array(key, value) AS row FROM kv WHERE key > ?1 AND ${PUBLIC_KEY} ORDER BY key LIMIT ?2` },
};
/** What a copy will hold. The stamp changes when anything does, so a copy made while a month was being closed is made again. */
async function copyInfo(env: Env) {
  const [sms, entries, kv, last] = (await env.DB.batch<{ n: number; x: string | null }>([
    env.DB.prepare("SELECT COUNT(*) AS n, MAX(created_at) || SUM(consumed) AS x FROM sms"),
    env.DB.prepare('SELECT COUNT(*) AS n, SUM(amount) AS x FROM frozen_entries'),
    env.DB.prepare(`SELECT COUNT(*) AS n, MAX(updated_at) || SUM(length(value)) AS x FROM kv WHERE ${PUBLIC_KEY}`),
    env.DB.prepare("SELECT 0 AS n, value AS x FROM kv WHERE key = 'lastCopy'"),
  ])).map(r => r.results[0]);
  return { format: FORMAT, now: cairo().slice(0, 16), counts: { sms: sms.n, entries: entries.n, kv: kv.n }, stamp: [sms, entries, kv].map(r => `${r.n}:${r.x}`).join('|'), last: last?.x ? JSON.parse(last.x) as string : null };
}
/** Put a copy in place of what's here: everything at once, or nothing. Messages newer than the copy's last one stay. */
async function restore(env: Env, b: { id?: string; counts?: Record<Part, number>; lastMessage?: string }): Promise<Response> {
  const id = String(b?.id ?? ''), at = `restore:${id}:`;
  if (!/^[0-9a-f]{16}$/.test(id) || !b.counts) return json({ error: 'id and counts are required' }, 400);
  const got = await env.DB.prepare(`SELECT substr(key, ?2, instr(substr(key, ?2), ':') - 1) AS part, SUM(CASE WHEN json_valid(value) THEN json_array_length(value) ELSE -1000000 END) AS n
    FROM kv WHERE substr(key, 1, ?2 - 1) = ?1 GROUP BY part`).bind(at, at.length + 1).all<{ part: string; n: number }>();
  const n = Object.fromEntries(got.results.map(r => [r.part, r.n]));
  if (PARTS.some(p => (n[p] ?? 0) !== b.counts![p]) || !n.kv) return json({ error: "The copy didn't arrive completely, so nothing was changed. Try again." }, 409);
  const from = (p: Part) => `FROM kv AS r, json_each(r.value) AS v WHERE substr(r.key, 1, ${at.length + p.length + 1}) = '${at}${p}:' ORDER BY CAST(substr(r.key, ${at.length + p.length + 2}) AS INTEGER), v.key`;   // id is checked above
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sms WHERE received_at <= ?').bind(String(b.lastMessage ?? '')),
    env.DB.prepare(`INSERT OR REPLACE INTO sms (id, received_at, text, parsed, consumed, created_at)
      SELECT json_extract(v.value, '$[0]'), json_extract(v.value, '$[1]'), json_extract(v.value, '$[2]'), json_extract(v.value, '$[3]'), COALESCE(json_extract(v.value, '$[4]'), 0), COALESCE(json_extract(v.value, '$[5]'), CURRENT_TIMESTAMP) ${from('sms')}`),
    env.DB.prepare('UPDATE sms SET consumed = 0 WHERE received_at > ?').bind(String(b.lastMessage ?? '')),   // the copy's closed months don't cover these
    env.DB.prepare('DELETE FROM frozen_entries'),
    env.DB.prepare(`INSERT INTO frozen_entries (id, date, month, account, type, amount, category, merchant, one_off, data)
      SELECT json_extract(v.value, '$.id'), json_extract(v.value, '$.date'), substr(json_extract(v.value, '$.date'), 1, 7), json_extract(v.value, '$.account'), json_extract(v.value, '$.type'), json_extract(v.value, '$.amount'),
        json_extract(v.value, '$.category'), json_extract(v.value, '$.merchant'), CASE WHEN json_extract(v.value, '$.oneOff') THEN 1 ELSE 0 END, v.value ${from('entries')}`),
    env.DB.prepare(`DELETE FROM kv WHERE ${PUBLIC_KEY}`),
    env.DB.prepare(`INSERT OR REPLACE INTO kv (key, value) SELECT key, value FROM (SELECT json_extract(v.value, '$[0]') AS key, json_extract(v.value, '$[1]') AS value ${from('kv')}) WHERE ${PUBLIC_KEY}`),
    env.DB.prepare("DELETE FROM kv WHERE key LIKE 'cache:%' OR key LIKE 'restore:%'"),
  ]);
  return json({ ok: true });
}

// ---------- routes ----------

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/api/health') return json({ ok: true, time: cairo() });
    // the Scriptable widget, with this server's own address filled in (so no copy of Millim has another's address)
    if (url.pathname === '/widget.js') {
      const t = await env.ASSETS.fetch(new Request(new URL('/widget.template.js', url.origin)));
      if (!t.ok) return new Response('Not found', { status: 404 });
      const code = (await t.text()).replace("'__MILLIM_SERVER__'", JSON.stringify(url.origin));
      return new Response(code, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' } });
    }
    if (!url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
    if (url.pathname === '/api/setup' && req.method === 'GET') return json({ password: !!env.SETUP_PASSWORD, token: !!env.API_TOKEN });
    if (url.pathname === '/api/setup' && req.method === 'POST') {
      try {
        const body = await req.json<{ password?: string; code?: string }>().catch(() => ({} as { password?: string; code?: string }));
        return body.code ? await signInWithCode(env, String(body.code)) : await signInWithPassword(env, String(body.password ?? ''));
      }
      catch (e) { return json({ error: (e as Error).message }, 500); }
    }
    const linkKey = req.method === 'POST' ? url.pathname.match(/^\/api\/sms\/([0-9a-f]{40})$/)?.[1] : undefined;
    if (url.pathname.startsWith('/api/sms/')) {
      const phone = linkKey ? await phoneOf(env).catch(() => null) : null;
      if (!phone || !await same(linkKey!, phone.key))
        return smsReply({ error: 'unauthorized', notify: { title: 'Millim: this link no longer works', body: 'In Millim, open Settings, iPhone shortcut, copy the link, and put it in the shortcut.' } }, 401);
    } else if (!await signedIn(env, req).catch(() => false)) {
      const note = { title: 'Millim: token rejected', body: 'The Authorization header must be "Bearer " followed by your token.' };
      return url.pathname === '/api/sms' ? smsReply({ error: 'unauthorized', notify: note }, 401) : json({ error: 'unauthorized' }, 401);
    }

    try {
      const route = linkKey ? 'POST /api/sms' : `${req.method} ${url.pathname}`;
      const [state, setup] = await Promise.all([getKv<LiveState>(env, 'state'), getKvOr<AppConfig | null>(env, 'config', null)]);
      useConfig(setup);   // your bank, time zone and accounts (Settings → Accounts)

      if (route === 'POST /api/sms') {
        const body = await req.json<{ text?: string; receivedAt?: string }>().catch(() => ({} as { text?: string; receivedAt?: string }));
        const text = (body.text ?? '').trim();
        // "Millim test EGP" from anyone (e.g. a message to yourself) checks the whole chain; the message isn't saved
        if (!text || /\b(millim|mon) test\b/i.test(text)) {
          await putKv(env, 'lastTest', cairo());   // the setup screen waits for this
          return smsReply({ ok: true, kind: 'test', notify: { title: 'Millim is connected ✓', body: `Your shortcut reached the server at ${cairo().slice(11, 16)}. Bank SMS will show up like this.` } });
        }
        const receivedAt = toCairo(body.receivedAt);
        const parsed = parseCib(text);
        // The automation fires on any message with "EGP"/"جم" — chats, ads and codes are dropped, never stored
        if (['otp', 'promo', 'info', 'voucher'].includes(parsed.kind)) return smsReply({ ok: true, kind: parsed.kind, stored: false, notify: null });
        const id = `live-${await hash(text + receivedAt.slice(0, 16))}`;
        // saved first: even if anything below fails, the SMS is never lost
        // both automations can fire for one message, a moment apart: the same text within 20 seconds is the same message
        const since = new Date(Date.parse(`${receivedAt}Z`) - 20_000).toISOString().slice(0, 19);
        const ins = await env.DB.prepare('INSERT OR IGNORE INTO sms (id, received_at, text, parsed) SELECT ?1, ?2, ?3, ?4 WHERE NOT EXISTS (SELECT 1 FROM sms WHERE received_at BETWEEN ?5 AND ?2 AND text = ?3)')
          .bind(id, receivedAt, text, JSON.stringify(parsed), since).run();
        const duplicate = ins.meta.changes === 0;
        if (duplicate || parsed.kind === 'installment_plan')
          return smsReply({ ok: true, id, duplicate, kind: parsed.kind, notify: null, entries: [] });
        const live = await loadLive(env, state);
        const s = await summary(env, state, live);
        const mine = live.entries.filter(e => e.smsId === id);
        await dropCache(env);
        await putKv(env, 'cache:summary', { ...s, v: CACHE_VERSION });
        return smsReply({ ok: true, id, duplicate, kind: parsed.kind, notify: notification(parsed, mine, s), entries: mine });
      }

      if (route === 'POST /api/pair') return json(await newPair(env));
      if (route === 'GET /api/pair') return json({ open: !!await env.DB.prepare("SELECT 1 FROM kv WHERE key LIKE 'pair:%' AND CAST(value AS INTEGER) > ?").bind(Date.now()).first() });

      if (url.pathname === '/api/phone' && (req.method === 'GET' || req.method === 'POST')) {
        const phone = (req.method === 'GET' && await phoneOf(env)) || await newPhone(env);
        return json({ link: `${url.origin}/api/sms/${phone.key}` });
      }

      if (route === 'GET /api/summary') return json(await getSummary(env, state));

      if (route === 'GET /api/history')
        return json(await cached(env, 'cache:history', (h: { updatedAt: string }) => h.updatedAt.slice(0, 10) === cairo().slice(0, 10), () => history(env, state)));

      if (route === 'GET /api/entries') {
        const month = url.searchParams.get('month') ?? cairo().slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(month)) return json({ error: 'month must be YYYY-MM' }, 400);
        const [frozen, live] = await Promise.all([frozenEntries(env, state, month), loadLive(env, state)]);
        const entries = [...frozen, ...live.entries.filter(e => e.date.startsWith(month))].sort((a, b) => b.date.localeCompare(a.date));
        return json({ month, entries });
      }

      if (route === 'GET /api/review') {
        const live = await loadLive(env, state);
        return json({ entries: live.entries.filter(e => e.needsReview && e.type !== 'transfer').reverse() });
      }

      if (route === 'POST /api/review') {
        const o = await req.json<Override & { remove?: boolean }>();
        if (!o?.date || !(o.amount > 0)) return json({ error: 'date and amount are required' }, 400);
        const day = o.date.slice(0, 10);
        const time = /T\d{2}:\d{2}/.test(o.date) ? o.date.slice(11, 16) : o.time; // the entry's own time: tells same-day, same-amount entries apart
        // replace the fix for this entry: same day and amount, and the same time (a fix saved without a time is replaced too)
        const mine = (x: Override) => x.date === day && Math.abs(x.amount - o.amount) < 0.01 && (!x.time || !time || x.time === time);
        const before = (state.rules.overrides ?? []).find(mine);
        const overrides = (state.rules.overrides ?? []).filter(x => !mine(x));
        if (!o.remove) {
          if (!o.category && !o.label && o.oneOff === undefined && !o.type) return json({ error: 'say what to change: category, label, oneOff or type' }, 400);
          // changing one thing (the category) keeps the rest of an earlier fix (the name)
          overrides.push({ ...before, date: day, ...(time ? { time } : {}), amount: o.amount, ...(o.category ? { category: o.category } : {}), ...(o.label ? { label: o.label } : {}),
            ...(o.type ? { type: o.type } : {}), ...(o.oneOff !== undefined ? { oneOff: o.oneOff } : {}) });
        }
        const next = { ...state, rules: { ...state.rules, overrides } };
        await putKv(env, 'state', next);
        if (day <= Object.values(state.coverage).sort().at(-1)!) await recomputeStats(env, next); // a closed month changed: so may your usual month
        await dropCache(env);
        return json({ ok: true, overrides: overrides.length });
      }

      if (route === 'GET /api/household/deposits') {
        // cash you put into the account in the last 60 days, with what's still free to link to a payback
        const since = new Date(Date.parse(cairo().slice(0, 10)) - 60 * 864e5).toISOString().slice(0, 10);
        const [frozen, live] = await Promise.all([frozenEntries(env, state), loadLive(env, state)]);
        const all = [...frozen, ...live.entries];
        // a deposit already linked to a payback is shown split: `amount` is what you deposited (how it's found again), `free` what's left of it
        const linked = (e: Entry) => all.filter(x => x.id.startsWith(`${e.id}-pb-`)).reduce((t, x) => t + x.amount, 0);
        const deposits = all
          .filter(e => e.date >= since && e.account === idOf('current') && !e.id.includes('-pb-') && (e.merchant === 'Cash deposit' || e.merchant === 'Deposit (no SMS)'))
          .map(e => ({ date: e.date, amount: r2(Math.abs(e.amount) + linked(e)), free: Math.abs(e.amount), merchant: e.merchant }))
          .sort((a, b) => b.date.localeCompare(a.date));
        return json({ deposits });
      }

      if (route === 'POST /api/household/cash' || route === 'DELETE /api/household/cash') {
        let cash = state.rules.householdCash ?? [];
        if (route === 'DELETE /api/household/cash') {
          const id = url.searchParams.get('id') ?? '';
          if (!cash.some(c => c.id === id)) return json({ error: 'no such cash payment' }, 404);
          cash = cash.filter(c => c.id !== id);
        } else {
          const b = await req.json<{ amount: number; date?: string; note?: string; items?: { date: string; merchant: string }[]; deposit?: { date: string; amount: number } }>();
          const amount = r2(Number(b?.amount));
          if (!(amount > 0 && amount < 10_000_000)) return json({ error: 'amount must be a positive number' }, 400);
          const date = toCairo(b?.date).slice(0, 16), note = String(b?.note ?? '').trim().slice(0, 120);
          const items = (Array.isArray(b?.items) ? b.items : []).filter(i => i?.merchant && /^\d{4}-\d{2}-\d{2}/.test(String(i.date))).map(i => ({ date: String(i.date).slice(0, 10), merchant: String(i.merchant) }));
          const d = b?.deposit && /^\d{4}-\d{2}-\d{2}/.test(String(b.deposit.date)) && Number(b.deposit.amount) >= amount
            ? { date: b.deposit.date.slice(0, 10), ...(/T\d{2}:\d{2}/.test(b.deposit.date) ? { time: b.deposit.date.slice(11, 16) } : {}), amount: r2(Number(b.deposit.amount)) } : undefined;
          if (b?.deposit && !d) return json({ error: 'the deposit must be at least the amount paid back' }, 400);
          const c: CashPayback = { id: (await hash(`${date}${amount}${Date.now()}`)).slice(0, 10), date, amount, ...(note ? { note } : {}), ...(items.length ? { items } : {}), ...(d ? { deposit: d } : {}) };
          cash = [...cash, c];
        }
        await putKv(env, 'state', { ...state, rules: { ...state.rules, householdCash: cash } });
        await dropCache(env);
        return json({ ok: true, cash });
      }

      if (route === 'GET /api/groups') return json({ groups: state.rules.groups ?? [] });

      if (route === 'POST /api/groups' || route === 'DELETE /api/groups') {
        let groups = state.rules.groups ?? [];
        if (route === 'DELETE /api/groups') {
          const id = url.searchParams.get('id') ?? '';
          if (!groups.some(g => g.id === id)) return json({ error: 'no such group' }, 404);
          groups = groups.filter(g => g.id !== id);
        } else {
          const b = await req.json<{ id?: string; name: string; spending: boolean; category?: string | null; entries: { date: string; amount: number }[] }>();
          const name = String(b?.name ?? '').replace(/\s+/g, ' ').trim();
          const entries = (Array.isArray(b?.entries) ? b.entries : []).filter(x => /^\d{4}-\d{2}-\d{2}/.test(String(x?.date)) && Math.abs(Number(x?.amount)) > 0)
            .map(x => ({ date: x.date.slice(0, 10), ...(/T\d{2}:\d{2}/.test(x.date) ? { time: x.date.slice(11, 16) } : {}), amount: r2(Math.abs(Number(x.amount))) }));
          if (!name || !entries.length || typeof b.spending !== 'boolean') return json({ error: 'name, spending (true | false) and at least one entry are required' }, 400);
          if (b.category && !CATEGORY_SET.has(b.category)) return json({ error: `unknown category "${b.category}"` }, 400);
          const id = b.id || (await hash(name + Date.now())).slice(0, 10);
          const same = (a: { date: string; time?: string; amount: number }, c: typeof a) => a.date === c.date && Math.abs(a.amount - c.amount) < 0.01 && (!a.time || !c.time || a.time === c.time);
          // an entry belongs to one group: taking it here removes it from any other (an emptied group goes away)
          groups = groups.filter(g => g.id !== id).map(g => ({ ...g, entries: g.entries.filter(x => !entries.some(y => same(x, y))) })).filter(g => g.entries.length);
          groups.push({ id, name, spending: b.spending, ...(b.spending && b.category ? { category: b.category } : {}), entries } satisfies EntryGroup);
        }
        const next = { ...state, rules: { ...state.rules, groups } };
        await putKv(env, 'state', next);
        const stats = await recomputeStats(env, next);
        await dropCache(env);
        return json({ ok: true, groups, usualMonth: stats.typical });
      }

      if (route === 'GET /api/card') {
        const live = await loadLive(env, state), id = idOf('credit'), b = live.balances[id];
        // the bank's plans carry the shop as the bank writes it: show the payment's own name, or your name for the place
        const theirs = live.card.plans.filter(p => !p.id);
        const bought = theirs.length ? await cardPurchases(env, state, { amounts: theirs.map(p => p.total) }) : [];
        const named = live.card.plans.map(p => {
          if (p.id) return p;
          const same = bought.filter(x => Math.abs(x.amount - p.total) < 0.01 && Math.abs(monthsBetween(statementOf(x.date), p.first)) <= 1);
          if (same.length === 1) return { ...p, merchant: same[0].merchant, category: same[0].category };
          const c = categorize(p.merchant), e = { merchant: c.name, category: c.category, raw: p.merchant, amount: p.total, type: 'expense', source: 'sms' } as Entry;
          applyPlaces([e], state.rules);
          return { ...p, merchant: e.merchant, category: e.category };
        });
        return json({ ...live.credit, limit: accountById(id)?.creditLimit ?? 0, at: b?.at, ...(b?.fromStatement ? { fromStatement: true } : {}), ...live.card, plans: named });
      }

      if (route === 'GET /api/card/purchases') return json({ purchases: await cardPurchases(env, state) });

      if (route === 'POST /api/card/plans' || route === 'DELETE /api/card/plans') {
        const before = state.rules.installments ?? [];
        let installments: ManualPlan[], id = url.searchParams.get('id') ?? '';
        if (route === 'DELETE /api/card/plans') {
          if (!before.some(p => p.id === id)) return json({ error: 'no such installment plan' }, 404);
          installments = before.filter(p => p.id !== id);
        } else {
          const b = await req.json<Partial<ManualPlan>>();
          const merchant = String(b?.merchant ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
          const total = r2(Number(b?.total)), months = Number(b?.months), monthly = r2(Number(b?.monthly)), first = String(b?.first ?? '');
          if (!merchant || !(total > 0) || !(monthly > 0) || !Number.isInteger(months) || months < 2 || months > 60 || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(first))
            return json({ error: 'a name, the price, 2 to 60 months, the monthly amount and the first statement are required' }, 400);
          if (monthly * months < total - 1) return json({ error: `${months} × ${egp(monthly)} is less than the price` }, 400);
          if (monthly > total) return json({ error: "a month can't be more than the price" }, 400);
          const old = before.find(p => p.id === b.id);
          const paidOff = b.paidOff && /^\d{4}-\d{2}-\d{2}$/.test(b.paidOff) && b.paidOff <= cairo().slice(0, 10) ? b.paidOff : undefined;
          // the payment it belongs to: a real one, on the card, and no other plan's
          let purchase: ManualPlan['purchase'], category: string | undefined;
          if (b.purchase) {
            const day = String(b.purchase.date).slice(0, 10), time = b.purchase.time ?? (/T\d{2}:\d{2}/.test(b.purchase.date) ? b.purchase.date.slice(11, 16) : undefined);
            const same = (await cardPurchases(env, state, { day })).filter(e => Math.abs(e.amount - Number(b.purchase!.amount)) < 0.01);
            const e = same.find(x => time && x.date.slice(11, 16) === time) ?? same[0];
            if (!e) return json({ error: "that payment isn't on your credit card" }, 400);
            purchase = { date: day, ...(e.date.length > 10 ? { time: e.date.slice(11, 16) } : {}), amount: e.amount };
            if (before.some(p => p.id !== old?.id && p.purchase && p.purchase.date === purchase!.date && p.purchase.time === purchase!.time && Math.abs(p.purchase.amount - e.amount) < 0.01)) return json({ error: 'that payment already has installments' }, 409);
            category = e.category;
            if (b.spread && (e.category === 'Household' || e.group)) return json({ error: "that payment isn't in your monthly spending, so there's nothing to spread" }, 400);
          }
          if (b.spread && !purchase) return json({ error: 'choose the payment first' }, 400);
          id = old?.id ?? (await hash(merchant + total + Date.now())).slice(0, 10);
          const plan: ManualPlan = { id, merchant, total, months, monthly, first, ...(purchase ? { purchase, category } : {}), ...(b.replaces ? { replaces: String(b.replaces).slice(0, 120) } : {}),
            ...(paidOff ? { paidOff } : {}), ...(b.spread ? { spread: true } : {}) };
          installments = old ? before.map(p => (p === old ? plan : p)) : [...before, plan];
        }
        const next = { ...state, rules: { ...state.rules, installments } };
        await putKv(env, 'state', next);
        if (Object.keys(state.coverage).length && [...before, ...installments].some(p => p.spread)) await recomputeStats(env, next); // it moves money between closed months
        await dropCache(env);
        return json({ ok: true, id });
      }

      // the link is a key to this Worker's builds: it is kept here and never sent back
      if (route === 'GET /api/update') return json({ ready: !!(await getKvOr<string | null>(env, 'deployHook', null)) });

      if (route === 'POST /api/update') {
        const given = (await req.json<{ hook?: string }>().catch(() => null))?.hook?.trim(), kept = await getKvOr<string | null>(env, 'deployHook', null), hook = given ?? kept;
        if (!hook) return json({ error: 'Add the link from Cloudflare first.' }, 400);
        if (!DEPLOY_HOOK.test(hook)) return json({ error: "That isn't a deploy hook link. It starts with https://api.cloudflare.com and has deploy_hooks in it." }, 400);
        const r = await fetch(hook, { method: 'POST', redirect: 'manual' }).catch(() => null), j = await r?.json<{ success?: boolean }>().catch(() => null);
        if (r?.ok && j?.success !== false) { if (hook !== kept) await putKv(env, 'deployHook', hook); return json({ ok: true }); }
        if (!r || r.status === 429 || r.status >= 500) return json({ error: "Cloudflare isn't answering right now. Try again in a few minutes." }, 502);
        if (!given) await env.DB.prepare("DELETE FROM kv WHERE key = 'deployHook'").run();   // deleted in Cloudflare: ask for a new one
        return json({ error: given ? "Cloudflare doesn't know this link. Copy it again." : 'Your update link no longer works. Make a new one.', ready: false }, 409);
      }

      if (route === 'GET /api/copy') return json(await copyInfo(env));

      if (route === 'GET /api/copy/rows') {
        const part = COPY_SQL[url.searchParams.get('part') as Part];
        if (!part) return json({ error: 'part must be sms, entries or kv' }, 400);
        // rows leave as the text the database made: nothing is parsed here
        const { results } = await env.DB.prepare(part.rows).bind(url.searchParams.get('after') ?? '', part.page).all<{ at: string | number; row: string }>();
        return new Response(`{"rows":[${results.map(r => r.row).join(',')}],"next":${results.length === part.page ? JSON.stringify(String(results.at(-1)!.at)) : 'null'}}`, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
      }

      if (route === 'POST /api/copy/done') { await putKv(env, 'lastCopy', cairo().slice(0, 16)); return json({ ok: true }); }

      if (route === 'POST /api/restore') {
        const b = await req.json<{ id: string; part: Part; n: number; rows: string }>();
        if (!/^[0-9a-f]{16}$/.test(b?.id) || !PARTS.includes(b.part) || !Number.isInteger(b.n) || b.n < 0 || b.n > 999 || typeof b.rows !== 'string' || !b.rows.startsWith('[') || b.rows.length > 1_500_000)
          return json({ error: 'id, part, n and rows are required' }, 400);
        await env.DB.batch([
          env.DB.prepare("DELETE FROM kv WHERE key LIKE 'restore:%' AND substr(key, 1, 24) != ?").bind(`restore:${b.id}`),   // an earlier try that never finished
          env.DB.prepare('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)').bind(`restore:${b.id}:${b.part}:${b.n}`, b.rows),
        ]);
        return json({ ok: true });
      }

      if (route === 'POST /api/restore/commit') return await restore(env, await req.json());

      if (route === 'GET /api/config') return json(config());

      if (route === 'POST /api/config') {
        const b = await req.json<Partial<AppConfig>>();
        const now = config();
        const bank = String(b?.bank ?? now.bank).trim().slice(0, 40) || now.bank;
        const timeZone = String(b?.timeZone ?? now.timeZone).trim();
        try { new Intl.DateTimeFormat('en', { timeZone }); } catch { return json({ error: `unknown time zone "${timeZone}"` }, 400); }
        // accounts: the same ones (ids and kinds never change), with new names, numbers, limit and card days
        const accounts = now.accounts.map(a => {
          const x = (b?.accounts ?? []).find(y => y?.id === a.id);
          if (!x) return a;
          const numbers = (Array.isArray(x.numbers) ? x.numbers : []).map(n => String(n).replace(/\D/g, '')).filter(n => n.length === 4);
          const day = (v: unknown) => (Number(v) >= 1 && Number(v) <= 31 ? Math.round(Number(v)) : undefined);
          return { ...a, name: String(x.name ?? a.name).trim().slice(0, 60) || a.name, short: String(x.short ?? a.short).trim().slice(0, 20) || a.short, numbers,
            ...(a.kind === 'credit' ? { creditLimit: Number(x.creditLimit) > 0 ? r2(Number(x.creditLimit)) : a.creditLimit, cycleStartDay: day(x.cycleStartDay) ?? a.cycleStartDay, dueDay: day(x.dueDay) ?? a.dueDay,
              autopay: x.autopay === 'full' || x.autopay === 'minimum' ? x.autopay : undefined,
              yearlyFee: Number(x.yearlyFee?.amount) > 0 && Number(x.yearlyFee?.month) >= 1 && Number(x.yearlyFee?.month) <= 12 ? { amount: r2(Number(x.yearlyFee!.amount)), month: Math.round(Number(x.yearlyFee!.month)) } : undefined } : {}) };
        });
        const taken = accounts.flatMap(a => a.numbers);
        if (new Set(taken).size !== taken.length) return json({ error: 'the same last 4 digits are on two accounts' }, 400);
        // the household rule and what the widget shows
        const hh = { ...now.household, ...(b?.household ?? {}) };
        const householdSetup = { enabled: !!hh.enabled, who: String(hh.who ?? '').trim().slice(0, 30) || 'family',
          ...(hh.account && accounts.some(a => a.id === hh.account) ? { account: hh.account } : {}),
          categories: (Array.isArray(hh.categories) ? hh.categories : []).filter(c => CATEGORY_SET.has(c)).slice(0, 10),
          excludeApplePay: hh.excludeApplePay !== false };
        if (householdSetup.enabled && !householdSetup.categories.length) return json({ error: 'choose at least one category for shared shopping' }, 400);
        const wd = { ...now.widget, ...(b?.widget ?? {}) };
        const widget = { showOwed: !!wd.showOwed, incomeInRecent: !!wd.incomeInRecent };
        // the bank's fees, the guessing rules and the price schedule (numbers only, in sensible ranges)
        const n = (v: unknown, lo: number, hi: number, d: number) => (Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi ? r2(Number(v)) : d);
        const f = { ...now.fees, ...(b?.fees ?? {}) }, fi = { ...now.fees.instapay, ...(b?.fees?.instapay ?? {}) };
        const fees = {
          instapay: { percent: n(fi.percent, 0, 10, now.fees.instapay.percent), min: n(fi.min, 0, 1000, now.fees.instapay.min), max: n(fi.max, 0, 10000, now.fees.instapay.max) },
          otherBankAtm: n(f.otherBankAtm, 0, 1000, now.fees.otherBankAtm), foreignPercent: n(f.foreignPercent, 0, 20, now.fees.foreignPercent),
          foreignMerchants: (Array.isArray(f.foreignMerchants) ? f.foreignMerchants : []).map(x => String(x).trim().toLowerCase()).filter(Boolean).slice(0, 40),
          knownFees: (Array.isArray(f.knownFees) ? f.knownFees : []).filter(k => Number(k?.amount) > 0 && String(k?.name ?? '').trim()).map(k => ({ amount: r2(Number(k.amount)), name: String(k.name).trim().slice(0, 40) })).slice(0, 10),
          cardInsurance: n(f.cardInsurance, 0, 10000, now.fees.cardInsurance),
        };
        const gu = { ...now.guess, ...(b?.guess ?? {}) };
        const guess = { depositFrom: n(gu.depositFrom, 0, 1e7, now.guess.depositFrom), salaryFromDay: Math.round(n(gu.salaryFromDay, 1, 31, now.guess.salaryFromDay)),
          interestUpTo: n(gu.interestUpTo, 0, 1e6, now.guess.interestUpTo), smallCardFeeUnder: n(gu.smallCardFeeUnder, 0, 1e5, now.guess.smallCardFeeUnder) };
        const pr = { ...now.prices, ...(b?.prices ?? {}) };
        const prices = { market: String(pr.market ?? '').trim().toUpperCase().slice(0, 10) || now.prices.market, hour: Math.round(n(pr.hour, 0, 23, now.prices.hour)),
          days: (Array.isArray(pr.days) ? pr.days : now.prices.days).map(Number).filter(d => d >= 0 && d <= 6) };
        const currency = String(b?.currency ?? now.currency).trim().toUpperCase().slice(0, 5) || now.currency;
        const next: AppConfig = { ...now, bank, timeZone, currency, accounts, household: householdSetup, widget, fees, guess, prices };
        // the first setup: messages count from here. Statements can cover the days before; what they don't is named, not guessed
        if (!isSetUp(now) && isSetUp(next) && !state.startedAt) {
          const first = await env.DB.prepare('SELECT MIN(received_at) AS at FROM sms').first<{ at: string | null }>();
          await putKv(env, 'state', { ...state, startedAt: (first?.at ?? cairo()).slice(0, 16) });
        }
        await putKv(env, 'config', next);
        useConfig(next);
        await dropCache(env);
        return json(next);
      }

      if (route === 'GET /api/settings') {
        const [last, cards, holdings, lastTest, lastCopy] = await Promise.all([
          env.DB.prepare('SELECT received_at FROM sms ORDER BY received_at DESC LIMIT 1').first<{ received_at: string }>(),
          env.DB.prepare("SELECT json_extract(parsed, '$.card') AS card, COUNT(*) AS n FROM sms WHERE json_extract(parsed, '$.effect') NOT IN ('info', 'ignore') GROUP BY card").all<{ card: string | null; n: number }>(),
          getKvOr<Holdings>(env, 'holdings', { holdings: [], prices: {} }),
          getKvOr<string | null>(env, 'lastTest', null),
          getKvOr<string | null>(env, 'lastCopy', null),
        ]);
        const latest = (acc: string) => state.anchors.filter(a => a.account === acc).sort((a, b) => a.at.localeCompare(b.at)).at(-1) ?? null;
        return json({
          policy: { salary: POLICY.salary, oneOffThreshold: POLICY.oneOffThreshold, ...state.policy },
          defaults: { salary: POLICY.salary, oneOffThreshold: POLICY.oneOffThreshold },
          lastTest, lastCopy, unknownCards: cards.results.filter(c => c.card && !config().accounts.some(a => a.numbers.includes(c.card!))).map(c => ({ last4: c.card!, count: c.n })),
          lastSms: last?.received_at ?? null, coverage: state.coverage,
          anchors: { current: latest(idOf('current')), credit: latest(idOf('credit')) },
          pricesAt: Object.values(holdings.prices).map(p => p.at).sort().at(-1) ?? null,
        });
      }

      if (route === 'POST /api/settings') {
        const b = await req.json<{ salary?: number; oneOffThreshold?: number }>();
        const policy = { ...state.policy };
        for (const k of ['salary', 'oneOffThreshold'] as const) {
          if (b?.[k] === undefined) continue;
          const v = Number(b[k]);
          if (!(v > 0 && v < 10_000_000)) return json({ error: `${k} must be a positive amount` }, 400);
          policy[k] = r2(v);
        }
        await putKv(env, 'state', { ...state, policy });
        await dropCache(env);
        return json({ ok: true, policy: { salary: POLICY.salary, oneOffThreshold: POLICY.oneOffThreshold, ...policy } });
      }

      if (route === 'POST /api/anchor') {
        const a = await req.json<{ account: string; value: number; at?: string }>();
        if (!accountById(a?.account) || typeof a.value !== 'number') return json({ error: `account (${config().accounts.map(x => x.id).join(' | ')}) and value are required` }, 400);
        const at = toCairo(a.at).slice(0, 16);
        await putKv(env, 'state', { ...state, anchors: [...state.anchors.filter(x => !(x.account === a.account && x.at === at)), { account: a.account, at, value: a.value }] });
        await dropCache(env);
        return json({ ok: true });
      }

      if (route === 'GET /api/people') return json(await people(env, state));

      if (route === 'GET /api/budgets') {
        const [budgets, stats, s] = await Promise.all([getKvOr<Budgets>(env, 'budgets', { categories: {} }), usual(env, state), getSummary(env, state)]);
        return json({ ...budgets, usual: stats.categories, usualMonth: stats.typical, spent: Object.fromEntries(s.categories.map(c => [c.name, c.amount])), month: s.month, day: s.day, daysInMonth: s.daysInMonth });
      }

      if (route === 'POST /api/budgets') {
        const b = await req.json<{ category?: string; amount?: number | null }>();
        const amount = b?.amount == null ? null : Number(b.amount);
        if (!b?.category || (amount != null && !(amount > 0))) return json({ error: 'category (or "total") and a positive amount (or null to remove) are required' }, 400);
        const budgets = await getKvOr<Budgets>(env, 'budgets', { categories: {} });
        if (b.category === 'total') budgets.total = amount;
        else if (amount == null) delete budgets.categories[b.category];
        else budgets.categories[b.category] = Math.round(amount);
        await putKv(env, 'budgets', budgets);
        await dropCache(env);
        return json({ ok: true, ...budgets });
      }

      if (route === 'GET /api/weekly') return smsReply(await weekly(env, state));

      if (route === 'GET /api/subscriptions') {
        const prefs = await getKvOr<SubPrefs>(env, 'subscriptions', { added: [], hidden: [] });
        const today = cairo().slice(0, 10);
        type Charges = Record<string, ReturnType<typeof trackCharges>>;
        // found ones and the charges of the ones you tied to a transaction: recomputed once a day, or when anything changes
        const found = await cached(env, 'cache:subs', (v: { updatedAt: string }) => v.updatedAt.slice(0, 10) === today, async () => {
          const [frozen, live] = await Promise.all([frozenEntries(env, state), loadLive(env, state)]);
          const all = [...frozen, ...live.entries].filter(e => !e.id.startsWith('inst-'));   // an installment isn't a subscription
          const tracked: Charges = {};
          // a charge in the days nobody told us about isn't a missed one: judge as of the last day we know, until a month of messages is in
          const gap = missingDays(state), known = gap && Date.parse(today) - Date.parse(gap.to) < 35 * 864e5 ? new Date(Date.parse(gap.from) - 864e5).toISOString().slice(0, 10) : null;
          const ahead = <T extends { next: string; cadence?: string }>(x: T): T => { // the next date is the next one from today
            let next = x.next; if (known) while (next < today) { const d = new Date(`${next}T00:00:00Z`); if (x.cadence === 'yearly') d.setUTCFullYear(d.getUTCFullYear() + 1); else d.setUTCMonth(d.getUTCMonth() + 1); next = d.toISOString().slice(0, 10); }
            return { ...x, next }; };
          for (const a of prefs.added) if (a.match) { const t = trackCharges(all, a.match, a.amount, a.cadence, known ?? cairo()); tracked[a.id] = t && ahead({ ...t, cadence: a.cadence }); }
          return { updatedAt: cairo(), subscriptions: detectSubscriptions(all, known ?? cairo()).map(ahead), tracked };
        });
        const nextDate = (m: ManualSub) => {
          const [y, mo, d] = today.split('-').map(Number);
          if (m.cadence === 'yearly') { const mm = m.month ?? mo; let yy = y; if (mm < mo || (mm === mo && m.day < d)) yy++; return `${yy}-${String(mm).padStart(2, '0')}-${String(m.day).padStart(2, '0')}`; }
          let yy = y, mm = mo; if (m.day < d) { mm++; if (mm > 12) { mm = 1; yy++; } }
          const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
          return `${yy}-${String(mm).padStart(2, '0')}-${String(Math.min(m.day, last)).padStart(2, '0')}`;
        };
        const yours = (n: string) => prefs.added.some(a => sameName(a.name, n) || sameName(a.match, n));
        const list = [
          ...found.subscriptions.filter(x => !yours(x.name)).map(x => ({ ...x, source: 'found' as const, hidden: prefs.hidden.includes(x.name) })),
          ...prefs.added.map(a => {
            const t = a.match ? found.tracked?.[a.id] : null;
            const amount = t?.amount ?? a.amount;
            const fee = a.fx || t?.fee ? fxOf(amount) : 0;
            return { name: a.name, amount, fee, cadence: a.cadence, dayOfMonth: t?.dayOfMonth ?? a.day, charges: t?.charges ?? 0, last: t?.last ?? '',
              next: t?.next ?? nextDate(a), status: t?.status ?? ('active' as const), hidden: false,
              monthlyCost: r2(a.cadence === 'monthly' ? amount + fee : (amount + fee) / 12), source: 'added' as const, id: a.id, month: a.month, fx: !!a.fx, match: a.match };
          }),
        ];
        const active = list.filter(x => x.status !== 'stopped' && !x.hidden);
        return json({ subscriptions: list, monthly: r2(active.reduce((t, x) => t + x.monthlyCost, 0)), fees: r2(active.reduce((t, x) => t + (x.cadence === 'monthly' ? x.fee : x.fee / 12), 0)) });
      }

      if (route === 'POST /api/subscriptions' || route === 'DELETE /api/subscriptions' || route === 'POST /api/subscriptions/hide') {
        const prefs = await getKvOr<SubPrefs>(env, 'subscriptions', { added: [], hidden: [] });
        if (route === 'DELETE /api/subscriptions') prefs.added = prefs.added.filter(a => a.id !== url.searchParams.get('id'));
        else if (route === 'POST /api/subscriptions/hide') {
          const b = await req.json<{ name: string; hidden: boolean }>();
          prefs.hidden = prefs.hidden.filter(n => n !== b.name); if (b.hidden) prefs.hidden.push(b.name);
        } else {
          const b = await req.json<Partial<ManualSub>>();
          const name = String(b?.name ?? '').trim(), amount = Number(b?.amount), day = Number(b?.day);
          if (!name || !(amount > 0) || !['monthly', 'yearly'].includes(String(b?.cadence)) || !(day >= 1 && day <= 31) || (b.cadence === 'yearly' && !(Number(b.month) >= 1 && Number(b.month) <= 12)))
            return json({ error: 'name, amount, cadence (monthly | yearly), day (1-31) and, for yearly, month (1-12) are required' }, 400);
          const id = b.id || (await hash(name + Date.now())).slice(0, 10);
          const match = String(b.match ?? '').trim();
          prefs.added = [...prefs.added.filter(a => a.id !== id), { id, name, amount: r2(amount), cadence: b.cadence as ManualSub['cadence'], day, ...(b.cadence === 'yearly' ? { month: Number(b.month) } : {}), fx: !!b.fx, ...(match ? { match } : {}) }];
        }
        await putKv(env, 'subscriptions', prefs);
        await env.DB.prepare("DELETE FROM kv WHERE key = 'cache:subs'").run();
        return json({ ok: true });
      }

      if (route === 'POST /api/prices/refresh') return json(await refreshPrices(env));

      // ---- closing months with bank statements (the heavy part runs in the browser) ----
      if (route === 'GET /api/close/inputs') {
        const [sms, stmts] = await Promise.all([
          env.DB.prepare('SELECT id, received_at AS receivedAt, parsed FROM sms ORDER BY received_at').all<{ id: string; receivedAt: string; parsed: string }>(),
          env.DB.prepare("SELECT key, value FROM kv WHERE key LIKE 'stmt:%'").all<{ key: string; value: string }>(),
        ]);
        // parsed and statement rows are sent as stored strings (no re-encoding here; the browser parses them)
        return new Response(`{"coverage":${JSON.stringify(state.coverage)},"rules":${JSON.stringify(state.rules)},"anchors":${JSON.stringify(state.anchors)},"policy":${JSON.stringify(state.policy ?? null)},${state.startedAt ? `"startedAt":${JSON.stringify(state.startedAt)},` : ''}`
          + `"sms":[${sms.results.map(r => `{"id":${JSON.stringify(r.id)},"receivedAt":${JSON.stringify(r.receivedAt)},"parsed":${r.parsed}}`).join(',')}],`
          + `"statements":{${stmts.results.map(r => `${JSON.stringify(r.key)}:${r.value}`).join(',')}}}`,
          { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
      }

      if (route === 'POST /api/close/commit') {
        const b = await req.json<{ frozenChunks: string[]; consumed: string[]; state: LiveState; stats: Stats; statements: Record<string, string> }>();
        if (!Array.isArray(b?.frozenChunks) || !b.frozenChunks.length || !b.frozenChunks.every(c => typeof c === 'string' && c.startsWith('['))
          || !Array.isArray(b.consumed) || !b.state?.coverage || !b.stats || typeof b.statements !== 'object')
          return json({ error: 'frozenChunks, consumed, state, stats and statements are required' }, 400);
        // your rules and balances may have changed while the browser was working: keep the server's
        const next: LiveState = { ...b.state, rules: state.rules, anchors: state.anchors, ...(state.policy ? { policy: state.policy } : {}), ...(state.startedAt ? { startedAt: state.startedAt } : {}) };
        if (next.lastStatement && state.lastStatement?.settled && state.lastStatement.month === next.lastStatement.month) next.lastStatement.settled = true;
        const insert = `INSERT INTO frozen_entries (id, date, month, account, type, amount, category, merchant, one_off, data)
          SELECT json_extract(value, '$.id'), json_extract(value, '$.date'), substr(json_extract(value, '$.date'), 1, 7), json_extract(value, '$.account'),
            json_extract(value, '$.type'), json_extract(value, '$.amount'), json_extract(value, '$.category'), json_extract(value, '$.merchant'),
            CASE WHEN json_extract(value, '$.oneOff') THEN 1 ELSE 0 END, value FROM json_each(?)`;
        const upsert = 'INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP';
        const statements = Object.entries(b.statements).filter(([k]) => /^stmt:(debit|credit):\d{4}-\d{2}$/.test(k));
        const ops = [
          env.DB.prepare('DELETE FROM frozen_entries'),
          ...b.frozenChunks.map(c => env.DB.prepare(insert).bind(c)),
          env.DB.prepare('UPDATE sms SET consumed = CASE WHEN id IN (SELECT value FROM json_each(?)) THEN 1 ELSE 0 END').bind(JSON.stringify(b.consumed)),
          env.DB.prepare(upsert).bind('state', JSON.stringify(next)),
          // (with installments counted month by month, the usual month is worked out again here, on the next read)
          env.DB.prepare(upsert).bind('stats', JSON.stringify(state.rules.installments?.some(p => p.spread) ? { ...b.stats, v: 0 } : b.stats)),
          // a long history has dozens of statements: several go in each write
          ...pack(statements).map(list => env.DB.prepare(`INSERT INTO kv (key, value) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?) WHERE true
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`).bind(JSON.stringify(list))),
          env.DB.prepare("DELETE FROM kv WHERE key LIKE 'cache:%'"),
        ];
        if (ops.length > 45) return json({ error: `too many writes for one request (${ops.length})` }, 400);
        await env.DB.batch(ops); // one transaction: all of it lands, or none
        const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM frozen_entries').first<{ n: number }>();
        return json({ ok: true, frozen: count?.n ?? 0, coverage: next.coverage, usualMonth: b.stats.typical });
      }

      if (route === 'POST /api/holdings' || route === 'DELETE /api/holdings') {
        const h = await getKv<Holdings>(env, 'holdings');
        if (route === 'DELETE /api/holdings') {
          const sym = url.searchParams.get('symbol') ?? '';
          h.holdings = h.holdings.filter(x => x.symbol !== sym); delete h.prices[sym];
        } else {
          const x = await req.json<Holding & { price?: number }>();
          const symbol = String(x?.symbol ?? '').trim().toUpperCase();
          if (!symbol || !(x.shares > 0) || !(x.avgCost > 0)) return json({ error: 'symbol, shares and avgCost are required' }, 400);
          h.holdings = [...h.holdings.filter(y => y.symbol !== symbol), { symbol, market: x.market || config().prices.market, shares: Number(x.shares), avgCost: Number(x.avgCost), ...(x.since ? { since: x.since } : {}) }];
          if (x.price && x.price > 0) h.prices[symbol] = { price: Number(x.price), at: cairo().slice(0, 10) };
        }
        await putKv(env, 'holdings', h);
        await dropCache(env);
        return json({ ok: true, ...h });
      }

      if (route === 'GET /api/places') {
        const today = cairo().slice(0, 10);
        return json(await cached(env, 'cache:places', (v: { updatedAt: string }) => v.updatedAt.slice(0, 10) === today, async () => {
          const [frozen, live] = await Promise.all([frozenEntries(env, state), loadLive(env, state)]);
          const rules = new Map((state.rules.places ?? []).map(r => [r.label, r]));
          const groups = new Map<string, { said: Map<string, number>; category: string; count: number; spent: number; last: string; names: Set<string>; raw: Set<string> }>();
          for (const e of [...frozen, ...live.entries]) {
            if (!isPlace(e)) continue;
            const key = rules.has(e.merchant) ? `=${e.merchant}` : norm(e.merchant) || e.merchant; // spellings with the same letters are one place
            const g = groups.get(key) ?? { said: new Map<string, number>(), category: e.baseCategory ?? (DERIVED_CATS.has(e.category) ? '' : e.category), count: 0, spent: 0, last: '', names: new Set<string>(), raw: new Set<string>() };
            g.count++; g.said.set(e.merchant, (g.said.get(e.merchant) ?? 0) + 1); g.spent += e.amount; g.names.add(e.baseName ?? e.merchant);
            if (e.raw && g.raw.size < 8) g.raw.add(e.raw.replace(/\s+/g, ' ').trim());
            if (e.date >= g.last) { g.last = e.date; if (!DERIVED_CATS.has(e.category)) g.category = e.category; }
            if (!g.category && e.category === 'Household') g.category = household().categories[0] ?? 'Groceries'; // only ever bought for the household
            groups.set(key, g);
          }
          // the name seen most, without the numbers when they vary
          const nameOf = (said: Map<string, number>) => { const [n] = [...said].sort((a, b) => b[1] - a[1])[0]; return new Set([...said.keys()].map(normExact)).size > 1 ? withoutCodes(n) : n; };
          const places = [...groups.values()].map(g => ({ ...g, name: nameOf(g.said) })).sort((a, b) => b.count - a.count || b.last.localeCompare(a.last)).map(g => ({
            name: g.name, category: g.category, count: g.count, spent: r2(g.spent), last: g.last.slice(0, 10),
            names: [...g.names], raw: [...g.raw], rule: rules.get(g.name) ?? null }));
          return { updatedAt: cairo(), places, same: samePlaces(places, state.rules.apart) };
        }));
      }

      if (route === 'POST /api/places' || route === 'DELETE /api/places') {
        let places = state.rules.places ?? [];
        const prefs = await getKvOr<SubPrefs>(env, 'subscriptions', { added: [], hidden: [] });
        const follow = (from: string, to: string) => { // subscriptions tied to the old name follow the place
          if (!from || from === to || !prefs.added.some(a => a.match === from)) return false;
          prefs.added = prefs.added.map(a => (a.match === from ? { ...a, match: to } : a)); return true;
        };
        let moved = false;
        if (route === 'DELETE /api/places') {
          const label = url.searchParams.get('label') ?? '';
          const r = places.find(x => x.label === label);
          if (!r) return json({ error: `no place rule called "${label}"` }, 404);
          places = places.filter(x => x !== r); moved = follow(label, r.match[0]);
        } else {
          // one place, or several at once ({ places: [...] }): naming many in a row saves them together
          const b = await req.json<PlaceChange | { places: PlaceChange[] }>(), all = b && 'places' in b ? b.places : [b];
          if (!Array.isArray(all) || all.length > 100) return json({ error: 'places must be a list of up to 100' }, 400);
          for (const x of all) {
            const r = changePlace(places, x);
            if ('error' in r) return json(r, 400);
            places = r.places; moved = follow(r.from, r.to) || moved;
          }
        }
        if (moved) await putKv(env, 'subscriptions', prefs);
        const nextState = { ...state, rules: { ...state.rules, places } };
        await putKv(env, 'state', nextState);
        const stats = await recomputeStats(env, nextState);
        await dropCache(env);
        return json({ ok: true, places: places.length, usualMonth: stats.typical });
      }

      if (route === 'POST /api/places/apart') {              // "No, they're different places": don't ask again
        const key = String((await req.json<{ key: string }>())?.key ?? '');
        if (!key || key.length > 200) return json({ error: 'key is required' }, 400);
        await putKv(env, 'state', { ...state, rules: { ...state.rules, apart: [...new Set([...(state.rules.apart ?? []), key])].slice(-300) } });
        await dropCache(env);
        return json({ ok: true });
      }

      if (route === 'POST /api/people') {
        const p = await req.json<PersonRule & { previousLabel?: string }>();
        const label = String(p?.label ?? '').trim(), match = asList(p?.match);
        if (!label || !RELATIONS.includes(p.as) || !match.length) return json({ error: 'label, as (friend | family | wallet | other) and match (one or more bank names) are required' }, 400);
        const replaced = new Set([label, String(p.previousLabel ?? '').trim()].filter(Boolean));
        const list = state.rules.people.filter(x => !replaced.has(x.label));
        list.push({ label, as: p.as, match, ...(p.category ? { category: p.category } : {}), ...(asList(p.tags).length ? { tags: asList(p.tags) } : {}) });
        return json(await savePeople(env, state, list));
      }

      if (route === 'POST /api/people/merge') {
        const m = await req.json<{ into: string; from: string[] }>();
        const into = String(m?.into ?? '').trim(), from = asList(m?.from).filter(x => x !== into);
        if (!into || !from.length) return json({ error: 'into (a person or bank name) and from (people or bank names) are required' }, 400);
        const byLabel = new Map(state.rules.people.map(p => [p.label, p]));
        const target: PersonRule = byLabel.get(into) ?? { label: into.replace(/\s+/g, ' '), as: 'other', match: [into] };
        const names = new Set(asList(target.match)), tags = new Set(target.tags ?? []);
        for (const f of from) {
          const p = byLabel.get(f);
          if (p) { asList(p.match).forEach(n => names.add(n)); (p.tags ?? []).forEach(t => tags.add(t)); }
          else names.add(f); // a bank name that wasn't a person yet
        }
        const list = state.rules.people.filter(p => p.label !== target.label && !from.includes(p.label));
        list.push({ ...target, match: [...names], ...(tags.size ? { tags: [...tags] } : {}) });
        return json(await savePeople(env, state, list));
      }

      if (route === 'DELETE /api/people') {
        const label = url.searchParams.get('label') ?? '';
        if (!state.rules.people.some(x => x.label === label)) return json({ error: `no person called "${label}"` }, 404);
        return json(await savePeople(env, state, state.rules.people.filter(x => x.label !== label)));
      }

      return json({ error: 'not found' }, 404);
    } catch (err) {
      console.error(err);
      const msg = String((err as Error)?.message ?? err);
      return url.pathname.startsWith('/api/sms') ? smsReply({ error: msg, notify: { title: 'Millim: server error', body: msg } }, 500) : json({ error: msg }, 500);
    }
  },
  // daily after the EGX closes (see wrangler.jsonc triggers): refresh share prices
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    // runs every hour; fetches prices only at the market's closing hour on trading days (Settings → Data → Share prices)
    ctx.waitUntil(getKvOr<AppConfig | null>(env, 'config', null).then(async c => {
      useConfig(c);
      const now = cairo(), p = config().prices, weekday = new Date(`${now.slice(0, 10)}T12:00:00Z`).getUTCDay();
      if (Number(now.slice(11, 13)) !== p.hour || !p.days.includes(weekday)) return;
      const r = await refreshPrices(env); console.log('prices', r.updated);
    }).catch(e => console.error('prices failed', e)));
  },
} satisfies ExportedHandler<Env>;
