// The engine against made-up customers whose true ledger is known (simulator.ts): what it works out from the messages, and
// from closing months in any order, has to be what really happened. Raise WORLDS to look for more (a few in a thousand are
// honest questions: the messages alone can't tell two stories apart).
import { TEST_CONFIG } from './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBook, type Entry, type Sms } from '../src/ledger/build.ts';
import { POLICY } from '../src/ledger/policy.ts';
import { useConfig } from '../src/config.ts';
import { addStatements, freeze, type StatementStore } from '../src/close/freeze.ts';
import { computeLive, windowStart, type LiveState } from '../src/live/compute.ts';
import { random } from './fakeStatements.ts';
import { simulate, debitStatement, creditStatement, minutes, iso, day, type Move, type Options, type World } from './simulator.ts';

const WORLDS = Number(process.env.WORLDS ?? 12), DAY = 1440, ACCOUNTS = ['current', 'credit'] as const, settings = { salary: 20000 };
useConfig({ ...TEST_CONFIG, household: { ...TEST_CONFIG.household, enabled: false } });

const customer = (seed: number, from = '2026-06-03', days = 120): Options => ({ from, days, card: seed % 5 !== 0, salary: seed % 3 ? 'silent' : 'text', pay: seed % 2 ? 'autopay' : 'text', plan: seed % 4 === 0, dollars: seed % 6 === 0 });
const SPENT: Move['what'][] = ['buy', 'refund', 'atm', 'send', 'fee', 'fx', 'atmfee', 'sendfee', 'insurance', 'check', 'recharge'], CAME: Move['what'][] = ['receive', 'salary', 'interest'];
const reports = (s: Sms, acc: string) => (acc === 'current' ? s.parsed.balance : s.parsed.availableLimit) !== undefined;
const sum = <T>(list: T[], f: (x: T) => number) => list.reduce((t, x) => t + f(x), 0);
const when = (e: Entry) => minutes(e.date.length > 10 ? e.date : `${e.date}T12:00`);

/** What's wrong in these entries, between two moments (in piastres; a dollar's rate moves a little until it's posted, hence some slack). */
function wrong(w: World, sms: Sms[], entries: Entry[], balances: Record<string, { value: number }>, span: (acc: 'current' | 'credit') => [number, number] | undefined): string[] {
  const out: string[] = [], texted = new Set(sms.map(s => s.id)), netted = entries.some(e => e.source === 'derived');
  for (const acc of ACCOUNTS) {
    const s = span(acc); if (!s) continue;
    const [from, to] = s, mine = w.moves.filter(m => m.acc === acc), sign = acc === 'current' ? -1 : 1, till = acc === 'credit' ? Math.min(to, minutes(w.to) - 2 * DAY) : to;   // (the last charges' fees may not have been taken yet)
    // the balance: everything until the last one reported, and what was texted after it
    const true_ = w.opening[acc] + sum(mine.filter(m => m.at <= to || texted.has(`m${m.n}`) || (m.what === 'sendfee' && texted.has(`m${m.of}`))), m => m.amount), have = Math.round(balances[acc].value * 100);
    // two that no message of this account shows yet: a fee just taken from the card, a payment the other side already showed
    const reported = Math.max(...sms.filter(s => reports(s, acc)).map(s => minutes(s.receivedAt))), last = minutes(sms.at(-1)!.receivedAt);
    const fee = sum(mine.filter(m => m.what === 'fx' && m.at > reported && m.at <= to), m => m.amount), paid = sum(mine.filter(m => m.what === 'pay' && m.silent && m.at > to && m.at <= last), m => m.amount);
    if (![0, -fee, paid].some(x => Math.abs(true_ + x - have) <= 1)) out.push(`${acc}: ${have / 100}, really ${true_ / 100}`);
    const time = (m: Move) => (m.what === 'fx' ? w.moves.find(x => x.n === m.of)!.at : m.at), during = (kinds: Move['what'][]) => mine.filter(m => kinds.includes(m.what) && time(m) > from && time(m) <= till);   // (a fee counts with its charge)
    const spent = sum(during(SPENT), m => sign * m.amount), came = sum(during(CAME), m => m.amount), slack = w.moves.some(m => m.usd) ? 2000 : 50;
    const got = (type: Entry['type']) => sum(entries.filter(e => e.account === acc && e.type === type && when(e) > from && when(e) <= till), e => Math.round(e.amount * 100));
    const pairs = netted ? [['spent, less what came,', got('expense') - got('income'), spent - came] as const] : [['spent', got('expense'), spent] as const, ['got', got('income'), came] as const];   // (transfers with one person are netted when a month is closed)
    for (const [word, is, should] of pairs) if (Math.abs(is - should) > slack) out.push(`${acc} ${word} ${is / 100}, really ${should / 100}`);
  }
  const times = new Map<string, number>();
  for (const e of entries) if (e.smsId && (e.source === 'sms' || e.source === 'statement')) times.set(e.smsId, (times.get(e.smsId) ?? 0) + 1);
  for (const [id, n] of times) if (n > 1) out.push(`${id} is there ${n} times`);
  for (const e of entries) if (e.source === 'inferred' && e.needsReview) out.push(`asks about ${e.merchant} ${e.amount} on ${e.date}`);
  return out;
}

const later = (s: Sms, by: number, second: number): Sms => ({ ...s, receivedAt: `${iso(minutes(s.receivedAt) + by)}:${String(second).padStart(2, '0')}` });
/** Ways the messages go wrong between the bank and Millim, none of which lose anything. */
const PHONES: Record<string, (r: ReturnType<typeof random>, w: World) => Sms[]> = {
  'everything arrives': (_, w) => w.sms,
  'some come hours late': (r, w) => w.sms.map(s => (r.next() < 0.03 ? later(s, r.int(3, 600), r.int(0, 59)) : s)),
  'some come days late': (r, w) => w.sms.map(s => (r.next() < 0.01 ? later(s, r.int(600, 4000), r.int(0, 59)) : s)),
  'the phone is off for days, then they come at once': (r, w) => { const from = minutes(w.from) + r.int(20, 90) * DAY, to = from + r.int(600, 5000); let k = 0;
    return w.sms.map(s => { const m = minutes(s.receivedAt); return m < from || m >= to ? s : { ...s, receivedAt: `${iso(to + Math.floor(k / 60))}:${String(k++ % 60).padStart(2, '0')}` }; }); },
  'some come twice': (r, w) => w.sms.flatMap(s => (r.next() < 0.03 && s.parsed.occurredAt && (s.parsed.balance ?? s.parsed.availableLimit ?? s.parsed.reference) !== undefined ? [s, { ...later(s, r.int(1, 30), 7), id: `${s.id}x` }] : [s])),
  'a card payment is held twice for a while': (r, w) => { const p = w.moves.filter(m => m.acc === 'current' && m.what === 'pay'); if (!p.length) return w.sms;
    const x = r.pick(p), until = x.at + r.int(60, 2000); return w.sms.map(s => { const m = minutes(s.receivedAt); return m > x.at && m < until && s.parsed.balance !== undefined ? { ...s, parsed: { ...s.parsed, balance: Math.round(s.parsed.balance * 100 + x.amount) / 100 } } : s; }); },
};

for (const [name, phone] of Object.entries(PHONES)) test(`the truth is found when ${name}`, () => {
  for (let seed = 1; seed <= WORLDS; seed++) {
    const w = simulate(seed, customer(seed)), sms = phone(random(seed * 7 + 1), w).sort((a, b) => (a.receivedAt < b.receivedAt ? -1 : 1));
    const b = buildBook(sms, [], { ...POLICY, ...settings });
    const at = (acc: string) => sms.filter(s => reports(s, acc)).map(s => minutes(s.parsed.occurredAt ?? s.receivedAt));
    assert.deepEqual(wrong(w, sms, b.entries, b.balances, acc => { const t = at(acc); return t.length > 1 ? [Math.min(...t), Math.max(...t)] : undefined; }), [], `customer ${seed}`);
  }
});

test('a lost message is asked about or explained, and the balances are right after it', () => {
  for (let seed = 1; seed <= WORLDS; seed++) {
    const r = random(seed), w = simulate(seed, customer(seed)), sms = w.sms.filter(s => s.parsed.effect === 'info' || r.next() > 0.03);
    const b = buildBook(sms, [], { ...POLICY, ...settings });
    for (const acc of ACCOUNTS) { const last = sms.findLast(s => reports(s, acc)); if (last) assert.ok(Math.abs(w.opening[acc] + sum(w.moves.filter(m => m.acc === acc && (m.at <= minutes(last.receivedAt) || (sms.some(s => s.id === `m${m.n}` || s.id === `m${m.of}`) && m.what !== 'fx'))), m => m.amount) - b.balances[acc].value * 100) <= 1, `customer ${seed}, ${acc}`); }
    // nothing big gets a name it doesn't deserve
    for (const e of b.entries) if (e.source === 'inferred' && !e.needsReview && e.amount > 300) assert.ok(w.moves.some(m => m.acc === e.account && Math.abs(Math.abs(m.amount) - e.amount * 100) < 2 && Math.abs(m.at - when(e)) < 10 * DAY), `customer ${seed}: ${e.merchant} ${e.amount} on ${e.date}`);
  }
});

// ---------- closing months, over the end of a year ----------
interface Step { at: string; debit?: string[]; credit?: string[] }
const ORDERS: Record<string, Step[]> = {
  'the account first, the card in January': [{ at: '2026-11-04T12:00:00', debit: ['2026-10'] }, { at: '2026-12-04T12:00:00', debit: ['2026-11'] }, { at: '2026-12-31T23:30:00' }, { at: '2027-01-01T00:30:00' }, { at: '2027-01-04T12:00:00', debit: ['2026-12'] }, { at: '2027-01-16T12:00:00', credit: ['2026-10', '2026-11', '2026-12', '2027-01'] }],
  'the card first, the account in January': [{ at: '2026-11-15T12:00:00', credit: ['2026-10', '2026-11'] }, { at: '2026-12-15T12:00:00', credit: ['2026-12'] }, { at: '2027-01-15T12:00:00', credit: ['2027-01'] }, { at: '2027-01-16T12:00:00', debit: ['2026-10', '2026-11', '2026-12'] }],
  'everything at once': [{ at: '2027-01-16T12:00:00', debit: ['2026-10', '2026-11', '2026-12'], credit: ['2026-10', '2026-11', '2026-12', '2027-01'] }],
};
function close(w: World, o: Options, steps: Step[]) {
  let store: StatementStore = { debit: {}, credit: {} }, frozen: Entry[] = [], consumed = new Set<string>(), live!: ReturnType<typeof computeLive>;
  let state: LiveState = { coverage: {}, anchors: [], rules: { people: [], overrides: [] }, carry: { open: [], plans: [] }, creditPlans: [], policy: settings };
  const bad: string[] = [];
  for (const step of steps) {
    const got = w.sms.filter(s => s.receivedAt <= step.at);
    if (step.debit || step.credit) {
      store = addStatements(store, { months: Object.fromEntries((step.debit ?? []).map(m => [m, debitStatement(w, m)])), credit: (step.credit ?? []).map(m => creditStatement(w, m, o)) });
      const r = freeze({ sms: got, statements: store, rules: state.rules, anchors: [], policy: settings }); state = JSON.parse(JSON.stringify(r.state)); frozen = r.frozen; consumed = new Set(r.consumed);
    }
    live = computeLive(got.filter(s => s.receivedAt >= windowStart(state.coverage)).map(s => ({ ...s, consumed: consumed.has(s.id) })), state, step.at);
    // from the first closed month to the last balance reported: what's closed and what's live together
    bad.push(...wrong(w, got, [...frozen, ...live.entries], live.balances, acc => { const c = state.coverage[acc], last = got.findLast(s => reports(s, acc)); return c && last ? [minutes(acc === 'current' ? '2026-10-01' : o.from) - 1, Math.max(minutes(`${c}T23:59`), minutes(last.receivedAt))] : undefined; }).map(x => `${step.at}: ${x}`));
  }
  return { bad, frozen, live };
}
test('closing months in any order gives the truth at every step, and the same months in the end', () => {
  for (let seed = 1; seed <= WORLDS / 2; seed++) {
    const o: Options = { ...customer(seed, '2026-09-25', 114), card: true, dollars: false }, w = simulate(seed, o);
    const ends = Object.entries(ORDERS).map(([name, steps]) => { const r = close(w, o, steps); assert.deepEqual(r.bad, [], `customer ${seed}, ${name}`);
      return { frozen: r.frozen.map(e => [e.date.slice(0, 10), e.type, e.amount, e.merchant, e.smsId]), owed: r.live.credit, balances: r.live.balances }; });
    for (const e of ends.slice(0, 2)) assert.deepEqual(e, ends[2], `customer ${seed}`);
  }
});
