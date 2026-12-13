import test from 'node:test';
import assert from 'node:assert/strict';
import { macdCrosses, macdSeries, rsiSeries, signalOutcomes } from '../services/indicatorMath';
import { blackScholes, normCdf, strategyLegs, strategyPnl, summarizeStrategy, type Leg, type Market } from '../services/optionsLearnMath';
import { dcf, expectancy, positionSize, ratios, recoveryNeeded, type Financials } from '../services/fundamentalsMath';

const near = (actual: number | undefined, expected: number, tolerance = 1e-6, message = '') =>
  assert.ok(actual !== undefined && Math.abs(actual - expected) <= tolerance, `${message} expected ${expected}, got ${actual}`);

// ------------------------------------------------------------------------------------ indicators

test('MACD: EMA(12) − EMA(26), signal EMA(9) of it, nothing before there is enough history', () => {
  const closes = Array.from({ length: 60 }, (_, i) => 100 + i); // a steady climb
  const points = macdSeries(closes);
  assert.equal(points[24].macd, null, 'no slow EMA before 26 closes');
  assert.notEqual(points[25].macd, null);
  assert.equal(points[32].signal, null, 'the signal needs 9 MACD values');
  assert.notEqual(points[33].signal, null);
  // A straight line: both EMAs lag by (period − 1) ÷ 2, so MACD settles at (26 − 12) ÷ 2 = 7.
  near(points[59].macd!, 7, 0.01);
  near(points[59].histogram!, points[59].macd! - points[59].signal!);
  assert.throws(() => macdSeries(closes, 26, 12), /fast < slow/);
});

test('MACD crosses and what happened after them', () => {
  const closes = [...Array.from({ length: 40 }, (_, i) => 100 - i), ...Array.from({ length: 40 }, (_, i) => 61 + i * 2)]; // down, then up
  const points = macdSeries(closes);
  const crosses = macdCrosses(points);
  // A steady fall holds MACD flat; the first day up turns the histogram positive.
  const first = crosses.find(c => c.kind === 'bullish' && c.index >= 40)!;
  assert.ok(first, 'a bullish cross after the low');
  assert.ok(first.index < 50, 'within a few days of the turn');
  const { outcomes, bullish } = signalOutcomes(crosses, closes, 10);
  const o = outcomes.find(x => x.index === first.index)!;
  near(o.change!, closes[first.index + 10] / closes[first.index] - 1);
  assert.equal(o.worked, true);
  assert.ok(bullish.worked >= 1);
});

test('RSI with Wilder smoothing: reference values', () => {
  // The worked example from Wilder's method (as used in common references): 14-day RSI ≈ 70.53.
  const closes = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28];
  const rsi = rsiSeries(closes, 14);
  assert.equal(rsi[13], null);
  near(rsi[14]!, 70.46, 0.15);
  assert.equal(rsiSeries([1, 2, 3, 4], 3)[3], 100, 'only gains reads 100');
  assert.equal(rsiSeries([5, 5, 5, 5], 3)[3], 50, 'no movement reads 50');
});

// --------------------------------------------------------------------------------------- options

test('Black-Scholes matches textbook values (Hull: S=42, K=40, r=10%, σ=20%, T=0.5)', () => {
  const input = { spot: 42, strike: 40, years: 0.5, vol: 0.2, rate: 0.1 };
  const call = blackScholes('call', input), put = blackScholes('put', input);
  near(call.price, 4.76, 0.01);
  near(put.price, 0.81, 0.01);
  near(call.price - put.price, 42 - 40 * Math.exp(-0.05), 1e-6, 'put-call parity');
  near(call.delta, 0.7791, 0.001);
  near(put.delta, call.delta - 1, 1e-9);
  near(call.gamma, put.gamma, 1e-12);
  assert.ok(call.theta < 0, 'time decay costs the holder');
  near(normCdf(0), 0.5, 1e-9);
  near(normCdf(1.96), 0.975, 1e-4);
  const expired = blackScholes('put', { ...input, years: 0 });
  assert.equal(expired.price, 0);
});

test('strategies: payoffs, max profit / loss and breakevens at expiry', () => {
  const m: Market = { spot: 100, years: 30 / 365, vol: 0.3, rate: 0.04 };
  const call: Leg[] = [{ kind: 'call', side: 'long', strike: 100, qty: 1 }];
  const s = summarizeStrategy(call, m);
  assert.equal(s.maxProfit, 'unlimited');
  near(s.maxLoss as number, s.cost, 1e-6, 'a long call can lose its premium');
  near(s.breakevens[0], 100 + s.cost, 0.01);

  const shortCall: Leg[] = [{ kind: 'call', side: 'short', strike: 100, qty: 1 }];
  assert.equal(summarizeStrategy(shortCall, m).maxLoss, 'unlimited');

  const spread = summarizeStrategy(strategyLegs('bull-call-spread', 100), m);
  near((spread.maxProfit as number) + (spread.maxLoss as number), 10, 1e-6, 'a 100/110 spread: profit + loss = width');
  assert.equal(spread.breakevens.length, 1);

  const condor = summarizeStrategy(strategyLegs('iron-condor', 100), m);
  assert.ok(condor.cost < 0, 'an iron condor is opened for a credit');
  assert.equal(condor.breakevens.length, 2);
  near(condor.maxProfit as number, -condor.cost, 1e-6, 'it keeps the credit if the stock stays between the short strikes');

  const straddle = strategyLegs('long-straddle', 100);
  assert.ok(strategyPnl(straddle, m, 100) < 0, 'a straddle loses if the stock doesn\'t move');
  assert.ok(strategyPnl(straddle, m, 130) > 0 && strategyPnl(straddle, m, 70) > 0);
  const covered = summarizeStrategy(strategyLegs('covered-call', 100), m);
  assert.equal(typeof covered.maxProfit, 'number', 'a covered call caps the upside');
});

// ---------------------------------------------------------------------------------- fundamentals

const EXAMPLE: Financials = {
  price: 50, shares: 100, revenue: 2000, grossProfit: 800, operatingIncome: 400, netIncome: 250,
  equity: 1250, debt: 500, cash: 200, operatingCashFlow: 350, capex: 100, dividendsPerShare: 1, growth: 0.1,
};

test('ratios from the statements', () => {
  const r = ratios(EXAMPLE);
  assert.equal(r.marketCap, 5000);
  assert.equal(r.eps, 2.5);
  assert.equal(r.pe, 20);
  assert.equal(r.peg, 2);
  assert.equal(r.ev, 5300);
  near(r.evEbit!, 13.25);
  assert.equal(r.grossMargin, 0.4);
  assert.equal(r.operatingMargin, 0.2);
  assert.equal(r.roe, 0.2);
  assert.equal(r.debtToEquity, 0.4);
  assert.equal(r.fcf, 250);
  assert.equal(r.fcfYield, 0.05);
  assert.equal(r.dividendYield, 0.02);
  assert.equal(r.payoutRatio, 0.4);
  const loss = ratios({ ...EXAMPLE, netIncome: -10 });
  assert.equal(loss.pe, undefined, 'a loss-making company has no meaningful P/E');
  assert.equal(loss.peg, undefined);
  assert.equal(ratios({ ...EXAMPLE, revenue: 0 }).grossMargin, undefined, 'no dividing by zero');
});

test('DCF: present value of the flows plus a terminal value', () => {
  const r = dcf({ fcf: 100, growth: 0, years: 1, terminalGrowth: 0, discount: 0.1, netDebt: 0, shares: 1 })!;
  // A flat 100 a year forever at 10% is worth 1000.
  near(r.enterprise, 1000, 1e-6);
  const g = dcf({ fcf: 250, growth: 0.1, years: 5, fadeYears: 5, terminalGrowth: 0.025, discount: 0.09, netDebt: 300, shares: 100 })!;
  assert.equal(g.flows.length, 10);
  near(g.flows[0].fcf, 275);
  assert.ok(g.flows[9].fcf / g.flows[8].fcf - 1 < 0.04, 'growth fades towards the terminal rate');
  near(g.perShare, (g.enterprise - 300) / 100);
  assert.equal(dcf({ fcf: 1, growth: 0, years: 1, terminalGrowth: 0.1, discount: 0.08, netDebt: 0, shares: 1 }), undefined, 'needs discount > terminal growth');
});

test('risk: position size, reward-to-risk, recovery and expectancy', () => {
  const p = positionSize({ account: 10000, riskPct: 0.01, entry: 50, stop: 48, target: 56 })!;
  assert.equal(p.riskAmount, 100);
  assert.equal(p.shares, 50);
  assert.equal(p.positionValue, 2500);
  assert.equal(p.rewardRisk, 3);
  assert.equal(p.breakEvenWinRate, 0.25);
  const short = positionSize({ account: 10000, riskPct: 0.02, entry: 50, stop: 55, target: 40 })!;
  assert.equal(short.long, false);
  assert.equal(short.shares, 40);
  assert.equal(short.rewardRisk, 2);
  assert.equal(positionSize({ account: 10000, riskPct: 0.01, entry: 50, stop: 50 }), undefined);
  near(recoveryNeeded(0.5), 1);
  near(recoveryNeeded(0.2), 0.25);
  near(expectancy(0.4, 300, -100), 60);
});
