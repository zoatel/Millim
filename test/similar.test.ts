import './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { samePlaces, type PlaceLike } from '../src/ledger/similar.ts';

const p = (name: string, o: Partial<PlaceLike> = {}): PlaceLike => ({ name, count: 1, category: 'Uncategorized', rule: null, ...o });
const asked = (...places: PlaceLike[]) => samePlaces(places).map(s => s.places.sort().join(' + '));

test('asked about: cut names, branches and other spellings of one place', () => {
  for (const names of [
    ['Testing La Bakes', 'Testing Laba'], ['Rose Garden Ki', 'Rose Garden Kitchen'], ['Zanzi Maadi', 'Zanzi Dokki'], ['Zanzi', 'Zanzi Nasr City'], ['Zanzi Maad', 'Zanzi Maadi', 'Zanzi Mall Of Arabia'],
    ['Corner Bakery Maadi', 'Corner Bakery Dokki'], ['Zanzi Kahwa Dahab', 'Zanzi Kahwa Sheikh Zayed'], ['Koshary El Testawy', 'Kushari Eltestawi'], ['Kareem Test Sweets', 'Karim Test Sweets'], ['Zanzibar Corniche', 'Zanzibar Cornishe'],
    ['Testing Rose One', 'Testing Rose Two'],
  ]) assert.deepEqual(asked(...names.map(n => p(n))), [[...names].sort().join(' + ')], names.join(', '));
});

test('never asked about: other kinds of places, chains, areas, and names that share only a common word', () => {
  for (const names of [
    ['Testing Rose Pharmacy', 'Testing Rose Cafe'], ['Zanzi Pharmacy Maadi', 'Zanzi Cafe Dokki'], ['Pharmacy Maadi', 'Pharmacy Dokki'], ['Super Market Maadi', 'Super Market Dokki'], ['Royal Test', 'Royal Other', 'Royal Third'],
    ['Sidi Test', 'Sidi Other', 'Sidi Third'], ['Nasr City Test', 'Nasr City Other'], ['6th October Test', '6th October Other'], ['Zanzi One', 'Zanzi Two', 'Zanzi Three'], ['Cairo', 'Cairovolt'], ['Al Nour Test', 'Al Nour Other'],
    ['Zara', 'Zara Cafe'], ['Amazon', 'Amazon Prime'], ['Paul', 'Paul Trading'], ['Cab Bank', 'Cib Bank'],
  ]) assert.deepEqual(asked(...names.map(n => p(n))), [], names.join(', '));
  assert.deepEqual(asked(p('Zanzi Maadi', { category: 'Clothing' }), p('Zanzi Dokki', { category: 'Food & Drinks' })), []);
});

test('the bank\'s own text says whether a name was cut', () => {
  // 15 letters: cut inside a word, so it may be the longer one
  assert.deepEqual(asked(p('Rosewo', { raw: ['PAYMOBS- ROSEWO'] }), p('Rosewood', { raw: ['PAYMOBS- ROSEWOOD CAIRO E 07'] })), ['Rosewo + Rosewood']);
  // a whole name that another one happens to begin with
  assert.deepEqual(asked(p('Rosewell', { raw: ['ROSEWELL'] }), p('Rosewellness', { raw: ['ROSEWELLNESS'] })), []);
  // it could be either of two: nobody can tell
  assert.deepEqual(asked(p('Testing Ro', { raw: ['GEIDEA TESTING RO'.slice(0, 15)] }), p('Testing Robin'), p('Testing Royale')), []);
});

test('a place you named is known by the bank\'s names for it too', () => {
  const named = p('My canteen', { category: 'Food & Drinks', count: 9, rule: { label: 'My canteen' }, names: ['Zanzi Kitchen 4', 'Zanzi Kitchen 7'] });
  assert.deepEqual(samePlaces([named, p('Zanzi Kitc')]).map(s => [s.label, s.places, s.pattern]), [['My canteen', ['My canteen', 'Zanzi Kitc'], 'ZANZIKITC*']]);
  // only the payments of one price have a name of their own there
  assert.deepEqual(samePlaces([p('Test app', { rule: { label: 'Test app', amount: 100 }, names: ['Zanzi Store'] }), p('Zanzi Store', { count: 5 })]), []);
});

test('what a yes saves never takes in another place, and a no isn\'t asked again', () => {
  const list = [p('Zanzi Maadi'), p('Zanzi Dokki'), p('Zanzibar Shoes', { category: 'Clothing' })], [q] = samePlaces(list);
  assert.deepEqual([q.label, q.places.sort(), q.pattern.includes('*')], ['Zanzi', ['Zanzi Dokki', 'Zanzi Maadi'], false]);
  assert.deepEqual(samePlaces(list, [q.key]), []);
  // a no to three of them covers any two
  assert.deepEqual(samePlaces([p('Zanzi Maadi'), p('Zanzi Dokki')], ['ZANZI*']), []);
  // the full name is offered, however rare it is
  assert.equal(samePlaces([p('Rose Garden Ki', { count: 40 }), p('Rose Garden Kitchen')])[0].label, 'Rose Garden Kitchen');
});

test('1,500 different places take a moment', () => {
  const word = (i: number) => 'BCDFGKLMNRST'[i % 12] + 'aiou'[i % 4] + 'lmnrst'[i % 6] + 'aeio'[(i >> 2) % 4] + 'bdgkz'[i % 5], list = Array.from({ length: 1500 }, (_, i) => p(`${word(i)}${word(i * 7 + 3)} ${word(i * 5 + 1)} ${i % 3 ? 'Shop' : 'Maadi'}`));
  const t = performance.now(); samePlaces(list); assert.ok(performance.now() - t < 1000);
});
