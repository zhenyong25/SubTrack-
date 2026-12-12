import test from 'node:test';
import assert from 'node:assert/strict';
import type { CryptoTransaction } from '../types';
import { futuresFill } from '../server/cryptoHistory';
import { buildTradeBook, contractBase, futuresBook, parseFuturesFill, spotBook } from '../services/cryptoTrades';
import { byHold, byPeriod, compareWindows, equityCurve, tradeInsights, tradeStats } from '../services/cryptoTradeStats';
import type { ClosedTrade } from '../services/cryptoTrades';

const prices: Record<string, number> = { BNB: 300, BTC: 200, ETH: 10 };
const priceOf = (asset: string) => prices[asset.toUpperCase()];
const close = (actual: number | undefined, expected: number, message?: string) => assert.ok(actual !== undefined && Math.abs(actual - expected) < 1e-6, `${message ?? ''} expected ${expected}, got ${actual}`);
let n = 0;
const tx = (time: string, rest: Partial<CryptoTransaction>): CryptoTransaction => ({ id: `s:${rest.type}:${n++}`, sourceId: 's', type: 'trade', time, ...rest } as CryptoTransaction);

test('spot: selling closes at average cost, with the fees of both sides counted', () => {
  const items = [
    tx('2026-01-01T10:00:00Z', { inAsset: 'BTC', inAmount: '1', outAsset: 'USDT', outAmount: '100', feeAsset: 'USDT', feeAmount: '0.1', note: 'BTC/USDT' }),
    tx('2026-01-05T10:00:00Z', { inAsset: 'BTC', inAmount: '1', outAsset: 'USDT', outAmount: '200', note: 'BTC/USDT' }),
    tx('2026-01-10T10:00:00Z', { outAsset: 'BTC', outAmount: '1', inAsset: 'USDT', inAmount: '300', feeAsset: 'BNB', feeAmount: '0.001', note: 'BTC/USDT' }),
  ];
  const { trades, open } = spotBook(items, 's', priceOf, '2026-02-01');
  assert.equal(trades.length, 1);
  const [trade] = trades;
  close(trade.costUsd, 150.05, 'average cost of one coin, buy fee included');
  close(trade.feesUsd, 0.3, 'sell fee paid in BNB');
  close(trade.pnlUsd, 300 - 150.05 - 0.3);
  assert.equal(trade.side, 'long');
  assert.equal(trade.pair, 'BTC/USDT');
  // Held from the average purchase time (Jan 3) to Jan 10.
  close(trade.holdMs, 7 * 86_400_000);
  assert.equal(open.length, 1);
  close(open[0].quantity, 1);
  close(open[0].unrealizedUsd, 200 - 150.05, 'remaining coin at today\'s price');
});

test('spot: fills on one pair close together are one trade; selling more than held is partial', () => {
  const items = [
    tx('2026-01-01T00:00:00Z', { inAsset: 'ETH', inAmount: '2', outAsset: 'USDT', outAmount: '20', note: 'ETH/USDT' }),
    tx('2026-01-02T00:00:00Z', { outAsset: 'ETH', outAmount: '1', inAsset: 'USDT', inAmount: '15', note: 'ETH/USDT' }),
    tx('2026-01-02T00:10:00Z', { outAsset: 'ETH', outAmount: '1', inAsset: 'USDT', inAmount: '16', note: 'ETH/USDT' }),
    tx('2026-01-03T00:00:00Z', { outAsset: 'ETH', outAmount: '1', inAsset: 'USDT', inAmount: '9', note: 'ETH/USDT' }),
  ];
  const { trades, uncovered } = spotBook(items, 's', priceOf, '2026-02-01');
  assert.equal(trades.length, 1, 'the last sale had nothing left to match, so it is no trade');
  assert.equal(trades[0].fills, 2);
  close(trades[0].pnlUsd, 31 - 20);
  assert.deepEqual(uncovered, ['ETH']);
});

test('spot: a coin-for-coin trade closes the coin sold and opens the one bought; stablecoins are cash', () => {
  const items = [
    tx('2026-01-01T00:00:00Z', { type: 'buy', inAsset: 'BTC', inAmount: '1', outAsset: 'EUR', outAmount: '150', valueAmount: '150', valueCurrency: 'USD' }),
    tx('2026-01-02T00:00:00Z', { outAsset: 'BTC', outAmount: '1', inAsset: 'ETH', inAmount: '20', note: 'ETH/BTC' }),
    tx('2026-01-03T00:00:00Z', { outAsset: 'USDC', outAmount: '10', inAsset: 'USDT', inAmount: '10', note: 'USDT/USDC' }),
  ];
  const { trades, open } = spotBook(items, 's', priceOf, '2026-02-01');
  assert.equal(trades.length, 1);
  assert.equal(trades[0].asset, 'BTC');
  close(trades[0].pnlUsd, 200 - 150, 'worth 20 ETH at $10');
  assert.equal(open[0].asset, 'ETH');
  close(open[0].costUsd, 200);
});

const fill = (time: string, market: 'um' | 'cm', t: Record<string, unknown>) => {
  const { key, ...rest } = futuresFill(market, { id: n++, time: Date.parse(time), commissionAsset: 'USDT', marginAsset: 'USDT', positionSide: 'BOTH', ...t });
  return { ...rest, id: `s:${key}`, sourceId: 's' } as CryptoTransaction;
};
const funding = (time: string, symbol: string, income: number): CryptoTransaction => ({
  id: `s:funding:${n++}`, sourceId: 's', type: 'funding', time, note: symbol, ...(income > 0 ? { inAsset: 'USDT', inAmount: String(income) } : { outAsset: 'USDT', outAmount: String(-income) }),
});

test('futures: a fill is stored and read back', () => {
  const item = fill('2026-03-01T00:00:00Z', 'um', { symbol: 'BTCUSDT', side: 'SELL', positionSide: 'SHORT', qty: '0.002', price: '7819.01', quoteQty: '15.63802', realizedPnl: '-0.91539999', commission: '0.0781901' });
  assert.equal(item.type, 'futures-trade');
  assert.equal(item.outAmount, '0.91539999', 'a loss goes in the out column');
  assert.equal(item.valueAmount, '15.63802');
  assert.deepEqual(parseFuturesFill(item), { market: 'um', symbol: 'BTCUSDT', side: 'SELL', positionSide: 'SHORT', qty: 0.002, price: 7819.01, pnl: -0.91539999, pnlAsset: 'USDT' });
  assert.equal(contractBase('BTCUSD_PERP'), 'BTC');
  assert.equal(contractBase('1000PEPEUSDC'), '1000PEPE');
});

test('futures: a long from open to close, with fees and the funding paid while open', () => {
  const items = [
    fill('2026-03-01T00:00:00Z', 'um', { symbol: 'BTCUSDT', side: 'BUY', qty: '1', price: '100', quoteQty: '100', realizedPnl: '0', commission: '0.04' }),
    funding('2026-03-01T08:00:00Z', 'BTCUSDT', -0.5),
    fill('2026-03-02T00:00:00Z', 'um', { symbol: 'BTCUSDT', side: 'SELL', qty: '1', price: '110', quoteQty: '110', realizedPnl: '10', commission: '0.044' }),
    funding('2026-03-03T08:00:00Z', 'BTCUSDT', 0.2),
  ];
  const { trades, open, unassignedFundingUsd } = futuresBook(items, 's', priceOf);
  assert.equal(open.length, 0);
  assert.equal(trades.length, 1);
  const [trade] = trades;
  assert.equal(trade.side, 'long');
  close(trade.fundingUsd, -0.5);
  close(trade.feesUsd, 0.084);
  close(trade.pnlUsd, 10 - 0.084 - 0.5);
  close(trade.entryPrice, 100);
  close(trade.exitPrice, 110);
  close(trade.holdMs, 86_400_000);
  close(unassignedFundingUsd, 0.2, 'funding with nothing open');
});

test('futures: closing past zero opens the other side', () => {
  const items = [
    fill('2026-03-01T00:00:00Z', 'um', { symbol: 'ETHUSDT', side: 'SELL', qty: '1', price: '100', quoteQty: '100', realizedPnl: '0', commission: '0' }),
    fill('2026-03-02T00:00:00Z', 'um', { symbol: 'ETHUSDT', side: 'BUY', qty: '2', price: '90', quoteQty: '180', realizedPnl: '10', commission: '0.2' }),
    fill('2026-03-03T00:00:00Z', 'um', { symbol: 'ETHUSDT', side: 'SELL', qty: '0.5', price: '95', quoteQty: '47.5', realizedPnl: '2.5', commission: '0' }),
  ];
  const { trades, open } = futuresBook(items, 's', priceOf, asset => (asset === 'ETH' ? 96 : undefined));
  assert.equal(trades.length, 1);
  assert.equal(trades[0].side, 'short');
  close(trades[0].pnlUsd, 10 - 0.1, 'half the flip fee belongs to the close');
  assert.equal(open.length, 1);
  assert.equal(open[0].side, 'long');
  close(open[0].quantity, 0.5);
  close(open[0].avgPrice, 90);
  close(open[0].unrealizedUsd, (96 - 90) * 0.5);
});

test('futures: a close opened before the records is a partial trade, its entry worked out', () => {
  const items = [
    fill('2026-03-01T00:00:00Z', 'um', { symbol: 'SOLUSDT', side: 'SELL', positionSide: 'LONG', qty: '2', price: '50', quoteQty: '100', realizedPnl: '20', commission: '0' }),
    fill('2026-03-01T00:05:00Z', 'um', { symbol: 'SOLUSDT', side: 'SELL', positionSide: 'LONG', qty: '1', price: '50', quoteQty: '50', realizedPnl: '10', commission: '0' }),
  ];
  const { trades } = futuresBook(items, 's', priceOf);
  assert.equal(trades.length, 1, 'one session of closing');
  assert.equal(trades[0].partial, true);
  assert.equal(trades[0].openedAt, undefined);
  close(trades[0].entryPrice, 40);
  close(trades[0].pnlUsd, 30);
});

const closed = (pnl: number, day: number, extra: Partial<ClosedTrade> = {}): ClosedTrade => ({
  id: `t${n++}`, sourceId: 's', market: 'spot', side: 'long', asset: 'BTC', pair: 'BTC/USDT', closedAt: new Date(Date.UTC(2026, 0, day)).toISOString(),
  quantity: 1, costUsd: 100, proceedsUsd: 100 + pnl, feesUsd: 0, fundingUsd: 0, pnlUsd: pnl, returnPct: pnl / 100, fills: 1, partial: false, ...extra,
});

test('stats: win rate, profit factor, streaks and the deepest drop', () => {
  const trades = [closed(10, 1), closed(-5, 2), closed(-5, 3), closed(-5, 4), closed(20, 5), closed(0, 6)];
  const s = tradeStats(trades);
  assert.equal(s.count, 6);
  assert.equal(s.wins, 2);
  assert.equal(s.losses, 3);
  assert.equal(s.flat, 1);
  close(s.winRate, 0.4);
  close(s.profitFactor, 30 / 15);
  close(s.payoff, 15 / 5);
  close(s.breakEvenWinRate, 0.25);
  close(s.net, 15);
  assert.equal(s.maxLossStreak, 3);
  assert.equal(s.maxWinStreak, 1);
  assert.deepEqual(s.streak, { kind: 'win', count: 1 }, 'an even trade does not break a streak');
  close(s.maxDrawdown.amount, 15);
  close(s.currentDrawdown, 0);
  assert.equal(s.best?.pnlUsd, 20);
  assert.equal(s.worst?.pnlUsd, -5);
  const curve = equityCurve(trades);
  assert.deepEqual(curve.map(p => p.cumulative), [10, 5, 0, -5, 15, 15]);
  assert.deepEqual(curve.map(p => p.drawdown), [0, -5, -10, -15, 0, 0]);
});

test('stats: months, holding times and recent form', () => {
  const trades = [closed(10, 1, { holdMs: 30 * 60_000 }), closed(-4, 20, { holdMs: 3 * 86_400_000 }), closed(6, 40, { holdMs: 3 * 86_400_000 })];
  const months = byPeriod(trades, 'month');
  assert.deepEqual(months.map(m => [m.key, m.pnl, m.cumulative]), [['2026-01', 6, 6], ['2026-02', 6, 12]]);
  assert.deepEqual(byHold(trades).map(r => [r.key, r.trades, r.pnl]), [['scalp', 1, 10], ['swing', 2, 2]]);
  const windows = compareWindows(trades, Date.UTC(2026, 1, 15), 30);
  assert.equal(windows.recent.count, 2, 'Jan 20 and Feb 9 are within 30 days of Feb 15');
  assert.equal(windows.previous.count, 1);
});

test('insights: a losing edge and a trader who holds losers far longer is told so', () => {
  const day = 86_400_000;
  const trades = [
    closed(5, 1, { holdMs: day }), closed(5, 2, { holdMs: day }), closed(5, 3, { holdMs: day }),
    closed(-20, 4, { holdMs: 10 * day }), closed(-20, 5, { holdMs: 10 * day }), closed(-20, 6, { holdMs: 10 * day }),
  ];
  const insights = tradeInsights(trades, [], Date.UTC(2026, 0, 10));
  assert.ok(insights.some(i => i.tone === 'bad' && /Losing overall/.test(i.title)));
  assert.ok(insights.some(i => /Losers held 10\.0× longer/.test(i.title)));
  assert.ok(insights.some(i => /Win rate 50% vs 80% needed/.test(i.title)));
});

test('book: spot and futures from several exchanges, oldest first', () => {
  const book = buildTradeBook([
    { sourceId: 'a', items: [
      tx('2026-01-01T00:00:00Z', { inAsset: 'BTC', inAmount: '1', outAsset: 'USDT', outAmount: '100' }),
      tx('2026-01-09T00:00:00Z', { outAsset: 'BTC', outAmount: '1', inAsset: 'USDT', inAmount: '90' }),
    ] },
    { sourceId: 'b', items: [
      fill('2026-01-02T00:00:00Z', 'um', { symbol: 'BTCUSDT', side: 'SELL', qty: '1', price: '100', quoteQty: '100', realizedPnl: '0', commission: '0' }),
      fill('2026-01-03T00:00:00Z', 'um', { symbol: 'BTCUSDT', side: 'BUY', qty: '1', price: '80', quoteQty: '80', realizedPnl: '20', commission: '0' }),
    ] },
  ], priceOf, '2026-02-01');
  assert.deepEqual(book.trades.map(t => [t.market, t.side, t.pnlUsd]), [['futures', 'short', 20], ['spot', 'long', -10]]);
});

test('spot: a buy fee paid in the coin bought is a cost, not cancelled when the fee coins leave', () => {
  // Buy 1 BTC for 100 USDT, 0.01 BTC fee (worth $2 at $200): 0.99 BTC left, costing $102.
  const items = [
    tx('2026-01-01T10:00:00Z', { inAsset: 'BTC', inAmount: '1', outAsset: 'USDT', outAmount: '100', feeAsset: 'BTC', feeAmount: '0.01', note: 'BTC/USDT' }),
    tx('2026-01-02T10:00:00Z', { outAsset: 'BTC', outAmount: '0.99', inAsset: 'USDT', inAmount: '110', note: 'BTC/USDT' }),
  ];
  const { trades, open, uncovered } = spotBook(items, 's', priceOf, '2026-02-01');
  assert.equal(trades.length, 1);
  close(trades[0].quantity, 0.99);
  close(trades[0].costUsd, 102, 'what was paid, fee included');
  close(trades[0].pnlUsd, 110 - 102);
  assert.equal(trades[0].partial, false);
  assert.deepEqual(uncovered, []);
  assert.equal(open.length, 0);
});
