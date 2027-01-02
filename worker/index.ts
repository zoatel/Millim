/**
 * Millim — personal spending tracker API (Cloudflare Worker + D1). The web app is served from public/.
 *
 *   POST /api/sms       { text, receivedAt? }            ← iOS Shortcut, on every bank SMS (plain text or a form works too)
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
 *   POST /api/people    { people: [the same, or { into, match }, …], remove?, skip?, ask? }   ← several at once · names not to ask about, or to ask again
 *   POST /api/people/merge { into, from: [label or bank name, …] }                    ← one person, many names
 *   DELETE /api/people?label=…
 *   GET  /api/places                                      ← every place you paid, with its names and your rule
 *   POST /api/places    { label, names? | add?, category?, previousLabel? } · DELETE ?label=…   ← your name for a place, everywhere
 *   POST /api/places    { places: [the same, …] } · POST /api/places/apart { key }   ← several at once · two places that aren't the same
 *   POST /api/places/ask    { texts }                     ← what kind of places these are, says the AI { answers, off? } (saves nothing)
 *   POST /api/places/same   { places: [{ name, category, fixed? }] }   ← which of these are one place { joins, off? } (saves nothing)
 *   POST /api/places/sorted { items }                     ← keep those answers, as rules marked `by: 'ai'`; yours stay as they are
 *   GET  /api/budgets   · POST /api/budgets { category | "total", amount | null }   ← monthly limits
 *   GET  /api/weekly                                      ← the Sunday summary (for a scheduled Shortcut)
 *   GET  /api/coming                                      ← what's due, what's free until your salary, and what this month will come to
 *   POST /api/coming { id?, name?, amount?, date?, paid?, not? } · DELETE ?id=…   ← add / change something you know is coming, say it's paid, or that a payment isn't it
 *   POST /api/coming { id, due, paid? | not? }              ← the same for one time of something you added that repeats
 *   GET  /api/subscriptions                               ← recurring charges (found + added by you), with fees
 *   POST /api/subscriptions { id?, name, amount, cadence, day, month?, fx?, match?, from? } · DELETE ?id=…   ← add / change / remove yours
 *   POST /api/subscriptions/hide { name, hidden }         ← hide a found one that isn't a subscription
 *   POST /api/prices/refresh                              ← fetch the prices of what you hold now (also runs daily after the market closes)
 *   GET  /api/prices?keys=XAU,FX:USD,EGX:COMI&kept?       ← prices of these { prices, gaps }, now or as last kept (saves nothing) · GET /api/prices/find?q=…   ← shares by name
 *   POST /api/holdings  { id?, kind, symbol?, market?, shares, avgCost?, paid?, name?, currency?, purity?, rate?, until?, price?, gram?, payments? } · DELETE ?id=…   ← src/assets/holdings.ts
 *   GET  /api/holdings/payments                          ← what may have bought something you hold: the last two years' payments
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
 *   POST /api/restore   { id, part, n, rows }             ← one piece of a copy, set aside · POST /api/restore/commit { id, counts }   ← swap it in
 *   GET  /api/report                                      ← the messages Millim couldn't read { messages: [{ text, loose? }] } (src/report.ts hides what's private in them)
 *   GET  /api/update    · POST /api/update { hook? }       ← can it update itself { ready } · have Cloudflare deploy the newest version (scripts/deploy.mjs)
 *   GET  /api/config · POST /api/config { bank?, timeZone?, accounts? }   ← your bank, time zone and accounts (Settings → Accounts)
 *   GET  /api/settings · POST /api/settings { salary?, salaryParts?, salaryDays?, salaryFrom?, oneOffThreshold? }    ← your money rules + the app's status
 *   POST /api/pair · GET /api/pair                        ← a one-time code to sign in another device { code, until } · is it still unused { open }
 *   GET  /api/devices · DELETE ?id=…                      ← who is signed in { devices, shared } · sign one out (an id, "me", or "shared": API_TOKEN)
 *   POST /api/devices/own { fresh? }                      ← a token of this device's own, if it uses the shared one (or `fresh`) { token? }
 *   POST /api/devices/lost                                ← a phone was lost: only the device that asks stays signed in, and the shortcut's link stops
 *   GET  /api/health                                      (no auth)
 *
 *   GET  /api/setup                                       (no auth) how this install is signed in to: { password, token }
 *   POST /api/setup { password } or { code }              (no auth) → { token }: a new token for this device
 *
 * Answers: 200, or { error } in a sentence with 400 (not possible as asked), 401 (sign in), 404, 409 (changed meanwhile: do it
 * again), 429 (too many wrong passwords) or 503 (the database is away: try again). After an error nothing is saved.
 *
 * Every other /api request needs `Authorization: Bearer <token>`: the Worker secret API_TOKEN, or a token made with the
 * setup password. The shortcut's private link is the exception: it can deliver a message, and nothing else.
 */
import { parseCib, splitSms } from '../src/parser/cib.ts';
import { computeLive, missingDays, windowStart, type LiveState, type LiveResult, type WindowSms } from '../src/live/compute.ts';
import { CURRENCIES, boughtBy, boughtGroup, gramPrice, holdingId, holdingName, keysOf, KINDS, kindOf, PURITIES, SHOPS, typedKey, usedPrices, valuePositions, type Gaps, type Holding, type Kind, type PaidWith, type Prices } from '../src/assets/holdings.ts';
import { findQuestions, isKey, longestWord, MARKETS, priceQuestion, readFound, readPrices, SCANNER, SHOP_PRICES, shopRatio, type Row } from '../src/assets/quotes.ts';
import { deviceName, type Device, type Devices } from '../src/devices.ts';
import type { Entry } from '../src/ledger/build.ts';
import { applyPlaces, bareName, nameLetters, norm, normExact, personFor, sameName, type EntryGroup, type Override, type PersonRule, type PlaceRule, type Rules } from '../src/ledger/rules.ts';
import { computeStats, STATS_VERSION, type Stats } from '../src/live/stats.ts';
import { type Cadence, detectSubscriptions, nextCharge, trackCharges } from '../src/ledger/subscriptions.ts';
import { ahead, dailySpending, daysTo, duesOf, monthEnd, monthLastDay, monthlyParts, openDue, paidAs, paidOnTime, payCame, paydays, paysIn, settle, type MonthDays, type Pay, type Planned, type Settled, type Untied } from '../src/ledger/coming.ts';
import { reapply } from '../src/ledger/finalize.ts';
import { applyCashDeposits, type CashPayback } from '../src/ledger/household.ts';
import { applySpread, monthsBetween, statementOf, type ManualPlan } from '../src/ledger/installments.ts';
import { categorize, CATEGORIES, withoutCodes } from '../src/categorize/merchants.ts';
import { suggestCategory } from '../src/categorize/suggest.ts';
import { AI_CATEGORIES, answerText, asItem, AT_ONCE, cleanName, COMPARED, joinedItems, joinQuestion, joins, MODELS, NAMING, readJoined, renamed, sortedItems, sortNames, textOf, toName, toSort, withSorted, type Item, type Join, type Joinable, type PlaceSeen, type Say, type Sorted } from '../src/categorize/ai.ts';
import { shownName } from '../src/categorize/names.ts';
import { readablePerson } from '../src/ledger/english.ts';
import { samePlaces } from '../src/ledger/similar.ts';
import { ownName } from '../src/ledger/who.ts';
import { fxOf } from '../src/ledger/fees.ts';
import type { ParsedSms } from '../src/parser/types.ts';
import { accountOf } from '../src/ledger/accounts.ts';
import { FORMAT, isMonthDay, isState, isTimeZone, isWhole, PARTS, PRIVATE_KEYS, PRIVATE_PREFIXES, type Part } from '../src/backup.ts';
import { DEPLOY_HOOK } from '../src/version.ts';
import { isSetUp, accountById, config, cur, hasCard, household, idOf, owedBy, useConfig, type AppConfig } from '../src/config.ts';
import { POLICY } from '../src/ledger/policy.ts';
import type { PayFrom } from '../src/ledger/salary.ts';

export interface Env {
  DB: D1Database; ASSETS: Fetcher;
  /** An install set up by hand: the one token, as a Worker secret. */
  API_TOKEN?: string;
  /** An install made with the Deploy button: the password chosen there. It creates the tokens (src: auth, below). */
  SETUP_PASSWORD?: string;
  /** Cloudflare Workers AI, in this account: it sorts places (src/categorize/ai.ts). Without it, everything else works. */
  AI?: { run(model: string, input: object): Promise<unknown> };
  /** This request's copy of the setup. Requests share the module's one (src/config.ts) and take turns at every wait. */
  setup?: AppConfig | null;
}
interface Holdings { holdings: Holding[]; prices: Prices; gaps?: Gaps }
/** Monthly limits you set. `total`, when set, replaces the usual month as the month's target. */
interface Budgets { total?: number | null; categories: Record<string, number> }
/** Subscriptions you add yourself (paid in cash, by another card, or just to keep an eye on). */
/** Without `match` it isn't tied to a place: `Untied` in src/ledger/coming.ts says what the rest is. */
interface ManualSub extends Untied { fx?: boolean; match?: string }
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
// A pattern is slow the first time it's used. That happens here, while the Worker starts, and not in someone's first request:
// the free plan gives a request 10 ms, and starting a lot more.
for (const t of ['New Shop 12 Cairo', 'مطعم جديد', 'New Shop 12 Cairo']) { suggestCategory(t); categorize(t, 1); shownName(t, `PAYMOB- ${t} PHARM`); shownName(`${t} LLC`); parseCib(`EGP 1.00 ${t} 01/01/26 10:00`); }
clock();

const egp = (n: number) => FMT2.format(Math.abs(n));
const egp0 = (n: number) => FMT0.format(Math.round(n));
const JSON_TYPE = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const text = (body: string, status = 200) => new Response(body, { status, headers: JSON_TYPE });
const json = (data: unknown, status = 200) => text(JSON.stringify(data), status);
/** A request that can't be done as asked: says why, and nothing was saved. */
class Refused extends Error { status: number; constructor(error: string, status = 400) { super(error); this.status = status; } }
const no = (error: string, status = 400): never => { throw new Refused(error, status); };
/** For the iOS Shortcut: besides `notify`, flat `title` / `body` / `message` strings (nested dictionaries are fragile in Shortcuts). */
const smsReply = (data: Record<string, unknown> & { notify?: { title: string; body: string } | null }, status = 200) =>
  json({ ...data, title: data.notify?.title ?? null, body: data.notify?.body ?? null, message: data.notify ? `${data.notify.title}\n${data.notify.body}` : null }, status);

/** Cairo wall-clock time, YYYY-MM-DDTHH:MM:SS (that's how every date in the ledger is stored). */
function cairo(d = new Date()): string {
  const p = Object.fromEntries(clock().formatToParts(d).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}
/** Minutes from one local time to another. */
const minutes = (from: string, to: string) => (Date.parse(`${to.slice(0, 16)}Z`) - Date.parse(`${from.slice(0, 16)}Z`)) / 60_000;
const dayBefore = (day: string, n = 1) => new Date(Date.parse(day.slice(0, 10)) - n * 864e5).toISOString().slice(0, 10);
/** When something happened, as the ledger writes it. A time that doesn't exist or is days ahead would confuse every screen after it: then it's now. */
function toCairo(v?: unknown): string {
  const now = cairo(), s = typeof v === 'string' ? v.trim() : '';
  let at = '';
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) { const d = new Date(s); if (!isNaN(+d)) at = cairo(d); }
  if (!at) { const m = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)/); if (m) at = `${m[1]}T${m[2].length === 5 ? m[2] + ':00' : m[2]}`; }
  return isDay(at) && minutes(now, at) < 2 * 24 * 60 ? at : now;
}
async function hash(s: string): Promise<string> {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].slice(0, 12).map(x => x.toString(16).padStart(2, '0')).join('');
}

// ---------- what people send ----------
// Checked here, before it's saved: one stored value of the wrong kind could stop every screen from opening.

/** One line of text, at most `max` characters; empty when it isn't text. */
const line = (v: unknown, max: number) => (typeof v === 'string' || typeof v === 'number' ? [...String(v).slice(0, max * 4).replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim()].slice(0, max).join('').trim() : '');
/** An amount to the piastre. NaN when it isn't one, or is a billion or more. */
const amountOf = (v: unknown) => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN; return Math.abs(n) < 1e9 ? r2(n) : NaN; };
/** A day that exists, with or without a time after it. */
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(T([01]\d|2[0-3]):[0-5]\d.*)?$/.test(v) && !isNaN(Date.parse(v.slice(0, 10))) && new Date(v.slice(0, 10)).toISOString().startsWith(v.slice(0, 10));
const timeIn = (v: string) => (v.length > 10 ? v.slice(11, 16) : undefined);
const asList = (m: unknown) => (Array.isArray(m) ? m : [m]).filter(x => typeof x === 'string' || typeof x === 'number').map(x => String(x).trim().slice(0, 200)).filter(Boolean).slice(0, 300);
/** The body as an object, read again for every try (a try may change it). */
const bodyOf = (req: Request) => { let raw: Promise<string> | undefined; return async <T,>(): Promise<T> => {
  let b: unknown; try { b = JSON.parse(await (raw ??= req.text())); } catch { /* not JSON */ }
  return b && typeof b === 'object' ? b as T : no("The request isn't a JSON object, so nothing was changed.");
}; };

// ---------- signing in ----------

/**
 * Tokens made with the setup password or a QR code, one per device. Only their hashes are kept; past 50, the oldest goes.
 * `shared`: the API_TOKEN secret, which everything set up by hand uses. `stopped` is the hash of the one that was stopped, so
 * another value of the secret works again.
 */
interface Auth { tokens: { hash: string; at: string; name?: string; seen?: string }[]; shared?: { seen?: string; stopped?: string } }
const MAX_TOKENS = 50, MIN_PASSWORD = 10, SHARED = 'shared';
const SEEN_MS = 60 * 60_000;   // "last used" is written once an hour at most
const authOf = (env: Env) => patient(() => getKv<Auth>(env, 'auth', { tokens: [] }));
/** The shared token's hash, while it works. */
const sharedHash = async (env: Env, auth: Auth) => { const h = env.API_TOKEN ? await sha(env.API_TOKEN) : undefined; return h === auth.shared?.stopped ? undefined : h; };
/** How a device is called in the API: the start of its hash, which opens nothing. */
const deviceId = (hash: string) => hash.slice(0, 12);
const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(x => x.toString(16).padStart(2, '0')).join('');
/** Compared as hashes, so the time it takes says nothing about how much matched. */
const same = async (a: string, b: string) => { const [x, y] = await Promise.all([sha(a), sha(b)]); let d = 0; for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i); return d === 0; };

/** Who is asking: a device's id, SHARED, or nobody. Throws when the database can't be asked: that isn't a wrong token, and the app would sign the device out. */
async function signedIn(env: Env, req: Request): Promise<string | null> {
  const token = req.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return null;
  const [auth, hash] = await Promise.all([authOf(env), sha(token)]), shared = hash === await sharedHash(env, auth), mine = shared ? auth.shared : auth.tokens.find(t => t.hash === hash);
  if (!shared && !mine) return null;
  const now = Date.now(), before = new Date(now - SEEN_MS).toISOString();
  if (!(mine?.seen && mine.seen > before)) await seen(env, shared ? null : hash, new Date(now).toISOString(), before, deviceName(req.headers.get('user-agent') ?? '')).catch(e => console.error(e));   // only a note: it stops nothing
  return shared ? SHARED : deviceId(hash);
}
/** Written inside the database, like everything here: another device may be signing in or out. Requests at the same moment write it once. */
async function seen(env: Env, hash: string | null, now: string, before: string, name?: string) {
  await (hash === null
    ? env.DB.prepare(`INSERT INTO kv (key, value) VALUES ('auth', json_patch('{"tokens":[]}', ?1)) ON CONFLICT(key) DO UPDATE SET value = json_patch(kv.value, ?1) WHERE coalesce(json_extract(kv.value, '$.shared.seen'), '') < ?2`)
      .bind(JSON.stringify({ shared: { seen: now } }), before)
    : env.DB.prepare(`UPDATE kv SET value = json_set(value, '$.tokens', (SELECT json_group_array(json(CASE WHEN json_extract(t.value, '$.hash') = ?1 THEN json_patch(json_patch(?2, t.value), ?3) ELSE t.value END)) FROM json_each(kv.value, '$.tokens') AS t))
      WHERE key = 'auth' AND EXISTS (SELECT 1 FROM json_each(kv.value, '$.tokens') AS t WHERE json_extract(t.value, '$.hash') = ?1 AND coalesce(json_extract(t.value, '$.seen'), '') < ?4)`)
      .bind(hash, JSON.stringify(name ? { name } : {}), JSON.stringify({ seen: now }), before)).run();   // a name it already has stays
}

/** Keeps the devices whose id is (or isn't) this one. */
const keepDevices = (env: Env, id: string, is: '=' | '<>') => env.DB.prepare(`UPDATE kv SET updated_at = CURRENT_TIMESTAMP, value = json_set(value, '$.tokens', (SELECT json_group_array(json(t.value)) FROM json_each(kv.value, '$.tokens') AS t WHERE substr(json_extract(t.value, '$.hash'), 1, 12) ${is} ?)) WHERE key = 'auth'`).bind(id);
/** A QR code that wasn't used yet would let a device back in. */
const dropPairs = (env: Env) => env.DB.prepare("DELETE FROM kv WHERE key >= 'pair:' AND key < 'pair;'");
const stopShared = async (env: Env) => env.DB.prepare(`INSERT INTO kv (key, value) VALUES ('auth', json_patch('{"tokens":[]}', ?1)) ON CONFLICT(key) DO UPDATE SET updated_at = CURRENT_TIMESTAMP, value = json_patch(kv.value, ?1)`)
  .bind(JSON.stringify({ shared: { stopped: await sha(env.API_TOKEN ?? '') } }));

async function devices(env: Env, me: string): Promise<Devices> {
  const auth = await authOf(env), at = (t?: string) => (t ? cairo(new Date(t)).slice(0, 16) : undefined), last = (d: Device) => d.seen ?? d.at;
  return {
    devices: auth.tokens.map(t => ({ id: deviceId(t.hash), name: t.name, at: at(t.at)!, seen: at(t.seen), ...(deviceId(t.hash) === me ? { here: true as const } : {}) }))
      .sort((a, b) => Number(!!b.here) - Number(!!a.here) || last(b).localeCompare(last(a))),
    shared: await sharedHash(env, auth) ? { seen: at(auth.shared?.seen), ...(me === SHARED ? { here: true as const } : {}) } : null,
    password: !!env.SETUP_PASSWORD,
  };
}
/** One that's gone already is signed out too. Signing out yourself leaves the QR code: it may be for your next device. */
async function signOut(env: Env, me: string, id: string) {
  if (id === SHARED && me === SHARED) no('This device uses the shared token itself. Reload Millim, then try again.', 409);
  await env.DB.batch(id === 'me' ? [keepDevices(env, me, '<>')] : [id === SHARED ? await stopShared(env) : keepDevices(env, id, '<>'), dropPairs(env)]);
}
/** A lost phone has its app, its widget and its shortcut: all of them stop, whatever they were signed in with. */
async function onlyThis(env: Env, me: string) {
  if (me === SHARED) no('This device needs a token of its own first. Reload Millim, then try again.', 409);
  await env.DB.batch([keepDevices(env, me, '='), dropPairs(env), ...(env.API_TOKEN ? [await stopShared(env)] : []), env.DB.prepare("DELETE FROM kv WHERE key = 'phone'")]);
}

/** The key in the shortcut's private link. It isn't a token: it opens POST /api/sms/<key> only. Kept as it is, so the app can show the link again. */
interface Phone { key: string; at: string }
const phoneOf = (env: Env) => getKv<Phone | null>(env, 'phone', null);
/** The link's key, made the first time it's asked for. `fresh`: a new one, and the old one stops working. */
async function phoneKey(env: Env, fresh: boolean): Promise<string> {
  const phone = fresh ? null : await phoneOf(env);
  if (phone) return phone.key;
  // two screens asking for the first time at once get the same one
  await env.DB.prepare(`INSERT INTO kv (key, value) VALUES ('phone', ?) ${fresh ? UPSERT : 'ON CONFLICT(key) DO NOTHING'}`).bind(JSON.stringify({ key: randomHex(20), at: new Date().toISOString() } satisfies Phone)).run();
  return (await phoneOf(env))!.key;
}

/**
 * Wrong passwords: five from one address, then none until the quarter of an hour is over; so a stranger can't lock out the
 * person. And 50 from everywhere, for someone with many addresses. Each try is counted, in the database, before it's compared:
 * a hundred at once are still a hundred.
 */
const TRIES = 5, TRIES_ALL = 50, LOCK_MS = 15 * 60_000;
async function signInWithPassword(env: Env, password: string, address: string, agent: string): Promise<Response> {
  if (!env.SETUP_PASSWORD) return json({ error: 'This Millim has no setup password. Add a secret called SETUP_PASSWORD to its Worker in Cloudflare.' }, 400);
  if (env.SETUP_PASSWORD.length < MIN_PASSWORD) return json({ error: `The setup password is too short: change SETUP_PASSWORD in Cloudflare to at least ${MIN_PASSWORD} characters.` }, 400);
  // an IPv6 home has a whole network of addresses: it counts as one
  const slot = Math.floor(Date.now() / LOCK_MS), who = address.includes(':') ? address.split(':').slice(0, 4).join(':') : address;
  const mine = `try:${slot}:${(await sha(who)).slice(0, 16)}`, all = `try:${slot}:all`, wait = Math.ceil(((slot + 1) * LOCK_MS - Date.now()) / 60_000);
  const locked = json({ error: `Too many wrong passwords. Try again in ${wait} minute${wait === 1 ? '' : 's'}.` }, 429);
  const over = (rows: { key: string; value: string }[], by = 0) => rows.some(r => Number(r.value) >= (r.key === all ? TRIES_ALL : TRIES) + by);
  if (over(await read(env, 'SELECT key, value FROM kv WHERE key IN (?, ?)', mine, all))) return locked;
  const add = (key: string) => env.DB.prepare("INSERT INTO kv (key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1 RETURNING key, value").bind(key);
  const [, a, b] = await env.DB.batch<{ key: string; value: string }>([env.DB.prepare("DELETE FROM kv WHERE key >= 'try:' AND key < ?").bind(`try:${slot}:`), add(mine), add(all)]);
  if (over([...a.results, ...b.results], 1)) return locked;
  if (!await same(password, env.SETUP_PASSWORD)) return json({ error: "That isn't the password you chose when you made your Millim." }, 403);
  await env.DB.prepare('DELETE FROM kv WHERE key = ?').bind(mine).run();
  return json({ token: await newToken(env, agent) });
}

const randomHex = (bytes: number) => [...crypto.getRandomValues(new Uint8Array(bytes))].map(x => x.toString(16).padStart(2, '0')).join('');
/** Added inside the database, so two devices signing in at once are both signed in. */
async function newToken(env: Env, agent: string): Promise<string> {
  const token = randomHex(32), now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO kv (key, value) VALUES ('auth', json_object('tokens', json_array(json(?1)))) ON CONFLICT(key) DO UPDATE SET updated_at = CURRENT_TIMESTAMP,
    value = json_set(kv.value, '$.tokens', json_insert((SELECT json_group_array(json(t.value)) FROM json_each(kv.value, '$.tokens') AS t WHERE t.key > json_array_length(kv.value, '$.tokens') - ?2), '$[#]', json(?1)))`)
    .bind(JSON.stringify({ hash: await sha(token), at: now, name: deviceName(agent), seen: now } satisfies Auth['tokens'][number]), MAX_TOKENS).run();
  return token;
}

/**
 * The code behind the QR: a signed-in device makes it, another one signs in with it. It works once, for 10 minutes, and
 * a new one replaces it. Only its hash is kept.
 */
const PAIR_MS = 10 * 60_000;
async function newPair(env: Env): Promise<{ code: string; until: number }> {
  const code = randomHex(16), until = Date.now() + PAIR_MS;
  await env.DB.batch([dropPairs(env), put(env, `pair:${await sha(code)}`, until)]);
  return { code, until };
}
async function signInWithCode(env: Env, code: string, agent: string): Promise<Response> {
  // taken out as it's read, so that two devices can't use the same code
  const row = await env.DB.prepare('DELETE FROM kv WHERE key = ? RETURNING value').bind(`pair:${await sha(code)}`).first<{ value: string }>();
  if (!row || Number(row.value) < Date.now()) return json({ error: 'This code was already used, or is more than 10 minutes old. Sign in here, or make a new code.' }, 403);
  return json({ token: await newToken(env, agent) });
}

// ---------- data access ----------

const read = async <T = { value: string }>(env: Env, sql: string, ...args: (string | number)[]): Promise<T[]> => {
  const { results } = await env.DB.prepare(sql).bind(...args).all<T>();
  if (env.setup !== undefined) useConfig(env.setup);   // another request may have put its own in place while this one waited
  return results;
};
/** The database can be away for a moment. Only for what is safe to do twice. */
async function patient<T>(f: () => Promise<T>): Promise<T> {
  for (let go = 1; ; go++) try { return await f(); } catch (e) { if (go === 3) throw e; await new Promise(r => setTimeout(r, 150 * go)); }
}

/** What a new install starts from: no closed months, no rules, nothing invested. Saved the first time something changes. */
const EMPTY = {
  state: (): LiveState => ({ coverage: {}, anchors: [], rules: { people: [], overrides: [] }, carry: { open: [], plans: [] }, creditPlans: [] }),
  holdings: (): Holdings => ({ holdings: [], prices: {} }),
  budgets: (): Budgets => ({ categories: {} }),
  subscriptions: (): SubPrefs => ({ added: [], hidden: [] }),
  planned: (): Planned[] => [],
};
async function getKv<T>(env: Env, key: string, fallback: T): Promise<T> {
  const [row] = await read(env, 'SELECT value FROM kv WHERE key = ?', key);
  return row ? (JSON.parse(row.value) as T) : fallback;
}
const UPSERT = 'ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP';
const put = (env: Env, key: string, value: unknown) => env.DB.prepare(`INSERT INTO kv (key, value) VALUES (?, ?) ${UPSERT}`).bind(key, JSON.stringify(value));

/**
 * Where a request starts from, read at one moment. Two counters say whether something was saved since: `all` moves with every
 * change, `closed` only with the ones that can change closed months (rules, accounts, statements).
 */
interface Start { env: Env; state: LiveState; all: number; closed: number }
const COUNT = (which: 'all' | 'closed') => `COALESCE((SELECT CAST(value AS INTEGER) FROM kv WHERE key = 'count:${which}'), 0)`;
const count = (env: Env, which: 'all' | 'closed') => env.DB.prepare(`INSERT INTO kv (key, value) VALUES ('count:${which}', '1') ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1`);
const START = "SELECT key, value FROM kv WHERE key IN ('state', 'config', 'count:all', 'count:closed')";
function startFrom(env: Env, rows: { key: string; value: string }[]): Start {
  const kv = Object.fromEntries(rows.map(r => [r.key, r.value])), setup = kv.config ? JSON.parse(kv.config) as AppConfig : null;
  useConfig(env.setup = setup);   // your bank, time zone and accounts (Settings → Accounts)
  return { env, state: kv.state ? JSON.parse(kv.state) as LiveState : EMPTY.state(), all: Number(kv['count:all'] ?? 0), closed: Number(kv['count:closed'] ?? 0) };
}

/** Thrown when something else was saved after this request read its data. The request is then done again, on top of that. */
const OUTDATED = new Error('Something else was being saved at the same time. Try again.');
/**
 * Save what a request worked out, all of it or nothing, and only on top of what it read: two phones, a message arriving or
 * the price fetch can't undo each other's changes. `closed`: it can change closed months.
 */
async function save(from: Start, values: { state?: LiveState; config?: AppConfig; holdings?: Holdings; budgets?: Budgets; subscriptions?: SubPrefs; planned?: Planned[] }, closed = false, more: D1PreparedStatement[] = []): Promise<void> {
  const { env } = from;
  try {
    await env.DB.batch([
      // an empty value isn't allowed in this table, so when the count has moved this line stops the whole batch
      env.DB.prepare(`INSERT INTO kv (key, value) SELECT 'outdated', NULL WHERE ${COUNT('all')} != ?`).bind(from.all),
      ...more, ...Object.entries(values).map(([k, v]) => put(env, k, v)), count(env, 'all'), ...(closed ? [count(env, 'closed')] : []),
    ]);
  } catch (e) { throw /NOT NULL constraint failed: kv\.value/.test(String(e)) ? OUTDATED : e; }
}

// Bump when a kept shape changes, or when Millim learns new places: a deploy then never shows an old answer.
const CACHE_VERSION = 20;
/**
 * A worked-out answer, kept as text until something it depends on changes (its key holds the count it was made at).
 * If something changed while it was being worked out, it's given but not kept.
 */
async function kept(from: Start, name: string, of: 'all' | 'closed', build: () => Promise<object>): Promise<string> {
  const [row] = await read(from.env, 'SELECT value FROM kv WHERE key = ?', keptAs(from, name, of));
  return row ? row.value : keep(from, name, of, await build());
}
const keptAs = (from: Start, name: string, of: 'all' | 'closed') => `cache:${name}:${CACHE_VERSION}.${STATS_VERSION}:${of === 'all' ? `${from.all}:${cairo().slice(0, 10)}` : from.closed}`;
async function keep(from: Start, name: string, of: 'all' | 'closed', answer: object): Promise<string> {
  const { env } = from, key = keptAs(from, name, of), value = JSON.stringify({ ...answer, v: CACHE_VERSION });
  // not being able to keep it (the day's free writes are used up) is no reason to fail
  await env.DB.batch([
    env.DB.prepare('DELETE FROM kv WHERE key >= ? AND key < ?').bind(`cache:${name}`, `cache:${name};`),
    env.DB.prepare(`INSERT OR REPLACE INTO kv (key, value) SELECT ?, ? WHERE ${COUNT(of)} = ?`).bind(key, value, from[of]),
  ]).catch(e => console.error('not kept', name, e));
  return value;
}

async function frozenEntries({ env, state }: Start, { month, since }: { month?: string; since?: string } = {}): Promise<Entry[]> {
  // always in the order they were saved: of two alike on one day, a fix then takes the same one on every screen
  const [where, args]: [string, string[]] = month ? ['WHERE month = ?', [month]] : since ? ['WHERE month >= ?', [since]] : ['', []];
  const entries = reapply((await read<{ data: string }>(env, `SELECT data FROM frozen_entries ${where} ORDER BY rowid`, ...args)).map(r => JSON.parse(r.data) as Entry), state.rules);
  const until = state.coverage[idOf('credit')];                 // installments spread over closed months; later ones are in the live window
  if (until) applySpread(entries, state.rules.installments, statementOf(until), day => day <= until && (!month || day.startsWith(month)));
  return entries;
}
async function loadLive({ env, state }: Start, spread = true): Promise<LiveResult> {
  const rows = await read<{ id: string; received_at: string; parsed: string; consumed: number }>(env, 'SELECT id, received_at, parsed, consumed FROM sms WHERE received_at >= ? ORDER BY received_at, rowid', windowStart(state.coverage));
  const window: WindowSms[] = rows.map(r => ({ id: r.id, receivedAt: r.received_at, parsed: JSON.parse(r.parsed), consumed: r.consumed === 1 }));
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
async function cardPurchases(from: Start, { day, amounts }: { day?: string; amounts?: number[] } = {}): Promise<Pick<Entry, 'id' | 'date' | 'amount' | 'merchant' | 'category' | 'group'>[]> {
  const card = idOf('credit'), fits = (e: Entry) => (day ? e.date.startsWith(day) : amounts ? amounts.some(a => Math.abs(a - e.amount) < 0.01) : e.amount >= 300);
  const [where, args]: [string, (string | number)[]] = day ? ['substr(date, 1, 10) = ?', [day]] : amounts ? [`amount IN (${amounts.map(() => '?').join(', ')})`, amounts] : ['amount >= 300', []];
  const [frozen, live] = await Promise.all([read<{ data: string }>(from.env, `SELECT data FROM frozen_entries WHERE account = ? AND ${where} ORDER BY date DESC LIMIT 200`, card, ...args), loadLive(from, false)]);
  return [...reapply(frozen.map(r => JSON.parse(r.data) as Entry), from.state.rules), ...live.entries]
    .filter(e => e.account === card && e.type === 'expense' && e.amount > 0 && e.source !== 'fee' && e.source !== 'inferred' && e.category !== 'Bank Fees' && fits(e))
    .sort((a, b) => b.date.localeCompare(a.date))
    .map(e => ({ id: e.id, date: e.date, amount: e.amount, merchant: e.merchant, category: e.category, ...(e.group ? { group: e.group } : {}) }));
}

// your month's spending: not household, not foreign currency, and not anything you grouped and kept out
const isPersonal = (e: { type: string; category: string; currency?: string; group?: string }) => e.type === 'expense' && e.category !== 'Household' && (e.currency ?? cur()) === cur() && !e.group;
const incomeKind = (c: string) => (c === 'Salary' || c === 'Extra work' ? 'work' : c === 'Family' ? 'family' : c === 'Interest' ? 'interest' : 'other');

const missingIn = (state: LiveState, month: string) => { const gap = missingDays(state); return gap && gap.from.slice(0, 7) <= month && gap.to.slice(0, 7) >= month ? { from: gap.from.startsWith(month) ? gap.from : `${month}-01`, to: gap.to } : null; };

/** One month's sums, as History shows them. */
interface MonthSum { month: string; spent: number; oneOff: number; grouped: number; household: number; income: Record<string, number>; categories: Record<string, number> }
function sumMonths(months: Map<string, MonthSum>, entries: Entry[]) {
  for (const e of entries) {
    if ((e.currency ?? cur()) !== cur() || e.type === 'transfer') continue;
    const k = e.date.slice(0, 7);
    const m = months.get(k) ?? { month: k, spent: 0, oneOff: 0, grouped: 0, household: 0, income: { work: 0, family: 0, interest: 0, other: 0 }, categories: {} };
    if (e.type === 'expense' && e.category === 'Household') m.household += e.amount;
    else if (e.type === 'expense' && e.group) { m.grouped += e.amount; m.oneOff += e.amount; } // spent, but kept out of the month's spending
    else if (e.type === 'expense') { m.spent += e.amount; if (e.oneOff) m.oneOff += e.amount; m.categories[e.category] = (m.categories[e.category] ?? 0) + e.amount; }
    else if (e.type === 'income') m.income[incomeKind(e.category)] += e.amount;
    months.set(k, m);
  }
}
/**
 * What the closed months come to: the usual month and each month's sums, and their places. A new message doesn't change them,
 * so years of history are read once, for both.
 */
interface Closed { 'closed-months': { stats: Stats; months: MonthSum[]; days: MonthDays[]; pays: Pay[] }; 'closed-places': { groups: Tally[] } }
async function closedPart<K extends keyof Closed>(from: Start, name: K): Promise<Closed[K]> {
  return JSON.parse(await kept(from, name, 'closed', async () => {
    const { coverage, incomplete, rules } = from.state, all = Object.keys(coverage).length ? await frozenEntries(from) : [], months = new Map<string, MonthSum>(), groups = new Map<string, Tally>();
    sumMonths(months, all); tally(groups, all, placeRules(rules));
    const stats = computeStats(all.map(e => ({ month: e.date.slice(0, 7), type: e.type, category: e.category, amount: e.amount, oneOff: !!e.oneOff })), coverage, incomplete);
    const both: Closed = { 'closed-places': { groups: [...groups.values()] },
      'closed-months': { stats, months: [...months.values()], days: stats.from ? dailySpending(all, stats.from, stats.to!, incomplete) : [], pays: paysIn(all).slice(-24) } };
    const other = name === 'closed-months' ? 'closed-places' : 'closed-months';
    await keep(from, other, 'closed', both[other]);
    return both[name];
  }));
}
const closedMonths = (from: Start) => closedPart(from, 'closed-months');

// ---------- summary (overview + widget) ----------

async function summary(from: Start, live: LiveResult) {
  const { env, state } = from, now = cairo(), month = now.slice(0, 7);
  const [{ stats }, holdings, frozen, budgets] = await Promise.all([closedMonths(from), getKv(env, 'holdings', EMPTY.holdings()), frozenEntries(from, { month }), getKv(env, 'budgets', EMPTY.budgets())]);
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
    g.amount = r2(g.amount + (e.amount < 0 || (e.groupBase?.type ?? e.type) === 'income' ? -1 : 1) * Math.abs(e.amount)); g.count++; byGroup.set(e.group, g);   // (paid back inside the group: less of it)
  }
  let run = 0;
  const daily = perDay.slice(0, day).map(v => r2((run += v)));  // spent so far, by day
  const categories = [...cats].map(([name, amount]) => ({ name, amount: r2(amount), usual: stats.categories?.[name] ?? 0, budget: budgets.categories[name] ?? null }))
    .sort((a, b) => b.amount - a.amount);
  // budgeted categories with nothing spent yet still show, at zero
  for (const [name, budget] of Object.entries(budgets.categories)) if (!cats.has(name)) categories.push({ name, amount: 0, usual: stats.categories?.[name] ?? 0, budget });
  // the finding: the category furthest above its usual month (worth saying only when it is clearly above)
  const over = !stats.months ? undefined : categories.filter(c => c.amount > 0 && c.name !== 'Paid back by friends').map(c => ({ ...c, excess: c.amount - c.usual }))
    .filter(c => c.excess > 300 && c.amount > c.usual * 1.5).sort((a, b) => b.excess - a.excess)[0];
  // days this month that no statement or message covers yet: comparing the rest with a whole month would mislead
  const missing = missingIn(state, month);
  const target = missing ? 0 : budgets.total || stats.typical;          // your budget for the month, or your usual month
  const pace = r2((target * day) / days);                  // where the target would be by today

  const inv = valuePositions(holdings.holdings, holdings.prices, holdings.gaps);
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
    investments: { value: inv.value, cost: inv.cost, pl: inv.pl, positions: inv.positions.map(p => {
      const g = state.rules.groups?.find(x => x.id === boughtGroup(p.id));
      return g ? { ...p, payments: g.entries.map((x): PaidWith => ({ date: x.time ? `${x.date}T${x.time}` : x.date, amount: x.amount })) } : p;
    }) },
    netWorth: r2(current - live.credit.owed + inv.value + h.outstanding + h.scheduled),
    review: live.entries.filter(e => e.needsReview && e.type !== 'transfer').length,
    // Recent: what you bought (salary, extra work and interest too, if the widget setting says so)
    recent: live.entries.filter(e => e.source !== 'fee' && e.type !== 'transfer' && (config().widget.incomeInRecent || !['Interest', 'Salary', 'Extra work'].includes(e.category))).slice(-8).reverse().map(readablePerson)
      .map(e => ({ date: e.date, amount: e.amount, type: e.type, merchant: e.merchant, category: e.category, needsReview: e.needsReview, ...(e.currency !== cur() ? { currency: e.currency } : {}) })),
  };
}
type Summary = Awaited<ReturnType<typeof summary>>;
const summaryText = (from: Start) => kept(from, 'summary', 'all', async () => summary(from, await loadLive(from)));
const getSummary = async (from: Start) => JSON.parse(await summaryText(from)) as Summary;

// ---------- history (every month) ----------

async function history(from: Start) {
  const [{ stats, months: closed }, live] = await Promise.all([closedMonths(from), loadLive(from)]), { state } = from;
  const months = new Map(closed.map(m => [m.month, m]));
  sumMonths(months, live.entries);
  const list = [...months.values()].sort((a, b) => a.month.localeCompare(b.month)).map(m => ({
    ...m, spent: r2(m.spent), oneOff: r2(m.oneOff), grouped: r2(m.grouped), household: r2(m.household),
    income: Object.fromEntries(Object.entries(m.income).map(([k, v]) => [k, r2(v)])),
    categories: Object.fromEntries(Object.entries(m.categories).map(([k, v]) => [k, r2(v)])),
  }));
  const gap = missingDays(state), partly = (m: string) => !!state.incomplete?.includes(m) || (!!gap && gap.from.slice(0, 7) <= m && gap.to.slice(0, 7) >= m);
  return { updatedAt: cairo(), typical: stats.typical, average: stats.average, usual: stats.categories, usualFrom: stats.from, usualTo: stats.to, months: list.map(m => (partly(m.month) ? { ...m, incomplete: true } : m)) };
}

// ---------- people ----------

interface NameStats { name: string; in: number; inCount: number; out: number; outCount: number; last: string }
async function people(from: Start) {
  const { env, state } = from;
  // every bank name you've exchanged money with, from closed months (SQL) and the live window
  const [frozen, live, sent] = await Promise.all([
    read<{ name: string; dir: string; n: number; total: number; last: string }>(env, `SELECT json_extract(data, '$.counterparty') AS name, json_extract(data, '$.direction') AS dir,
        COUNT(*) AS n, SUM(ABS(amount)) AS total, MAX(date) AS last FROM frozen_entries
      WHERE json_extract(data, '$.counterparty') IS NOT NULL AND json_extract(data, '$.source') != 'derived' GROUP BY name, dir`),
    loadLive(from),
    // your own name is on what you sent: it tells your other accounts and your family from the rest (src/ledger/who.ts)
    read<{ text: string }>(env, `SELECT json_extract(j.value, '$.description') AS text FROM kv, json_each(kv.value) j
      WHERE kv.key >= 'stmt:debit:' AND kv.key < 'stmt:debit;' AND text LIKE 'IPN Outward%Payer%' ORDER BY kv.key DESC LIMIT 40`),
  ]);
  const names = new Map<string, NameStats>();
  const add = (name: string, dir: string, n: number, total: number, last: string) => {
    const s = names.get(name) ?? { name, in: 0, inCount: 0, out: 0, outCount: 0, last: '' };
    if (dir === 'in') { s.in += total; s.inCount += n; } else { s.out += total; s.outCount += n; }
    if (last > s.last) s.last = last;
    names.set(name, s);
  };
  for (const r of frozen) add(bareName(r.name), r.dir, r.n, r.total, r.last);
  for (const e of live.entries) if (e.counterparty && e.source !== 'derived') add(bareName(e.counterparty), e.direction ?? (e.type === 'income' ? 'in' : 'out'), 1, Math.abs(e.amount), e.date);

  const rounded = (s: NameStats) => ({ ...s, in: r2(s.in), out: r2(s.out) });
  const list = state.rules.people.map(p => {
    const mine = [...names.values()].filter(n => personFor(state.rules, n.name) === p);
    const sum = mine.reduce((t, n) => ({ in: t.in + n.in, inCount: t.inCount + n.inCount, out: t.out + n.out, outCount: t.outCount + n.outCount, last: n.last > t.last ? n.last : t.last }), { in: 0, inCount: 0, out: 0, outCount: 0, last: '' });
    return { ...p, match: Array.isArray(p.match) ? p.match : [p.match], tags: p.tags ?? [], names: mine.map(rounded), ...rounded({ name: p.label, ...sum }) };
  });
  const unknown = [...names.values()].filter(n => !personFor(state.rules, n.name)).map(rounded)
    .sort((a, b) => b.inCount + b.outCount - (a.inCount + a.outCount) || b.last.localeCompare(a.last));
  return { people: list, unknown, me: ownName(sent.map(r => r.text)), skipped: state.rules.skipped ?? [] };
}

type PeopleAtOnce = { people: (PersonRule & { previousLabel?: string; into?: string })[]; remove?: string[]; skip?: string[]; ask?: string[] };
/** Many people in one save (web/src/meet.tsx): new ones, and another spelling (`into`) for the ones you have. */
function severalPeople(rules: Rules, b: PeopleAtOnce): Partial<Rules> {
  if (!Array.isArray(b.people) || b.people.length > 500) no('There is nothing here to save.');
  const gone = new Set([...asList(b.remove), ...b.people.map(p => line(p?.previousLabel, 120))].filter(Boolean)), list = rules.people.filter(p => !gone.has(p.label));
  for (const p of b.people) {
    const match = asList(p?.match), into = list.findIndex(x => x.label === p?.into);
    if (into >= 0 && match.length) { list[into] = { ...list[into], match: [...new Set([...asList(list[into].match), ...match])] }; continue; }
    const name = line(p?.label, 120), tags = asList(p?.tags);
    if (!name || !RELATIONS.includes(p.as) || !match.length) no('A person needs a name, who they are to you, and the names the bank writes for them.');
    let label = name; for (let n = 2; list.some(x => x.label === label); n++) label = `${name} ${n}`;   // two people can have one name
    list.push({ label, as: p.as, match, ...(p.category ? { category: known(p.category, ANY_CATEGORY) } : {}), ...(tags.length ? { tags } : {}) });
  }
  const again = new Set(asList(b.ask).map(nameLetters)), skipped = [...new Set([...rules.skipped ?? [], ...asList(b.skip).map(nameLetters)])].filter(x => x && !again.has(x)).slice(-500);
  return { people: list, skipped };
}

/** Save new rules. What they make of the closed months is worked out when a screen asks: years of them take long enough. */
async function saveRules(from: Start, rules: Partial<Rules>, more: Parameters<typeof save>[1] = {}) {
  await save(from, { ...more, state: { ...from.state, rules: { ...from.state.rules, ...rules } } }, true);
  return { ok: true };
}
/** Payments as the app names them, as a group keeps them. */
const groupEntries = (list: unknown, max = 500): EntryGroup['entries'] => (Array.isArray(list) ? list as PaidWith[] : []).slice(0, max).filter(x => isDay(x?.date) && Math.abs(amountOf(x.amount)) > 0)
  .map(x => ({ date: x.date.slice(0, 10), ...(timeIn(x.date) ? { time: timeIn(x.date) } : {}), amount: Math.abs(amountOf(x.amount)) }));
/** The groups with this one in them, new or changed. A payment belongs to one group: taking it here removes it from any other (an emptied group goes away). */
function withGroup(groups: EntryGroup[], g: EntryGroup): EntryGroup[] {
  const same = (a: EntryGroup['entries'][number], c: typeof a) => a.date === c.date && Math.abs(a.amount - c.amount) < 0.01 && (!a.time || !c.time || a.time === c.time);
  return [...groups.filter(x => x.id !== g.id).map(x => ({ ...x, entries: x.entries.filter(y => !g.entries.some(z => same(y, z))) })).filter(x => x.entries.length), ...(g.entries.length ? [g] : [])];
}
/** JSON lists joined into as few as fit in a value (2 MB in D1, and a letter can take 2 bytes): one request can only make so many queries. */
function joined(lists: string[], max = 800_000): string[] {
  const out: string[] = [];
  for (const l of lists.map(l => l.trim()).filter(l => l !== '[]')) { if (out.length && out.at(-1)!.length + l.length < max) out.push(`${out.pop()!.slice(0, -1)},${l.slice(1)}`); else out.push(l); }
  return out.length ? out : ['[]'];
}
const RELATIONS = ['friend', 'family', 'wallet', 'own', 'other'];
const CATEGORY_SET = new Set<string>(CATEGORIES);
const ANY_CATEGORY = new Set<string>([...CATEGORIES, 'Salary', 'Extra work', 'Interest', 'Received via InstaPay', 'Other income', 'Transfer', 'Household payback', 'Settled with people']);
const known = (c: unknown, all = CATEGORY_SET) => (typeof c === 'string' && all.has(c) ? c : no(`There is no category called "${line(c, 40)}".`));
const DERIVED_CATS = new Set(['Household', 'Household payback', 'Paid back by friends']);
// a place you paid: not a person, a fee, cash, or money the bank moved by itself
const NOT_PLACES = new Set(['Sent via InstaPay', 'Received via InstaPay', 'Family', 'Wallet top-ups', 'Paid back by friends', 'Household payback', 'Cash', 'Bank Fees', 'Transfer']);
const PLACE_CATEGORIES = new Set([...CATEGORY_SET].filter(c => !NOT_PLACES.has(c)));   // (a place given one of the others would vanish from Places)
const isPlace = (e: Entry) => e.type === 'expense' && !e.counterparty && !e.group && e.merchant !== 'ATM withdrawal' && e.source !== 'fee' && e.source !== 'inferred' && e.source !== 'derived' && !NOT_PLACES.has(e.category);
interface PlaceChange { label: string; names?: string[]; add?: string; category?: string | null; previousLabel?: string; patterns?: string[]; exact?: boolean; amount?: number | null }
/** Letters, digits, spaces and up to 8 "*" (a long row of them takes forever to compare, on every screen). */
const isPattern = (p: string) => p.length <= 60 && /^[\p{L}\p{N} *.\-]+$/u.test(p) && normExact(p).length >= 3 && p.split('*').length <= 9;
/** Add or change one place rule. */
function changePlace(places: PlaceRule[], b: PlaceChange): { places: PlaceRule[]; from: string; to: string } {
  const label = line(b?.label, 80), prev = String(b?.previousLabel ?? '').trim();
  const named = places.find(x => x.label === label), existing = places.find(x => x.label === prev) ?? named, exact = !!(b?.exact ?? existing?.exact ?? false);
  const joining = named && named.label !== prev ? named : undefined; // you gave it the name of a place you already have: they become one
  const same = exact ? (x: string, y: string) => normExact(x) === normExact(y) : (x: string, y: string) => sameName(x, y) || normExact(x) === normExact(y);
  const match: string[] = [];
  for (const n of b?.names ? asList(b.names) : [...(existing?.match ?? []), ...asList(b?.add)]) if (!match.some(m => same(m, n))) match.push(n);
  for (const n of joining?.match ?? []) if (!match.some(m => same(m, n))) match.push(n);
  if (!label || !match.length) no('A place needs a name, and the names it covers.');
  const category = b.category === undefined ? joining?.category ?? existing?.category : b.category ? known(b.category, PLACE_CATEGORIES) : undefined;
  // spellings the bank varies, and a fixed amount: kept from the rule unless given
  const patterns = b.patterns === undefined && !joining ? existing?.patterns : [...new Set([...(joining?.patterns ?? []), ...asList(b.patterns ?? existing?.patterns)].map(p => p.replace(/\*{2,}/g, '*')))].filter(isPattern).slice(0, 10);
  if (asList(b.patterns).some(p => p.split(/\*+/).length > 9)) no("That's a lot of words to look for. Up to seven are enough.");
  const amount = b.amount === undefined ? existing?.amount : amountOf(b.amount) > 0 ? amountOf(b.amount) : undefined;
  const was = existing?.by && existing.category && category && existing.category !== category ? existing.category : existing?.was;   // the AI was wrong: the report counts it
  const keep = existing?.named ?? (prev && prev !== label ? NAMING : undefined);   // a name you typed, or that was cleaned already
  // a name now covered here leaves any other rule (a place kept apart by its number only takes that number)
  const next = places.filter(x => x !== existing && x.label !== label)
    .map(x => (!!x.exact !== exact ? x : { ...x, match: x.match.filter(m => !match.some(n => same(m, n))) })).filter(x => x.match.length);
  // a rule that changes nothing isn't kept
  if (exact || !(match.length === 1 && match[0] === label && !category && !patterns?.length))
    next.push({ label, match, ...(category ? { category } : {}), ...(patterns?.length ? { patterns } : {}), ...(exact ? { exact } : {}), ...(amount ? { amount } : {}), ...(was && was !== category ? { was } : {}), ...(keep ? { named: keep } : {}) });
  return { places: next, from: existing?.label ?? '', to: label };
}

/** A place while its payments are counted: from the closed months, then from the live window. */
interface Tally { key: string; said: [name: string, times: number][]; category: string; count: number; spent: number; last: string; names: string[]; raw: string[]; own?: boolean }   // own: every name here is one you typed
function tally(groups: Map<string, Tally>, entries: Entry[], rules: Map<string, PlaceRule>) {
  for (const e of entries) {
    if (!isPlace(e)) continue;
    const key = rules.has(e.merchant) ? `=${e.merchant}` : norm(e.merchant) || e.merchant; // spellings with the same letters are one place
    const g = groups.get(key) ?? { key, said: [], category: e.baseCategory ?? (DERIVED_CATS.has(e.category) ? '' : e.category), count: 0, spent: 0, last: '', names: [], raw: [], own: true };
    const said = g.said.find(x => x[0] === e.merchant), name = e.baseName ?? e.merchant, raw = e.raw?.replace(/\s+/g, ' ').trim();
    if (said) said[1]++; else g.said.push([e.merchant, 1]);
    g.count++; g.spent += e.amount;
    const typed = !!e.fixBase && name !== e.fixBase.merchant; if (!typed) delete g.own;   // (a name you gave one payment)
    if (!g.names.includes(name)) { if (typed) g.names.push(name); else g.names.unshift(name); }
    if (raw && !typed && g.raw.length < 8 && !g.raw.includes(raw)) g.raw.push(raw);
    if (e.date >= g.last) { g.last = e.date; if (!DERIVED_CATS.has(e.category)) g.category = e.category; }
    if (!g.category && e.category === 'Household') g.category = household().categories[0] ?? 'Groceries'; // only ever bought for the household
    groups.set(key, g);
  }
}
const placeRules = (rules: Rules) => new Map((rules.places ?? []).map(r => [r.label, r]));
/** Every place you paid. */
async function places(from: Start) {
  const rules = placeRules(from.state.rules), [closed, live] = await Promise.all([closedPart(from, 'closed-places'), loadLive(from)]), groups = new Map(closed.groups.map(g => [g.key, g]));
  tally(groups, live.entries, rules);
  // the name seen most, without the numbers when they vary
  const nameOf = (said: Tally['said']) => { const [n] = [...said].sort((a, b) => b[1] - a[1])[0]; return new Set(said.map(x => normExact(x[0]))).size > 1 ? withoutCodes(n) : n; };
  const list = [...groups.values()].map(g => ({ ...g, name: nameOf(g.said) })).sort((a, b) => b.count - a.count || b.last.localeCompare(a.last))
    .map(g => ({ name: g.name, category: g.category, count: g.count, spent: r2(g.spent), last: g.last.slice(0, 10), names: g.names, raw: g.raw, rule: rules.get(g.name) ?? null, ...(g.own ? { own: true } : {}) }));
  return { updatedAt: cairo(), places: list, same: samePlaces(list, from.state.rules.apart), apart: from.state.rules.apart ?? [] };
}

// ---------- sorting places by itself (src/categorize/ai.ts decides; this only asks and saves) ----------

/** Why there was no answer: the day's free allowance is used up, or the AI is away. Either way it's tried again later. */
type Off = 'limit' | 'away';
const useAi = (env: Env) => !!env.AI && config().sorting.ai;
/** Asks one model. An answer that doesn't come within half a minute is left out. `off`: why there was none at all. */
function asker(env: Env): { say: Say; off: () => Off | undefined } {
  let limit = false, heard = false;
  return {
    off: () => (heard ? undefined : limit ? 'limit' : 'away'),
    say: async (m, question) => {
      let late: ReturnType<typeof setTimeout> | undefined;
      try {
        const o = await Promise.race([env.AI!.run(m.id, question(m.more)), new Promise((_, no) => { late = setTimeout(() => no(new Error('too slow')), 30_000); })]), t = answerText(o) || undefined;
        heard ||= !!t; return t;
      } catch (e) { const why = String((e as Error)?.message ?? e); console.error('AI', m.id, why.slice(0, 200)); if (/\b(?:4006|3036)\b|neurons|daily (?:free )?(?:allocation|limit)/i.test(why)) limit = true; } finally { clearTimeout(late); }
    },
  };
}
/** What these places are. Without the AI (turned off, or an install that doesn't have it) the words in a name have to do. */
async function askAbout(env: Env, texts: string[]): Promise<{ answers: (Sorted | null)[]; off?: Off }> {
  if (!useAi(env)) return { answers: texts.map(t => { const category = suggestCategory(t); return category ? { name: cleanName(t), category, maybe: [] } : null; }) };
  const { say, off } = asker(env), answers = await sortNames(texts, say), why = off();
  return answers ? { answers } : { answers: texts.map(() => null), ...(why ? { off: why } : {}) };
}
async function askSame(env: Env, places: Joinable[]): Promise<{ joins: Join[]; off?: Off }> {
  if (!useAi(env) || places.length < 2) return { joins: [] };
  const { say, off } = asker(env), [a, b] = await Promise.all(MODELS.map(m => say(m, more => joinQuestion(places, more)))), why = off();
  return why ? { joins: [], off: why } : { joins: joins(places, a ? readJoined(a, places.length) : undefined, b ? readJoined(b, places.length) : undefined) };
}
/** Keep what the sorting found. Subscriptions tied to a place's old name follow it. */
async function saveSorted(from: Start, items: Item[]) {
  const before = from.state.rules.places ?? [], places = withSorted(before, items), to = renamed(before, places), prefs = await getKv(from.env, 'subscriptions', EMPTY.subscriptions());
  const moved = prefs.added.some(a => a.match && to.has(a.match)) || prefs.hidden.some(n => to.has(n));
  if (moved) { prefs.added = prefs.added.map(a => (a.match && to.has(a.match) ? { ...a, match: to.get(a.match)! } : a)); prefs.hidden = [...new Set(prefs.hidden.map(n => to.get(n) ?? n))]; }
  return { ...await saveRules(from, { places }, moved ? { subscriptions: prefs } : {}), places: places.length };
}
/** How many places an hour: two questions to each model. */
const HOURLY = AT_ONCE * 2;
/**
 * New places since the last time, sorted without anyone asking: every hour, when something was saved since. Names from before
 * Millim could clean them are done here too. The app does the same for a whole history at once, faster (web/src/sorting.ts).
 */
async function sortNew(env: Env): Promise<void> {
  if (!useAi(env)) return;
  let from = startFrom(env, await read(env, START)); const doneAt = (all: number) => `${all}:${NAMING}`;
  if (!isSetUp() || await getKv(env, 'sorted', '') === doneAt(from.all)) return;
  const list = (JSON.parse(await kept(from, 'places', 'all', () => places(from))) as { places: PlaceSeen[] }).places, open = (p: PlaceSeen) => toSort(p) || toName(p);
  const todo = [...list.filter(toSort), ...list.filter(toName)].slice(0, HOURLY);
  if (todo.length) {
    const answers = new Map<string, Sorted>(), parts = Array.from({ length: Math.ceil(todo.length / AT_ONCE) }, (_, i) => todo.slice(i * AT_ONCE, (i + 1) * AT_ONCE));
    await Promise.all(parts.map(async part => (await askAbout(env, part.map(textOf))).answers.forEach((x, i) => { if (x) answers.set(part[i].name, x); })));
    if (!answers.size) return;                                // the AI is away, or the day's allowance is used up: next hour again
    let items = sortedItems(todo, answers);
    const yours = new Set(list.filter(p => p.rule && !p.rule.by).map(p => p.name)), all: Item[] = [...items, ...list.filter(p => !open(p)).map(asItem)].slice(0, COMPARED);
    const same = await askSame(env, all.map((x, i) => ({ name: x.label, category: x.category ?? 'Uncategorized', fixed: !!x.of || (i >= items.length && yours.has(x.label)) })));
    // only what a new place is part of: the others were compared before
    items = joinedItems(items, all, same.joins.filter(j => j.places.some(i => i < items.length)));
    for (let go = 1; ; go++) try { from = startFrom(env, await read(env, START)); await saveSorted(from, items); break; } catch (e) { if (e !== OUTDATED || go === 8) throw e; }
    console.log('sorted', items.length, 'places');
    if (list.filter(open).length > todo.length) return;       // the rest in an hour
  }
  await put(env, 'sorted', doneAt(todo.length ? from.all + 1 : from.all)).run();
}

// ---------- prices (TradingView's public scanner: src/assets/quotes.ts) ----------

/** Ask the price source. Null when it doesn't answer. */
async function askSource(question: object): Promise<Row[] | null> {
  const res = await fetch(SCANNER, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(question), signal: AbortSignal.timeout(8000) }).catch(() => null);
  const rows = res?.ok ? (await res.json<{ data?: Row[] | null }>().catch(() => null))?.data : undefined;
  return Array.isArray(rows) ? rows : null;
}
/** What these are worth on the market now. */
async function quote(keys: string[]): Promise<Prices | null> {
  const home = cur(), at = cairo().slice(0, 16).replace('T', ' '), shops = keys.includes(SHOPS);
  // what shops pay for gold is kept as its difference from the world price of the same moment
  const all = shops ? [...new Set([...keys, ...keysOf({ kind: 'gold', symbol: '', shares: 1, avgCost: 0 })])] : keys;
  const [rows, shop] = await Promise.all([askSource(priceQuestion(all, home)), shops
    ? fetch(SHOP_PRICES, { headers: { 'user-agent': 'personal-finance-app' }, signal: AbortSignal.timeout(8000) }).then(r => (r.ok ? r.json() : null)).catch(() => null) : null]);
  const prices = rows && readPrices(rows, all, home, at), ratio = prices && shops ? shopRatio(shop, prices, home, new Date()) : undefined;
  if (prices && ratio) prices[SHOPS] = { price: ratio, at };
  return prices;
}
const AWAY = "The price source isn't answering right now. Try again later.";

/** `closed`: a day your market doesn't trade. Everything else has a new price. */
async function refreshPrices(env: Env, closed = false) {
  const h = await getKv(env, 'holdings', EMPTY.holdings()), home = config().prices.market;
  const keys = [...new Set(h.holdings.filter(x => !closed || kindOf(x) !== 'share' || (x.market || home) !== home).flatMap(x => keysOf(x)))].filter(isKey);
  if (!keys.length) return { ok: true, updated: [] as string[] };
  const prices = await quote(keys) ?? no(AWAY, 502);
  const updated = keys.filter(k => prices[k]).map(k => `${k} ${prices[k].price}`);
  // only the prices are changed, inside the database: what was edited while they were being fetched stays as it is now
  if (updated.length) await env.DB.batch([env.DB.prepare("UPDATE kv SET value = json_patch(value, ?), updated_at = CURRENT_TIMESTAMP WHERE key = 'holdings'").bind(JSON.stringify({ prices })), count(env, 'all')]);
  return { ok: true, updated };
}

// ---------- what you hold ----------

/** Something to hold, as the app sent it: checked, and refused in a sentence when a part of it is missing. */
function readHolding(x: Partial<Record<keyof Holding, unknown>>, old?: Holding): Holding {
  const size = (v: unknown) => { const n = Number(v); return n > 0 && n < 1e12 ? n : 0; };
  const kind = (KINDS as readonly unknown[]).includes(x.kind) ? x.kind as Kind : no("Millim doesn't know this kind of holding.");
  const shares = kind === 'other' ? 1 : size(x.shares), paid = size(x.paid), name = line(x.name, 40), currency = String(x.currency ?? cur()).toUpperCase();
  const symbol = old ? old.symbol : line(x.symbol, 20).toUpperCase();
  const h: Holding = {
    ...(old ? { ...(old.id ? { id: old.id } : {}), ...(old.since ? { since: old.since } : {}), ...(old.broker ? { broker: old.broker } : {}) } : { id: `h-${crypto.randomUUID().slice(0, 8)}` }),
    kind, symbol: '', shares, avgCost: 0, ...(paid ? { paid } : {}), ...(name ? { name } : {}),
  };
  if (currency !== cur() && !(currency in CURRENCIES)) no('Choose the currency from the list.');
  if (kind === 'share') {
    const market = old ? old.market : line(x.market, 10).toUpperCase() || config().prices.market, avgCost = size(x.avgCost), money = x.currency ? currency : old?.currency ?? MARKETS[market ?? '']?.[1];
    if (!symbol || !shares || !avgCost) no('A share needs its symbol, how many you have and what you paid for each.');
    if (!isKey(`${market}:${symbol}`)) no('A symbol is letters and numbers, like COMI.');
    delete h.paid; return { ...h, ...(old ? {} : { id: `${market}:${symbol}` }), symbol, market, avgCost, ...(money && money !== cur() ? { currency: money } : {}) };
  }
  if (kind === 'gold' || kind === 'silver') {
    const purity = Number(x.purity);
    if (!PURITIES[kind].includes(purity)) no(`Choose how pure the ${kind} is.`);
    if (!shares) no('Say how many grams you have.');
    return { ...h, purity };
  }
  if (kind === 'cash') { if (!(symbol in CURRENCIES) && symbol !== cur()) no('Choose the currency from the list.'); if (!shares) no('Say how much you have.'); if (symbol === cur()) delete h.paid; return { ...h, symbol }; }
  if (kind === 'crypto') { if (!isKey(`CRYPTO:${symbol}`)) no('Choose the coin, or type its short name, like BTC.'); if (!shares) no('Say how much you have.'); return { ...h, symbol }; }
  if (!name) no('Give it a name.');
  if (kind === 'fund') { if (!shares) no('Say how many units you have.'); return h; }
  const money = currency !== cur() ? { currency } : {};
  if (kind === 'other') return { ...h, ...money };
  if (!shares) no('Say how much is in the certificate.');
  const rate = size(x.rate), until = isDay(x.until) ? String(x.until).slice(0, 10) : '';
  if (rate > 100) no('The interest is a percentage a year, like 16.');
  delete h.paid; return { ...h, ...money, ...(rate ? { rate } : {}), ...(until ? { until } : {}) };
}

/** Add one or change one. What the market prices is priced at once, so that it never starts as "no price yet" when it can be helped. */
async function saveHolding(from: Start, x: Partial<Record<keyof Holding, unknown>> & { price?: unknown; gram?: unknown; payments?: unknown }) {
  const h = await getKv(from.env, 'holdings', EMPTY.holdings()), today = cairo().slice(0, 10), typed = Number(x.price) > 0 && Number(x.price) < 1e12 ? Number(x.price) : 0;
  const old = x.id ? h.holdings.find(y => holdingId(y) === x.id) ?? no("This one isn't in your list any more.", 404) : undefined;
  if (old && x.kind !== kindOf(old)) no("This can't be changed into something else. Remove it and add a new one.");
  const next = readHolding(x, old), { kind } = next;
  if (!old && kind === 'share' && h.holdings.some(y => kindOf(y) === 'share' && typedKey(y) === typedKey(next))) no(`${next.symbol} is already in your list. Open it there to change how many you have.`, 409);
  if (!old && (kind === 'fund' || kind === 'other') && !typed) no(kind === 'fund' ? 'Say what one unit is worth now.' : 'Say what it is worth now.');
  const keys = keysOf(next), fresh = keys.some(k => !h.prices[k]?.at.startsWith(today)) ? await quote(keys) : {};
  Object.assign(h.prices, fresh);
  if (typed) h.prices[typedKey(next)] = { price: typed, at: today, ...(next.currency ? { currency: next.currency } : {}) };
  // the source answered, and doesn't know this name
  const main = kind === 'share' || kind === 'crypto' ? keys[0] : '';
  if (fresh && main && !old && !h.prices[main]) no(kind === 'share' ? `No price was found for ${next.symbol} in ${MARKETS[next.market!]?.[0] ?? next.market}. Check the symbol, or type its price.` : `No price was found for ${next.symbol}. Check its short name.`);
  if (kind === 'share' && h.prices[main]) { const c = h.prices[main].currency; if (c) next.currency = c; else delete next.currency; }
  if ((kind === 'gold' || kind === 'silver') && x.gram !== undefined) {
    const gram = Number(x.gram), { [kind]: _, ...others } = h.gaps ?? {};
    if (!gram) h.gaps = others;
    else {
      const world = gramPrice(kind, next.purity!, h.prices) ?? no("The world price isn't here yet, so the shop's price can't be compared with it. Save without it, and add it later.", 502), ratio = gram / world;
      if (!(ratio >= 0.7 && ratio <= 1.5)) no(`A gram of this is ${egp(world)} ${cur()} on the world market, and ${egp(gram)} is too far from that. Type the price of one gram.`);
      h.gaps = { ...others, [kind]: { ratio: Number(ratio.toPrecision(9)), at: today } };
    }
  }
  h.holdings = old ? h.holdings.map(y => (y === old ? next : y)) : [...h.holdings, next];
  h.prices = usedPrices(h.holdings, h.prices);
  // the payments that bought it, when you say which: they're a group that has its name
  const groups = from.state.rules.groups ?? [], id = boughtGroup(holdingId(next)), was = groups.find(g => g.id === id), name = holdingName(next), entries = x.payments === undefined ? was?.entries ?? [] : groupEntries(x.payments, 50);
  if (Array.isArray(x.payments) && x.payments.length !== entries.length) no(x.payments.length > 50 ? 'Choose at most 50 payments.' : 'Each payment needs its day and amount.');
  if (x.payments !== undefined ? was || entries.length : was && was.name !== name) await saveRules(from, { groups: withGroup(groups, { id, name, spending: false, entries }) }, { holdings: h });
  else await save(from, { holdings: h });
  return { ok: true, id: holdingId(next), ...h };
}

/**
 * What may have bought something you hold: the money that went out in the last two years, newest first. Not fees, shared shopping or money
 * moved between your own accounts; and what you've called a transfer yourself is here too. `holding`: what it's linked to already.
 */
async function payments(from: Start) {
  const now = cairo(), since = `${Number(now.slice(0, 4)) - 2}${now.slice(4, 7)}`;
  const out = (e: Entry) => { const t = e.groupBase?.type ?? e.type; return e.amount > 0 && (t === 'expense' || (t === 'transfer' && e.fixBase?.type === 'expense')); };
  const these = (list: Entry[]) => list.filter(e => out(e) && e.source !== 'fee' && e.source !== 'derived' && e.currency === cur() && !['Bank Fees', 'Household'].includes(e.category)).map(readablePerson)
    .map(e => ({ date: e.date.slice(0, 16), amount: e.amount, merchant: e.merchant, category: e.category, ...(e.group ? { group: e.groupName, ...(boughtBy(e.group) ? { holding: boughtBy(e.group) } : {}) } : {}) }));
  // closed months are read once per change of rules, like in the other lists
  const [closed, live] = await Promise.all([kept(from, 'closed-payments', 'closed', async () => ({ payments: these(await frozenEntries(from, { since })) })), loadLive(from)]);
  return { payments: [...JSON.parse(closed).payments as ReturnType<typeof these>, ...these(live.entries)].sort((a, b) => b.date.localeCompare(a.date)) };
}

// ---------- what's paid again and again ----------

/**
 * The ones found and the ones you added, with the next day each is due, and the days each was charged on. `settled`: what you
 * added to Coming up, once or again and again, with what paid it: together, so that one payment pays one thing.
 */
async function subscriptions(from: Start, now?: LiveResult) {
  const { env, state } = from, today = cairo().slice(0, 10), [prefs, planned] = await Promise.all([getKv(env, 'subscriptions', EMPTY.subscriptions()), getKv(env, 'planned', EMPTY.planned())]);
  type Charges = Record<string, ReturnType<typeof trackCharges>>;
  // found ones, the charges of the ones you tied to a transaction, and payments of the others' amount: worked out once a day, or when anything changes
  const found: { subscriptions: ReturnType<typeof detectSubscriptions>; tracked: Charges; paid: Record<string, string[]>; settled: Settled[] } = JSON.parse(await kept(from, 'subs', 'all', async () => {
    const [frozen, live] = await Promise.all([frozenEntries(from), now ?? loadLive(from)]);
    const all = [...frozen, ...live.entries].filter(e => !e.id.startsWith('inst-'));   // an installment isn't a subscription
    const tracked: Charges = {}, paid: Record<string, string[]> = {}, untied = prefs.added.filter(a => !a.match);
    // a charge in the days nobody told us about isn't a missed one: judge as of the last day we know, until a month of messages is in
    const gap = missingDays(state), known = gap && Date.parse(today) - Date.parse(gap.to) < 35 * 864e5 ? dayBefore(gap.from) : null;
    const ahead = <T extends { next: string; dayOfMonth: number; cadence: Cadence }>(x: T): T => { // the next date is the next one from today
      let next = x.next; if (known) while (next < today) next = nextCharge(next, x.dayOfMonth, x.cadence);
      return { ...x, next }; };
    for (const a of prefs.added) if (a.match) { const t = trackCharges(all, a.match, a.amount, a.cadence, known ?? cairo()); tracked[a.id] = t && ahead({ ...t, cadence: a.cadence }); }
    for (const a of untied) paid[a.id] = paidOnTime(a, all.filter(e => paidAs(e, a.amount)).map(e => e.date.slice(0, 10))).slice(-24);
    return { updatedAt: cairo(), subscriptions: detectSubscriptions(all, known ?? cairo()).map(ahead), tracked, paid, settled: settle([...planned, ...untied.flatMap(a => duesOf(a, today))], all) };
  }));
  // the same place and about the same price is the one you added; another price there is another subscription
  const yours = (x: { name: string; amount: number }) => prefs.added.some(a => { const t = found.tracked[a.id], price = t?.amount ?? a.amount;
    return a.match ? (sameName(a.match, x.name) || sameName(t?.name, x.name)) && Math.abs(x.amount - price) <= price * 0.25 : sameName(a.name, x.name); });
  return { settled: found.settled, list: [
    ...found.subscriptions.filter(x => !yours(x)).map(x => ({ ...x, source: 'found' as const, hidden: prefs.hidden.some(n => n === x.name || shownName(n) === x.name) })),
    ...prefs.added.map(a => {
      const t = a.match ? found.tracked[a.id] : null, amount = t?.amount ?? a.amount, fee = a.fx || t?.fee ? fxOf(amount) : 0;
      return { name: a.name, amount, fee, cadence: a.cadence, dayOfMonth: t?.dayOfMonth ?? a.day, charges: t?.charges ?? 0, last: t?.last ?? '',
        next: t?.next ?? openDue(a, found.settled, today), status: t?.status ?? ('active' as const), hidden: false,
        monthlyCost: r2(a.cadence === 'monthly' ? amount + fee : (amount + fee) / 12), source: 'added' as const, id: a.id, month: a.month, fx: !!a.fx, match: a.match, ...(t ? { account: t.account } : {}),
        shared: !!t?.shared, charged: t?.charged ?? found.paid[a.id] ?? [] };
    }),
  ] };
}
const isActive = (x: { status: string; hidden: boolean }) => x.status !== 'stopped' && !x.hidden;

// ---------- what's coming up ----------

/** Up to your next salary: what's due, what's free, and what this month will probably come to (src/ledger/coming.ts). */
async function coming(from: Start) {
  const now = cairo(), today = now.slice(0, 10), ym = today.slice(0, 7), end = monthLastDay(ym), live = await loadLive(from);
  const [closed, { list, settled }, frozen] = await Promise.all([closedMonths(from), subscriptions(from, live), frozenEntries(from, { month: ym })]);
  const spent = r2([...frozen, ...live.entries.filter(e => e.date.startsWith(ym))].filter(isPersonal).reduce((t, e) => t + e.amount, 0)), owed = live.household.outstanding;   // (as the Overview counts it)
  const pays = [...closed.pays, ...paysIn(live.entries)], current = live.balances[idOf('current')], card = hasCard() ? live.balances[idOf('credit')] : undefined, st = live.credit.statement;
  // one that's more than a few days late has probably stopped
  const repeating = list.filter(x => isActive(x) && x.status === 'active').map(x => ({ ...x, ...('match' in x && !x.match ? { repeats: x.cadence as Untied['cadence'] } : {}) }));
  const own = monthlyParts(repeating.filter(x => !x.shared), closed.days, today, from.state.policy?.oneOffThreshold ?? POLICY.oneOffThreshold), once = settled.filter(p => !p.done && !p.repeats && p.date <= end).reduce((t, p) => t + p.amount, 0);
  const month = missingIn(from.state, ym) ? null : monthEnd({ today, spent, typical: closed.stats.typical, months: closed.days, ...own, extra: r2(own.extra + once) });
  const old = [current, card].filter(b => b?.fromStatement).map(b => b!.at.slice(0, 10)).sort()[0];   // the bank hasn't said anything since
  return {
    updatedAt: now, today,
    ...ahead({ today, balance: current?.value, pays: paydays(pays, today, from.state.policy), repeating, planned: settled,
      ...(hasCard() ? { card: { known: !!card, next: live.card.next, ...(st && !st.paid ? { bill: { amount: st.unpaid, due: st.due } } : {}) } } : {}) }),
    came: payCame(pays, today), ...(old ? { balanceFrom: old } : {}),
    month: month && { name: MONTHS[+ym.slice(5) - 1], usual: closed.stats.typical, ...month },
    owed: owed > 0 ? owed : 0,
  };
}
const getComing = async (from: Start) => JSON.parse(await kept(from, 'coming', 'all', () => coming(from))) as Awaited<ReturnType<typeof coming>>;

/** Add something that's coming, change it, or say it's paid (or that a payment isn't it). */
function withPlanned(list: Planned[], b: Partial<Record<keyof Planned, unknown>>, today: string): { id: string; list: Planned[] } {
  const old = b.id ? list.find(p => p.id === b.id) ?? no("This one isn't in your list any more.", 404) : undefined;
  const name = b.name === undefined && old ? old.name : line(b.name, 80), amount = b.amount === undefined && old ? old.amount : amountOf(b.amount), date = b.date === undefined && old ? old.date : isDay(b.date) ? b.date.slice(0, 10) : '';
  if (!name || !(amount > 0) || !date) no('It needs a name, an amount, and the day it is due.');
  // (one that was removed comes back as it was: with the day it was added)
  const added = old?.added ?? (isDay(b.added) && b.added.slice(0, 10) <= today ? b.added.slice(0, 10) : today), least = old ? today : [added, dayBefore(today, 120)].sort()[1];
  if (date !== old?.date && (date < least || date > dayBefore(today, -3660))) no('Choose a day from today on.');
  const not = [...new Set([...old?.not ?? [], ...(isDay(b.not) ? [b.not.slice(0, 10)] : [])])].slice(-20), paid = b.paid === undefined ? old?.paid : isDay(b.paid) ? b.paid.slice(0, 10) : undefined;
  const next: Planned = { id: old?.id ?? randomHex(5), name, amount, date, added, ...(paid ? { paid } : {}), ...(not.length ? { not } : {}) };
  // what's long past is only in the way
  const others = list.filter(p => p !== old && p.date >= dayBefore(today, 120));
  if (others.length >= 200) no('This list is full. Remove something first.');
  return { id: next.id, list: [...others, next] };
}

/** The same for one time of something you added that repeats: paid (and when), not paid after all, or a payment that isn't it. */
function withDue(added: ManualSub[], b: { id?: unknown; due?: unknown; paid?: unknown; not?: unknown }): ManualSub[] {
  const m = added.find(a => a.id === b.id && !a.match) ?? no("This one isn't in your list any more.", 404), due = isDay(b.due) ? b.due.slice(0, 10) : no('Say which time of it you mean.');
  const paid = b.paid === undefined ? m.paid : [...(m.paid ?? []).filter(p => Math.abs(daysTo(p.due, due)) > 10), ...(isDay(b.paid) ? [{ due, on: b.paid.slice(0, 10) }] : [])].slice(-24);
  const not = isDay(b.not) ? [...new Set([...m.not ?? [], b.not.slice(0, 10)])].slice(-20) : m.not;
  return added.map(a => (a === m ? { ...m, paid, not } : a));
}

/** "Coming up: Card bill 8,140 on Tue · Gym 600 tomorrow", or nothing. At most six days ahead: a weekday says which day. */
function comingLine(items: { kind: string; name: string; amount: number; date: string }[], today: string, days: number): string {
  const soon = items.filter(i => i.kind !== 'salary' && i.date >= today && daysTo(today, i.date) <= days).sort((a, b) => a.date.localeCompare(b.date));
  const on = (d: string) => { const n = daysTo(today, d); return n === 0 ? 'today' : n === 1 ? 'tomorrow' : `on ${DAYS[new Date(d).getUTCDay()]}`; };
  return soon.length ? `Coming up: ${soon.slice(0, 3).map(i => `${apart(i.name)} ${egp0(i.amount)} ${on(i.date)}`).join(' · ')}${soon.length > 3 ? ` · and ${soon.length - 3} more` : ''}` : '';
}
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/**
 * For a notification: what the new messages ticked off, so that a wrong tick is seen at once, and in the day's first one, a
 * card bill or something you added that's due within three days.
 */
async function comingNotes(from: Start, live: LiveResult, messages: string[]): Promise<string[]> {
  const today = cairo().slice(0, 10), st = live.credit.statement, [planned, prefs] = await Promise.all([getKv(from.env, 'planned', EMPTY.planned()), getKv(from.env, 'subscriptions', EMPTY.subscriptions())]);
  const fresh = live.entries.filter(e => e.smsId && messages.includes(e.smsId)), first = !live.entries.some(e => e.smsId && e.date.startsWith(today) && !messages.includes(e.smsId));
  const open = [...planned.filter(p => !p.paid), ...prefs.added.filter(a => !a.match).flatMap(a => duesOf(a, today)).filter(p => !p.paid)], near = (p: Planned) => p.date >= today && daysTo(today, p.date) <= 3;
  // nothing is read or worked out when nothing can have changed
  const settled = open.some(p => (first && near(p)) || fresh.some(e => paidAs(e, p.amount))) ? settle(open, [...await frozenEntries(from, { since: dayBefore(open.map(p => p.date).sort()[0], 7).slice(0, 7) }), ...live.entries]) : [];
  const ticked = settled.filter(p => fresh.some(e => p.done?.day === e.date.slice(0, 10) && p.done.by === e.merchant && paidAs(e, p.amount))).map(p => p.name);
  return [ticked.length ? `Ticked off as paid: ${ticked.map(n => apart(n)).join(', ')}` : '',
    first ? comingLine([...(st && st.unpaid >= 0.01 ? [{ kind: 'bill', name: 'Card bill', amount: st.unpaid, date: st.due }] : []), ...settled.filter(p => !p.done && near(p)).map(p => ({ kind: 'planned', ...p }))], today, 3) : ''].filter(Boolean);
}

// ---------- the weekly summary ----------

async function weekly(start: Start) {
  const s = await getSummary(start), next = await getComing(start);
  const today = cairo().slice(0, 10), from = dayBefore(today, 6);
  const [live, frozen] = await Promise.all([loadLive(start), frozenEntries(start, { since: from.slice(0, 7) })]);
  const week = [...frozen, ...live.entries].filter(e => e.date.slice(0, 10) >= from && e.date.slice(0, 10) <= today && isPersonal(e));
  const spent = week.reduce((t, e) => t + e.amount, 0);
  const gap = missingDays(start.state), usualWeek = gap && gap.to >= from ? 0 : (s.target * 7) / 30.44;   // a week we only know a part of isn't compared
  const byCat = new Map<string, number>();
  for (const e of week) byCat.set(e.category, (byCat.get(e.category) ?? 0) + e.amount);
  const top = [...byCat].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, v]) => `${c} ${egp0(v)}`).join(' · ');
  const over = s.categories.filter(c => c.budget && c.amount > c.budget).map(c => `${c.name} is ${egp0(c.amount - c.budget!)} over budget`);
  const diff = spent - usualWeek;
  const title = `This week: ${egp0(spent)} ${cur()}` + (!usualWeek ? '' : ` · ${Math.abs(diff) < usualWeek * 0.05 ? 'about a usual week' : `${egp0(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than a ${s.targetKind === 'budget' ? 'budgeted' : 'usual'} week`}`);
  const body = [top && `Most on: ${top}`, monthLine(s), ...over, comingLine([...next.before, ...next.after], today, 6), s.review ? `${s.review} to review in Millim` : ''].filter(Boolean).join('\n');
  return { ok: true, spent: r2(spent), usualWeek: r2(usualWeek), notify: { title, body } };
}

// ---------- notification text for one SMS ----------

/** The month in one line, compared in the Overview's words. */
function monthLine(s: Summary) {
  const diff = s.spent - s.pace, over = s.spent - s.target, budget = s.targetKind === 'budget', by = egp0(Math.abs(diff));
  const how = !(s.target > 0) ? '' : budget && over >= 0.5 ? `${egp0(over)} over budget` : Math.abs(diff) <= s.pace * 0.05 ? (budget ? 'on pace' : 'as usual') : `${by} ${diff > 0 ? 'more' : 'less'} than ${budget ? 'your budget by today' : 'usual'}`;
  return `${s.monthName}: ${egp0(s.spent)} spent${how && ` · ${how}`}`;
}
/** A name between two numbers: an Arabic one would pull the second to its other side. */
const apart = (name: string) => (/[\u0600-\u06ff]/.test(name) ? `\u2068${name}\u2069` : name);
/** "2026-07-05…" → "Jul 5". The bank's "05/07" → the same. */
const dayWords = (d: string) => { const [m, day] = d.includes('/') ? d.split('/').reverse().slice(-2) : [d.slice(5, 7), d.slice(8, 10)]; return `${MONTHS[+m - 1]?.slice(0, 3) ?? ''} ${+day}`; };
const signed = (n: number) => `${n < 0 ? '−' : ''}${egp(n)}`;

function notification(parsed: ParsedSms, mine: Entry[], s: Summary, text: string) {
  const money = (n: number, currency = parsed.currency ?? cur()) => `${egp(n)} ${currency}`;
  // an account in another currency: Millim keeps the message, and counts nothing
  if (parsed.accountCurrency) return ['info', 'ignore'].includes(parsed.effect) ? null : { title: `${money(parsed.amount ?? 0)} isn't counted`, body: `Millim only counts accounts in ${cur()}. The message is saved.` };
  // money moved, in words that are new (on a card that isn't yours, it's another bank's): its amount comes up in Review once a balance gives it away
  if (parsed.kind === 'unknown') return !parsed.card || accountOf(parsed) ? { title: "Millim can't read this message yet", body: `It's saved, but not counted: “${line(text, 90)}…”` } : null;
  if (parsed.loose && !accountOf(parsed)) return null;   // read by its parts, on a card that isn't yours: probably another bank's
  if (parsed.kind === 'limit_change') return accountOf(parsed) ? { title: `New card limit: ${egp0(parsed.amount!)} ${cur()}`, body: 'Change it in Millim too, or what you owe will be wrong: Settings, Credit card.' } : null;
  // a transaction on a card that isn't in the setup: saved, and counted as soon as the digits are added
  if (parsed.card && parsed.effect !== 'info' && parsed.effect !== 'ignore' && !accountOf(parsed))
    return { title: `Card ••${parsed.card} isn't set up`, body: `${parsed.amount ? `${money(parsed.amount)} is saved but not counted. ` : ''}Add ••${parsed.card} in Millim: Settings, ${parsed.availableLimit !== undefined ? 'Credit card' : parsed.balance !== undefined ? 'Current account' : 'Current account or Credit card'}.` };
  if (parsed.kind === 'declined') return { title: `Declined${parsed.amount ? `: ${money(parsed.amount)}` : ''}${parsed.merchant ? ` · ${apart(parsed.merchant)}` : ''}`, body: 'Nothing was taken.' };
  if (parsed.kind === 'card_statement') return { title: `Card statement: ${money(parsed.amount!)}`, body: `Due ${dayWords(String(parsed.extra?.dueDate))} · minimum ${egp(Number(parsed.extra?.minimumDue))}` };
  if (parsed.kind === 'autopay_notice') return { title: `Autopay: ${money(parsed.amount!)}`, body: `Will be taken for the credit card on ${dayWords(String(parsed.extra?.dueDate))}` };
  const found = mine.find(x => x.source === 'sms') ?? mine[0], e = found && readablePerson(found);
  if (!e) return null;
  const month = monthLine(s), who = apart(e.merchant);
  const fee = mine.filter(x => x.source === 'fee').reduce((t, x) => t + x.amount, 0), feeNote = fee ? ` (+${egp(fee)} fee)` : '';
  if (e.category === 'Household') return { title: `${e.amount > 0 ? '−' : '+'}${money(e.amount)}${e.amount > 0 ? '' : ' refund'} · ${who}${feeNote}`, body: `Household · ${owedBy()} ${egp(s.household.dueNow)}` };
  if (e.category === 'Household payback') {
    const rest = r2((parsed.amount ?? e.amount) - e.amount);   // more than was owed: the rest is theirs to you
    return { title: `+${money(e.amount + rest)} · ${who}`, body: `${s.household.dueNow > 0 ? `Still ${owedBy()} ${egp(s.household.dueNow)}` : 'Household all paid back ✓'}${rest > 0 ? `\n${egp(rest)} was more than they owed, so it counts as income` : ''}` };
  }
  if (e.category === 'Paid back by friends') return { title: `+${money(e.amount)} · ${who} paid you back`, body: month };
  // money back and forth with one person in a month: only the difference counts (src/ledger/netting.ts)
  if (e.category === 'Settled with people') return e.direction === 'in' ? { title: `+${money(e.amount)} · ${who}`, body: `Taken off what you sent them this month\n${month}` } : { title: `−${money(e.amount)} · ${who}${feeNote}`, body: `Taken off what they sent you this month\n${month}` };
  // in another currency, until the bank's next balance tells what it came to: not in the month yet
  if (e.currency !== cur()) return { title: `${e.amount > 0 && e.type === 'expense' ? '−' : '+'}${money(e.amount, e.currency)} · ${who}`, body: `${e.category}\nIt counts once the bank says how much it is in ${cur()}.` };
  const cat = s.categories.find(c => c.name === e.category);
  const budgetLine = cat?.budget ? `\n${e.category}: ${egp0(cat.amount)} of ${egp0(cat.budget)}${cat.amount > cat.budget ? ` · ${egp0(cat.amount - cat.budget)} over budget` : ''}` : '';
  if (e.type === 'expense' && e.amount > 0) {
    // what it is, or what it still needs from you
    const what = !e.needsReview ? `${e.category}${e.applePay ? ' · Apple Pay' : ''}` : e.category === 'Sent via InstaPay' ? 'Who was it for? Choose in Review.' : e.category === 'Uncategorized' ? 'What was it for? Choose in Review.' : `${e.category} · check it in Review`;
    return { title: `−${money(e.amount, cur())} · ${who}${feeNote}`, body: `${what}\n${month}${budgetLine}` };
  }
  if (e.type === 'expense') return { title: `+${money(e.amount, cur())} refund · ${who}`, body: `${month}${budgetLine}` };
  if (e.type === 'income') return { title: `+${money(e.amount)} · ${who}`, body: `${e.category === e.merchant ? 'Balance' : `${e.category} · balance`} ${signed(s.accounts.current.balance)}` };
  if (parsed.kind === 'cash_deposit') return { title: `+${money(e.amount)} · ${who}`, body: `Balance ${signed(s.accounts.current.balance)}` };
  if (parsed.kind === 'card_payment') return { title: `${money(e.amount)} · ${who}`, body: s.accounts.credit.owed >= 0.01 ? `Still owed on the card: ${egp(s.accounts.credit.owed)}` : 'Nothing is owed on the card now.' };
  return { title: `${money(e.amount)} · ${who}`, body: e.category === 'Transfer' ? 'Between your own accounts, so it isn\'t spending.' : e.category };
}

// ---------- one bank message ----------

/** What the shortcut sent. A body that isn't the JSON we asked for is still someone's message: it's read as it is, never taken for a test. */
async function messageIn(req: Request): Promise<{ text: string; receivedAt?: unknown }> {
  const form = /form/.test(req.headers.get('content-type') ?? '') ? await req.clone().formData().catch(() => null) : null;
  if (form?.get('text')) return { text: String(form.get('text')).trim() };
  const raw = (await req.text()).trim();
  let b: unknown; try { b = raw ? JSON.parse(raw) : {}; } catch { return { text: raw.replace(/^\{\s*"text"\s*:\s*"|"\s*\}$/g, '') }; }
  const { text: t, receivedAt, ...rest } = b && typeof b === 'object' && !Array.isArray(b) ? b as { text?: unknown; receivedAt?: unknown } : { text: b };
  if (t === undefined && Object.keys(rest).length) no('Send the message in a text field called "text".');
  return { text: [t ?? ''].flat(9).map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n').trim(), receivedAt };
}

/** Save one bank message, then say what it changed. Once it's saved, nothing that goes wrong can lose it. */
async function receive(env: Env, req: Request): Promise<Response> {
  const sent = await messageIn(req), text = sent.text.replace(/\0/g, '').slice(0, 4000);   // no bank message is longer; a null character would cut it short in the database
  await patient(() => read(env, "SELECT value FROM kv WHERE key = 'config'")).then(([c]) => useConfig(env.setup = c ? JSON.parse(c.value) : null));   // the time zone
  const now = cairo();
  // "Millim test EGP" from anyone (e.g. a message to yourself) checks the whole chain; the message isn't saved
  if (!text || /\b(millim|mon) test\b/i.test(text)) {
    await put(env, 'lastTest', now).run();   // the setup screen waits for this
    return smsReply({ ok: true, kind: 'test', notify: { title: 'Millim is connected ✓', body: `Your shortcut reached the server at ${now.slice(11, 16)}. Bank SMS will show up like this.` } });
  }
  // The automation fires on any message with "EGP"/"جم" — chats, ads and codes are dropped, never stored. Several bank messages
  // can come as one text: each is saved on its own (a dozen at most, the free plan's limit of queries; the rest stays with the last)
  const split = splitSms(text), texts = split.length > 12 ? [...split.slice(0, 11), split.slice(11).join('\n')] : split;
  const all = texts.map(t => ({ text: t, parsed: parseCib(t) })), bank = all.filter(m => !['otp', 'promo', 'info', 'voucher'].includes(m.parsed.kind));
  if (!bank.length) return smsReply({ ok: true, kind: all[0].parsed.kind, stored: false, notify: null });
  const messages = await Promise.all(bank.map(async ({ text, parsed }) => {
    // a date that doesn't exist or hasn't come yet: the ledger then goes by when the message came
    // (a transfer made on a Friday says Sunday, the day the bank books it)
    if (parsed.occurredAt && (!isDay(parsed.occurredAt) || minutes(now, parsed.occurredAt) > (parsed.occurredAt.endsWith('T00:00') ? 0 : 36 * 60))) delete parsed.occurredAt;
    const at = parsed.occurredAt && !parsed.occurredAt.endsWith('T00:00') ? parsed.occurredAt : undefined;   // to the minute
    // Sent long after the bank wrote it (the phone was offline, or the shortcut was run again on an old message): it belongs
    // where it happened. Read as today's, its old balance would look like money that came or went.
    const receivedAt = !sent.receivedAt && at && minutes(at, now) > 12 * 60 ? `${at}:00` : toCairo(sent.receivedAt);

    // Both automations can fire for one message, a moment apart, and a person can send one again when no answer came. With its
    // own balance and minute, or a reference number, the same text is the same message whenever it comes; without them, two
    // equal refunds are possible, so only within 20 seconds.
    const proof = !!parsed.reference || (!!at && (parsed.balance ?? parsed.availableLimit) !== undefined), near = (s: number) => new Date(Date.parse(`${receivedAt}Z`) + s * 1000).toISOString().slice(0, 19);
    const id = `live-${await hash(text + receivedAt.slice(0, 16))}`;
    return { id, text, parsed, receivedAt, args: [id, text, proof ? dayBefore(at && at < receivedAt ? at : receivedAt) : near(-20), proof ? '9' : near(20)] };
  }));
  const twin = 'FROM sms WHERE id = ?1 OR (text = ?2 AND received_at BETWEEN ?3 AND ?4)';
  let tries = 0;
  const done = await patient(() => { tries++; return env.DB.batch<any>([...messages.flatMap(({ text, parsed, receivedAt, args }) => [
    env.DB.prepare(`SELECT id, received_at, created_at < datetime('now', '-1 minute') AS old ${twin} LIMIT 1`).bind(...args),
    env.DB.prepare(`INSERT INTO kv (key, value) SELECT 'count:all', '1' WHERE NOT EXISTS (SELECT 1 ${twin}) ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1`).bind(...args),
    env.DB.prepare(`INSERT INTO sms (id, received_at, text, parsed) SELECT ?1, ?5, ?2, ?6 WHERE NOT EXISTS (SELECT 1 ${twin})`).bind(...args, receivedAt, JSON.stringify(parsed)),
  ]), env.DB.prepare(START)]); });
  const seen = messages.map((m, i) => ({ ...m, earlier: done[i * 3].results[0] as { id: string; received_at: string; old: number } | undefined }));
  const fresh = seen.filter(m => !m.earlier || (tries > 1 && m.earlier.id === m.id));   // (saved by our own first try, whose answer got lost: not a duplicate)
  const main = fresh.at(-1) ?? seen.at(-1)!, saved = { ok: true, id: main.id, duplicate: false, kind: main.parsed.kind }, earlier = main.earlier;
  if (!fresh.length)
    return smsReply({ ...saved, id: earlier!.id, duplicate: true, notify: earlier!.old ? { title: 'Already saved', body: `Millim has this message from ${dayWords(earlier!.received_at)}, ${earlier!.received_at.slice(11, 16)}. It counts once.` } : null, entries: [] });
  if (fresh.every(m => m.parsed.kind === 'installment_plan')) return smsReply({ ...saved, notify: null, entries: [] });
  try {
    const from = startFrom(env, done.at(-1)!.results), notes: { title: string; body: string }[] = [], left: typeof fresh = [];
    for (const m of fresh) {
      const closed = await onStatement(from, m.id, m.parsed, m.receivedAt), sum = `${egp(m.parsed.amount!)} ${m.parsed.currency ?? cur()}`;
      if (closed === 'listed') notes.push({ title: 'Already in your history', body: `${sum} is on a bank statement you added, so it counts once.` });
      else if (closed) notes.push({ title: 'Message saved, not counted', body: `${sum} is from a month that's already closed, and it isn't on the statements you added.` });
      else left.push(m);
    }
    const entries: Entry[] = [];
    let live: LiveResult | undefined;
    if (left.length) {
      live = await loadLive(from); const s = await summary(from, live);
      await keep(from, 'summary', 'all', s);
      for (const m of left) {
        const mine = live.entries.filter(e => e.smsId === m.id), note = m.parsed.kind === 'installment_plan' ? null : notification(m.parsed, mine, s, m.text);
        entries.push(...mine); if (note) notes.push(note);
      }
    }
    // one notification: the last message in full, and a line for each of the others
    const last = notes.pop(), due = last && live && !left.some(m => ['autopay_notice', 'card_statement'].includes(m.parsed.kind)) ? await comingNotes(from, live, left.map(m => m.id)).catch(() => []) : [];
    return smsReply({ ...saved, notify: last ? { title: last.title, body: [last.body, ...notes.reverse().map(n => `Also: ${n.title}`), ...due].filter(Boolean).join('\n') } : null, entries });
  } catch (e) {
    console.error(e);
    return smsReply({ ...saved, notify: { title: 'Message saved', body: "Millim couldn't work out the totals just now. Open the app to see them." }, entries: [] });
  }
}

/**
 * A message that comes after its statement was added: the statement already has it (it wins, src/ledger/merge.ts). The line it
 * belongs to is marked with it, so the next one can't take the same line. A card payment from a statement's last two weeks that
 * has no line yet will be on the next one, so it counts. An older one without a line isn't counted, and the person is told: a
 * payment that never went through, or a month whose statement is missing (closing a month then uses the message).
 */
async function onStatement({ env, state }: Start, id: string, p: ParsedSms, receivedAt: string): Promise<'listed' | 'not listed' | false> {
  const acc = accountOf(p), until = acc && state.coverage[acc.id], day = (p.occurredAt ?? receivedAt).slice(0, 10);
  if (!acc || !until || day > until || !p.amount || ['info', 'ignore'].includes(p.effect)) return false;
  const way = ['spend', 'cash_withdrawal', 'transfer_out'].includes(p.effect) ? 'out' : p.effect === 'internal' ? '' : 'in', line = "account = ?2 AND ABS(ABS(amount) - ?3) < 0.01 AND date >= ?4 AND date < ?5 AND CASE ?6 WHEN 'out' THEN (type = 'expense' AND amount > 0) OR (type = 'transfer' AND json_extract(data, '$.direction') IS NOT 'in') WHEN 'in' THEN type != 'expense' OR amount < 0 ELSE 1 END AND json_extract(data, '$.smsId') IS NULL";
  const [found, done] = await env.DB.batch([
    env.DB.prepare(`UPDATE frozen_entries SET data = json_set(data, '$.smsId', ?1) WHERE rowid = (SELECT rowid FROM frozen_entries WHERE ${line} ORDER BY ABS(julianday(substr(date, 1, 10)) - julianday(?7)) LIMIT 1)`)
      .bind(id, acc.id, p.amount, dayBefore(day, 3), dayBefore(day, -15), way, day),
    env.DB.prepare("UPDATE sms SET consumed = 1 WHERE id = ?1 AND (?2 <= ?3 OR EXISTS (SELECT 1 FROM frozen_entries WHERE json_extract(data, '$.smsId') = ?1))").bind(id, day, dayBefore(until, 14)),
  ]);
  return done.meta.changes > 0 && (found.meta.changes > 0 ? 'listed' : 'not listed');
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
  const [sms, entries, kv, last, all] = (await env.DB.batch<{ n: number; x: string | null }>([
    env.DB.prepare("SELECT COUNT(*) AS n, MAX(created_at) || SUM(consumed) AS x FROM sms"),
    env.DB.prepare('SELECT COUNT(*) AS n, SUM(amount) AS x FROM frozen_entries'),
    env.DB.prepare(`SELECT COUNT(*) AS n, MAX(updated_at) || SUM(length(value)) AS x FROM kv WHERE ${PUBLIC_KEY}`),
    env.DB.prepare("SELECT 0 AS n, value AS x FROM kv WHERE key = 'lastCopy'"),
    env.DB.prepare(`SELECT ${COUNT('all')} AS n, NULL AS x`),
  ])).map(r => r.results[0]);
  return { format: FORMAT, now: cairo().slice(0, 16), counts: { sms: sms.n, entries: entries.n, kv: kv.n }, stamp: [sms, entries, kv, all].map(r => `${r.n}:${r.x}`).join('|'), last: last?.x ? JSON.parse(last.x) as string : null };
}
/**
 * Closed entries from a JSON list into their table, writing only the rows that changed (a free account has a limit of rows a day).
 * An entry that would break a screen leaves a column empty, which the table refuses, and then the whole batch is undone.
 */
const putEntries = (entry: string, list: string) => {
  const part = (name: string, type = "= 'text'") => `CASE WHEN json_type(${entry}, '$.${name}') ${type} THEN json_extract(${entry}, '$.${name}') END`;
  const text = (at: string, or = '') => `COALESCE(json_type(${entry}, '$.${at}'), '${or}') = 'text'`, base = (at: string, parts: string[]) => `(json_type(${entry}, '$.${at}') IS NULL OR ${parts.map(p => text(`${at}.${p}`)).join(' AND ')})`;
  const good = [`${part('id')} GLOB 'f[0-9]*'`, `date(substr(${part('date')}, 1, 10)) = substr(${part('date')}, 1, 10)`, `${part('type')} IN ('expense', 'income', 'transfer')`,
    ...['currency', 'source', 'counterparty', 'direction', 'raw', 'baseName', 'baseCategory', 'group', 'groupName', 'note', 'smsId'].map(at => text(at, 'text')), base('groupBase', ['type', 'category']), base('fixBase', ['type', 'category', 'merchant']), `COALESCE(json_type(${entry}, '$.fixBase.amount'), 'real') IN ('integer', 'real')`].join(' AND ');
  return `INSERT INTO frozen_entries (id, date, month, account, type, amount, category, merchant, one_off, data)
    SELECT ${part('id')}, ${part('date')}, substr(${part('date')}, 1, 7), ${part('account')}, ${part('type')}, ${part('amount', "IN ('integer', 'real')")}, ${part('category')}, ${part('merchant')}, COALESCE(json_extract(${entry}, '$.oneOff'), 0) = 1,
      CASE WHEN ${good} THEN ${entry} END FROM ${list}${list.includes('ORDER BY') ? '' : ' WHERE true'}
    ON CONFLICT(id) DO UPDATE SET date = excluded.date, month = excluded.month, account = excluded.account, type = excluded.type, amount = excluded.amount, category = excluded.category, merchant = excluded.merchant, one_off = excluded.one_off, data = excluded.data
    WHERE data != excluded.data`;
};
/** What the database refuses because it isn't whole, in words. */
const whole = <T,>(saving: Promise<T>, words: string): Promise<T> => saving.catch(e => (/NOT NULL constraint failed|malformed JSON|datatype mismatch/i.test(String(e)) ? no(words) : Promise.reject(e)));

/** Put a copy in place of what's here: everything at once, or nothing. Messages newer than the copy's last one stay. */
async function restore(env: Env, b: { id?: string; counts?: Record<Part, number> }): Promise<{ ok: true }> {
  const id = String(b.id ?? ''), at = `restore:${id}:`, damaged = 'This copy is damaged, so nothing was changed. Try another one.';
  if (!/^[0-9a-f]{16}$/.test(id) || !b.counts) no('id and counts are required');
  const got = await read<{ part: string; n: number }>(env, `SELECT substr(key, ?2, instr(substr(key, ?2), ':') - 1) AS part, SUM(CASE WHEN json_valid(value) THEN json_array_length(value) ELSE -1000000 END) AS n
    FROM kv WHERE key >= ?1 AND key < ?3 GROUP BY part`, at, at.length + 1, `restore:${id};`);
  const n = Object.fromEntries(got.map(r => [r.part, r.n]));
  if (PARTS.some(p => (n[p] ?? 0) !== b.counts![p]) || !n.kv) no("The copy didn't arrive completely, so nothing was changed. Try again.", 409);
  // the rows of one part, in the order they were in (the id is checked above)
  const rows = (p: Part, where = 'true') => `FROM kv AS r, json_each(r.value) AS v WHERE r.key >= '${at}${p}:' AND r.key < '${at}${p};' AND ${where}`;
  const inOrder = (p: Part) => ` ORDER BY CAST(substr(r.key, ${at.length + p.length + 2}) AS INTEGER), v.key`, col = (i: number) => `json_extract(v.value, '$[${i}]')`;
  // a file can come from anywhere: a setting of the wrong kind would stop every screen from opening
  const kv = await read<{ key: unknown; value: unknown }>(env, `SELECT ${col(0)} AS key, ${col(1)} AS value ${rows('kv')}`);
  if (!kv.every(r => typeof r.key === 'string' && isWhole(r.key, r.value)) || !['state', 'config'].every(k => kv.some(r => r.key === k))) no(damaged);
  const coverage = Object.values((JSON.parse(kv.find(r => r.key === 'state')!.value as string) as LiveState).coverage).sort(), ids = `(SELECT ${col(0)} ${rows('sms', `${col(0)} IS NOT NULL`)})`, last = (i: number) => `COALESCE((SELECT MAX(${col(i)}) ${rows('sms')}), '')`;
  const of = (name: string, types: string, or = '') => `COALESCE(json_type(${col(3)}, '$.${name}'), '${or}') IN (${types})`;
  const parsed = `CASE WHEN json_valid(${col(3)}) THEN ${[of('kind', "'text'"), of('effect', "'text'"), ...['currency', 'merchant', 'counterparty', 'card', 'occurredAt', 'reference'].map(k => of(k, "'text', 'null'", 'null')),
    ...['amount', 'balance', 'availableLimit'].map(k => of(k, "'integer', 'real', 'null'", 'null'))].join(' AND ')} AND (json_extract(${col(3)}, '$.kind') NOT IN ('card_statement', 'installment_plan') OR ${of('extra', "'object'")}) END`;
  await whole(env.DB.batch([
    env.DB.prepare(`DELETE FROM sms WHERE received_at <= ${last(1)} AND created_at <= ${last(5)} AND id NOT IN ${ids}`),
    // the ones that came after the copy was made count, unless its closed months already hold them
    env.DB.prepare(`UPDATE sms SET consumed = 1 - consumed WHERE id NOT IN ${ids} AND consumed != (substr(received_at, 1, 10) <= ?)`).bind(coverage[0] ?? ''),
    env.DB.prepare(`INSERT INTO sms (id, received_at, text, parsed, consumed, created_at)
      SELECT ${col(0)}, CASE WHEN datetime(${col(1)}) IS NOT NULL AND ${col(1)} LIKE '____-__-__T%' THEN ${col(1)} END, CASE WHEN json_type(v.value, '$[0]') = 'text' AND json_type(v.value, '$[2]') = 'text' THEN ${col(2)} END, CASE WHEN ${parsed} THEN ${col(3)} END,
        COALESCE(${col(4)}, 0) = 1, COALESCE(${col(5)}, CURRENT_TIMESTAMP) ${rows('sms')} ${inOrder('sms')}
      ON CONFLICT(id) DO UPDATE SET received_at = excluded.received_at, text = excluded.text, parsed = excluded.parsed, consumed = excluded.consumed, created_at = excluded.created_at
      WHERE (received_at, text, parsed, consumed, created_at) IS NOT (excluded.received_at, excluded.text, excluded.parsed, excluded.consumed, excluded.created_at)`),
    env.DB.prepare(`DELETE FROM frozen_entries WHERE id NOT IN (SELECT json_extract(v.value, '$.id') ${rows('entries', "json_extract(v.value, '$.id') IS NOT NULL")})`),
    env.DB.prepare(putEntries('v.value', `${rows('entries').slice(5)}${inOrder('entries')}`)),
    env.DB.prepare(`DELETE FROM kv WHERE ${PUBLIC_KEY}`),
    env.DB.prepare(`INSERT OR REPLACE INTO kv (key, value) SELECT key, value FROM (SELECT ${col(0)} AS key, ${col(1)} AS value ${rows('kv')}) WHERE ${PUBLIC_KEY}`),
    env.DB.prepare("DELETE FROM kv WHERE key >= 'cache:' AND key < 'cache;' OR key >= 'restore:' AND key < 'restore;'"),
    count(env, 'all'), count(env, 'closed'),
  ]), damaged);
  return { ok: true };
}

// ---------- routes ----------

const failed = (e: unknown): Response => {
  if (e instanceof Refused) return json({ error: e.message }, e.status);
  if (e === OUTDATED) return json({ error: OUTDATED.message }, 409);
  console.error(e);
  return json({ error: "Something went wrong in Millim's server. Try again in a minute.", detail: String((e as Error)?.message ?? e) }, 500);
};

export default {
  async fetch(req: Request, base: Env): Promise<Response> {
    const env = { ...base };   // this request's own: it carries the setup (startFrom)
    const url = new URL(req.url), route = `${req.method} ${url.pathname}`;
    if (url.pathname === '/api/health') return json({ ok: true, time: cairo() });
    // the Scriptable widget, with this server's own address filled in (so no copy of Millim has another's address)
    if (url.pathname === '/widget.js') {
      const t = await env.ASSETS.fetch(new Request(new URL('/widget.template.js', url.origin)));
      if (!t.ok) return new Response('Not found', { status: 404 });
      const code = (await t.text()).replace("'__MILLIM_SERVER__'", JSON.stringify(url.origin));
      return new Response(code, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' } });
    }
    if (!url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
    const body = bodyOf(req), agent = req.headers.get('user-agent') ?? '', away = (e: unknown) => (console.error(e), json({ error: "Millim's database isn't answering right now. Try again in a minute." }, 503));
    if (route === 'GET /api/setup') try { return json({ password: !!env.SETUP_PASSWORD, token: !!env.API_TOKEN && !!await sharedHash(env, await authOf(env)) }); } catch (e) { return away(e); }
    if (route === 'POST /api/setup') try {
      // a page on another site can't use up the tries of whoever opens it
      if ((req.headers.get('origin') ?? url.origin) !== url.origin || Number(req.headers.get('content-length') ?? 0) > 5000) no('Sign in from Millim itself.', 403);
      const b = await body<{ password?: unknown; code?: unknown }>();
      return b.code ? await signInWithCode(env, String(b.code), agent) : await signInWithPassword(env, String(b.password ?? ''), req.headers.get('cf-connecting-ip') ?? '', agent);
    } catch (e) { return e instanceof Refused ? failed(e) : away(e); }

    if (/^\/api\/sms(\/|$)/.test(url.pathname)) try {
      const key = url.pathname.match(/^\/api\/sms\/([0-9a-f]{40})$/)?.[1];
      if (url.pathname === '/api/sms') {
        if (!await signedIn(env, req)) return smsReply({ error: 'unauthorized', notify: { title: "This message wasn't saved", body: "Millim doesn't accept this shortcut's token any more. In Millim, open Settings, iPhone shortcut, and set the shortcut up again." } }, 401);
      } else {
        const phone = key ? await patient(() => phoneOf(env)) : null;
        if (!phone || !await same(key!, phone.key))
          return smsReply({ error: 'unauthorized', notify: { title: 'Millim: this link no longer works', body: "This message wasn't saved. In Millim, open Settings, iPhone shortcut, copy the link, and put it in the shortcut." } }, 401);
      }
      // a shortcut made by hand asks with GET until its Method is changed: the link is fine, so don't say it isn't
      return req.method === 'POST' ? await receive(env, req)
        : smsReply({ error: 'use POST', notify: { title: 'Your link works, but the shortcut needs one change', body: 'In the shortcut, under Get Contents of URL, tap Show More and set Method to POST.' } }, 405);
    } catch (e) {
      if (e instanceof Refused) return smsReply({ error: e.message, notify: { title: "Millim couldn't read this", body: e.message } }, e.status);
      console.error(e);
      return smsReply({ error: 'not saved', notify: { title: "This message wasn't saved", body: "Millim's database didn't answer. If you paid something, it will come up in Review after your next bank message." } }, 503);
    }

    let me: string;
    try { const who = await signedIn(env, req); if (!who) return json({ error: 'unauthorized' }, 401); me = who; }
    catch (e) { return away(e); }   // not 401: the app signs out on that
    // when something else was saved in the meantime, the whole request is done again on top of it
    for (let go = 1; ; go++) try {
      const from = startFrom(env, await read(env, START)), { state } = from;
      if (route === 'POST /api/pair') return json(await newPair(env));
      if (route === 'GET /api/pair') return json({ open: !!(await read(env, "SELECT value FROM kv WHERE key >= 'pair:' AND key < 'pair;' AND CAST(value AS INTEGER) > ?", Date.now())).length });

      if (route === 'GET /api/devices') return json(await devices(env, me));
      if (route === 'DELETE /api/devices') { await signOut(env, me, url.searchParams.get('id') ?? no('Say which device.')); return json({ ok: true }); }
      if (route === 'POST /api/devices/own') return json(me === SHARED || (await body<{ fresh?: unknown }>()).fresh ? { token: await newToken(env, agent) } : {});
      if (route === 'POST /api/devices/lost') { await onlyThis(env, me); return json({ ok: true }); }

      if (route === 'GET /api/phone' || route === 'POST /api/phone') return json({ link: `${url.origin}/api/sms/${await phoneKey(env, route === 'POST /api/phone')}` });

      if (route === 'GET /api/summary') return text(await summaryText(from));
      if (route === 'GET /api/history') return text(await kept(from, 'history', 'all', () => history(from)));

      if (route === 'GET /api/entries') {
        const month = url.searchParams.get('month') ?? cairo().slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(month)) return json({ error: 'Say which month, like 2026-12.' }, 400);
        const [frozen, live] = await Promise.all([frozenEntries(from, { month }), loadLive(from)]);
        const entries = [...frozen, ...live.entries.filter(e => e.date.startsWith(month))].sort((a, b) => b.date.localeCompare(a.date));
        return json({ month, entries: entries.map(readablePerson) });
      }

      if (route === 'GET /api/review') {
        const live = await loadLive(from);
        return json({ entries: live.entries.filter(e => e.needsReview && e.type !== 'transfer').reverse().map(readablePerson) });
      }

      if (route === 'POST /api/review') {
        const o = await body<Override & { remove?: boolean }>(), amount = Math.abs(amountOf(o.amount));
        if (!isDay(o.date) || !(amount > 0)) no('A date and an amount are required, to know which payment it is.');
        const day = o.date.slice(0, 10);
        const time = timeIn(o.date) ?? (/^\d{2}:\d{2}$/.test(String(o.time)) ? o.time : undefined); // the entry's own time: tells same-day, same-amount entries apart
        // replace the fix for this entry: same day and amount, and the same time (a fix saved without a time is replaced too)
        const mine = (x: Override) => x.date === day && Math.abs(x.amount - amount) < 0.01 && (!x.time || !time || x.time === time);
        const before = (state.rules.overrides ?? []).find(mine);
        const overrides = (state.rules.overrides ?? []).filter(x => !mine(x));
        if (!o.remove) {
          const label = line(o.label, 120), type = ['expense', 'income', 'transfer'].includes(o.type!) ? o.type : undefined;
          if (!o.category && !label && typeof o.oneOff !== 'boolean' && !type) no('Say what to change: the category, the name, one-off or not, or the type.');
          // changing one thing (the category) keeps the rest of an earlier fix (the name)
          overrides.push({ ...before, date: day, ...(time ? { time } : {}), amount, ...(o.category ? { category: known(o.category, ANY_CATEGORY) } : {}), ...(label ? { label } : {}),
            ...(type ? { type } : {}), ...(typeof o.oneOff === 'boolean' ? { oneOff: o.oneOff } : {}) });
        }
        const closed = day <= (Object.values(state.coverage).sort().at(-1) ?? ''); // a closed month changed: so may your usual month
        await save(from, { state: { ...state, rules: { ...state.rules, overrides } } }, closed);
        return json({ ok: true, overrides: overrides.length });
      }

      if (route === 'GET /api/household/deposits') {
        // cash you put into the account in the last 60 days, with what's still free to link to a payback
        const since = dayBefore(cairo(), 60);
        const [frozen, live] = await Promise.all([frozenEntries(from, { since: since.slice(0, 7) }), loadLive(from)]);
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
          if (!cash.some(c => c.id === id)) return json({ error: "That payment isn't there any more." }, 404);
          cash = cash.filter(c => c.id !== id);
        } else {
          const b = await body<{ amount: number; date?: string; note?: string; items?: { date: string; merchant: string }[]; deposit?: { date: string; amount: number } }>();
          const amount = amountOf(b.amount), d = b.deposit && { on: b.deposit.date, amount: amountOf(b.deposit.amount) };
          if (!(amount > 0)) no('The amount must be more than 0.');
          if (d && !(isDay(d.on) && d.amount >= amount)) no("The deposit can't be less than what was paid back.");
          const date = toCairo(b.date).slice(0, 16), note = line(b.note, 120);
          // without items it pays the oldest: so a list that can't be read is refused, not left out
          const items = (Array.isArray(b.items) ? b.items : []).map(i => (isDay(i?.date) && line(i?.merchant, 200) ? { date: i.date.slice(0, 10), merchant: line(i.merchant, 200) } : no('Each item needs its date and place.')));
          if (items.length > 200) no('Mark at most 200 items at once.');
          const c: CashPayback = { id: randomHex(5), date, amount, ...(note ? { note } : {}), ...(items.length ? { items } : {}),
            ...(d ? { deposit: { date: d.on.slice(0, 10), ...(timeIn(d.on) ? { time: timeIn(d.on) } : {}), amount: d.amount } } : {}) };
          cash = [...cash, c];
        }
        return json({ ...await saveRules(from, { householdCash: cash }), cash });
      }

      if (route === 'GET /api/groups') return json({ groups: state.rules.groups ?? [] });

      if (route === 'POST /api/groups' || route === 'DELETE /api/groups') {
        let groups = state.rules.groups ?? [];
        if (route === 'DELETE /api/groups') {
          const id = url.searchParams.get('id') ?? '';
          if (!groups.some(g => g.id === id)) return json({ error: "That group isn't there any more." }, 404);
          groups = groups.filter(g => g.id !== id);
        } else {
          const b = await body<{ id?: string; name: string; spending: boolean; category?: string | null; entries: { date: string; amount: number }[] }>();
          const name = line(b.name, 80);
          const entries = groupEntries(b.entries);
          if (!name || !entries.length || typeof b.spending !== 'boolean') no('A group needs a name, whether it was spent, and at least one payment.');
          const category = b.spending && b.category ? known(b.category, ANY_CATEGORY) : undefined, id = groups.find(g => g.id === b.id)?.id ?? randomHex(5);
          groups = withGroup(groups, { id, name, spending: b.spending, ...(category ? { category } : {}), entries });
        }
        return json({ ...await saveRules(from, { groups }), groups });
      }

      if (route === 'GET /api/card') {
        const live = await loadLive(from), id = idOf('credit'), b = live.balances[id];
        // the bank's plans carry the shop as the bank writes it: show the payment's own name, or your name for the place
        const theirs = live.card.plans.filter(p => !p.id);
        const bought = theirs.length ? await cardPurchases(from, { amounts: theirs.map(p => p.total) }) : [];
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

      if (route === 'GET /api/card/purchases') return json({ purchases: await cardPurchases(from) });

      if (route === 'POST /api/card/plans' || route === 'DELETE /api/card/plans') {
        const before = state.rules.installments ?? [];
        let installments: ManualPlan[], id = url.searchParams.get('id') ?? '';
        if (route === 'DELETE /api/card/plans') {
          if (!before.some(p => p.id === id)) return json({ error: "That installment plan isn't there any more." }, 404);
          installments = before.filter(p => p.id !== id);
        } else {
          const b = await body<Partial<ManualPlan>>();
          const merchant = line(b.merchant, 60), total = amountOf(b.total), months = Number(b.months), monthly = amountOf(b.monthly), first = String(b.first ?? '');
          if (!merchant || !(total > 0) || !(monthly > 0) || !Number.isInteger(months) || months < 2 || months > 60 || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(first))
            return json({ error: 'Installments need a name, the price, 2 to 60 months, the monthly amount and the first statement.' }, 400);
          if (monthly * months < total - 1) return json({ error: `${months} × ${egp(monthly)} is less than the price` }, 400);
          if (monthly > total) return json({ error: "a month can't be more than the price" }, 400);
          const old = before.find(p => p.id === b.id);
          const paidOff = isDay(b.paidOff) && b.paidOff.slice(0, 10) <= cairo().slice(0, 10) ? b.paidOff.slice(0, 10) : undefined;
          // the payment it belongs to: a real one, on the card, and no other plan's
          let purchase: ManualPlan['purchase'], category: string | undefined;
          if (b.purchase) {
            const day = String(b.purchase.date).slice(0, 10), time = b.purchase.time ?? timeIn(String(b.purchase.date));
            const same = (await cardPurchases(from, { day })).filter(e => Math.abs(e.amount - Number(b.purchase!.amount)) < 0.01);
            const e = same.find(x => time && x.date.slice(11, 16) === time) ?? same[0];
            if (!e) return json({ error: "that payment isn't on your credit card" }, 400);
            purchase = { date: day, ...(e.date.length > 10 ? { time: e.date.slice(11, 16) } : {}), amount: e.amount };
            if (before.some(p => p.id !== old?.id && p.purchase && p.purchase.date === purchase!.date && p.purchase.time === purchase!.time && Math.abs(p.purchase.amount - e.amount) < 0.01)) return json({ error: 'that payment already has installments' }, 409);
            category = e.category;
            if (b.spread && (e.category === 'Household' || e.group)) return json({ error: "that payment isn't in your monthly spending, so there's nothing to spread" }, 400);
          }
          if (b.spread && !purchase) return json({ error: 'choose the payment first' }, 400);
          id = old?.id ?? randomHex(5);
          const plan: ManualPlan = { id, merchant, total, months, monthly, first, ...(purchase ? { purchase, category } : {}), ...(b.replaces ? { replaces: String(b.replaces).slice(0, 120) } : {}),
            ...(paidOff ? { paidOff } : {}), ...(b.spread ? { spread: true } : {}) };
          installments = old ? before.map(p => (p === old ? plan : p)) : [...before, plan];
        }
        const spread = [...before, ...installments].some(p => p.spread);   // it moves money between closed months
        await save(from, { state: { ...state, rules: { ...state.rules, installments } } }, spread);
        return json({ ok: true, id });
      }

      // the link is a key to this Worker's builds: it is kept here and never sent back
      if (route === 'GET /api/update') return json({ ready: !!await getKv<string | null>(env, 'deployHook', null) });

      if (route === 'POST /api/update') {
        const { hook: typed } = await body<{ hook?: unknown }>().catch(() => ({ hook: undefined })), given = typeof typed === 'string' ? typed.trim() : undefined;
        const known = await getKv<string | null>(env, 'deployHook', null), hook = given ?? known;
        if (!hook) return json({ error: 'Add the link from Cloudflare first.' }, 400);
        if (!DEPLOY_HOOK.test(hook)) return json({ error: "That isn't a deploy hook link. It starts with https://api.cloudflare.com and has deploy_hooks in it." }, 400);
        const r = await fetch(hook, { method: 'POST', redirect: 'manual' }).catch(() => null), j = await r?.json<{ success?: boolean }>().catch(() => null);
        if (r?.ok && j?.success !== false) { if (hook !== known) await put(env, 'deployHook', hook).run(); return json({ ok: true }); }
        if (!r || r.status === 429 || r.status >= 500) return json({ error: "Cloudflare isn't answering right now. Try again in a few minutes." }, 502);
        if (!given) await env.DB.prepare("DELETE FROM kv WHERE key = 'deployHook'").run();   // deleted in Cloudflare: ask for a new one
        return json({ error: given ? "Cloudflare doesn't know this link. Copy it again." : 'Your update link no longer works. Make a new one.', ready: false }, 409);
      }

      if (route === 'GET /api/copy') return json(await copyInfo(env));

      if (route === 'GET /api/copy/rows') {
        const part = PARTS.find(p => p === url.searchParams.get('part')) ?? no('part must be sms, entries or kv');
        // rows leave as the text the database made: nothing is parsed here
        const { rows: sql, page } = COPY_SQL[part], rows = await read<{ at: string | number; row: string }>(env, sql, url.searchParams.get('after') ?? '', page);
        return text(`{"rows":[${rows.map(r => r.row).join(',')}],"next":${rows.length === page ? JSON.stringify(String(rows.at(-1)!.at)) : 'null'}}`);
      }

      if (route === 'POST /api/copy/done') { await put(env, 'lastCopy', cairo().slice(0, 16)).run(); return json({ ok: true }); }

      if (route === 'POST /api/restore') {
        const b = await body<{ id: string; part: Part; n: number; rows: string }>();
        if (!/^[0-9a-f]{16}$/.test(String(b.id)) || !PARTS.includes(b.part) || !Number.isInteger(b.n) || b.n < 0 || b.n > 999 || typeof b.rows !== 'string' || !b.rows.startsWith('[') || b.rows.length > 1_500_000)
          return json({ error: 'id, part, n and rows are required' }, 400);
        await env.DB.batch([
          env.DB.prepare("DELETE FROM kv WHERE key LIKE 'restore:%' AND substr(key, 1, 24) != ?").bind(`restore:${b.id}`),   // an earlier try that never finished
          env.DB.prepare('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)').bind(`restore:${b.id}:${b.part}:${b.n}`, b.rows),
        ]);
        return json({ ok: true });
      }

      if (route === 'POST /api/restore/commit') return json(await restore(env, await body()));

      if (route === 'GET /api/config') return json(config());

      if (route === 'POST /api/config') {
        const b = await body<Partial<AppConfig>>(), now = config();
        const bank = line(b.bank, 40) || now.bank, timeZone = line(b.timeZone, 60) || now.timeZone, currency = line(b.currency, 5).toUpperCase() || now.currency;
        if (!isTimeZone(timeZone)) no(`There is no time zone called "${timeZone}".`);
        if (!/^[A-Z]{3}$/.test(currency)) no('A currency is three letters, like EGP.');
        // accounts: the same ones (ids and kinds never change), with new names, numbers, limit and card days
        const accounts = now.accounts.map(a => {
          const x = (Array.isArray(b.accounts) ? b.accounts : []).find(y => y?.id === a.id);
          if (!x) return a;
          const numbers = [...new Set((Array.isArray(x.numbers) ? x.numbers : []).map(n => String(n).replace(/\D/g, '')).filter(n => n.length === 4))].slice(0, 20);
          const day = (v: unknown) => (Number(v) >= 1 && Number(v) <= 31 ? Math.round(Number(v)) : undefined);
          return { ...a, name: line(x.name, 60) || a.name, short: line(x.short, 20) || a.short, numbers,
            ...(a.kind === 'credit' ? { creditLimit: amountOf(x.creditLimit) > 0 ? amountOf(x.creditLimit) : a.creditLimit, cycleStartDay: day(x.cycleStartDay) ?? a.cycleStartDay, dueDay: day(x.dueDay) ?? a.dueDay,
              autopay: x.autopay === 'full' || x.autopay === 'minimum' ? x.autopay : undefined,
              yearlyFee: amountOf(x.yearlyFee?.amount) > 0 && Number(x.yearlyFee?.month) >= 1 && Number(x.yearlyFee?.month) <= 12 ? { amount: amountOf(x.yearlyFee!.amount), month: Math.round(Number(x.yearlyFee!.month)) } : undefined } : {}) };
        });
        const taken = accounts.flatMap(a => a.numbers);
        if (new Set(taken).size !== taken.length) return json({ error: 'the same last 4 digits are on two accounts' }, 400);
        // the household rule and what the widget shows
        const hh = { ...now.household, ...(b.household ?? {}) };
        const householdSetup = { enabled: !!hh.enabled, who: line(hh.who, 30) || 'family',
          ...(hh.account && accounts.some(a => a.id === hh.account) ? { account: hh.account } : {}),
          categories: [...new Set((Array.isArray(hh.categories) ? hh.categories : []).filter(c => CATEGORY_SET.has(c)))].slice(0, 10),
          excludeApplePay: hh.excludeApplePay !== false };
        if (householdSetup.enabled && !householdSetup.categories.length) return json({ error: 'choose at least one category for shared shopping' }, 400);
        const wd = { ...now.widget, ...(b.widget ?? {}) };
        const widget = { showOwed: !!wd.showOwed, incomeInRecent: !!wd.incomeInRecent };
        // the bank's fees, the guessing rules and the price schedule (numbers only, in sensible ranges)
        const n = (v: unknown, lo: number, hi: number, d: number) => (Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi ? r2(Number(v)) : d);
        const f = { ...now.fees, ...(b.fees ?? {}) }, fi = { ...now.fees.instapay, ...(b.fees?.instapay ?? {}) };
        const fees = {
          instapay: { percent: n(fi.percent, 0, 10, now.fees.instapay.percent), min: n(fi.min, 0, 1000, now.fees.instapay.min), max: n(fi.max, 0, 10000, now.fees.instapay.max) },
          otherBankAtm: n(f.otherBankAtm, 0, 1000, now.fees.otherBankAtm), foreignPercent: n(f.foreignPercent, 0, 20, now.fees.foreignPercent),
          foreignMerchants: (Array.isArray(f.foreignMerchants) ? f.foreignMerchants : []).map(x => line(x, 60).toLowerCase()).filter(Boolean).slice(0, 40),
          knownFees: (Array.isArray(f.knownFees) ? f.knownFees : []).map(k => ({ amount: amountOf(k?.amount), name: line(k?.name, 40) })).filter(k => k.amount > 0 && k.name).slice(0, 10),
          cardInsurance: n(f.cardInsurance, 0, 10000, now.fees.cardInsurance),
        };
        const gu = { ...now.guess, ...(b.guess ?? {}) };
        const guess = { depositFrom: n(gu.depositFrom, 0, 1e7, now.guess.depositFrom), salaryFromDay: Math.round(n(gu.salaryFromDay, 1, 31, now.guess.salaryFromDay)),
          interestUpTo: n(gu.interestUpTo, 0, 1e6, now.guess.interestUpTo), smallCardFeeUnder: n(gu.smallCardFeeUnder, 0, 1e5, now.guess.smallCardFeeUnder) };
        const pr = { ...now.prices, ...(b.prices ?? {}) };
        const prices = { market: line(pr.market, 10).toUpperCase() || now.prices.market, hour: Math.round(n(pr.hour, 0, 23, now.prices.hour)),
          days: [...new Set((Array.isArray(pr.days) ? pr.days : now.prices.days).map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))] };
        const sorting = { ai: (b.sorting?.ai ?? now.sorting.ai) !== false };
        const next: AppConfig = { ...now, bank, timeZone, currency, accounts, household: householdSetup, widget, fees, guess, prices, sorting };
        // the first setup: messages count from here. Statements can cover the days before; what they don't is named, not guessed
        const first = !isSetUp(now) && isSetUp(next) && !state.startedAt ? (await read<{ at: string | null }>(env, 'SELECT MIN(received_at) AS at FROM sms'))[0].at ?? cairo() : '';
        await save(from, { config: next, ...(first ? { state: { ...state, startedAt: first.slice(0, 16) } } : {}) }, true);
        return json(next);
      }

      if (route === 'GET /api/settings') {
        const [last, cards, holdings, lastTest, lastCopy] = await Promise.all([
          read<{ received_at: string }>(env, 'SELECT received_at FROM sms ORDER BY received_at DESC LIMIT 1'),
          read<{ card: string | null; n: number }>(env, "SELECT json_extract(parsed, '$.card') AS card, COUNT(*) AS n FROM sms WHERE json_extract(parsed, '$.effect') NOT IN ('info', 'ignore') AND json_extract(parsed, '$.loose') IS NULL AND json_extract(parsed, '$.accountCurrency') IS NULL GROUP BY card"),
          getKv(env, 'holdings', EMPTY.holdings()), getKv<string | null>(env, 'lastTest', null), getKv<string | null>(env, 'lastCopy', null),
        ]);
        const latest = (acc: string) => state.anchors.filter(a => a.account === acc).sort((a, b) => a.at.localeCompare(b.at)).at(-1) ?? null;
        return json({
          policy: { salary: POLICY.salary, oneOffThreshold: POLICY.oneOffThreshold, ...state.policy }, salaryFrom: state.rules.salaryFrom ?? null,
          defaults: { salary: POLICY.salary, oneOffThreshold: POLICY.oneOffThreshold },
          lastTest, lastCopy, unknownCards: cards.filter(c => c.card && !config().accounts.some(a => a.numbers.includes(c.card!))).map(c => ({ last4: c.card!, count: c.n })),
          lastSms: last[0]?.received_at ?? null, coverage: state.coverage,
          anchors: { current: latest(idOf('current')), credit: latest(idOf('credit')) },
          pricesAt: Object.entries(holdings.prices).filter(([k]) => !k.startsWith('h-')).map(([, p]) => p.at).sort().at(-1) ?? null,   // not the ones you typed
        });
      }

      if (route === 'POST /api/settings') {
        const b = await body<{ salary?: number; salaryParts?: number[]; salaryDays?: number[]; salaryFrom?: PayFrom | null; oneOffThreshold?: number }>(), policy = { ...state.policy };
        for (const k of ['salary', 'oneOffThreshold'] as const) if (b[k] !== undefined) {
          const v = amountOf(b[k]);
          if (!(k === 'salary' ? v >= 0 : v > 0)) no(k === 'salary' ? 'The salary must be an amount, or 0 for none.' : 'The amount must be more than 0.');
          policy[k] = v;
        }
        // paid in parts: the salary is what they come to. A new amount on its own is one part again
        if (b.salaryParts !== undefined || b.salary !== undefined) {
          const parts = (Array.isArray(b.salaryParts) ? b.salaryParts : []).map(amountOf);
          if (parts.length > 6 || parts.some(x => !(x > 0))) no('Each part of the salary must be more than 0.');
          delete policy.salaryParts;
          if (parts.length) policy.salary = r2(parts.reduce((t, x) => t + x, 0));
          if (parts.length > 1) policy.salaryParts = parts;
        }
        // the day it comes, for each part. A new amount keeps its day; other parts, or no salary at all, don't
        const each = policy.salary ? policy.salaryParts?.length ?? 1 : 0, days = b.salaryDays ?? (policy.salaryDays?.length === each ? policy.salaryDays : []);
        if (!Array.isArray(days) || days.length > 6 || !days.every(isMonthDay)) no('The day your salary comes must be from 1 to 31.');
        delete policy.salaryDays;
        if (each && days.some(d => d > 0)) policy.salaryDays = Array.from({ length: each }, (_, i) => days[i] ?? 0);
        const rules = { ...state.rules };
        if (b.salaryFrom !== undefined) {                      // whose deposits are your salary: closed months follow
          const name = nameLetters(line(b.salaryFrom?.name, 120)), least = b.salaryFrom?.least === undefined ? 0 : amountOf(b.salaryFrom.least);
          if (name) rules.salaryFrom = { name, ...(least > 0 ? { least } : {}) }; else delete rules.salaryFrom;
        }
        await save(from, { state: { ...state, policy, rules } }, b.salaryFrom !== undefined);
        return json({ ok: true, policy: { salary: POLICY.salary, oneOffThreshold: POLICY.oneOffThreshold, ...policy }, salaryFrom: rules.salaryFrom ?? null });
      }

      if (route === 'POST /api/anchor') {
        const a = await body<{ account: string; value: number; at?: string }>(), account = accountById(a.account)?.id ?? no('Choose which account the balance is for.'), value = amountOf(a.value);
        if (isNaN(value)) no('The balance must be a number.');
        const at = toCairo(a.at).slice(0, 16);
        await save(from, { state: { ...state, anchors: [...state.anchors.filter(x => !(x.account === account && x.at === at)), { account, at, value }] } });
        return json({ ok: true });
      }

      if (route === 'GET /api/people') return json(await people(from));

      if (route === 'GET /api/budgets') {
        const [budgets, { stats }, s] = await Promise.all([getKv(env, 'budgets', EMPTY.budgets()), closedMonths(from), getSummary(from)]);
        return json({ ...budgets, usual: stats.categories, usualMonth: stats.typical, spent: Object.fromEntries(s.categories.map(c => [c.name, c.amount])), month: s.month, day: s.day, daysInMonth: s.daysInMonth });
      }

      if (route === 'POST /api/budgets') {
        const b = await body<{ category?: string; amount?: number | null }>(), amount = b.amount == null ? null : amountOf(b.amount);
        if (amount !== null && !(amount >= 1)) no('A limit must be at least 1. To remove it, send no amount.');
        const budgets = await getKv(env, 'budgets', EMPTY.budgets());
        if (b.category === 'total') budgets.total = amount;
        else if (amount === null) delete budgets.categories[String(b.category)];   // also one whose category is gone
        else budgets.categories[known(b.category, ANY_CATEGORY)] = Math.round(amount);
        await save(from, { budgets });
        return json({ ok: true, ...budgets });
      }

      if (route === 'GET /api/weekly') return smsReply(await weekly(from));

      if (route === 'GET /api/coming') return text(await kept(from, 'coming', 'all', () => coming(from)));
      if (route === 'POST /api/coming') {
        const b = await body<Partial<Record<keyof Planned | 'due', unknown>>>();
        if (b.due !== undefined) { const prefs = await getKv(env, 'subscriptions', EMPTY.subscriptions()); await save(from, { subscriptions: { ...prefs, added: withDue(prefs.added, b) } }); return json({ ok: true }); }
        const { id, list } = withPlanned(await getKv(env, 'planned', EMPTY.planned()), b, cairo().slice(0, 10));
        await save(from, { planned: list });
        return json({ ok: true, id });
      }
      if (route === 'DELETE /api/coming') {
        await save(from, { planned: (await getKv(env, 'planned', EMPTY.planned())).filter(p => p.id !== url.searchParams.get('id')) });
        return json({ ok: true });
      }

      if (route === 'GET /api/subscriptions') {
        const { list } = await subscriptions(from), active = list.filter(isActive);
        return json({ subscriptions: list.map(({ charged: _, shared: __, ...x }) => x), monthly: r2(active.reduce((t, x) => t + x.monthlyCost, 0)), fees: r2(active.reduce((t, x) => t + (x.fee && x.monthlyCost * x.fee / (x.amount + x.fee)), 0)) });
      }

      if (route === 'POST /api/subscriptions' || route === 'DELETE /api/subscriptions' || route === 'POST /api/subscriptions/hide') {
        const prefs = await getKv(env, 'subscriptions', EMPTY.subscriptions());
        if (route === 'DELETE /api/subscriptions') prefs.added = prefs.added.filter(a => a.id !== url.searchParams.get('id'));
        else if (route === 'POST /api/subscriptions/hide') {
          const b = await body<{ name: string; hidden: boolean }>();
          if (typeof b.name !== 'string' || !b.name || b.name.length > 200) no('Say which subscription to hide.');
          prefs.hidden = [...prefs.hidden.filter(n => n !== b.name && shownName(n) !== b.name), ...(b.hidden ? [b.name] : [])].slice(-300);
        } else {
          const b = await body<Partial<ManualSub>>();
          const name = line(b.name, 80), amount = amountOf(b.amount), day = Number(b.day), month = Number(b.month), match = line(b.match, 200), within = (n: number, max: number) => Number.isInteger(n) && n >= 1 && n <= max;
          if (!name || !(amount > 0) || (b.cadence !== 'monthly' && b.cadence !== 'yearly') || !within(day, 31) || (b.cadence === 'yearly' && !within(month, 12)))
            return json({ error: 'A subscription needs a name, a price, monthly or yearly, and the day it is charged.' }, 400);
          const old = prefs.added.find(a => a.id === b.id), id = old?.id ?? randomHex(5), today = cairo().slice(0, 10), first = isDay(b.from) ? b.from.slice(0, 10) : old ? old.from : today;
          prefs.added = [...prefs.added.filter(a => a.id !== id), { id, name, amount, cadence: b.cadence, day, ...(b.cadence === 'yearly' ? { month } : {}), fx: !!b.fx, ...(match ? { match } : { ...(first ? { from: first } : {}), ...(!old ? { added: today } : old.added ? { added: old.added } : {}), ...(old?.paid ? { paid: old.paid } : {}), ...(old?.not ? { not: old.not } : {}) }) }];
        }
        await save(from, { subscriptions: prefs });
        return json({ ok: true });
      }

      if (route === 'POST /api/prices/refresh') return json(await refreshPrices(env));
      if (route === 'GET /api/prices') {
        const keys = (url.searchParams.get('keys') ?? '').split(',').filter(isKey).slice(0, 6), h = await getKv(env, 'holdings', EMPTY.holdings());
        const ask = url.searchParams.has('kept') ? keys.filter(k => !h.prices[k]) : keys;   // kept: the same price as in the list, when there is one
        const prices = { ...h.prices, ...(ask.length ? await quote(ask) : {}) };
        return json({ prices: Object.fromEntries(Object.entries(prices).filter(([k]) => keys.includes(k) || k.startsWith('FX:'))), gaps: h.gaps ?? {} });
      }
      if (route === 'GET /api/prices/find') {
        const words = line(url.searchParams.get('q'), 40), mine = config().prices.market;
        if (words.length < 2) return json({ shares: [] });
        const look = async (q: string) => { const rows = await Promise.all(findQuestions(q, mine).map(askSource)); if (rows.every(r => !r)) no(AWAY, 502); return readFound(rows.flatMap(r => r ?? []), words, mine); };
        const found = await look(words), longest = longestWord(words);
        return json({ shares: found.length || !longest ? found : await look(longest) });
      }

      // ---- closing months with bank statements (the heavy part runs in the browser) ----
      if (route === 'GET /api/close/inputs') {
        // messages and statements are sent as the text they're stored in: nothing is parsed here, the browser does that
        const [sms, stmts] = await Promise.all([
          read<{ row: string }>(env, `SELECT '{"id":' || json_quote(id) || ',"receivedAt":' || json_quote(received_at) || ',"parsed":' || parsed || '}' AS row FROM sms ORDER BY received_at, rowid`),
          read<{ key: string; value: string }>(env, "SELECT key, value FROM kv WHERE key >= 'stmt:' AND key < 'stmt;'"),
        ]);
        const { coverage, rules, anchors, policy = null, startedAt } = state;
        return text(`${JSON.stringify({ coverage, rules, anchors, policy, startedAt }).slice(0, -1)},"sms":[${sms.map(r => r.row).join(',')}],"statements":{${stmts.map(r => `${JSON.stringify(r.key)}:${r.value}`).join(',')}}}`);
      }

      if (route === 'GET /api/report') {
        const rows = await read<{ text: string; loose: number | null }>(env, "SELECT text, json_extract(parsed, '$.loose') AS loose FROM sms WHERE json_extract(parsed, '$.kind') = 'unknown' OR json_extract(parsed, '$.loose') ORDER BY received_at DESC LIMIT 300");
        return json({ messages: rows.map(r => ({ text: r.text, ...(r.loose ? { loose: true } : {}) })) });
      }

      if (route === 'POST /api/close/commit') {
        const b = await body<{ frozenChunks: string[]; consumed: string[]; state: LiveState; stats?: Stats; statements: Record<string, string> }>();
        const chunks = Array.isArray(b.frozenChunks) && b.frozenChunks.length && b.frozenChunks.every(c => typeof c === 'string' && c.startsWith('[')) ? joined(b.frozenChunks) : no('frozenChunks, consumed, state and statements are required');
        const statements = Object.entries(b.statements ?? {}).filter(([k, v]) => /^stmt:(debit|credit):\d{4}-\d{2}$/.test(k) && typeof v === 'string');
        if (!isState({ ...b.state, rules: { people: [], overrides: [] }, anchors: [] }) || !Object.keys(b.state.coverage).every(accountById) || !Array.isArray(b.consumed)) no("The closed months didn't arrive as they should, so nothing was changed. Reload Millim and try again.");
        if (Object.entries(state.coverage).some(([a, until]) => (b.state.coverage[a] ?? '').slice(0, 7) < until.slice(0, 7))) no('More months were closed since this page was opened. Reload it, then add the statement again.', 409);
        // your rules and balances may have changed while the browser was working: keep the server's
        const next: LiveState = { ...b.state, rules: state.rules, anchors: state.anchors, ...(state.policy ? { policy: state.policy } : {}), ...(state.startedAt ? { startedAt: state.startedAt } : {}) };
        if (next.lastStatement && state.lastStatement?.settled && state.lastStatement.month === next.lastStatement.month) next.lastStatement.settled = true;
        const ids = new Set(chunks.flatMap(c => c.match(/"id":"f\d+"/g) ?? [])), n = ids.size;   // entries are numbered f0, f1, … (src/close/freeze.ts)
        if (n && !ids.has(`"id":"f${n - 1}"`)) no("The closed months didn't arrive as they should, so nothing was changed. Reload Millim and try again.");
        await whole(save(from, { state: next }, true, [
          ...chunks.map(c => env.DB.prepare(putEntries('value', 'json_each(?)')).bind(c)),
          env.DB.prepare("DELETE FROM frozen_entries WHERE id NOT GLOB 'f[0-9]*' OR CAST(substr(id, 2) AS INTEGER) >= ?").bind(n),
          env.DB.prepare('UPDATE sms SET consumed = 1 - consumed WHERE consumed != (id IN (SELECT value FROM json_each(?)))').bind(JSON.stringify(b.consumed)),
          // a long history has dozens of statements: several go in each write
          ...joined(statements.map(s => JSON.stringify([s]))).map(list => env.DB.prepare(`INSERT INTO kv (key, value) SELECT json_extract(value, '$[0]'), json(json_extract(value, '$[1]')) FROM json_each(?) WHERE true ${UPSERT}`).bind(list)),
        ]), "The closed months didn't arrive as they should, so nothing was changed. Reload Millim and try again.");
        return json({ ok: true, frozen: n, coverage: next.coverage, usualMonth: b.stats?.typical });
      }

      if (route === 'POST /api/holdings') {
        // without a kind it's from a screen made before version 8: a share, by its symbol
        const x = await body<Parameters<typeof saveHolding>[1]>();
        if (x.kind === undefined && x.id === undefined) { const symbol = line(x.symbol, 20).toUpperCase(), old = (await getKv(env, 'holdings', EMPTY.holdings())).holdings.find(y => kindOf(y) === 'share' && y.symbol === symbol); x.kind = 'share'; if (old) x.id = holdingId(old); }
        return json(await saveHolding(from, x));
      }
      if (route === 'GET /api/holdings/payments') return json(await payments(from));
      if (route === 'DELETE /api/holdings') {
        const h = await getKv(env, 'holdings', EMPTY.holdings()), id = url.searchParams.get('id') ?? url.searchParams.get('symbol') ?? '';
        const gone = (x: Holding) => holdingId(x) === id || (url.searchParams.has('symbol') && kindOf(x) === 'share' && x.symbol === id), groups = state.rules.groups ?? [], at = h.holdings.filter(gone).map(x => boughtGroup(holdingId(x)));
        h.holdings = h.holdings.filter(x => !gone(x)); h.prices = usedPrices(h.holdings, h.prices);
        // what bought it still wasn't spent: its payments stay together, as a group like any other
        if (groups.some(g => at.includes(g.id))) await saveRules(from, { groups: groups.map(g => (at.includes(g.id) ? { ...g, id: randomHex(5) } : g)) }, { holdings: h });
        else await save(from, { holdings: h });
        return json({ ok: true, ...h });
      }

      if (route === 'GET /api/places') {
        return text(await kept(from, 'places', 'all', () => places(from)));
      }

      if (route === 'POST /api/places' || route === 'DELETE /api/places') {
        let places = state.rules.places ?? [];
        const prefs = await getKv(env, 'subscriptions', EMPTY.subscriptions());
        const follow = (was: string, to: string) => { // subscriptions tied to the old name follow the place
          if (!was || was === to || !prefs.added.some(a => a.match === was)) return false;
          prefs.added = prefs.added.map(a => (a.match === was ? { ...a, match: to } : a)); return true;
        };
        let moved = false;
        if (route === 'DELETE /api/places') {
          const label = url.searchParams.get('label') ?? '';
          const r = places.find(x => x.label === label);
          if (!r) return json({ error: `no place rule called "${label}"` }, 404);
          places = places.filter(x => x !== r); moved = follow(label, r.match[0]);
        } else {
          // one place, or several at once ({ places: [...] }): naming many in a row saves them together
          const b = await body<PlaceChange | { places: PlaceChange[] }>(), all = 'places' in b ? b.places : [b];
          if (!Array.isArray(all) || all.length > 100) return json({ error: 'places must be a list of up to 100' }, 400);
          for (const x of all) {
            const r = changePlace(places, x);
            places = r.places; moved = follow(r.from, r.to) || moved;
          }
        }
        return json({ ...await saveRules(from, { places }, moved ? { subscriptions: prefs } : {}), places: places.length });
      }

      if (route === 'POST /api/places/ask') {
        const texts = asList((await body<{ texts: string[] }>()).texts).map(t => t.slice(0, 80)).slice(0, AT_ONCE);
        return json(texts.length ? await askAbout(env, texts) : { answers: [] });
      }
      if (route === 'POST /api/places/same') {
        const b = await body<{ places: Joinable[] }>();
        return json(await askSame(env, (Array.isArray(b.places) ? b.places : []).slice(0, COMPARED).map(p => ({ name: line(p?.name, 80), category: line(p?.category, 40), fixed: !!p?.fixed }))));
      }
      if (route === 'POST /api/places/sorted') {
        const b = await body<{ items: Item[] }>(), can = new Set<string>(AI_CATEGORIES);
        if (!Array.isArray(b.items) || b.items.length > 2000) no('Send the places as a list.');
        const items = b.items.map((x): Item => ({ label: line(x?.label, 80), names: asList(x?.names), ...(can.has(x?.category ?? '') ? { category: x.category } : { maybe: asList(x?.maybe).filter(c => can.has(c)).slice(0, 3) }), ...(line(x?.of, 80) ? { of: line(x.of, 80) } : {}), ...(x?.plain ? { plain: true } : {}) })).filter(x => x.label && x.names.length);
        return json(await saveSorted(from, items));
      }

      if (route === 'POST /api/places/apart') {              // "No, they're different places": don't ask again
        const { key } = await body<{ key: string }>();
        if (typeof key !== 'string' || !key || key.length > 200) no('Say which two places are different.');
        await save(from, { state: { ...state, rules: { ...state.rules, apart: [...new Set([...(state.rules.apart ?? []), key])].slice(-300) } } });
        return json({ ok: true });
      }

      if (route === 'POST /api/people') {
        const p = await body<PersonRule & { previousLabel?: string; people?: unknown }>();
        if (p.people) return json(await saveRules(from, severalPeople(state.rules, p as never)));
        const label = line(p.label, 120), match = asList(p.match), tags = asList(p.tags);
        if (!label || !RELATIONS.includes(p.as) || !match.length) no('A person needs a name, who they are to you, and the names the bank writes for them.');
        const replaced = new Set([label, String(p.previousLabel ?? '').trim()].filter(Boolean));
        const list = state.rules.people.filter(x => !replaced.has(x.label));
        list.push({ label, as: p.as, match, ...(p.category ? { category: known(p.category, ANY_CATEGORY) } : {}), ...(tags.length ? { tags } : {}) });
        return json(await saveRules(from, { people: list }));
      }

      if (route === 'POST /api/people/merge') {
        const m = await body<{ into: string; from: string[] }>(), [into] = asList(m.into), others = asList(m.from).filter(x => x !== into);
        if (!into || !others.length) no('Choose at least two names to put together.');
        const byLabel = new Map(state.rules.people.map(p => [p.label, p]));
        const target: PersonRule = byLabel.get(into) ?? { label: line(into, 120), as: 'other', match: [into] };
        const names = new Set(asList(target.match)), tags = new Set(target.tags ?? []);
        for (const f of others) {
          const p = byLabel.get(f);
          if (p) { asList(p.match).forEach(n => names.add(n)); (p.tags ?? []).forEach(t => tags.add(t)); }
          else names.add(f); // a bank name that wasn't a person yet
        }
        const list = state.rules.people.filter(p => p.label !== target.label && !others.includes(p.label));
        list.push({ ...target, match: [...names], ...(tags.size ? { tags: [...tags] } : {}) });
        return json(await saveRules(from, { people: list }));
      }

      if (route === 'DELETE /api/people') {
        const label = url.searchParams.get('label') ?? '';
        if (!state.rules.people.some(x => x.label === label)) return json({ error: `no person called "${label}"` }, 404);
        return json(await saveRules(from, { people: state.rules.people.filter(x => x.label !== label) }));
      }

      return json({ error: 'not found' }, 404);
    } catch (e) { if (e !== OUTDATED || go === 8) return failed(e); }
  },
  // every hour (see wrangler.jsonc triggers): new places are sorted, and once a day, when your market has closed, prices are fetched (Settings → Prices)
  async scheduled(_event: ScheduledController, base: Env, ctx: ExecutionContext) {
    const env = { ...base };
    ctx.waitUntil((async () => {
      startFrom(env, await read(env, START));
      const now = cairo(), p = config().prices, weekday = new Date(`${now.slice(0, 10)}T12:00:00Z`).getUTCDay();
      // what was left behind: pieces of a copy that never finished restoring, old sign-in codes and counts of wrong passwords
      await env.DB.prepare("DELETE FROM kv WHERE (key >= 'restore:' AND key < 'restore;' OR key >= 'pair:' AND key < 'pair;' OR key >= 'try:' AND key < 'try;') AND updated_at < datetime('now', '-1 day')").run();
      if (Number(now.slice(11, 13)) === p.hour) { const r = await refreshPrices(env, !p.days.includes(weekday)); console.log('prices', r.updated.length); }
    })().catch(e => console.error('prices failed', e)).then(() => sortNew(env)).catch(e => console.error('sorting failed', e)));
  },
} satisfies ExportedHandler<Env>;
