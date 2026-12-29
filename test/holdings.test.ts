import { test } from 'node:test';
import assert from 'node:assert/strict';
import { valuePositions, type Holding, type Price } from '../src/assets/holdings.ts';

const H = (symbol: string, shares: number, avgCost: number): Holding => ({ symbol, market: 'EGX', shares, avgCost });

test('a holding without a price counts at what it cost, and says no profit or loss', () => {
  for (const prices of [{}, { AAAA: { price: 0, at: '2026-10-01' } }] as Record<string, Price>[]) {
    const v = valuePositions([H('AAAA', 10, 100), H('BBBB', 5, 20)], { ...prices, BBBB: { price: 30, at: '2026-10-01' } });
    assert.deepEqual([v.cost, v.value, v.pl], [1100, 1150, 50]);
    assert.deepEqual([v.positions[0].value, v.positions[0].plPct, v.positions[1].plPct], [undefined, undefined, 50]);
  }
});

test('sold everything, free shares, or nothing at all: plain zeros', () => {
  const price = { AAAA: { price: 30, at: '2026-10-01' } };
  assert.deepEqual(valuePositions([], price), { positions: [], cost: 0, value: 0, pl: 0 });
  assert.equal(valuePositions([H('AAAA', 0, 100)], price).value, 0);
  const free = valuePositions([H('AAAA', 10, 0)], price);
  assert.deepEqual([free.pl, free.positions[0].plPct], [300, undefined]);       // no percentage of nothing
});
