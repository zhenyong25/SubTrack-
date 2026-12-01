import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePptId } from '../services/pptPriceService';

test('PPT IDs are read from the number or a pasted link', () => {
  assert.equal(parsePptId('594625'), '594625');
  assert.equal(parsePptId('  594625 '), '594625');
  assert.equal(parsePptId('https://www.tcgplayer.com/product/594625?Language=Japanese'), '594625');
  assert.equal(parsePptId('https://www.pokemonpricetracker.com/pokemon-prices?language=japanese&id=594625'), '594625');
  assert.equal(parsePptId('Rocket\'s Zapdos'), null);
  assert.equal(parsePptId('12'), null);
});
