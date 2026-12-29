// The whole of Millim against made-up customers of a made-up bank (bank.ts): messages through POST /api/sms, statements read, closed and
// saved the way the browser does it. Then everything a person sees is compared with what really happened, to the piastre.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TEST_CONFIG } from './setup.ts';
import { setClock, startServer } from './server.ts';
import { Bank, later, monthEnd, nextMonth, plus, random, workday, type Fact, type Person } from './bank.ts';
import { combineStatements, readStatement } from '../src/statements/read.ts';
import { addStatements, freeze } from '../src/close/freeze.ts';
import { useConfig } from '../src/config.ts';
import type { Entry } from '../src/ledger/build.ts';

const FATHER: Person = { name: 'FATHER TEST OWNER', short: 'Father' }, FRIEND: Person = { name: 'OMAR EXAMPLE PERSON', short: 'Omar' }, OTHER: Person = { name: 'MONA TEST SAMPLE LONGNAME', short: 'Mona' };
const SHOPS = ['TEST CAFE', 'NILE BOOKS', 'CORNER SHOP', 'GREEN BAKERY TWO', 'PAYMOB-Tiny Shop'];
interface Customer { seed: number; card: boolean; household: boolean; salary: number; interest: 'daily' | 'monthly'; pays: 'alone' | 'in the app' }
const FROM = '2026-05-20', END = '2026-09-26T23:59';

/** Four months of a life. */
function live(c: Customer): Bank {
  const r = random(c.seed), b = new Bank({ opening: 45_000_00 }), owed: Fact[] = [], price = (lo: number, hi: number) => (r.next() < 0.6 ? r.int(lo, hi) * 100 : r.int(lo * 100, hi * 100));
  for (let d = 0; d < 130; d++) {
    const day = plus(FROM, d), month = day.slice(0, 7), n = +day.slice(8), have = b.really('current', `${day}T23:59`), at = () => `${day}T19:${r.int(10, 50)}`;
    if (c.interest === 'daily' ? d > 0 : day === monthEnd(month)) b.interest(day, Math.round(have * (c.interest === 'daily' ? 0.0002 : 0.0025)));
    if (c.salary && n === 25) b.salary(day, c.salary);
    if (n === 28 && /-0[69]$/.test(month)) b.fee(day, 120_00, 'Quarterly Administration');
    if (c.card) {
      const last = month >= '2026-07' ? b.bill(nextMonth(month, -1)).due : 0;
      if (n === 1) b.insurance(day);
      if (n === 15 && d > 20) b.announce(month, `${day}T13:20`);
      if (n === 4 && last > 0) b.pay(c.pays === 'alone' ? `${day}T05:00` : at(), last, c.pays === 'alone' ? { notice: true } : { texted: true });
      if (n === 8 && last > 0 && c.pays !== 'alone') b.pay(at(), r.int(2, 9) * 100_00, { texted: true, elsewhere: r.next() < 0.5 });
      if (n === 7) b.charge(at(), 240_00, 'NETFLIX.COM', { foreign: true });
      if (n === 22) b.charge(at(), r.int(4000, 90000), 'OPENAI CHATGPT', { usd: r.int(500, 2000) });
    }
    for (const m of Array.from({ length: r.int(0, 4) }, () => r.int(480, 1430)).sort((x, y) => x - y)) {
      const t = later(`${day}T00:00`, m), posted = workday(plus(day, r.int(0, 5))), rich = b.really('current', `${day}T23:59`) > 3_000_00, k = r.next();
      if (c.card && k < 0.35) {
        if (c.household && r.next() < 0.4) owed.push(b.charge(t, price(50, 1500), 'KAZYON MARKET', { shared: true, posted }));
        else { const f = b.charge(t, price(10, 900), r.pick(SHOPS), { phone: r.next() < 0.5, posted }); if (r.next() < 0.08) b.returned(later(t, 3000), f.cents, f.who!); }
      } else if (!rich || k > 0.95) b.deposit(t, r.int(5, 60) * 100_00);
      else if (k < 0.6) { const x = price(5, 700), s = r.pick(SHOPS); b.buy(t, x, s, { phone: r.next() < 0.5, posted }); if (r.next() < 0.06) b.back(later(t, 2000), x, s); }
      else if (k < 0.72) b.send(t, price(20, 1500), r.pick([OTHER, FRIEND]));
      else if (k < 0.84) b.receive(t, price(20, 1500), r.pick([OTHER, FRIEND]));
      else if (k < 0.9) b.atm(t, r.int(1, 20) * 50_00, r.next() < 0.5);
      else b.hold(t, r.pick([100, 500, 1000]), 'Uber', r.int(2, 60), c.card && r.next() < 0.5 ? 'credit' : 'current');
    }
    if (owed.length && r.next() < 0.12) b.receive(`${day}T23:55`, Math.round(owed.splice(0).reduce((s, f) => s + f.cents, 0) / 500) * 500 || 500, FATHER);
  }
  return b;
}

/** The bank's messages as a phone hands them over: some late, some twice, two in one text, and the phone off for three days. */
function deliver(b: Bank, seed: number): { at: string; text: string }[] {
  const r = random(seed), out: { at: string; text: string }[] = [], own = /\d\d:\d\d[^]*(?:الرصيد|available limit|برقم مرجعي)|برقم مرجعي[^]*\d\d:\d\d/;
  for (const m of b.messages(END)) {
    let at = m.at;
    if (own.test(m.text) && r.next() < 0.08) at = later(at, r.int(2, 1500));
    if (at > '2026-07-08T09:00' && at < '2026-07-11T09:00') at = '2026-07-11T09:00';
    if (at > END) at = END;   // by the end everything has arrived
    out.push({ at, text: m.text }); if (r.next() < 0.08) out.push({ at: own.test(m.text) ? later(at, r.int(0, 2000)) : at, text: m.text });
  }
  out.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0));
  for (let i = out.length - 1; i > 0; i--) if (out[i].at === out[i - 1].at && out[i].text !== out[i - 1].text && r.next() < 0.4) { out[i - 1].text += `\n${out[i].text}`; out.splice(i, 1); }
  return out.filter(m => m.at <= END);
}

type Step = [day: string, account: string[], card: string[]];
const ORDERS: Record<string, Step[]> = {
  'as they come': [['06-17', [], ['06']], ['07-03', ['06'], []], ['07-17', [], ['07']], ['08-03', ['07'], []], ['08-17', [], ['08']], ['09-03', ['08'], []], ['09-17', [], ['09']]],
  'a month forgotten, then added': [['08-03', ['06'], []], ['09-03', ['08'], ['06']], ['09-17', [], ['08', '09']], ['09-20', ['07'], []], ['09-21', [], ['07']]],
  'all at once, then some again': [['09-17', ['06', '07', '08'], ['06', '07', '08', '09']], ['09-18', ['08'], ['09']]],
};

const cents = (n: number) => Math.round(n * 100), clock = (at: string) => setClock(`${at}:00+03:00`);
/** What an entry is, in the bank's words, and what it did to its account. */
function said(e: Entry & { counterparty?: string }): [string, number] {
  if (e.id.startsWith('net-')) return ['people', 0];   // what's left between you and someone after a month: the transfers it's made of are there too
  const p = cents(e.amount), who = !!e.counterparty || ['Settled with people', 'Household payback', 'Sent via InstaPay', 'Paid back by friends', 'Family'].includes(e.category);
  const what = e.needsReview && e.source === 'inferred' ? 'asked' : who ? 'people' : e.type === 'transfer' ? (/deposit/i.test(e.merchant) ? 'deposit' : 'pay')
    : ({ Household: 'shared', Cash: 'atm', 'Bank Fees': 'fee', Salary: 'salary', Interest: 'interest' } as Record<string, string>)[e.category] ?? 'shop';
  if (e.account === 'credit') return [what, e.type === 'transfer' ? -p : p];
  return [what, e.type === 'expense' ? -p : e.type === 'income' || what === 'deposit' || e.direction === 'in' || e.category === 'Household payback' ? p : -p];
}
const WHAT: Record<string, string> = { sent: 'people', got: 'people', hold: 'shop' };

async function run(c: Customer, b: Bank, messages: { at: string; text: string }[], steps: Step[]) {
  const setup = { ...TEST_CONFIG, accounts: TEST_CONFIG.accounts.map(a => (a.kind === 'credit' && !c.card ? { ...a, numbers: [] } : a)), household: { ...TEST_CONFIG.household, enabled: c.household, who: 'the family', categories: ['Groceries'] } };
  clock(`${FROM}T00:01`); const s = await startServer();
  const call = async (method: string, path: string, body?: unknown) => { const r = await s.call(method, path, body); assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.j)}`); return r.j; };
  await call('POST', 'config', setup); await call('POST', 'settings', { salary: c.salary / 100 });
  await call('POST', 'people', { label: 'Father', as: 'family', match: [FATHER.name] }); await call('POST', 'people', { label: 'Omar', as: 'friend', match: [FRIEND.name] });
  const close = async ([, account, card]: Step) => {
    const inputs = await call('GET', 'close/inputs'); useConfig(await call('GET', 'config'));
    const read = [...account.map(m => b.accountStatement(`2026-${m}`)), ...(c.card ? card.map(m => b.cardStatement(`2026-${m}`)) : [])].map((t, i) => readStatement(`${i}`, t, { currency: 'EGP' }));
    for (const r of read) assert.equal(r.problem, undefined);
    if (!read.length) return;
    const store: Record<string, any> = { debit: {}, credit: {} }; for (const [k, v] of Object.entries(inputs.statements)) { const [, kind, m] = k.split(':'); store[kind][m] = v; }
    const add = combineStatements(read, { current: setup.accounts[0].numbers, credit: setup.accounts[1].numbers }, { debit: Object.keys(store.debit), credit: Object.keys(store.credit) });
    const r = freeze({ sms: inputs.sms, statements: addStatements(store as never, { months: add.debit, credit: add.credit }), rules: inputs.rules, anchors: inputs.anchors, policy: inputs.policy });
    await call('POST', 'close/commit', { frozenChunks: [JSON.stringify(r.frozen)], consumed: r.consumed, state: r.state, stats: r.stats,
      statements: Object.fromEntries([...Object.entries(add.debit).map(([m, l]) => [`stmt:debit:${m}`, JSON.stringify(l)]), ...add.credit.map(x => [`stmt:credit:${x.month}`, JSON.stringify(x)])]) });
  };
  const todo = steps.map(x => ({ at: `2026-${x[0]}T12:00`, x }));
  for (const m of messages) { while (todo.length && todo[0].at <= m.at) { clock(todo[0].at); await close(todo.shift()!.x); } clock(m.at); await call('POST', 'sms', { text: m.text }); }
  clock(END);
  const summary = await call('GET', 'summary'), months = (await call('GET', 'history')).months, entries: Entry[] = [];
  for (let m = '2026-05'; m <= '2026-09'; m = nextMonth(m)) {
    const es = (await call('GET', `entries?month=${m}`)).entries as Entry[], spent = es.filter(e => e.type === 'expense' && e.category !== 'Household' && e.currency === 'EGP').reduce((t, e) => t + cents(e.amount), 0);
    assert.equal(cents(months.find((x: { month: string }) => x.month === m).spent), spent, `History and Activity, ${m}`); entries.push(...es);
  }
  assert.equal(cents(summary.spent), cents(months.find((x: { month: string }) => x.month === '2026-09').spent), 'Overview and History');
  return { summary, entries, list: entries.map(e => `${e.date.slice(0, 10)} ${e.account} ${e.type} ${e.category} ${e.merchant} ${e.amount}${e.needsReview ? ' ?' : ''}`).sort() };
}

const CUSTOMERS: Customer[] = [
  { seed: 3, card: false, household: false, salary: 18_000_00, interest: 'daily', pays: 'alone' },
  { seed: 5, card: true, household: true, salary: 26_500_00, interest: 'daily', pays: 'in the app' },
  { seed: 8, card: true, household: false, salary: 0, interest: 'monthly', pays: 'alone' },
];
for (const c of CUSTOMERS) test(`what a customer sees is what happened: ${c.card ? 'a card' : 'no card'}${c.household ? ', shared shopping' : ''}, ${c.salary ? 'a salary' : 'no salary'}, ${c.interest} interest`, async () => {
  try {
    const b = live(c), messages = deliver(b, c.seed); let first: string[] | undefined;
    for (const [name, steps] of Object.entries(ORDERS)) {
      const { summary, entries, list } = await run(c, b, messages, steps);
      assert.deepEqual(list.filter(l => l.endsWith('(no SMS) ?')), [], `${name}: nothing is left to ask about`);
      for (const acc of c.card ? ['current', 'credit'] as const : ['current'] as const) {
        const first = b.facts.find(f => f.acc === acc && f.text && !f.usd)!.at, told = acc === 'current' ? /الرصيد/ : /available limit/, last = b.facts.filter(f => f.acc === acc && f.at <= END && f.text && told.test(f.text(0))).at(-1)!;
        // from the first balance to the last one, and what has been texted since. A card payment is one entry, on the card's side, until its month is closed
        const known = b.facts.filter(f => f.acc === acc && f.at > first && f.at <= END && (f.at <= last.at || f.text || (f.what === 'fee' && f.key > 0 && b.facts[f.key - 1].at > last.at)) && !(acc === 'current' && f.what === 'pay' && f.at > '2026-09'));
        const want: Record<string, number> = {}, got: Record<string, number> = {};
        for (const f of known) want[WHAT[f.what] ?? f.what] = (want[WHAT[f.what] ?? f.what] ?? 0) + f.cents;
        for (const e of entries) if (e.account === acc && (e.date.length > 10 ? e.date : `${e.date}T12:00`) > first) { const [what, v] = said(e); got[what] = (got[what] ?? 0) + v; }
        for (const what of new Set([...Object.keys(want), ...Object.keys(got)])) assert.ok(Math.abs((want[what] ?? 0) - (got[what] ?? 0)) <= 1, `${name}, ${acc}, ${what}: ${(got[what] ?? 0) / 100}, really ${(want[what] ?? 0) / 100}`);
      }
      if (c.household) { const paid = b.facts.findLast(f => f.who === FATHER.name && f.at <= END)!.at, owed = b.facts.filter(f => f.what === 'shared' && f.at > paid && f.at <= END).reduce((t, f) => t + f.cents, 0); assert.equal(cents(summary.household.dueNow), owed, `${name}: what the family owes`); }
      assert.deepEqual(list, first ??= list, `${name}: the same as in any other order`);
    }
  } finally { setClock(); useConfig(TEST_CONFIG); }
});
