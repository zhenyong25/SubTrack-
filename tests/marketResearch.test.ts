import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alignedReturns, barrierHitProbability, blackScholes, contractMid, incomeIdeas, kellyLeverage, leverageBacktest,
  leverageScenarios, marginCallDrop, marketPulse, normCdf, opportunityScores, riskLevelFor, riskMetrics,
} from '../services/marketResearchMath';
import { benchmarkFor, pickExpiration } from '../services/marketResearchService';
import { toContracts } from '../server/stockOptions';
import type { StockCandle } from '../services/stockQuoteService';

const near = (actual: number | undefined, expected: number, tolerance = 1e-6) =>
  assert.ok(actual !== undefined && Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

const DAY = 86_400_000;
const START = Date.UTC(2024, 0, 1, 15);
const candles = (closes: number[]): StockCandle[] => closes.map((close, i) => ({ timestamp: START + i * DAY, open: close, high: close, low: close, close }));
// Deterministic pseudo-random daily returns (LCG) so tests don't flake.
const noise = (n: number, seed = 7) => {
  let s = seed;
  return Array.from({ length: n }, () => { s = (s * 1664525 + 1013904223) % 2 ** 32; return s / 2 ** 32 - 0.5; });
};
const walk = (returns: number[], start = 100) => returns.reduce<number[]>((acc, r) => [...acc, acc[acc.length - 1] * (1 + r)], [start]);

test('normal CDF matches known values', () => {
  near(normCdf(0), 0.5, 1e-7);
  near(normCdf(1.96), 0.9750021, 1e-6);
  near(normCdf(-1), 0.1586553, 1e-6);
});

test('an asset that is exactly twice the benchmark has beta 2, correlation 1 and alpha from the cash rate only', () => {
  const benchReturns = noise(400).map(x => x * 0.02);
  const bench = walk(benchReturns);
  const asset = walk(benchReturns.map(r => 2 * r));
  const m = riskMetrics(candles(asset), candles(bench), { riskFree: 0, marketPremium: 0.05 })!;
  near(m.beta, 2, 1e-9);
  near(m.correlation, 1, 1e-9);
  near(m.alpha, 0, 1e-9); // with no cash rate, a pure 2× copy earns nothing beyond its beta
  near(m.expectedReturn, 0.1, 1e-12); // 0 + 2 × 5%
});

test('a steady extra daily return shows up as positive alpha', () => {
  const benchReturns = noise(300).map(x => x * 0.02);
  const m = riskMetrics(candles(walk(benchReturns.map(r => r + 0.0004))), candles(walk(benchReturns)), { riskFree: 0, marketPremium: 0.05 })!;
  near(m.beta, 1, 1e-9);
  near(m.alpha, 0.0004 * 252, 1e-9);
});

test('drawdown, value at risk and volatility on a known path', () => {
  const closes = [100, 110, 121, 60.5, 66.55, ...Array.from({ length: 60 }, () => 66.55)];
  const m = riskMetrics(candles(closes), null, { riskFree: 0, marketPremium: 0.05 })!;
  near(m.maxDrawdown, -0.5, 1e-12);
  near(m.drawdownNow, 66.55 / 121 - 1, 1e-12);
  assert.ok(m.var95 <= 0 && m.cvar95 <= m.var95);
  assert.equal(m.riskLevel, 'High');
});

test('dividend-adjusted closes drive returns; the traded price stays the price', () => {
  // A flat-priced cash fund whose adjusted close grows 4% a year from its payouts.
  const bars = candles(Array.from({ length: 253 }, () => 100)).map((c, i) => ({ ...c, adjClose: 100 * 1.04 ** (i / 252) }));
  delete (bars[100] as Partial<StockCandle>).adjClose; // a missing one borrows its neighbour's factor
  const m = riskMetrics(bars, null, { riskFree: 0, marketPremium: 0.05 })!;
  near(m.price, 100, 1e-12);
  near(m.return1y, 0.04, 1e-3);
  assert.ok(m.maxDrawdown > -1e-3);
  // Without adjusted closes, the same fund shows no return at all.
  near(riskMetrics(candles(Array.from({ length: 253 }, () => 100)), null, { riskFree: 0, marketPremium: 0.05 })!.return1y, 0, 1e-12);
});

test('too little history gives no metrics', () => {
  assert.equal(riskMetrics(candles(walk(noise(30).map(x => x * 0.01))), null, { riskFree: 0, marketPremium: 0.05 }), null);
});

test('risk levels follow the documented thresholds', () => {
  assert.equal(riskLevelFor(0.12, -0.1, 0.8), 'Low');
  assert.equal(riskLevelFor(0.25, -0.3, 1), 'Medium');
  assert.equal(riskLevelFor(0.4, -0.2, 1), 'High');
  assert.equal(riskLevelFor(0.15, -0.5, 0.5), 'High');
  assert.equal(riskLevelFor(0.15, -0.1, 1.7), 'High');
});

test('weekly alignment keeps only common days and samples one point per week', () => {
  const a = candles(Array.from({ length: 70 }, (_, i) => 100 + i));
  const b = candles(Array.from({ length: 70 }, (_, i) => 50 + i));
  const daily = alignedReturns(a, b);
  const weekly = alignedReturns(a, b, true);
  assert.equal(daily.assetReturns.length, 69);
  assert.ok(weekly.assetReturns.length >= 9 && weekly.assetReturns.length <= 10);
  assert.equal(weekly.periodsPerYear, 52);
});

test('opportunity scores rank the better risk-adjusted asset higher', () => {
  const base = riskMetrics(candles(walk(noise(300).map(x => x * 0.02))), null, { riskFree: 0, marketPremium: 0.05 })!;
  const better = { ...base, sharpe: 2, alpha: 0.1, momentum: 0.3, maxDrawdown: -0.05 };
  const worse = { ...base, sharpe: -0.5, alpha: -0.1, momentum: -0.2, maxDrawdown: -0.6 };
  const [b, w, missing] = opportunityScores([better, worse, null]);
  assert.equal(b, 100);
  assert.equal(w, 0);
  assert.equal(missing, undefined);
});

test('market pulse flags a downtrend below the 200-day average', () => {
  const up = Array.from({ length: 220 }, (_, i) => 100 + i * 0.5);
  const down = [...up, ...Array.from({ length: 60 }, (_, i) => 210 - i * 2)];
  assert.equal(marketPulse(candles(up))!.regime, 'Uptrend');
  assert.equal(marketPulse(candles(down))!.regime, 'Downtrend');
});

test('margin call drop: 2× with 25% maintenance calls after a one-third fall', () => {
  near(marginCallDrop(2, 0.25), 1 / 3, 1e-12);
  assert.equal(marginCallDrop(1, 0.25), undefined);
  // Check by construction: after a 1/3 fall, equity / position is exactly 25%.
  const d = 1 / 3, equity = 1 - 2 * d, position = 2 * (1 - d);
  near(equity / position, 0.25, 1e-12);
  assert.ok(marginCallDrop(5, 0.25)! < 0); // 5× already breaches 25% maintenance at entry
});

test('barrier probability: zero drift gives twice the terminal probability (reflection principle)', () => {
  const sigma = 0.2, T = 1, level = 0.8;
  // With drift mu = σ²/2 the log-price has zero drift, so P(min ≤ b) = 2·N(b / σ√T).
  near(barrierHitProbability(level, sigma * sigma / 2, sigma, T), 2 * normCdf(Math.log(level) / sigma), 1e-9);
  assert.equal(barrierHitProbability(1.1, 0.05, 0.2, 1), 1);
  assert.ok(barrierHitProbability(0.5, 0.08, 0.15, 1) < barrierHitProbability(0.5, 0.08, 0.45, 1));
});

test('leverage scenarios scale return and volatility and subtract borrowing', () => {
  const [one, two] = leverageScenarios({ expectedReturn: 0.08, volatility: 0.2, borrowRate: 0.05, maintenance: 0.25, horizonYears: 1 }, [1, 2]);
  near(one.expectedReturn, 0.08, 1e-12);
  assert.equal(one.marginCallProbability, undefined);
  near(two.expectedReturn, 0.11, 1e-12); // 2 × 8% - 1 × 5%
  near(two.volatility, 0.4, 1e-12);
  near(two.growthRate, 0.11 - 0.08, 1e-12);
  assert.ok(two.marginCallProbability! > 0 && two.marginCallProbability! < 1);
  near(kellyLeverage(0.08, 0.2, 0.05)!, 0.75, 1e-12);
});

test('leverage backtest: a steady riser never gets called; a crash wipes out 3×', () => {
  const rising = Array.from({ length: 300 }, (_, i) => 100 * 1.0005 ** i);
  const calm = leverageBacktest(candles(rising), 2, 0.05, 0.25, 252, 5)!;
  assert.equal(calm.marginCallRate, 0);
  assert.ok(calm.medianReturn > 0);
  const crash = [...Array.from({ length: 10 }, () => 100), ...Array.from({ length: 290 }, () => 60)];
  const crashed = leverageBacktest(candles(crash), 3, 0.05, 0.25, 252, 5)!;
  assert.ok(crashed.wipeoutRate > 0); // 3× loses everything on a 33% fall; this is 40%
  assert.equal(leverageBacktest(candles(rising.slice(0, 100)), 2, 0.05, 0.25), null);
});

test('Black-Scholes satisfies put-call parity', () => {
  const call = blackScholes('Call', 100, 95, 0.25, 0.04, 0.3)!;
  const put = blackScholes('Put', 100, 95, 0.25, 0.04, 0.3)!;
  near(call.price - put.price, 100 - 95 * Math.exp(-0.04 * 0.25), 1e-9);
  near(call.delta - put.delta, 1, 1e-12);
  near(call.probabilityItm + put.probabilityItm, 1, 1e-12);
});

test('income ideas: cash-secured put yield, break-even and filtering', () => {
  const contracts = [
    { strike: 90, bid: 1.9, ask: 2.1, last: 2, iv: 0.3, volume: 10, openInterest: 100 },
    { strike: 95, bid: 0, ask: 0, last: null, iv: 0.3, volume: 0, openInterest: 0 }, // nothing quoted
    { strike: 105, bid: 6, ask: 6.4, last: 6.2, iv: 0.3, volume: 1, openInterest: 5 }, // in the money: not an income put
  ];
  const ideas = incomeIdeas('Cash-secured put', contracts, 100, 30, 0.04);
  assert.equal(ideas.length, 1);
  const idea = ideas[0];
  near(idea.premium, 2, 1e-12);
  near(idea.breakEven, 88, 1e-12);
  near(idea.yieldOnCapital, 2 / 90, 1e-12);
  near(idea.annualizedYield, (2 / 90) * (365 / 30), 1e-12);
  near(idea.spreadPct!, 0.1, 1e-12);
  assert.ok(idea.assignmentProbability! > 0 && idea.assignmentProbability! < 0.5);
  assert.ok(idea.profitProbability! > 1 - idea.assignmentProbability!); // break-even sits below the strike
});

test('covered call max profit includes the move to the strike', () => {
  const [idea] = incomeIdeas('Covered call', [{ strike: 110, bid: 1, ask: 1.2, last: null, iv: 0.25, volume: 1, openInterest: 1 }], 100, 30, 0.04);
  near(idea.maxProfit, 10 + 1.1, 1e-12);
  near(idea.breakEven, 98.9, 1e-12);
});

test('contract mid falls back to the last trade', () => {
  assert.equal(contractMid({ strike: 1, bid: null, ask: null, last: 1.5, iv: null, volume: null, openInterest: null }), 1.5);
  assert.equal(contractMid({ strike: 1, bid: 0, ask: 0, last: 0, iv: null, volume: null, openInterest: null }), null);
});

test('benchmarks: home index by default; S&P 500 for a foreign stock uses weekly returns', () => {
  assert.deepEqual(benchmarkFor('D05.SI', 'local'), { symbol: '^STI', weekly: false });
  assert.deepEqual(benchmarkFor('1155.KL', 'spy'), { symbol: 'SPY', weekly: true });
  assert.deepEqual(benchmarkFor('AAPL', 'spy'), { symbol: 'SPY', weekly: false });
});

test('picks the expiry nearest 35 days out, skipping ones about to expire', () => {
  const now = Date.UTC(2026, 0, 1);
  const days = (n: number) => (now + n * DAY) / 1000;
  assert.equal(pickExpiration([days(0.5), days(7), days(28), days(42), days(90)], now), days(28));
  assert.equal(pickExpiration([days(0.5)], now), undefined);
});

test('option chain contracts are cleaned and sorted', () => {
  const list = toContracts([{ strike: 110, bid: 1, ask: 2, lastPrice: 1.5, impliedVolatility: 0.3 }, { strike: 'x' }, { strike: 100, bid: null }]);
  assert.deepEqual(list.map(c => c.strike), [100, 110]);
  assert.equal(list[1].last, 1.5);
  assert.equal(list[0].bid, null);
});
