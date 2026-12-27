import test from 'node:test';
import assert from 'node:assert/strict';
import { atrSeries, bollingerSeries, historicalVol, stochasticSeries } from '../services/indicatorMath';
import { backtest, latestSignal, parameterSweep, runStrategy, seriesStats, splitStats, STRATEGIES, strategyTargets, defaultParams } from '../services/backtestMath';

const near = (actual: number | undefined, expected: number, tolerance = 1e-6, message = '') =>
  assert.ok(actual !== undefined && Math.abs(actual - expected) <= tolerance, `${message} expected ${expected}, got ${actual}`);
const DAY = 86_400_000;
const bar = (i: number, close: number, open = close, spread = 1) => ({ timestamp: Date.UTC(2024, 0, 1) + i * DAY, open, high: Math.max(open, close) + spread, low: Math.min(open, close) - spread, close });

// ------------------------------------------------------------------------------------ indicators

test('Bollinger Bands: SMA ± k population standard deviations, %B and bandwidth', () => {
  const closes = [2, 4, 4, 4, 5, 5, 7, 9]; // mean 5, population SD exactly 2
  const points = bollingerSeries(closes, 8, 2);
  assert.equal(points[6].middle, null);
  near(points[7].middle!, 5); near(points[7].upper!, 9); near(points[7].lower!, 1);
  near(points[7].percentB!, (9 - 1) / 8, 1e-9, 'close at the upper band'); // close 9 = upper → 1
  near(points[7].bandwidth!, 8 / 5);
  const flat = bollingerSeries([3, 3, 3], 3, 2)[2];
  near(flat.percentB!, 0.5, 1e-9, 'no width: middle');
});

test('ATR: true range uses the previous close across gaps; Wilder smoothing', () => {
  const bars = [{ high: 10, low: 9, close: 10 }, { high: 12, low: 11, close: 11 }, { high: 11, low: 10, close: 10 }, { high: 13, low: 12, close: 13 }];
  // TR: day1 max(1, |12−10|, |11−10|) = 2; day2 max(1, 0, 1) = 1; day3 max(1, 3, 2) = 3.
  const atr = atrSeries(bars, 2);
  assert.equal(atr[1], null);
  near(atr[2]!, (2 + 1) / 2);
  near(atr[3]!, (1.5 * 1 + 3) / 2);
});

test('Stochastic: %K is the close inside the range, %D its SMA', () => {
  const bars = [{ high: 10, low: 0, close: 5 }, { high: 10, low: 0, close: 10 }, { high: 10, low: 0, close: 0 }, { high: 10, low: 0, close: 7.5 }];
  const st = stochasticSeries(bars, 2, 2);
  assert.equal(st[0].k, null);
  near(st[1].k!, 100); near(st[2].k!, 0); near(st[3].k!, 75);
  assert.equal(st[1].d, null);
  near(st[2].d!, 50); near(st[3].d!, 37.5);
});

// ------------------------------------------------------------------------------------- backtest

test('stats: CAGR, max drawdown, Sharpe undefined without volatility', () => {
  const t = [0, 365.25 * DAY, 2 * 365.25 * DAY];
  const s = seriesStats([100, 50, 121], t);
  near(s.totalReturn, 0.21); near(s.cagr!, 0.1, 1e-9); near(s.maxDrawdown, -0.5);
  const flat = seriesStats([100, 100, 100], t);
  assert.equal(flat.sharpe, undefined);
});

test('backtest fills at the next open, charges costs both ways, and never peeks ahead', () => {
  // Signal on day 1's close; filled at day 2's open (=11), sold on day 3's signal at day 4's open (=13).
  const bars = [bar(0, 10), bar(1, 10), bar(2, 12, 11), bar(3, 12.5, 12), bar(4, 14, 13), bar(5, 15, 15)];
  const targets: Array<0 | 1> = [0, 1, 1, 0, 0, 0];
  const r = backtest(bars, targets, { warmup: 1, costBps: 100, cash: 1000 });
  assert.equal(r.trades.length, 1);
  const t = r.trades[0];
  assert.equal(t.entryPrice, 11); assert.equal(t.exitPrice, 13); assert.equal(t.open, false);
  const shares = (1000 * 0.99) / 11;
  near(r.rows.find(row => row.t === bars[2].timestamp)!.equity, shares * 12, 1e-9, 'marked at the close');
  near(r.rows[r.rows.length - 1].equity, shares * 13 * 0.99, 1e-9, 'cash after the exit');
  near(t.returnPct, (13 * 0.99) / (11 / 0.99) - 1, 1e-12);
  // Benchmark buys at the first open after the start, with the same cost.
  near(r.rows[r.rows.length - 1].bench, ((1000 * 0.99) / bars[1].open) * 15, 1e-9);
  // Changing a FUTURE price must not change an earlier target.
  const closes = Array.from({ length: 300 }, (_, i) => 100 + Math.sin(i / 7) * 10 + i * 0.1);
  const bars2 = closes.map((c, i) => bar(i, c));
  const a = strategyTargets('sma-cross', { fast: 10, slow: 30 }, bars2);
  const bumped = bars2.map((b, i) => (i === 250 ? { ...b, close: 1, low: 0.5 } : b));
  const b = strategyTargets('sma-cross', { fast: 10, slow: 30 }, bumped);
  assert.deepEqual(a.slice(0, 250), b.slice(0, 250));
});

test('every strategy runs on a long series, and stats line up with the rows', () => {
  const closes = Array.from({ length: 900 }, (_, i) => 100 * Math.exp(0.0004 * i) * (1 + 0.08 * Math.sin(i / 15)));
  const bars = closes.map((c, i) => bar(i, c, closes[Math.max(0, i - 1)], 0.5));
  for (const spec of STRATEGIES) {
    const { targets, result } = runStrategy(spec.id, defaultParams(spec.id), bars);
    assert.equal(targets.length, bars.length, spec.id);
    assert.ok(result.rows.length > 100, spec.id);
    assert.ok(result.tradeStats.exposure >= 0 && result.tradeStats.exposure <= 1, spec.id);
    near(result.stats.totalReturn, result.rows[result.rows.length - 1].equity / 10_000 - 1, 1e-9, spec.id);
    const sig = latestSignal(targets, bars)!;
    assert.equal(sig.invested, targets[targets.length - 1] === 1);
  }
  const { result } = runStrategy('sma-cross', { fast: 20, slow: 100 }, bars);
  const parts = splitStats(result.rows, 0.7);
  assert.ok(parts.inSample.to === parts.outOfSample.from, 'the two periods meet');
  const sweep = parameterSweep('sma-cross', { fast: 20, slow: 100 }, bars, 'fast', [10, 50, 150]);
  assert.deepEqual(sweep.map(s => s.value), [10, 50], 'fast ≥ slow is skipped, not thrown');
  assert.throws(() => backtest(bars.slice(0, 3), [0, 0, 0], { warmup: 3 }), /Not enough price history/);
});

test('RSI pullback buys a dip only above the 200-day average when the filter is on', () => {
  const up = Array.from({ length: 260 }, (_, i) => 100 + i);
  const closes = [...up, 340, 330, 320, 330, 360, 380];
  const bars = closes.map((c, i) => bar(i, c));
  const on = strategyTargets('rsi-revert', { period: 2, entry: 10, exit: 70, filter: 1 }, bars);
  // RSI(2) drops to 5 on the first down day (260) and recovers above 70 on day 264.
  assert.equal(on[259], 0); assert.equal(on[260], 1, 'bought the dip in an uptrend');
  assert.equal(on[263], 1); assert.equal(on[264], 0, 'sold once RSI recovered');
  const down = closes.map(c => 1000 - c);
  const off = strategyTargets('rsi-revert', { period: 2, entry: 10, exit: 70, filter: 1 }, down.map((c, i) => bar(i, c)));
  assert.ok(off.every(v => v === 0), 'a falling stock stays under its 200-day SMA, so the filter never buys');
});


test('historical volatility: alternating ±1% days is about 1% × √252 a year', () => {
  const closes = [100]; for (let i = 0; i < 40; i++) closes.push(closes[i] * (i % 2 ? 0.99 : 1.01));
  const vol = historicalVol(closes, 30)!;
  assert.ok(Math.abs(vol - 0.01 * Math.sqrt(252)) < 0.005, `got ${vol}`);
  assert.equal(historicalVol([1, 2], 30), undefined);
});
