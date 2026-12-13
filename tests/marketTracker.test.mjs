// node --experimental-strip-types --test tests/marketTracker.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanMarket, dayMs, marketSymbol } from '../services/marketTracker.ts';

const now = Date.UTC(2026, 11, 13, 12);
const bars = Array.from({ length: 250 }, (_, i) => {
  const close = 100 + i / 10;
  return { timestamp: now - (250 - i) * dayMs, open: close, high: close + 1, low: close - 1, close };
});
const scan = (data, cost = 0.2) => scanMarket(data, 'Stocks', 1.5, cost, now);

test('next open entry with non-overlapping 10-session holds and one round-trip charge', () => {
  const result = scan(bars);
  assert.equal(result.reason, '');
  assert.equal(result.samples, 20);
  assert.equal(result.history.positive, 100);
  assert.ok(Math.abs(result.history.worst - ((124.9 / 124 - 1) * 100 - .2)) < 1e-8);
  assert.ok(Math.abs(result.history.worstDip - (-100 / 105 - .2)) < 1e-8);
  assert.match(scan(bars, 1).reason, /weak/);
});
test('no current setup on old, incomplete or interrupted data', () => {
  assert.match(scan(bars.slice(0,-5)).reason, /date/);
  assert.equal(scan(bars.slice(-65)).history, null);
  assert.throws(() => scan(bars.slice(-40)), /60/);
  assert.match(scan(bars.filter((_, i) => i < 220 || i > 230)).reason, /gap/);
  const partial = { ...bars.at(-1), timestamp: now - 3600000, low: 1, close: 1 };
  assert.deepEqual(scan([...bars, partial]), scan(bars));
  assert.equal(scanMarket([...bars, partial], 'Crypto', 1.5, .2, now).close, 124.9);
});
test('crypto uses USD pairs, equity ticker and symbol validation', () => {
  assert.equal(marketSymbol('btc', 'Crypto'), 'BTC-USD');
  assert.equal(marketSymbol('BTC-USD', 'Crypto'), 'BTC-USD');
  assert.equal(marketSymbol('brk-b', 'Stocks'), 'BRK-B');
  assert.equal(marketSymbol('BTC-USD', 'Stocks'), '');
  assert.equal(marketSymbol('../', 'Stocks'), '');
});
