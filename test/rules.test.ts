import './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Entry } from '../src/ledger/build.ts';
import { finalize, reapply } from '../src/ledger/finalize.ts';
import { applyGroups, applyOverrides, applyPlaces, personFor, type Override, type PersonRule, type Rules } from '../src/ledger/rules.ts';

let n = 0;
const E = (p: Partial<Entry>): Entry => ({ id: `e${n++}`, date: '2026-10-01', account: 'current', type: 'expense', amount: 0, currency: 'EGP',
  merchant: 'X', category: 'Shopping', source: 'statement', needsReview: false, ...p });
const sent = (date: string, amount: number, name = 'TEST FRIEND', p: Partial<Entry> = {}) => E({ date, amount, category: 'Sent via InstaPay', merchant: name, counterparty: name, direction: 'out', ...p });
const got = (date: string, amount: number, name = 'TEST FRIEND', p: Partial<Entry> = {}) => E({ date, amount, type: 'income', category: 'Received via InstaPay', merchant: name, counterparty: name, direction: 'in', ...p });
const rules = (r: Partial<Rules> = {}): Rules => ({ people: [], overrides: [], ...r });
const copy = <T,>(x: T): T => structuredClone(x);
/** Closing a month: finished with these rules, stored under other ids. */
const close = (entries: Entry[], r: Rules) => { const l = copy(entries); finalize(l, r); return l.map((e, i) => ({ ...e, id: `f${i}` })); };
const row = (e: Entry) => [e.date, e.type, e.amount, e.category, e.merchant, e.group ?? '', e.type === 'expense' && !!e.oneOff].join(' | ');
const rows = (l: Entry[]) => l.map(row).sort();

// ---------- whose name is it ----------

test('people: a name is known by how it starts, by whole words', () => {
  const p = (match: string | string[], label = 'P'): PersonRule => ({ match, as: 'friend', label });
  const who = (name: string, ...people: PersonRule[]) => personFor(rules({ people }), name)?.label;
  assert.equal(who('TEST FRIEND NAME A', p('TEST FRIEND')), 'P');
  assert.equal(who('CHILD TEST FRIEND NAME', p('TEST FRIEND NAME')), undefined);  // a child's name ends with the parent's
  assert.equal(who('TEST FRIENDLY SHOP', p('TEST FRIEND')), undefined);
  assert.equal(who('Test  Friend-Name', p('TEST FRIEND NAME')), 'P');
  // when two people fit, the longer name, whichever was added first
  const a = p('TEST FRIEND', 'Short'), b = p('TEST FRIEND NAME', 'Long');
  assert.equal(who('TEST FRIEND NAME B', a, b), 'Long');
  assert.equal(who('TEST FRIEND NAME B', b, a), 'Long');
  assert.equal(who('TEST FRIEND OTHER', b, a), 'Short');
  // the bank cuts long names, in the middle of a word too
  assert.equal(who('SOMEBODY WITHALONG NAMEHERE', p('SOMEBODY WITHALONG NAM')), 'P');
  // and a statement cuts the name you picked from a message, which had all of it
  assert.equal(who('SOMEBODY WITHALONG NAME', p('SOMEBODY WITHALONG NAMEHERE')), 'P'); assert.equal(who('SOMEBODY WITHALONG', p('SOMEBODY WITHALONG NAMEHERE')), undefined);
  assert.equal(who('SOMEBODY WITHALONG NAME', p('SOMEBODY WITHALONG NAMEHERE', 'One'), p('SOMEBODY WITHALONG NAMETHERE', 'Two')), undefined);   // could be either
  assert.equal(who('SOMEBODY WITHALONG NAME', p('SOMEBODY', 'Short'), p('SOMEBODY WITHALONG NAMEHERE', 'Long')), 'Long');
});

test('people: Arabic spellings of one letter are the same, and what a transfer was for is not part of the name', () => {
  const who = (name: string, match: string) => !!personFor(rules({ people: [{ match, as: 'friend', label: 'P' }] }), name);
  assert.ok(who('أحمد تجربة مثال', 'احمد تجربه مثال'));
  assert.ok(who('هدى تجربة', 'هدي تجربة'));
  assert.ok(!who('احمد مثال', 'امجد مثال'));
  const list = [got('2026-10-02', 300, 'صديق تجربة مثال نفقات المعيشة'), sent('2026-10-05', 500, 'صديق تجربة مثال')];
  finalize(list, rules());
  assert.deepEqual(list.filter(e => e.type !== 'transfer').map(e => [e.type, e.amount, e.merchant]), [['expense', 200, 'صديق تجربة مثال']]);
});

test('people: a wallet that becomes something else is worked out again, also when its top-ups had another category', () => {
  const wallet = (category?: string): Rules => rules({ people: [{ match: 'WALLETN', as: 'wallet', label: 'My wallet', category }] });
  const month = [sent('2026-10-02', 200, 'WALLETN'), got('2026-10-09', 50, 'WALLETN')];
  const closed = close(month, wallet('Transport'));
  assert.deepEqual(rows(closed).map(r => r.split(' | ')[4]), ['My wallet top-up', 'From My wallet']);
  const other = rules({ people: [{ match: 'WALLETN', as: 'other', label: 'Someone' }] });
  assert.deepEqual(rows(reapply(copy(closed), other)), rows(close(month, other)));
  assert.deepEqual(reapply(copy(closed), wallet('Bills & Phone')).map(e => e.category), ['Bills & Phone', 'Transfer']);
});

// ---------- fixes ----------

test('a fix finds its entry by the minute, and never one of another hour', () => {
  const at = (o: Partial<Override>, ...dates: string[]) => { const l = dates.map(date => E({ date, amount: 100 })); applyOverrides(l, rules({ overrides: [{ date: '2026-10-05', amount: 100, category: 'Health', ...o }] })); return l.findIndex(e => e.category === 'Health'); };
  assert.equal(at({ time: '18:30' }, '2026-10-05T09:10', '2026-10-05T18:30'), 1);
  assert.equal(at({ time: '18:30' }, '2026-10-05T18:31'), 0);                      // the time in the message, and when it arrived
  assert.equal(at({ time: '18:30' }, '2026-10-05'), 0);                            // the statement's line has no time
  assert.equal(at({ time: '18:30' }, '2026-10-05T09:10'), -1);                     // a different payment
  assert.equal(at({}, '2026-10-05T09:10'), 0);                                     // made before fixes kept the time
  assert.equal(at({}, '2026-10-05T09:10', '2026-10-05'), 1);
});

test('a fix of a payment never lands on a bank fee of the same amount', () => {
  const list = [E({ date: '2026-10-05T10:00', amount: 5, category: 'Bank Fees', merchant: 'ATM fee' }), E({ date: '2026-10-05T10:00', amount: 5 })];
  applyOverrides(list, rules({ overrides: [{ date: '2026-10-05', time: '10:00', amount: 5, category: 'Food & Drinks' }] }));
  assert.deepEqual(list.map(e => e.category), ['Bank Fees', 'Food & Drinks']);
});

test('changing a fix in a closed month starts from the original, and undoing it brings that back', () => {
  const month = [E({ date: '2026-10-05T10:00', amount: 100, merchant: 'Test Shop', category: 'Shopping' })];
  const fix = (o: Partial<Override>) => rules({ overrides: [{ date: '2026-10-05', time: '10:00', amount: 100, ...o }] });
  const closed = close(month, fix({ category: 'Health', label: 'Doctor', oneOff: true }));
  assert.deepEqual(rows(reapply(copy(closed), fix({ category: 'Gifts' }))), rows(close(month, fix({ category: 'Gifts' }))));   // no longer "Doctor", nor a one-off
  assert.deepEqual(rows(reapply(copy(closed), rules())), rows(close(month, rules())));
});

test('a fix follows the person: only what it changed stays', () => {
  const month = [got('2026-10-05T10:00', 400)], person = (as: PersonRule['as']): PersonRule[] => [{ match: 'TEST FRIEND', as, label: 'A friend' }];
  const overrides = [{ date: '2026-10-05', time: '10:00', amount: 400, label: 'For the trip' }];
  const closed = close(month, rules({ people: person('other'), overrides }));
  assert.deepEqual([closed[0].type, closed[0].amount], ['income', 400]);
  const [e] = reapply(copy(closed), rules({ people: person('friend'), overrides }));
  assert.deepEqual([e.type, e.amount, e.category, e.merchant], ['expense', -400, 'Paid back by friends', 'For the trip']);
});

test('money that a fix calls a transfer or income is never negative, and spending that came in is', () => {
  const fix = (e: Entry, type: Entry['type']) => { applyOverrides([e], rules({ overrides: [{ date: '2026-10-05', amount: 400, type }] })); return e.amount; };
  assert.equal(fix(E({ date: '2026-10-05', amount: -400 }), 'transfer'), 400);
  assert.equal(fix(got('2026-10-05', 400), 'expense'), -400);
});

// ---------- places ----------

test('places: a rule for one price wins over the rule for the place, whichever was made first', () => {
  const price = { match: ['Test Store'], label: 'The one at 250', amount: 250, category: 'Subscriptions' }, place = { match: ['Test Store'], label: 'Corner Store', category: 'Groceries' };
  for (const places of [[price, place], [place, price]]) {
    const list = [E({ amount: 250, merchant: 'Test Store' }), E({ amount: 90, merchant: 'Test Store' })];
    applyPlaces(list, rules({ places }));
    assert.deepEqual(list.map(e => e.merchant), ['The one at 250', 'Corner Store']);
  }
});

test('places: a chain gets its one name in closed months, and your own rule still wins after Millim learns the chain', () => {
  const closed = (p: Partial<Entry> = {}) => E({ date: '2026-10-05', amount: 90, merchant: 'Costa Coffee Test Branch', raw: 'COSTA COFFEE TEST BRANCH CAIRO', category: 'Uncategorized', needsReview: true, ...p });
  const read = (e: Entry, r = rules()) => { reapply([e], r); return [e.merchant, e.category, e.needsReview]; };
  assert.deepEqual(read(closed()), ['Costa', 'Food & Drinks', false]);
  assert.deepEqual(read(closed({ category: 'Food & Drinks' })), ['Costa', 'Food & Drinks', true]);     // only its name changed: still to review
  assert.deepEqual(read(closed({ category: 'Gifts', needsReview: false })), ['Costa Coffee Test Branch', 'Gifts', false]);
  const own = { match: ['Costa Coffee Test Branch'], label: 'My corner', category: 'Gifts' };
  assert.deepEqual(read(closed({ merchant: 'Costa' }), rules({ places: [own] })), ['My corner', 'Gifts', false]);
  assert.deepEqual(read(closed({ merchant: 'Costa' }), rules({ places: [{ match: [], patterns: ['*TEST*BRANCH*'], label: 'My corner', category: 'Gifts' }] })), ['My corner', 'Gifts', false]);
  // a line the bank only describes keeps the plain words Millim gave it
  assert.deepEqual(read(closed({ merchant: 'Something the bank charged', raw: 'MISC DR 0012 REF' })), ['Something the bank charged', 'Uncategorized', true]);
});

test('names keep their accents and apostrophes', () => {
  const list = [got('2026-10-05', 100, "RENÉE O'TEST")]; finalize(list, rules());
  assert.equal(list[0].merchant, "Renée O'Test");
});

// ---------- groups, netting, reading a closed month ----------

test('what you grouped is not netted, and a group keeps what was already a one-off', () => {
  const month = [sent('2026-10-05T10:00', 12000), got('2026-10-09T10:00', 500), sent('2026-10-12T10:00', 700)];
  const g = rules({ groups: [{ id: 'g', name: 'Trip', spending: true, entries: [{ date: '2026-10-05', time: '10:00', amount: 12000 }] }] });
  const closed = close(month, g);
  assert.deepEqual(closed.filter(e => e.type === 'expense').map(e => [e.amount, e.group ?? '']).sort(), [[12000, 'g'], [200, '']]);
  assert.deepEqual(rows(reapply(copy(closed), rules())), rows(close(month, rules())));          // ungrouped: netted with the rest, still a one-off
});

test('a fix can be about the difference with a person', () => {
  const overrides = [{ date: '2026-10-09', time: '10:00', amount: 300, category: 'Charity' }];
  const closed = close([got('2026-10-05T10:00', 200), sent('2026-10-09T10:00', 500)], rules({ overrides }));
  assert.deepEqual(closed.filter(e => e.type === 'expense').map(e => [e.amount, e.category]), [[300, 'Charity']]);
});

test('a closed month, netted: a payment that turns out to be something else no longer counts with the person', () => {
  const month = [sent('2026-10-05T10:00', 500), got('2026-10-09T10:00', 200)], people: PersonRule[] = [{ match: 'TEST FRIEND', as: 'other', label: 'A person' }];
  const closed = close(month, rules({ people }));
  assert.deepEqual(closed.filter(e => e.type === 'expense').map(e => e.amount), [300]);
  for (const r of [rules({ people, overrides: [{ date: '2026-10-05', time: '10:00', amount: 500, category: 'Charity' }] }), rules({ people: [{ ...people[0], as: 'friend' }] }), rules()])
    assert.deepEqual(rows(reapply(copy(closed), r)), rows(close(month, r)));
  // two spellings that are one person now
  const two = [sent('2026-10-05T10:00', 500, 'TEST FRIEND'), got('2026-10-09T10:00', 200, 'صديق تجربة')], both: PersonRule[] = [{ match: ['TEST FRIEND', 'صديق تجربة'], as: 'other', label: 'A person' }];
  assert.deepEqual(reapply(close(two, rules()), rules({ people: both })).filter(e => e.type !== 'transfer').map(e => [e.type, e.amount]), [['expense', 300]]);
});

test('a one-off that is given back does not take its price off the usual month', () => {
  const list = [E({ date: '2026-10-05', amount: 15000, merchant: 'Test Shop' }), E({ date: '2026-10-20', amount: -15000, merchant: 'Test Shop' }), E({ date: '2026-10-21', amount: -80, merchant: 'Test Shop' })];
  finalize(list, rules());
  assert.deepEqual(list.map(e => !!e.oneOff), [true, true, false]);
});

test('a group of the entries of one day: each key takes one entry, and the closed month finds the same ones', () => {
  const month = ['09:00', '09:05', '14:00'].map(t => E({ date: `2026-10-05T${t}`, amount: 1000, merchant: 'ATM withdrawal', category: 'Cash' }));
  const r = rules({ groups: [{ id: 'g', name: 'Kept', spending: false, entries: ['09:00', '14:00'].map(time => ({ date: '2026-10-05', time, amount: 1000 })) }] });
  const closed = close(month, r);
  assert.deepEqual(closed.map(e => e.type), ['transfer', 'expense', 'transfer']);
  assert.deepEqual(rows(reapply(copy(closed), r)), rows(closed));
  applyGroups(closed, rules()); assert.deepEqual(closed.map(e => e.type), ['expense', 'expense', 'expense']);
});

/** Random made-up months: closed with some rules, then read with the same or other ones. */
test('closing, reading and changing the rules always agree', () => {
  let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >>> 8) / 0x7fffff, int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1)), pick = <T,>(l: T[]) => l[int(0, l.length - 1)];
  const names = ['TEST FRIEND', 'TEST FRIEND NAME', 'CHILD TEST FRIEND', 'WALLETN', 'صديق تجربة'], shops = [['Test Shop', 'Shopping'], ['Test Canteen 9', 'Uncategorized'], ['Test Canteen 4', 'Uncategorized'], ['Old Market', 'Clothing']];
  const month = () => Array.from({ length: int(4, 25) }, () => {
    const date = `2026-${pick(['09', '10'])}-${String(int(1, 28)).padStart(2, '0')}${rnd() < 0.8 ? `T${int(10, 22)}:${int(10, 59)}` : ''}`, amount = pick([50, 100, 400, 12000, int(20, 3000)]), k = rnd(), [merchant, category] = pick(shops);
    return k < 0.4 ? E({ date, amount: rnd() < 0.1 ? -amount : amount, merchant, category, raw: merchant.toUpperCase() }) : k < 0.7 ? sent(date, amount, pick(names)) : got(date, amount, pick(names));
  });
  const key = (e: Entry) => ({ date: e.date.slice(0, 10), ...(e.date.length > 10 ? { time: e.date.slice(11, 16) } : {}), amount: Math.abs(e.amount) });
  const some = (list: Entry[]): Rules => {
    const keys = [...new Map(list.map(e => [JSON.stringify(key(e)), key(e)])).values()];
    return { people: [...new Map([1, 2, 3].slice(int(0, 3)).map(() => { const match = pick(names); return [match, { match, as: match === 'WALLETN' ? 'wallet' : pick(['friend', 'family', 'other']), label: `P ${match}` } as PersonRule]; })).values()],
      overrides: keys.filter(() => rnd() < 0.2).map(k => ({ ...k, ...pick<Partial<Override>>([{ category: 'Health' }, { label: 'My own name' }, { oneOff: true }, { category: 'Gifts', label: 'A gift', oneOff: false }]) })),
      places: rnd() < 0.5 ? [{ match: ['Test Canteen 9'], label: 'The canteen', category: 'Food & Drinks' }] : [],
      groups: rnd() < 0.5 ? [{ id: 'g', name: 'G', spending: rnd() < 0.5, entries: keys.filter(() => rnd() < 0.15) }] : [] };
  };
  const spent = (l: Entry[]) => { const m: Record<string, number> = {}; for (const e of l) if (e.type === 'expense') { const k = `${e.date.slice(0, 7)} ${e.group ? 'kept out' : e.category}`; m[k] = Math.round(((m[k] ?? 0) + e.amount) * 100) / 100; } return Object.fromEntries(Object.entries(m).filter(([, v]) => v).sort()); };
  const net = (l: Entry[]) => Math.round(l.reduce((t, e) => t + (e.type === 'expense' ? e.amount : e.type === 'income' ? -e.amount : 0), 0) * 100) / 100;
  for (let i = 0; i < 400; i++) {
    const list = month(), a = some(list), closed = close(list, a), why = () => JSON.stringify({ i, a });
    const again = reapply(copy(closed), copy(a));
    assert.deepEqual(rows(again), rows(closed), `the same rules: nothing moves ${why()}`);
    assert.deepEqual(rows(reapply(copy(again), copy(a))), rows(again), `twice is once ${why()}`);
    assert.deepEqual(spent(close(list, { ...a, people: [...a.people].reverse(), overrides: [...a.overrides].reverse() })), spent(closed), `the order of the rules ${why()}`);
    assert.equal(net(close(list, rules())), net(list), `netting keeps the sum ${why()}`);
    const b = some(list);                                  // other rules: as if the month was closed with them
    assert.deepEqual(spent(reapply(copy(closed), copy(b))), spent(close(list, b)), `${why()} then ${JSON.stringify(b)}`);
  }
});

test('places: a rule made from a card message still finds the place on the statement, which prints more of the name', () => {
  const list = [E({ account: 'credit', merchant: 'Quiet Corner Bookshop And Stationery', raw: 'QUIET CORNER BOOKSHOP AND STATIONERY', category: 'Uncategorized' }), E({ account: 'credit', merchant: 'Quiet Valley Farm', raw: 'QUIET VALLEY FARM', category: 'Uncategorized' })];
  applyPlaces(list, rules({ places: [{ match: ['Quiet Corner Bo'], label: 'The bookshop', category: 'Shopping' }] }));
  assert.deepEqual(list.map(e => [e.merchant, e.category]), [['The bookshop', 'Shopping'], ['Quiet Valley Farm', 'Uncategorized']]);
});
