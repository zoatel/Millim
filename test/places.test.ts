import './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categorize, tidyName, withoutCodes } from '../src/categorize/merchants.ts';
import { suggestCategory } from '../src/categorize/suggest.ts';
import { applyPlaces, type PlaceRule } from '../src/ledger/rules.ts';
import { samePlaces } from '../src/ledger/similar.ts';
import { detectSubscriptions } from '../src/ledger/subscriptions.ts';
import type { Entry } from '../src/ledger/build.ts';

let n = 0;
const E = (p: Partial<Entry>): Entry => ({ id: `p${n++}`, date: '2026-10-01', account: 'current', type: 'expense', amount: 50, currency: 'EGP',
  merchant: 'X', category: 'Uncategorized', source: 'statement', needsReview: true, ...p });
const read = (entries: Entry[], places: PlaceRule[] = []) => { applyPlaces(entries, { people: [], overrides: [], places }); return entries.map(e => e.merchant); };

test('branch and terminal numbers are not part of a place\'s name; numbers that are the name stay', () => {
  for (const [a, b] of [['Test Copy Canteen 9', 'Test Copy Canteen'], ['Test - Copy Canteen 12', 'Test Copy Canteen'], ['Kazyon 4521', 'Kazyon'], ['Pier 88', 'Pier 88'],
    ['Test Wa2tak', 'Test Wa2tak'], ['2B', '2B'], ['1980', '1980'], ['Vodafone / Mobile recharge', 'Vodafone / Mobile recharge'], ['Apple (App Store)', 'Apple (App Store)']]) assert.equal(tidyName(a), b);
  assert.equal(withoutCodes('Mensa 9'), 'Mensa');
});

test('spellings that differ in numbers are one place, and one name covers them all, also later ones', () => {
  const list = () => [E({ merchant: 'Test Copy Canteen 9' }), E({ merchant: 'Test - Copy Canteen 2' }), E({ merchant: 'Test Copy Canteen 4' })];
  assert.deepEqual(read(list()), ['Test Copy Canteen', 'Test Copy Canteen', 'Test Copy Canteen']);
  const rule = { label: 'The canteen', match: ['Test Copy Canteen 9'], category: 'Food & Drinks' };
  const named = list(); assert.deepEqual(read(named, [rule]), ['The canteen', 'The canteen', 'The canteen']);
  // one of them on its own
  const apart = { label: 'Canteen by the gate', match: ['Test Copy Canteen 4'], exact: true };
  assert.deepEqual(read(named, [rule, apart]), ['The canteen', 'The canteen', 'Canteen by the gate']);
  // rules gone: grouped again, nothing lost
  assert.deepEqual(read(named), ['Test Copy Canteen', 'Test Copy Canteen', 'Test Copy Canteen']);
  assert.deepEqual(named.map(e => e.baseName), ['Test Copy Canteen 9', 'Test - Copy Canteen 2', 'Test Copy Canteen 4']);
  assert.deepEqual(named.map(e => e.category), ['Uncategorized', 'Uncategorized', 'Uncategorized']);
});

test('a chain learned after a month was closed gets its category there too; fees, people and inferred lines never do', () => {
  const list = [E({ merchant: 'Mcdonalds Test Branch 12', raw: 'PAYMOB MCDONALDS TEST BRANCH 12 CAIRO' }), E({ merchant: 'Debit (no SMS)', source: 'inferred' }), E({ merchant: 'Mcdonalds', counterparty: 'MCDONALDS' })];
  applyPlaces(list, { people: [], overrides: [] });
  assert.deepEqual(list.map(e => [e.merchant, e.category]), [["McDonald's", 'Food & Drinks'], ['Debit (no SMS)', 'Uncategorized'], ['Mcdonalds', 'Uncategorized']]);
  // a rule saved under the name it had before still wins
  const own = E({ merchant: "McDonald's", category: 'Food & Drinks', raw: 'MCDONALDS TEST BRANCH' });
  assert.deepEqual(read([own], [{ label: 'My lunch', match: ['Mcdonalds Test Branch'] }]), ['My lunch']);
});

test('chains: whole words only, gateways and payment companies stripped', () => {
  const is = (raw: string, name: string, category: string) => assert.deepEqual(categorize(raw), { name, category }, raw);
  is('KFC 0123 CAIRO', 'KFC', 'Food & Drinks'); is('EL EZABY PHARMACY GIZA', 'El Ezaby Pharmacy', 'Health'); is('CIRCLE K 24 CAIRO', 'Circle K', 'Groceries');
  is('METRO MARKET CAIRO', 'Metro Market', 'Groceries'); is('Line 3 Metro', 'Cairo Metro', 'Transport'); is('PAYPAL *SPOTIFY', 'Spotify', 'Subscriptions'); is('DLO*DISNEY PLUS', 'Disney+', 'Subscriptions');
  is('OPENAI *CHATGPT SUBSCR SAN FRANCISCO', 'ChatGPT', 'Subscriptions'); is('BUTCHERS BURGER CAIRO', "Butcher's Burger", 'Food & Drinks');
  for (const other of ['ORANGE JUICE HOUSE', 'SHELLEY BOOKS', 'MAXIM SALON', 'TOTALLY GIFTS', 'MANGOLIA FLOWERS', 'NOTIONS SHOP', 'GADGETS TEST', 'SELECTED TEST']) assert.equal(categorize(other).category, 'Uncategorized', other);
});

test('suggestions come from words in the name, and only as suggestions', () => {
  assert.deepEqual(['Test Pharmacy', 'صيدلية تجربة', 'Corner Cafe', 'Test Copy Mensa', 'Nile Supermarket', 'Ben Test Project'].map(x => suggestCategory(x)),
    ['Health', 'Health', 'Food & Drinks', 'Food & Drinks', 'Groceries', undefined]);
  assert.equal(categorize('TEST PHARMACY').category, 'Uncategorized');
});

test('places to ask about: cut short names and branches, never different kinds of places, and not twice', () => {
  const p = (name: string, count = 1, category = 'Uncategorized', rule?: { label: string }) => ({ name, count, category, rule });
  const cut = samePlaces([p('Testing La Bakes', 45), p('Testing Laba', 4)]);
  assert.deepEqual(cut.map(s => [s.label, s.places, s.pattern]), [['Testing La Bakes', ['Testing La Bakes', 'Testing Laba'], 'TESTINGLABA*']]);
  assert.deepEqual(samePlaces([p('Testing La Bakes'), p('Testing Laba')], [cut[0].key]), []);
  assert.deepEqual(samePlaces([p('Zanzi Maadi'), p('Zanzi Dokki'), p('Zanzi October')]).map(s => [s.label, s.pattern, s.places.length]), [['Zanzi', 'ZANZI*', 3]]);
  assert.deepEqual(samePlaces([p('Amazon', 3, 'Shopping'), p('Amazon Prime', 3, 'Subscriptions')]), []);
  assert.deepEqual(samePlaces([p('Royal Test'), p('Royal Other'), p('Royal Third')]), []);
  // one question for all the spellings of one place
  assert.deepEqual(samePlaces([p('Testing La Bakes', 45), p('Testing Laba', 4), p('Testing La Bak')]).map(s => [s.label, s.places.length]), [['Testing La Bakes', 3]]);
  // a place you named already gives its name
  assert.equal(samePlaces([p('My bakery', 45, 'Food & Drinks', { label: 'My bakery' }), p('My bakery two', 2)])[0].label, 'My bakery');
});

test('subscriptions: a price that moves with the exchange rate, and a missing month, are still found', () => {
  const at = (merchant: string, category: string, rows: [string, number][]) => rows.map(([date, amount]) => E({ merchant, category, date, amount }));
  const list = [
    ...at('ChatGPT', 'Subscriptions', [['2026-07-03', 980], ['2026-08-03', 1003.4], ['2026-09-03', 1031.2], ['2026-10-03', 1012.9]]),
    ...at('Netflix', 'Subscriptions', [['2026-06-20', 165], ['2026-08-20', 165], ['2026-09-20', 165]]),
    ...at('Test Cloud', 'Uncategorized', [['2026-08-11', 500], ['2026-09-11', 512], ['2026-10-11', 505]]),
    ...at('Test Diner', 'Food & Drinks', [['2026-08-01', 100], ['2026-08-09', 70], ['2026-09-01', 102], ['2026-09-15', 88], ['2026-10-01', 101], ['2026-10-06', 45], ['2026-10-09', 60], ['2026-10-10', 61]]),
    ...at('Apple (App Store)', 'Subscriptions', [['2026-08-05', 50], ['2026-09-05', 50], ['2026-10-05', 50], ['2026-08-07', 100], ['2026-09-07', 100], ['2026-10-07', 100]]),
  ];
  const got = detectSubscriptions(list, '2026-10-12').map(s => [s.name, s.amount, s.charges, s.status]);
  assert.deepEqual(got.sort(), [['Apple (App Store)', 100, 3, 'active'], ['Apple (App Store)', 50, 3, 'active'], ['ChatGPT', 1012.9, 4, 'active'], ['Netflix', 165, 3, 'active'], ['Test Cloud', 505, 3, 'active']].sort());
});
