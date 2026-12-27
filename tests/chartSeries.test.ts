import assert from 'node:assert/strict';
import test from 'node:test';
import { foldParts } from '../services/chartSeries';
import { collectionHistory } from '../services/pptPriceService';
import type { PokemonTrackedCard } from '../services/pokemonCardService';

const part = (key: string, latest: number) => ({ key, label: key, latest });

test('fold: up to three parts stay; past that the two largest stay, in their original order', () => {
  assert.deepEqual(foldParts([part('a', 1), part('b', 2), part('c', 3)]).folded, []);
  const { kept, folded } = foldParts([part('stocks', 50), part('crypto', 5), part('cards', 80), part('cash', 1)]);
  assert.deepEqual(kept.map(p => p.key), ['stocks', 'cards']);
  assert.deepEqual(folded.map(p => p.key), ['crypto', 'cash']);
  // Ranked by size either side of zero.
  assert.deepEqual(foldParts([part('a', 1), part('b', -90), part('c', 2), part('d', 3)]).kept.map(p => p.key), ['b', 'd']);
});

test('collection history: owned grade only, carried forward, held at first price before it', () => {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
  const card = (id: string, grade: PokemonTrackedCard['grade']): PokemonTrackedCard => ({ id, name: id, set: 's', number: '1', language: 'Japanese', grade, certificate: '', notes: '', prices: [], ppt: { tcgPlayerId: id, language: 'japanese', name: id, setName: 's', cardNumber: '1' } });
  const point = (day: string, grade: string, amount: number) => ({ day, grade, amount, currency: 'USD', sales: null, lastSale: null, confidence: null });
  store.set('subtrack_ppt_prices_v1:japanese:1', JSON.stringify({ cachedOn: '2026-12-02', points: [point('2026-12-01', 'PSA 10', 40), point('2026-12-01', 'Raw', 5), point('2026-12-03', 'PSA 10', 44)] }));
  store.set('subtrack_ppt_prices_v1:japanese:2', JSON.stringify({ cachedOn: '2026-12-02', points: [point('2026-12-02', 'Raw', 3)] }));
  const rows = collectionHistory([card('1', 'PSA 10'), card('2', 'Raw'), { ...card('3', 'Raw'), ppt: undefined }]);
  assert.deepEqual(rows, [
    { date: '2026-12-01', total: 43, slabs: 40, raw: 3 },
    { date: '2026-12-02', total: 43, slabs: 40, raw: 3 },
    { date: '2026-12-03', total: 47, slabs: 44, raw: 3 },
  ]);
});

test('collection history: a card counts from the day it was added', () => {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
  const card = (id: string, addedAt?: string): PokemonTrackedCard => ({ id, name: id, set: 's', number: '1', language: 'Japanese', grade: 'Raw', certificate: '', notes: '', prices: [], addedAt, ppt: { tcgPlayerId: id, language: 'japanese', name: id, setName: 's', cardNumber: '1' } });
  const point = (day: string, amount: number) => ({ day, grade: 'Raw', amount, currency: 'USD', sales: null, lastSale: null, confidence: null });
  store.set('subtrack_ppt_prices_v1:japanese:a', JSON.stringify({ cachedOn: '2026-12-03', points: [point('2026-12-01', 10), point('2026-12-03', 12)] }));
  store.set('subtrack_ppt_prices_v1:japanese:b', JSON.stringify({ cachedOn: '2026-12-03', points: [point('2026-12-01', 7)] }));
  store.set('subtrack_ppt_prices_v1:japanese:c', JSON.stringify({ cachedOn: '2026-12-03', points: [point('2026-12-01', 100)] }));
  // b has no recorded add date, so it counts throughout; c was added on the 4th, after its last price.
  const rows = collectionHistory([card('a', '2026-12-02T09:00:00.000Z'), card('b'), card('c', '2026-12-04T01:00:00.000Z')]);
  assert.deepEqual(rows.map(row => [row.date, row.total]), [
    ['2026-12-01', 7],
    ['2026-12-02', 17],
    ['2026-12-03', 19],
    ['2026-12-04', 119],
  ]);
});

test('collection history: days before any card was held are left out', () => {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
  store.set('subtrack_ppt_prices_v1:japanese:a', JSON.stringify({ cachedOn: '2026-12-03', points: [{ day: '2026-12-01', grade: 'Raw', amount: 5, currency: 'USD', sales: null, lastSale: null, confidence: null }] }));
  const rows = collectionHistory([{ id: 'a', name: 'a', set: 's', number: '1', language: 'Japanese', grade: 'Raw', certificate: '', notes: '', prices: [], addedAt: '2026-12-03T00:00:00.000Z', ppt: { tcgPlayerId: 'a', language: 'japanese', name: 'a', setName: 's', cardNumber: '1' } }]);
  assert.deepEqual(rows.map(row => row.date), ['2026-12-03']);
});
