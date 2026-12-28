import './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Entry } from '../src/ledger/build.ts';
import { settleHousehold } from '../src/ledger/household.ts';
import { netPeople } from '../src/ledger/netting.ts';
import { applyGroups, applyOverrides, applyPeople, applyPlaces, undoFixes, undoGroups } from '../src/ledger/rules.ts';
import { trackCharges } from '../src/ledger/subscriptions.ts';
import { finalize } from '../src/ledger/finalize.ts';
import { valuePositions } from '../src/assets/holdings.ts';
import { applyCashDeposits } from '../src/ledger/household.ts';
import { useConfig, owedBy } from '../src/config.ts';
import { TEST_CONFIG } from './setup.ts';

let n = 0;
const E = (p: Partial<Entry>): Entry => ({ id: `e${n++}`, date: '2026-10-01', account: 'current', type: 'expense', amount: 0, currency: 'EGP',
  merchant: 'X', category: 'Groceries', source: 'statement', needsReview: false, ...p });
const grocery = (date: string, amount: number, applePay = false) => E({ date, amount, account: 'credit', merchant: 'Corner Market', applePay });
const fromFamily = (date: string, amount: number, who = 'Father') => E({ date, amount, type: 'income', category: 'Family', merchant: who });

test('household: card groceries (not Apple Pay) are paid back by family; rounding tolerated; rest stays income', () => {
  const list = [grocery('2026-10-02', 2410.2), grocery('2026-10-16', 1320.45), grocery('2026-10-20', 300, true),
    fromFamily('2026-10-04', 2410.2), fromFamily('2026-10-17', 1320, 'Mother'), fromFamily('2026-10-28', 2700)];
  const r = settleHousehold(list);
  assert.deepEqual([r.bought, r.outstanding], [3730.65, 0]);
  assert.equal(list[2].category, 'Groceries');                // Apple Pay = you, not your mother
  assert.equal(list[3].type, 'transfer');                      // exact payback
  assert.equal(list[4].category, 'Household payback');          // 1,320 for 1,320.45 → settled
  assert.equal(list[5].type, 'income');                         // nothing left to pay back → family income
  assert.equal(list[5].amount, 2700);
});

test('household: what is not paid back yet is owed to you', () => {
  const r = settleHousehold([grocery('2026-11-05', 410), grocery('2026-11-14', 640.4), fromFamily('2026-11-07', 410, 'Mother')]);
  assert.equal(r.outstanding, 640.4);
});

test('netting: back and forth with one person in a month → only the difference', () => {
  const list = [
    E({ date: '2026-10-03', amount: 400, category: 'Sent via InstaPay', merchant: 'Test Friend' }),
    E({ date: '2026-10-20', amount: 300, type: 'income', category: 'Received via InstaPay', merchant: 'Test Friend' }),
    E({ date: '2026-11-01', amount: 50, category: 'Sent via InstaPay', merchant: 'Test Friend' }), // other month: untouched
  ];
  assert.equal(netPeople(list), 1);
  const net = list.find(e => e.source === 'derived')!;
  assert.deepEqual([net.type, net.amount, net.category], ['expense', 100, 'Sent via InstaPay']);
  assert.equal(list[0].type, 'transfer');
  assert.equal(list[2].type, 'expense');
});

test('people and overrides', () => {
  const rules = {
    people: [{ match: 'TEST PARENT NAME', as: 'family' as const, label: 'Mother' }, { match: 'TeldaN', as: 'wallet' as const, label: 'Telda', category: 'Bills & Phone' }],
    overrides: [{ date: '2026-08-20', amount: 4000, label: 'Telda → shares', category: 'Investing', type: 'transfer' as const }],
  };
  const list = [E({ date: '2026-10-30', amount: 1875.25, type: 'income', category: 'Received via InstaPay', merchant: 'TEST PARENT NAME', counterparty: 'TEST PARENT NAME' }),
    E({ date: '2026-08-20', amount: 4000, category: 'Bills & Phone', merchant: 'Telda top-up', counterparty: 'TeldaN' })];
  applyPeople(list, rules);
  applyOverrides(list, rules);
  assert.deepEqual([list[0].category, list[0].merchant], ['Family', 'Mother']);
  assert.deepEqual([list[1].type, list[1].category], ['transfer', 'Investing']);
});

test('finalize marks big single expenses as one-offs', () => {
  const list = [E({ amount: 13000, category: 'Government & Fees' }), E({ amount: 500 })];
  assert.equal(finalize(list, { people: [], overrides: [] }).oneOffs, 1);
  assert.equal(list.find(e => e.amount === 13000)!.oneOff, true);
});

test('holdings: cost, value, profit/loss', () => {
  const v = valuePositions([{ symbol: 'TEST', market: 'EGX', shares: 10, avgCost: 100 }], { TEST: { price: 90, at: '2026-11-27' } });
  assert.deepEqual([v.cost, v.value, v.pl, v.positions[0].plPct], [1000, 900, -100, -10]);
});

test('household installments: each installment is owed once billed, the rest is scheduled', () => {
  const phone = E({ date: '2026-09-16', amount: 12000, account: 'credit', category: 'Household', merchant: 'Phone for family' });
  const list = [phone, fromFamily('2026-10-28', 2700)];
  const r = settleHousehold(list, { plans: [{ total: 12000, monthly: 1000, months: 12, billedOn: ['2026-10-18', '2026-11-17'] }] });
  assert.equal(r.scheduled, 10000);                          // 10 installments not billed yet
  assert.equal(r.outstanding, 1000);                          // installment 2: billed, not paid back
  assert.deepEqual(list.filter(e => e.category === 'Household payback').map(e => e.amount), [1000]);
  assert.equal(list.find(e => e.source === 'derived')!.amount, 1700); // rest of the 2,700 = family income
});

test('household carry: open dues and running installment plans continue into the live window', () => {
  const carry = { open: [{ date: '2026-10-30', merchant: 'Corner Market', left: 1875.25 }], plans: [{ merchant: 'Phone for family', monthly: 1000, months: 12, billed: 1, remaining: 11000 }] };
  const list = [fromFamily('2026-10-30T11:20', 1875.25, 'Mother'), fromFamily('2026-11-20', 1003)];
  const r = settleHousehold(list, { carry, billings: ['2026-11-17'] });
  assert.equal(r.outstanding, 0);                          // Gomla paid by Mother, installment 2 by Father (1,003 ≈ 1,000)
  assert.equal(r.scheduled, 10000);                        // 10 installments still to be billed
  assert.deepEqual(r.carry.plans, [{ merchant: 'Phone for family', monthly: 1000, months: 12, billed: 2, remaining: 10000 }]);
});


test('trusted friends: their transfers are paybacks; others stay income; removing a friend re-classifies', async () => {
  const { classifyPerson, applyPeople } = await import('../src/ledger/rules.ts');
  const rules = { overrides: [], people: [{ match: ['TEST FRIEND', 'صديق تجربة'], as: 'friend' as const, label: 'Friend' }] };
  const fromFriend = E({ amount: 180, type: 'income', category: 'Received via InstaPay', merchant: 'TEST FRIEND NAME A', counterparty: 'TEST FRIEND NAME A' });
  const arabic = E({ amount: 450, type: 'income', category: 'Received via InstaPay', merchant: 'x', counterparty: 'صديق تجربة مثال على الن' });
  const other = E({ amount: 600, type: 'income', category: 'Received via InstaPay', merchant: 'OTHER PERSON', counterparty: 'OTHER PERSON' });
  const toFriend = E({ amount: 70, category: 'Sent via InstaPay', merchant: 'x', counterparty: 'TEST FRIEND NAME A', needsReview: true });
  const list = [fromFriend, arabic, other, toFriend];
  applyPeople(list, rules);
  assert.deepEqual([fromFriend.type, fromFriend.amount, fromFriend.category, fromFriend.merchant], ['expense', -180, 'Paid back by friends', 'Friend']);
  assert.equal(arabic.category, 'Paid back by friends');
  assert.deepEqual([other.type, other.category], ['income', 'Received via InstaPay']);
  assert.deepEqual([toFriend.category, toFriend.merchant, toFriend.needsReview], ['Sent via InstaPay', 'Friend', false]);
  classifyPerson(fromFriend, { overrides: [], people: [] }); // friend removed later
  assert.deepEqual([fromFriend.type, fromFriend.amount, fromFriend.category], ['income', 180, 'Received via InstaPay']);
});

test('overrides: a time picks the right one of two same-day, same-amount entries; one entry per override', () => {
  const payback = E({ date: '2026-11-10T15:43', amount: -170, category: 'Paid back by friends', merchant: 'Friend', source: 'sms' });
  const sent = E({ date: '2026-11-10T15:44', amount: 170, category: 'Sent via InstaPay', merchant: 'InstaPay transfer', source: 'sms', needsReview: true });
  applyOverrides([payback, sent], { people: [], overrides: [{ date: '2026-11-10', time: '15:44', amount: 170, label: 'Friend', category: 'Sent via InstaPay' }] });
  assert.equal(payback.category, 'Paid back by friends');
  assert.equal(sent.merchant, 'Friend');
  assert.equal(sent.needsReview, false);

  const a = E({ date: '2026-11-11T09:00', amount: 50, needsReview: true }), b = E({ date: '2026-11-11T10:00', amount: 50, needsReview: true });
  applyOverrides([a, b], { people: [], overrides: [{ date: '2026-11-11', amount: 50, label: 'One' }, { date: '2026-11-11', time: '10:00', amount: 50, label: 'Two' }] });
  assert.deepEqual([a.merchant, b.merchant], ['One', 'Two']);
});

test('places: your name and category for a place apply everywhere, merge names, and undo cleanly', () => {
  const rules = { people: [], overrides: [], places: [{ label: 'The Cafe', match: ['Test Cafe (campus)', 'The Cafe Bar'] }, { label: 'Test Diner', match: ['Test Diner Zamalek'], category: 'Food Delivery' }] };
  const a = E({ merchant: 'Test Cafe (campus)', category: 'Food & Drinks' }), b = E({ merchant: 'THE CAFE BAR 2', category: 'Food & Drinks' });
  const z = E({ merchant: 'Test Diner Zamalek', category: 'Uncategorized', needsReview: true }), hh = E({ merchant: 'Test Diner Zamalek', category: 'Household' });
  const person = E({ merchant: 'Test Diner Zamalek', category: 'Sent via InstaPay', counterparty: 'TEST DINER' });
  applyPlaces([a, b, z, hh, person], rules);
  assert.deepEqual([a.merchant, b.merchant, z.merchant, z.category, z.needsReview], ['The Cafe', 'The Cafe', 'Test Diner', 'Food Delivery', false]);
  assert.equal(hh.category, 'Household');                 // set by the household step: kept
  assert.equal(person.merchant, 'Test Diner Zamalek');         // people are handled by people rules
  // stored renamed (a closed month), then read with the rule gone: back to the built-in name and category
  applyPlaces([a, z], { people: [], overrides: [] });
  assert.deepEqual([a.merchant, z.merchant, z.category], ['Test Cafe (campus)', 'Test Diner Zamalek', 'Uncategorized']);
});

test('places: a rule also covers a name you gave a single entry', () => {
  const t = E({ date: '2026-11-19T10:00', amount: 640, merchant: 'InstaPay transfer', category: 'Sent via InstaPay', source: 'sms' });
  applyOverrides([t], { people: [], overrides: [{ date: '2026-11-19', amount: 640, label: 'Test Feteer', category: 'Food & Drinks' }], places: [{ label: 'Test Feteer Bakery', match: ['Test Feteer'] }] });
  assert.deepEqual([t.merchant, t.category, t.baseName], ['Test Feteer Bakery', 'Food & Drinks', 'Test Feteer']);
});

test('subscriptions tied to a transaction: same place, about the same price, next charge a month after the last', () => {
  const list = [
    E({ date: '2026-09-07T10:00', amount: 400, merchant: 'Gold Gym' }), E({ date: '2026-10-07T10:00', amount: 400, merchant: 'Gold Gym' }),
    E({ date: '2026-11-08T10:00', amount: 450, merchant: 'Gym', baseName: 'Gold Gym' }),   // renamed since, price went up
    E({ date: '2026-11-09T10:00', amount: 60, merchant: 'Gold Gym' }),                     // a drink there: not the subscription
  ];
  const t = trackCharges(list, 'Gold Gym', 400, 'monthly', '2026-11-27')!;
  assert.deepEqual([t.charges, t.amount, t.last, t.next, t.status], [3, 450, '2026-11-08', '2026-12-08', 'active']);
  assert.equal(trackCharges(list, 'Gold Gym', 400, 'monthly', '2027-01-20')!.status, 'stopped');
});

test('groups: grouped withdrawals become one-offs (spending) or transfers (not spending), and undo cleanly', () => {
  const atm = (time: string) => E({ date: `2026-12-04T${time}`, amount: 10000, merchant: 'ATM withdrawal', category: 'Cash', source: 'sms' });
  const [a, b, c] = [atm('17:40'), atm('17:42'), atm('17:44')];
  const other = E({ date: '2026-12-04T09:00', amount: 10000, merchant: 'Test Shop', category: 'Clothing', source: 'sms' });
  const kept = { people: [], overrides: [], groups: [{ id: 'g1', name: 'Kept as cash', spending: false, entries: [
    { date: '2026-12-04', time: '17:40', amount: 10000 }, { date: '2026-12-04', time: '17:42', amount: 10000 }, { date: '2026-12-04', time: '17:44', amount: 10000 }] }] };
  applyGroups([other, a, b, c], kept);
  assert.deepEqual([a.type, b.type, c.type, a.groupName, a.oneOff], ['transfer', 'transfer', 'transfer', 'Kept as cash', true]);
  assert.equal(other.type, 'expense');                        // same day and amount, another minute: not in the group
  // the same group as spending, with a category; then gone: everything back as it was
  applyGroups([other, a, b, c], { ...kept, groups: [{ ...kept.groups[0], spending: true, category: 'Shopping' }] });
  assert.deepEqual([a.type, a.category, a.oneOff], ['expense', 'Shopping', true]);
  applyGroups([other, a, b, c], { people: [], overrides: [] });
  assert.deepEqual([a.type, a.category, a.oneOff, a.group], ['expense', 'Cash', undefined, undefined]);
});

test('household: cash you mark as paid back settles what is owed, oldest first; extra cash is not income', () => {
  const list = [grocery('2026-11-20', 900), grocery('2026-12-01', 610.30)];
  const r = settleHousehold(list, { carry: { open: [{ date: '2026-11-10', merchant: 'Phone · installment 2/12', left: 1000 }], plans: [] },
    cash: [{ id: 'c1', date: '2026-12-06T12:00', amount: 2000, note: 'cash' }] });
  assert.equal(r.outstanding, 510.3);                         // 1,000 + 900 + 610.30 − 2,000
  assert.deepEqual(r.open.map(o => o.merchant), ['Corner Market']); // the oldest were paid first
  const paid = list.find(e => e.id === 'cash-c1')!;
  assert.deepEqual([paid.type, paid.category, paid.amount], ['transfer', 'Household payback', 2000]);
  const over = [grocery('2026-12-01', 100)];
  const r2 = settleHousehold(over, { cash: [{ id: 'c2', date: '2026-12-06', amount: 500 }] });
  assert.equal(r2.outstanding, 0);
  assert.equal(over.find(e => e.id === 'cash-c2')!.amount, 100);  // only what was owed; the rest isn't income
  assert.ok(!over.some(e => e.type === 'income'));
});

test('household: cash for marked items pays only those; a deposited payback splits its deposit', () => {
  const list = [grocery('2026-11-14', 640.4), grocery('2026-11-17', 720.05), grocery('2026-11-20', 300)];
  const r = settleHousehold(list, { cash: [{ id: 'c3', date: '2026-12-06T12:00', amount: 1020.05, items: [{ date: '2026-11-17', merchant: 'Corner Market' }],
    deposit: { date: '2026-11-30', amount: 5000 } }] });
  assert.equal(r.outstanding, 940.4);                         // only the marked Nov 17 item is paid: the extra 300 doesn't spill onto the others
  assert.ok(!list.some(e => e.id === 'cash-c3'));              // deposited: no separate made-up entry
  const deposit = E({ id: 'd1', date: '2026-11-30T10:15', type: 'transfer', amount: 5000, merchant: 'Cash deposit', category: 'Transfer' });
  const entries = [deposit];
  applyCashDeposits(entries, [{ id: 'c3', date: '2026-12-06', amount: 1360.45, deposit: { date: '2026-11-30', amount: 5000 } }]);
  assert.equal(deposit.amount, 3639.55);
  const pb = entries.find(e => e.category === 'Household payback')!;
  assert.deepEqual([pb.amount, pb.type, pb.merchant], [1360.45, 'transfer', 'Paid back by test family (deposited)']);
});

test('places: patterns catch spellings the bank varies, and an amount narrows a rule to one price', () => {
  const rules = { people: [], overrides: [], places: [
    { label: 'The canteen', match: ['The canteen'], patterns: ['*TEST*CANTEEN*'], category: 'Food & Drinks' },
    { label: 'Music app', match: [], patterns: ['APPLEAPPSTORE'], amount: 49.99, category: 'Subscriptions' },
  ] };
  const a = E({ merchant: 'Test Canteen 12', category: 'Uncategorized', needsReview: true, source: 'sms' });
  const b = E({ merchant: 'Any Test - Canteen 3', category: 'Uncategorized', needsReview: true, source: 'sms' });
  const old = E({ merchant: 'The canteen', category: 'Food & Drinks' });           // a closed month, stored with the old name
  const music = E({ merchant: 'Apple (App Store)', amount: 49.99, category: 'Subscriptions' });
  const other = E({ merchant: 'Apple (App Store)', amount: 9.99, category: 'Subscriptions' });
  applyPlaces([a, b, old, music, other], rules);
  assert.deepEqual([a.merchant, a.category, a.needsReview, b.merchant, old.merchant], ['The canteen', 'Food & Drinks', false, 'The canteen', 'The canteen']);
  assert.deepEqual([music.merchant, other.merchant], ['Music app', 'Apple (App Store)']);
});

test('household setup: off means card groceries are your own spending; a label you choose still counts', () => {
  useConfig({ ...TEST_CONFIG, household: { ...TEST_CONFIG.household, enabled: false } });
  try {
    const list = [grocery('2026-12-01', 500), E({ date: '2026-12-02', amount: 900, account: 'credit', category: 'Household', merchant: 'Phone for someone' })];
    const r = settleHousehold(list);
    assert.equal(list[0].category, 'Groceries');
    assert.equal(r.outstanding, 900);
    useConfig({ ...TEST_CONFIG, household: { ...TEST_CONFIG.household, who: 'Mum', categories: ['Groceries', 'Health'] } });
    assert.equal(owedBy(), 'owed by Mum');
    const more = [grocery('2026-12-01', 200), E({ date: '2026-12-03', amount: 300, account: 'credit', category: 'Health', merchant: 'Pharmacy' })];
    assert.equal(settleHousehold(more).outstanding, 500);
  } finally { useConfig(TEST_CONFIG); }
});

test('fee profile and guessing rules come from the setup', async () => {
  const { FEES, fxNote, fxNoteName, fxOf } = await import('../src/ledger/fees.ts');
  assert.equal(FEES.instapay(200), 0.5);                       // CIB default: 0.1%, at least 0.50
  assert.equal(FEES.instapay(50000), 20);                      // …at most 20
  assert.equal(FEES.atm('CIB BRANCH 1'), 0);                   // your bank's own ATM is free
  assert.equal(FEES.atm('BANQUE MISR 12'), 5);
  assert.equal(fxOf(999.99), 29.99);
  assert.equal(fxNoteName(fxNote('Netflix')), 'Netflix');
  useConfig({ ...TEST_CONFIG, bank: 'Test Bank', fees: { ...TEST_CONFIG.fees, instapay: { percent: 0.5, min: 1, max: 50 }, otherBankAtm: 10, foreignPercent: 2.5 } });
  try {
    assert.equal(FEES.instapay(1000), 5);
    assert.equal(FEES.atm('TEST BANK MAIN'), 0);
    assert.equal(FEES.atm('CIB BRANCH 1'), 10);
    assert.equal(fxNoteName('3% on Netflix'), 'Netflix');      // notes written with an older percentage still read
    assert.equal(fxOf(100), 2.5);
  } finally { useConfig(TEST_CONFIG); }
});

test('household: cash never pays for something bought after it; transfers and cash count in time order', () => {
  const list = [grocery('2026-12-01T10:00', 400), fromFamily('2026-12-10T10:00', 300), grocery('2026-12-08T10:00', 300)];
  const r = settleHousehold(list, { cash: [{ id: 'k', date: '2026-12-05T12:00', amount: 1000 }] });
  assert.equal(r.outstanding, 0);                              // cash pays the 400 (not the later 300); the transfer pays the 300
  assert.equal(list.find(e => e.id === 'cash-k')!.amount, 400);
});

test('household: a payback used while closing is not used twice, and is owed again when undone', () => {
  const cash = [{ id: 'k', date: '2026-11-20T12:00', amount: 500, items: [{ date: '2026-11-10', merchant: 'Corner Market' }] }];
  const closing = settleHousehold([grocery('2026-11-10T10:00', 500)], { cash, later: { ids: new Set(), billings: [] } });
  assert.equal(closing.outstanding, 0);
  const live: Entry[] = [];
  assert.equal(settleHousehold(live, { carry: closing.carry, cash }).outstanding, 0);
  assert.equal(live.find(e => e.id === 'cash-k')!.amount, 500); // still listed in Activity
  assert.equal(settleHousehold([], { carry: closing.carry, cash: [] }).outstanding, 500);
});

test('household: the account closed further than the card: a transfer in the closed month pays a later card purchase once', () => {
  const later = grocery('2026-11-14T10:00', 640.4), transfer = fromFamily('2026-11-14T19:00', 645);
  const plans = { open: [], plans: [{ merchant: 'Phone', monthly: 100, months: 12, billed: 1, remaining: 1100 }] };
  const second = fromFamily('2026-11-18T10:00', 100);
  const closing = settleHousehold([later, transfer, second], { carry: plans, later: { ids: new Set([later.id]), billings: ['2026-11-17'] } });
  assert.deepEqual([transfer.category, second.category, closing.outstanding], ['Household payback', 'Household payback', 0]);
  assert.equal(closing.carry.plans[0].billed, 1);              // the live window bills it, so it isn't counted here
  // the live window sees the purchase and the billing again, but not the transfers
  const r = settleHousehold([grocery('2026-11-14T10:00', 640.4)], { carry: closing.carry, billings: ['2026-11-17'] });
  assert.deepEqual([r.outstanding, r.scheduled], [0, 1000]);
});

test('undo works in a closed month: the entry goes back to how the bank had it', () => {
  const fix = { date: '2026-10-01', time: '10:00', amount: 90, label: 'My label', category: 'Health', oneOff: true };
  const list = [E({ date: '2026-10-01T10:00', amount: 90, merchant: 'Shop', category: 'Shopping' })];
  finalize(list, { people: [], overrides: [fix] });
  const read = (overrides: typeof fix[]) => { const rows: Entry[] = JSON.parse(JSON.stringify(list)), rules = { people: [], overrides }; undoGroups(rows); undoFixes(rows, rules); applyPeople(rows, rules); applyPlaces(rows, rules); applyOverrides(rows, rules); applyGroups(rows, rules); return rows[0]; };
  assert.deepEqual([read([fix]).merchant, read([fix]).category], ['My label', 'Health']);
  const back = read([]);
  assert.deepEqual([back.merchant, back.category, back.oneOff], ['Shop', 'Shopping', undefined]);
});

test('two paybacks can use one deposit', () => {
  const list = [E({ id: 'd', date: '2026-11-30T10:15', type: 'transfer', amount: 5000, merchant: 'Cash deposit', category: 'Transfer' })];
  const deposit = { date: '2026-11-30', time: '10:15', amount: 5000 };
  applyCashDeposits(list, [{ id: 'a', date: '2026-12-06', amount: 1900, deposit }, { id: 'b', date: '2026-12-20', amount: 500, deposit }]);
  assert.deepEqual(list.map(e => e.amount), [2600, 1900, 500]);
});

test('subscriptions tied to a transaction follow a big price change on the due date', () => {
  const sub = (date: string, amount: number) => E({ date, amount, merchant: 'Music', category: 'Subscriptions' });
  const t = trackCharges([sub('2026-10-23', 39), sub('2026-11-23', 39), sub('2026-12-23', 79)], 'Music', 39, 'monthly', '2026-12-27')!;
  assert.deepEqual([t.charges, t.amount, t.last], [3, 79, '2026-12-23']);
});
