import type { StockCandle } from './stockQuoteService';

// Risk, return and income math for Investments > Stocks > Research. Pure functions over daily
// candles so they can be tested without the network. Conventions:
// - 252 trading days a year; returns are simple daily returns, annualised by ×252 (mean) and ×√252 (spread).
// - Rates (risk-free, borrowing, market premium) are annual decimals, e.g. 0.04 for 4%.
// - Returns, volatility and drawdowns use Yahoo's dividend-adjusted closes (total return) when
//   the bars carry them; price levels and the 200-day average use the traded price.

const YEAR_DAYS = 252;
const DAY_MS = 86_400_000;

// ------------------------------------------------------------------------------------ basics

// Normal CDF via the Abramowitz-Stegun 7.1.26 erf approximation (error < 1.5e-7).
export function normCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

const mean = (values: readonly number[]) => (values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0);
const sampleSd = (values: readonly number[]) => {
  if (values.length < 2) return 0;
  const m = mean(values);
  return Math.sqrt(values.reduce((s, v) => s + (v - m) ** 2, 0) / (values.length - 1));
};
const quantile = (sorted: readonly number[], q: number) => {
  if (!sorted.length) return NaN;
  const position = (sorted.length - 1) * q;
  const low = Math.floor(position), high = Math.ceil(position);
  return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
};

const dayKey = (timestamp: number) => new Date(timestamp).toISOString().slice(0, 10);

// One close per calendar day (the last), oldest first, dropping bad bars. `close` is the
// dividend-adjusted close when the bars carry one (so returns are total returns - without it a
// bond or cash ETF looks like it earns nothing); `price` is always the traded price. A bar missing
// its adjusted close borrows the nearest earlier bar's adjustment factor; if most bars lack one,
// the series stays unadjusted.
export function dailyCloses(candles: readonly StockCandle[]): Array<{ day: string; t: number; close: number; price: number }> {
  const byDay = new Map<string, StockCandle>();
  for (const candle of candles) {
    if (!Number.isFinite(candle.close) || candle.close <= 0 || !Number.isFinite(candle.timestamp)) continue;
    byDay.set(dayKey(candle.timestamp), candle);
  }
  const sorted = [...byDay.entries()].sort((a, b) => a[1].timestamp - b[1].timestamp);
  const hasAdj = (c: StockCandle) => c.adjClose !== undefined && Number.isFinite(c.adjClose) && c.adjClose > 0;
  const adjusted = sorted.length > 0 && sorted.filter(([, c]) => hasAdj(c)).length >= sorted.length * 0.9;
  let factor = adjusted ? (sorted.find(([, c]) => hasAdj(c))![1].adjClose! / sorted.find(([, c]) => hasAdj(c))![1].close) : 1;
  return sorted.map(([day, c]) => {
    if (adjusted && hasAdj(c)) factor = c.adjClose! / c.close;
    return { day, t: c.timestamp, close: adjusted ? c.close * factor : c.close, price: c.close };
  });
}

// Daily returns of the asset and benchmark on the days both traded. Markets in different time
// zones trade at different hours, so same-day returns understate their link; `weekly` compounds
// both into Friday-to-Friday returns, which is the usual fix for an Asian stock against a US index.
export function alignedReturns(asset: readonly StockCandle[], bench: readonly StockCandle[], weekly = false) {
  const a = dailyCloses(asset), b = new Map(dailyCloses(bench).map(point => [point.day, point.close]));
  const common = a.filter(point => b.has(point.day)).map(point => ({ day: point.day, t: point.t, a: point.close, b: b.get(point.day)! }));
  const sampled = weekly ? weeklySample(common) : common;
  const assetReturns: number[] = [], benchReturns: number[] = [];
  for (let i = 1; i < sampled.length; i++) {
    assetReturns.push(sampled[i].a / sampled[i - 1].a - 1);
    benchReturns.push(sampled[i].b / sampled[i - 1].b - 1);
  }
  return { assetReturns, benchReturns, periodsPerYear: weekly ? 52 : YEAR_DAYS };
}

// Last observation of each ISO week (weeks keyed by the Monday they start on).
function weeklySample<T extends { t: number }>(points: readonly T[]): T[] {
  const byWeek = new Map<number, T>();
  for (const point of points) {
    const date = new Date(point.t);
    const monday = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) - ((date.getUTCDay() + 6) % 7) * DAY_MS;
    byWeek.set(monday, point);
  }
  return [...byWeek.values()];
}

// ------------------------------------------------------------------------------------ risk metrics

export interface RiskInputs {
  riskFree: number; // annual, e.g. 0.04
  marketPremium: number; // expected market return above cash, annual, e.g. 0.05
  weekly?: boolean; // measure beta/correlation on weekly returns (different-time-zone benchmark)
}

export type RiskLevel = 'Low' | 'Medium' | 'High';

export interface RiskMetrics {
  observations: number;
  years: number;
  price: number;
  return1y?: number; // last ~252 sessions
  return3m?: number;
  cagr?: number; // whole window, compounded
  volatility: number; // annualised
  downsideVol: number;
  sharpe?: number; // (return - cash) / volatility
  sortino?: number;
  beta?: number; // vs benchmark
  correlation?: number;
  alpha?: number; // Jensen's alpha, annualised: return beyond what beta to the benchmark explains
  maxDrawdown: number; // ≤ 0, worst peak-to-trough
  drawdownNow: number; // ≤ 0, below the window's peak today
  var95: number; // 1-day 95% historical value at risk, as a negative return
  cvar95: number; // average of the days beyond it
  momentum?: number; // 12-1 month return: skips the last month, a standard momentum measure
  aboveMa200?: boolean;
  vsMa200?: number;
  expectedReturn?: number; // CAPM: cash + beta × market premium
  lossProbability1y?: number; // chance the 1-year return is negative, lognormal from expected return and volatility
  range1y?: { low: number; high: number }; // ~68% (±1σ) one-year return range
  riskLevel: RiskLevel;
}

export function riskLevelFor(volatility: number, maxDrawdown: number, beta?: number): RiskLevel {
  if (volatility > 0.35 || maxDrawdown < -0.45 || (beta !== undefined && beta > 1.6)) return 'High';
  if (volatility < 0.18 && maxDrawdown > -0.25 && (beta === undefined || beta < 1.1)) return 'Low';
  return 'Medium';
}

export function riskMetrics(asset: readonly StockCandle[], bench: readonly StockCandle[] | null, inputs: RiskInputs): RiskMetrics | null {
  const closes = dailyCloses(asset);
  if (closes.length < 60) return null; // under ~3 months, the figures mean little
  const values = closes.map(point => point.close); // total-return series when adjusted
  const prices = closes.map(point => point.price); // traded prices, for price levels and the 200-day average
  const returns = values.slice(1).map((v, i) => v / values[i] - 1);
  const rfDaily = inputs.riskFree / YEAR_DAYS;
  const avg = mean(returns), sd = sampleSd(returns);
  const downside = Math.sqrt(returns.reduce((s, r) => s + Math.min(r - rfDaily, 0) ** 2, 0) / returns.length);
  const years = (closes[closes.length - 1].t - closes[0].t) / (365.25 * DAY_MS);
  const last = values[values.length - 1];
  const price = prices[prices.length - 1];

  let peak = -Infinity, maxDrawdown = 0;
  for (const v of values) { peak = Math.max(peak, v); maxDrawdown = Math.min(maxDrawdown, v / peak - 1); }
  const sortedReturns = [...returns].sort((x, y) => x - y);
  const var95 = quantile(sortedReturns, 0.05);
  const tail = sortedReturns.filter(r => r <= var95);

  const back = (sessions: number) => (values.length > sessions ? values[values.length - 1 - sessions] : undefined);
  const yearAgo = back(YEAR_DAYS), quarterAgo = back(63), monthAgo = back(21);
  const ma200 = prices.length >= 200 ? mean(prices.slice(-200)) : undefined;

  const metrics: RiskMetrics = {
    observations: returns.length,
    years,
    price,
    return1y: yearAgo ? last / yearAgo - 1 : undefined,
    return3m: quarterAgo ? last / quarterAgo - 1 : undefined,
    cagr: years > 0.25 ? (last / values[0]) ** (1 / years) - 1 : undefined,
    volatility: sd * Math.sqrt(YEAR_DAYS),
    downsideVol: downside * Math.sqrt(YEAR_DAYS),
    sharpe: sd > 0 ? ((avg - rfDaily) / sd) * Math.sqrt(YEAR_DAYS) : undefined,
    sortino: downside > 0 ? ((avg - rfDaily) / downside) * Math.sqrt(YEAR_DAYS) : undefined,
    maxDrawdown,
    drawdownNow: last / Math.max(...values) - 1,
    var95,
    cvar95: tail.length ? mean(tail) : var95,
    momentum: yearAgo && monthAgo ? monthAgo / yearAgo - 1 : undefined,
    aboveMa200: ma200 ? price > ma200 : undefined,
    vsMa200: ma200 ? price / ma200 - 1 : undefined,
    riskLevel: 'Medium',
  };

  if (bench && bench.length) {
    const { assetReturns, benchReturns, periodsPerYear } = alignedReturns(asset, bench, inputs.weekly);
    if (assetReturns.length >= 20) {
      const ma = mean(assetReturns), mb = mean(benchReturns);
      let cov = 0, varB = 0, varA = 0;
      for (let i = 0; i < assetReturns.length; i++) {
        cov += (assetReturns[i] - ma) * (benchReturns[i] - mb);
        varB += (benchReturns[i] - mb) ** 2;
        varA += (assetReturns[i] - ma) ** 2;
      }
      if (varB > 0) {
        const beta = cov / varB;
        const rfPeriod = inputs.riskFree / periodsPerYear;
        metrics.beta = beta;
        metrics.correlation = varA > 0 ? cov / Math.sqrt(varA * varB) : undefined;
        metrics.alpha = ((ma - rfPeriod) - beta * (mb - rfPeriod)) * periodsPerYear;
      }
    }
  }

  // Forward-looking: CAPM needs a beta. Without a benchmark, fall back to the market premium
  // scaled by volatility relative to a ~16% market (a crude beta proxy).
  const betaForExpectation = metrics.beta ?? metrics.volatility / 0.16;
  const expected = inputs.riskFree + Math.max(0, betaForExpectation) * inputs.marketPremium;
  metrics.expectedReturn = expected;
  const sigma = metrics.volatility;
  if (sigma > 0) {
    const logMean = Math.log(1 + expected) - (sigma * sigma) / 2;
    metrics.lossProbability1y = normCdf(-logMean / sigma);
    metrics.range1y = { low: Math.exp(logMean - sigma) - 1, high: Math.exp(logMean + sigma) - 1 };
  }
  metrics.riskLevel = riskLevelFor(metrics.volatility, maxDrawdown, metrics.beta);
  return metrics;
}

// Cross-sectional score 0-100 within one scan: the average percentile of Sharpe, alpha, momentum
// and drawdown (shallower is better). Missing values count as the median. It ranks, it doesn't predict.
export function opportunityScores(rows: ReadonlyArray<RiskMetrics | null>): Array<number | undefined> {
  const factors: Array<(m: RiskMetrics) => number | undefined> = [m => m.sharpe, m => m.alpha, m => m.momentum, m => m.maxDrawdown];
  const percentiles = factors.map(read => {
    const present = rows.map(m => (m ? read(m) : undefined));
    const sorted = present.filter((v): v is number => v !== undefined && Number.isFinite(v)).sort((a, b) => a - b);
    return present.map(v => {
      if (v === undefined || !Number.isFinite(v) || sorted.length < 2) return 0.5;
      const below = sorted.filter(x => x < v).length, equal = sorted.filter(x => x === v).length;
      return (below + (equal - 1) / 2) / (sorted.length - 1);
    });
  });
  return rows.map((m, i) => (m ? Math.round((percentiles.reduce((s, p) => s + p[i], 0) / factors.length) * 100) : undefined));
}

// ------------------------------------------------------------------------------------ market pulse

export type MarketRegime = 'Uptrend' | 'Correction' | 'Downtrend';

export interface MarketPulse {
  regime: MarketRegime;
  price: number;
  vsMa200?: number;
  return1m?: number;
  return3m?: number;
  return1y?: number;
  drawdownNow: number;
  vol30: number; // last 30 sessions, annualised
  vol1y: number;
  stress: 'Calm' | 'Normal' | 'Stressed';
}

export function marketPulse(candles: readonly StockCandle[]): MarketPulse | null {
  const values = dailyCloses(candles).map(point => point.price); // traded prices: the trend and highs people see on a chart
  if (values.length < 60) return null;
  const price = values[values.length - 1];
  const back = (n: number) => (values.length > n ? price / values[values.length - 1 - n] - 1 : undefined);
  const returns = values.slice(1).map((v, i) => v / values[i] - 1);
  const vol30 = sampleSd(returns.slice(-30)) * Math.sqrt(YEAR_DAYS);
  const vol1y = sampleSd(returns.slice(-YEAR_DAYS)) * Math.sqrt(YEAR_DAYS);
  const ma200 = values.length >= 200 ? mean(values.slice(-200)) : undefined;
  const window = values.slice(-YEAR_DAYS);
  const drawdownNow = price / Math.max(...window) - 1;
  const vsMa200 = ma200 ? price / ma200 - 1 : undefined;
  const regime: MarketRegime = vsMa200 !== undefined && vsMa200 < 0 && drawdownNow < -0.1 ? 'Downtrend'
    : drawdownNow < -0.05 || (vsMa200 !== undefined && vsMa200 < 0) ? 'Correction' : 'Uptrend';
  const ratio = vol1y > 0 ? vol30 / vol1y : 1;
  return {
    regime, price, vsMa200, drawdownNow, vol30, vol1y,
    return1m: back(21), return3m: back(63), return1y: back(YEAR_DAYS),
    stress: ratio > 1.3 || vol30 > 0.3 ? 'Stressed' : ratio < 0.8 ? 'Calm' : 'Normal',
  };
}

// ------------------------------------------------------------------------------------ leverage

export interface LeverageInputs {
  expectedReturn: number; // the asset's expected annual return
  volatility: number; // the asset's annual volatility
  borrowRate: number; // margin interest, annual
  maintenance: number; // maintenance margin as a share of position value, e.g. 0.25
  horizonYears: number;
}

export interface LeverageScenario {
  leverage: number;
  expectedReturn: number; // on your own money, before volatility drag
  growthRate: number; // expected compound growth: return minus half the variance
  volatility: number;
  marginCallDrop?: number; // how far the asset must fall (from entry) to trigger a margin call
  wipeoutDrop?: number; // fall that loses all your money
  marginCallProbability?: number; // chance of touching the margin-call price within the horizon (GBM)
  openable: boolean; // false when the leverage already breaches maintenance at entry
}

// A fall of d from entry leaves equity E(1 - L·d) on a position worth L·E(1 - d). A margin call
// comes when equity / position < m, i.e. d > (1/L - m) / (1 - m).
export const marginCallDrop = (leverage: number, maintenance: number) =>
  leverage <= 1 ? undefined : (1 / leverage - maintenance) / (1 - maintenance);

// Chance a geometric Brownian motion with annual drift mu and volatility sigma falls to
// `level` × its start (level < 1) at any time within T years: the reflection-principle formula
// for the running minimum of a Brownian motion with drift ν = mu - σ²/2.
export function barrierHitProbability(level: number, mu: number, sigma: number, years: number): number {
  if (level >= 1) return 1;
  if (level <= 0 || sigma <= 0 || years <= 0) return 0;
  const b = Math.log(level), nu = mu - (sigma * sigma) / 2, s = sigma * Math.sqrt(years);
  const p = normCdf((b - nu * years) / s) + Math.exp((2 * nu * b) / (sigma * sigma)) * normCdf((b + nu * years) / s);
  return Math.min(1, Math.max(0, p));
}

export function leverageScenarios(inputs: LeverageInputs, leverages: readonly number[] = [1, 1.25, 1.5, 2, 3]): LeverageScenario[] {
  const { expectedReturn: mu, volatility: sigma, borrowRate, maintenance, horizonYears } = inputs;
  return leverages.map(leverage => {
    const expected = leverage * mu - (leverage - 1) * borrowRate;
    const vol = leverage * sigma;
    const callDrop = marginCallDrop(leverage, maintenance);
    const openable = callDrop === undefined || callDrop > 0;
    return {
      leverage,
      expectedReturn: expected,
      growthRate: expected - (vol * vol) / 2,
      volatility: vol,
      marginCallDrop: callDrop,
      wipeoutDrop: leverage > 1 ? 1 / leverage : undefined,
      marginCallProbability: callDrop === undefined ? undefined : openable ? barrierHitProbability(1 - callDrop, mu, sigma, horizonYears) : 1,
      openable,
    };
  });
}

// Kelly leverage for a lognormal asset: (mu - r) / σ². Full Kelly maximises long-run growth but
// with brutal swings; half of it keeps ~75% of the growth with half the volatility.
export const kellyLeverage = (expectedReturn: number, volatility: number, borrowRate: number) =>
  volatility > 0 ? (expectedReturn - borrowRate) / (volatility * volatility) : undefined;

export interface LeverageBacktest {
  leverage: number;
  windows: number; // rolling holding periods tested
  medianReturn: number;
  worstReturn: number;
  bestReturn: number;
  marginCallRate: number; // share of windows that hit a margin call at some point
  wipeoutRate: number; // share where equity reached zero
}

// Buy-and-hold on margin over every rolling window of `holdDays` sessions (stepped by `step`):
// borrow (L-1) per 1 of equity, interest accrues daily, no top-ups. A window that hits
// maintenance is counted as a margin call; its result is still followed to the end unless wiped out.
export function leverageBacktest(candles: readonly StockCandle[], leverage: number, borrowRate: number, maintenance: number, holdDays = YEAR_DAYS, step = 5): LeverageBacktest | null {
  const values = dailyCloses(candles).map(point => point.close);
  if (values.length < holdDays + 1) return null;
  const results: number[] = [];
  let calls = 0, wipeouts = 0;
  const dailyRate = borrowRate / YEAR_DAYS;
  for (let start = 0; start + holdDays < values.length; start += step) {
    const shares = leverage / values[start];
    let loan = leverage - 1, called = false, wiped = false, equity = 1;
    for (let i = start + 1; i <= start + holdDays; i++) {
      loan *= 1 + dailyRate;
      const position = shares * values[i];
      equity = position - loan;
      if (equity <= 0) { wiped = true; equity = 0; break; }
      if (leverage > 1 && equity / position < maintenance) called = true;
    }
    results.push(equity - 1);
    if (called) calls++;
    if (wiped) wipeouts++;
  }
  const sorted = [...results].sort((a, b) => a - b);
  return {
    leverage,
    windows: results.length,
    medianReturn: quantile(sorted, 0.5),
    worstReturn: sorted[0],
    bestReturn: sorted[sorted.length - 1],
    marginCallRate: calls / results.length,
    wipeoutRate: wipeouts / results.length,
  };
}

// ------------------------------------------------------------------------------------ options

export interface OptionContract {
  strike: number;
  bid: number | null;
  ask: number | null;
  last: number | null;
  iv: number | null; // implied volatility, annual decimal
  volume: number | null;
  openInterest: number | null;
}

// Black-Scholes with a continuous dividend yield q. T in years.
export function blackScholes(type: 'Call' | 'Put', spot: number, strike: number, years: number, rate: number, sigma: number, q = 0) {
  if (!(spot > 0 && strike > 0 && years > 0 && sigma > 0)) return null;
  const s = sigma * Math.sqrt(years);
  const d1 = (Math.log(spot / strike) + (rate - q + (sigma * sigma) / 2) * years) / s;
  const d2 = d1 - s;
  const df = Math.exp(-rate * years), dq = Math.exp(-q * years);
  const price = type === 'Call'
    ? spot * dq * normCdf(d1) - strike * df * normCdf(d2)
    : strike * df * normCdf(-d2) - spot * dq * normCdf(-d1);
  return {
    price,
    delta: type === 'Call' ? dq * normCdf(d1) : dq * (normCdf(d1) - 1),
    probabilityItm: type === 'Call' ? normCdf(d2) : normCdf(-d2), // risk-neutral chance of finishing in the money
  };
}

// Mid of bid/ask when both quote; otherwise the last trade. Null when there's nothing usable.
export function contractMid(contract: OptionContract): number | null {
  if (contract.bid !== null && contract.ask !== null && contract.bid > 0 && contract.ask >= contract.bid) return (contract.bid + contract.ask) / 2;
  return contract.last !== null && contract.last > 0 ? contract.last : null;
}

export interface IncomeIdea {
  strategy: 'Cash-secured put' | 'Covered call';
  strike: number;
  premium: number; // per share
  spreadPct?: number; // (ask - bid) / mid: wide spreads cost you on the way in and out
  distance: number; // strike vs spot: negative = below
  yieldOnCapital: number; // premium / capital tied up (strike for a put, spot for a call)
  annualizedYield: number; // simple, × 365 / days
  breakEven: number; // put: strike - premium; call: spot - premium
  maxProfit: number; // per share
  assignmentProbability?: number; // put assigned / call called away, from the contract's implied volatility
  profitProbability?: number; // finishing above break-even (put) / above it (call)
  iv?: number;
  delta?: number;
  openInterest: number | null;
  sweetSpot: boolean; // |delta| 0.15-0.30: the common income zone, some premium without a coin-flip assignment
}

export function incomeIdeas(
  strategy: IncomeIdea['strategy'],
  contracts: readonly OptionContract[],
  spot: number,
  daysToExpiry: number,
  rate: number,
): IncomeIdea[] {
  const years = daysToExpiry / 365;
  if (!(spot > 0) || !(years > 0)) return [];
  const isPut = strategy === 'Cash-secured put';
  return contracts
    .filter(c => (isPut ? c.strike < spot : c.strike > spot) && c.strike > 0)
    .flatMap(c => {
      const premium = contractMid(c);
      if (premium === null) return [];
      const capital = isPut ? c.strike : spot;
      const breakEven = isPut ? c.strike - premium : spot - premium;
      const iv = c.iv !== null && c.iv > 0.01 ? c.iv : undefined;
      const greeks = iv ? blackScholes(isPut ? 'Put' : 'Call', spot, c.strike, years, rate, iv) : null;
      const profitGreeks = iv && breakEven > 0 ? blackScholes('Put', spot, breakEven, years, rate, iv) : null;
      const spreadPct = c.bid !== null && c.ask !== null && c.bid > 0 && c.ask >= c.bid ? (c.ask - c.bid) / premium : undefined;
      const delta = greeks?.delta;
      const idea: IncomeIdea = {
        strategy,
        strike: c.strike,
        premium,
        spreadPct,
        distance: c.strike / spot - 1,
        yieldOnCapital: premium / capital,
        annualizedYield: (premium / capital) * (365 / daysToExpiry),
        breakEven,
        maxProfit: isPut ? premium : c.strike - spot + premium,
        assignmentProbability: greeks?.probabilityItm,
        // Put: profit if the stock ends above break-even = 1 - P(below break-even).
        // Covered call: profit if it ends above spot - premium, the same expression.
        profitProbability: profitGreeks ? 1 - profitGreeks.probabilityItm : undefined,
        iv,
        delta,
        openInterest: c.openInterest,
        sweetSpot: delta !== undefined && Math.abs(delta) >= 0.15 && Math.abs(delta) <= 0.3,
      };
      return [idea];
    })
    .sort((a, b) => (isPut ? b.strike - a.strike : a.strike - b.strike));
}
