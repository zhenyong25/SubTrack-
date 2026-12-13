import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRows, buildVariants, matchGroup } from '../scripts/build-pokemon-prices.mjs';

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
