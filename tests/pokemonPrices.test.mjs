import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRows, buildVariants, matchGroup, marketRankings, rollHistory, attachPreviousPrices } from '../scripts/build-pokemon-prices.mjs';

test('separate Japanese codes from English titles and reject ambiguous sets', () => {
  const group = { name: 'SV: Scarlet & Violet 151', abbreviation: 'MEW' };
  const jp = { name: 'SV2a: Pokemon Card 151', abbreviation: 'SV2a' };
  const set = { id: 'sv03.5', name: '151' };
  assert.equal(matchGroup('en', set, [group, jp]), group);
  assert.equal(matchGroup('ja', { id: 'SV2a' }, [group, jp]), jp);
  assert.equal(matchGroup('en', set, [group, group]), null);
});

test('separate finishes sharing a product and ball patterns sharing a number', () => {
  const products = ['Bulbasaur', 'Bulbasaur (Poke Ball Pattern)', 'Bulbasaur (Master Ball Pattern)']
    .map((name, productId) => ({ name, productId, extendedData: [{ name: 'Number', value: '001/165' }] }));
  const prices = ['Normal', 'Reverse Holofoil', 'Holofoil', 'Holofoil']
    .map((subTypeName, i) => ({ productId: [0,0,1,2][i], marketPrice: i + 1, subTypeName }));
  assert.deepEqual(buildVariants(products, prices)[1], [[0,1,'Normal'], [0,2,'Reverse Holo'], [1,3,'Poké Ball'], [2,4,'Master Ball']]);
  assert.equal(buildVariants([...products, products[2]], prices)[1].length, 3);
});

test('join on product ID and skip duplicate numbers, premium variants and empty prices', () => {
  const product = (productId, value, name = 'Card') => ({ productId, name, extendedData: [{ name: 'Number', value }] });
  const price = (productId, marketPrice, subTypeName = 'Normal') => ({ productId, marketPrice, subTypeName });
  const rows = buildRows([product(1, '001/165'), product(2, '001', 'Card (Master Ball Pattern)'),
    product(3, '02'), product(4, '2'), product(5, 'TG03'), product(6, '004')],
    [price(2, 100), price(1, 7, 'Reverse Holofoil'), price(1, 0.2), price(5, 0), price(6, 200, '1st Edition')]);
  assert.deepEqual(rows, { 1: [1, 0.2, 'Normal'], tg3: [5, null, 'Normal'], 4: [6, null, null] });
});

test('market rankings use exact dates and rank all matching printings independently', () => {
  const rows = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [i, [i, 20, 'Normal']]));
  const feed = { updated: '2026-12-13', sets: { base: { rows } } };
  const prices = Object.fromEntries(Object.values(rows).map(([id]) => [id + ':Normal', [1000, 1000, 1000]]));
  Object.assign(rows, { 21: [21, 2, 'Normal'], 22: [22, 20, 'Holo'], 23: [23, 15, 'Normal'], 24: [24, null, 'Normal'] });
  prices['21:Normal'] = [50, 50, 50];
  prices['22:Normal'] = [1, 1, 1];
  prices['24:Normal'] = [100, 100, 100];
  const history = rollHistory({ dates: ['2026-11-12', '2026-11-13', '2026-12-12'], prices }, feed);
  assert.deepEqual(history.dates, ['2026-11-13', '2026-12-12', '2026-12-13']);
  assert.deepEqual(rollHistory(history, feed), history);
  const ranks = marketRankings(history, feed, [{ id: 'base', name: 'Base' }], new Map([[21, 'Test']]));
  assert.equal(ranks[7], undefined);
  assert.equal(ranks[30].since, '2026-11-13');
  assert.equal(ranks[1].compared, 22);
  assert.equal(ranks[1].count, 22);
  assert.equal(ranks[1].amount.length, 20);
  assert.ok(!ranks[1].amount.some(card => card.id === 21));
  assert.equal(ranks[1].percent[0].name, 'Test');
  assert.equal(ranks[1].percent[0].before, 0.5);
});

test('previous prices match the product and finish independently for each variant', () => {
  const old = { updated: '2026-12-12', sets: { a: { rows: { 1: [101, 4, 'Normal', 3], 2: [102, 1, 'Normal'] },
    variants: { 1: [[101, 20, 'Holo'], [101, 4, 'Normal']] } } } };
  const set = { rows: { 1: [101, 6, 'Normal'], 2: [103, 5, 'Normal'] },
    variants: { 1: [[101, 6, 'Normal'], [101, 10, 'Reverse Holo'], [101, 25, 'Holo']] } };
  const output = { updated: '2026-12-13', sets: { a: set } };
  attachPreviousPrices(old, output);
  assert.equal(output.previousUpdated, old.updated);
  assert.deepEqual(set.rows, { 1: [101, 6, 'Normal', 4], 2: [103, 5, 'Normal'] });
  assert.deepEqual(set.variants[1].map(row => row[3]), [4, undefined, 20]);
});
