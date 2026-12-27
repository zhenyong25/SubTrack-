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

test('price trend compares the latest owned-grade price with about a week earlier', async () => {
  const { priceTrend } = await import('../services/pptPriceService');
  const point = (day: string, amount: number, grade = 'PSA 10') => ({ day, grade, amount, currency: 'USD', sales: null, lastSale: null, confidence: null });
  const history = [point('2026-11-25', 80), point('2026-12-01', 90), point('2026-12-05', 95), point('2026-12-08', 99), point('2026-12-08', 500, 'Raw')];
  const up = priceTrend(history, 'PSA 10')!;
  assert.equal(up.direction, 'up');
  assert.equal(up.since, '2026-12-01');
  assert.equal(up.days, 7);
  assert.ok(Math.abs(up.pct - 0.1) < 1e-9);
  assert.equal(priceTrend([point('2026-12-07', 100), point('2026-12-08', 90)], 'PSA 10')!.direction, 'down');
  assert.equal(priceTrend([point('2026-12-07', 100), point('2026-12-08', 100.2)], 'PSA 10')!.direction, 'flat');
  assert.equal(priceTrend([point('2026-12-08', 100)], 'PSA 10'), null);
  assert.equal(priceTrend(history, 'PSA 9'), null);
});

test('raw cards without a PokemonPriceTracker price are valued from free-source snapshots', async () => {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
  try {
    const { ownedValuePoints, priceTrend } = await import('../services/pptPriceService');
    const { saveMarketSnapshot, freeMarketPoints, freeMarketDue } = await import('../services/pokemonMarketService');
    const card = { id: 'c', name: 'Kecleon', set: 'S', number: '1', language: 'English', grade: 'Raw' as const, certificate: '', notes: '', prices: [] };
    const quote = (amount: number, grade: 'Raw' | 'PSA 10' = 'Raw') => ({ source: 'Cardmarket via TCGdex', sourceId: 'x', grade, amount, currency: 'EUR', variant: 'normal', updatedAt: null, url: '', basis: '' });
    assert.equal(freeMarketDue(card), true);
    saveMarketSnapshot(card, { fetchedAt: '2026-12-01T10:00:00Z', quotes: [quote(2), quote(50, 'PSA 10')], messages: [] });
    saveMarketSnapshot(card, { fetchedAt: '2026-12-08T10:00:00Z', quotes: [quote(3)], messages: [] });
    saveMarketSnapshot(card, { fetchedAt: '2026-12-09T10:00:00Z', quotes: [], messages: ['source down'] }); // never erases a priced day
    assert.deepEqual(freeMarketPoints(card).map(p => [p.day, p.amount]), [['2026-12-01', 2], ['2026-12-08', 3]]);
    saveMarketSnapshot(card, { fetchedAt: '2026-12-08T09:00:00Z', quotes: [quote(1), quote(55, 'PSA 10')], messages: [] });
    assert.deepEqual(freeMarketPoints({ ...card, grade: 'PSA 10' }).map(p => p.amount), [50, 55]);
    const valued = ownedValuePoints(card, (amount, currency) => currency === 'EUR' ? amount * 1.1 : amount);
    assert.equal(valued.source, 'free');
    assert.ok(Math.abs(valued.points.at(-1)!.amount - 3.3) < 1e-9);
    assert.equal(priceTrend(valued.points, 'Raw')!.direction, 'up');
    assert.deepEqual(ownedValuePoints({ ...card, name: 'Other' }, a => a), { source: null, points: [] });
  } finally { delete (globalThis as any).localStorage; }
});
