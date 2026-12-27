import test from 'node:test';
import assert from 'node:assert/strict';
import type { ClosedTrade } from '../services/cryptoTrades';
import { assetOrderOf, bucketKey, exchangePerformance } from '../services/exchangePerformance';

const NOW = Date.parse('2026-12-13T12:00:00Z');
const trade = (asset: string, closedAt: string, pnlUsd: number, costUsd = 100, holdMs?: number): ClosedTrade => ({
  id: `${asset}-${closedAt}`, sourceId: 's', market: 'spot', side: 'long', asset, pair: `${asset}/USDT`, closedAt,
  quantity: 1, costUsd, proceedsUsd: costUsd + pnlUsd, feesUsd: 0, fundingUsd: 0, pnlUsd, holdMs, fills: 1, partial: false,
});

const TRADES = [
  trade('BTC', '2025-01-10T00:00:00Z', 50, 1000), // outside 30 days
  trade('ETH', '2026-11-20T10:00:00Z', 30, 300, 3_600_000),
  trade('ETH', '2026-11-20T15:00:00Z', -10, 200, 7_200_000),
  trade('BTC', '2026-12-01T00:00:00Z', 40, 400),
  trade('SOL', '2026-12-12T00:00:00Z', -20, 100, 3_600_000),
];

test('performance for 30 days: totals, win rate, P/L ratio, return, hold, frequency', () => {
  const p = exchangePerformance(TRADES, '30d', NOW);
  assert.equal(p.stats.count, 4);
  assert.equal(p.stats.net, 40);
  assert.equal(p.stats.wins, 2);
  assert.equal(p.stats.losses, 2);
  assert.equal(p.stats.winRate, 0.5);
  assert.equal(p.plRatio, 35 / 15, 'average win ÷ average loss');
  assert.equal(p.returnPct, 40 / 1000, 'net ÷ cost of what was closed');
  assert.equal(p.avgHoldMs, (3_600_000 + 7_200_000 + 3_600_000) / 3, 'trades with no known hold are left out');
  assert.equal(p.perWeek, 4 / (30 / 7));
  assert.equal(p.lastTradedAt, '2026-12-12T00:00:00Z');
});

test('daily bars cover every day of the period, running return included', () => {
  const p = exchangePerformance(TRADES, '30d', NOW);
  assert.equal(p.bucket, 'day');
  assert.equal(p.bars.length, 31, 'from 30 days ago to today, quiet days too');
  const day = p.bars.find(bar => bar.key === '2026-11-20')!;
  assert.equal(day.pnl, 20);
  assert.equal(day.trades, 2);
  assert.equal(day.returnPct, 20 / 500);
  const last = p.bars[p.bars.length - 1];
  assert.equal(last.cumulative, 40);
  assert.equal(last.returnPct, 40 / 1000);
});

test('long periods group by week, then month', () => {
  assert.equal(exchangePerformance(TRADES, '1y', NOW).bucket, 'week');
  const all = exchangePerformance(TRADES, 'all', NOW);
  assert.equal(all.bucket, 'week', 'Jan 2025 to Dec 2026 is under two years');
  assert.equal(all.bars[all.bars.length - 1].cumulative, 90);
  assert.equal(bucketKey(Date.parse('2026-12-13T00:00:00Z'), 'week'), '2026-12-07', 'weeks start on Monday');
  assert.equal(bucketKey(Date.parse('2026-12-13T00:00:00Z'), 'month'), '2026-12');
  const old = exchangePerformance([trade('BTC', '2020-01-01T00:00:00Z', 5)], 'all', NOW);
  assert.equal(old.bucket, 'month');
});

test('trading preference: share of size traded, colours in a fixed coin order, the rest as Other', () => {
  const order = assetOrderOf(TRADES);
  assert.deepEqual(order, ['BTC', 'ETH', 'SOL']);
  const p = exchangePerformance(TRADES, '30d', NOW, order);
  assert.deepEqual(p.preference.map(s => [s.asset, s.share]), [['BTC', 0.4], ['ETH', 0.5], ['SOL', 0.1]], 'BTC keeps its slot even though ETH traded more this month');
  const many = ['A', 'B', 'C', 'D', 'E', 'F'].map((asset, i) => trade(asset, '2026-12-10T00:00:00Z', 1, 100 - i));
  const ring = exchangePerformance(many, '30d', NOW, assetOrderOf(many)).preference;
  assert.deepEqual(ring.map(s => s.asset), ['A', 'B', 'C', 'D', 'Other']);
  assert.equal(ring[4].volume, 96 + 95);
});

test('no trades in the period: empty, nothing invented', () => {
  const p = exchangePerformance(TRADES, '7d', Date.parse('2026-12-30T00:00:00Z'));
  assert.equal(p.stats.count, 0);
  assert.deepEqual(p.bars, []);
  assert.deepEqual(p.preference, []);
  assert.equal(p.returnPct, undefined);
  assert.equal(p.perWeek, undefined);
  assert.equal(p.lastTradedAt, '2026-12-12T00:00:00Z', 'the last trade is still known');
});
