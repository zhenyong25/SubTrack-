import type { StockCandle } from './stockQuoteService';
import { averageSeries } from './tickerTechnicalService';
import { bollingerSeries, macdSeries, rsiSeries } from './indicatorMath';

// A small, honest daily backtester for the Learn tab's quant lab and strategy coach.
// Rules decide a target position (in or out) from each day's close using only data up to that
// close; the trade fills at the NEXT day's open, paying `costBps` each way. Long-only, all-in,
// fractional shares, prices not adjusted for dividends (so buy-and-hold is understated a little).

export type StrategyId = 'sma-cross' | 'macd' | 'momentum' | 'breakout' | 'rsi-revert' | 'bollinger-revert';
export type Params = Record<string, number>;
export interface ParamSpec { key: string; label: string; min: number; max: number; step: number; value: number; toggle?: boolean }
export interface StrategySpec {
  id: StrategyId;
  name: string;
  family: 'Trend following' | 'Momentum' | 'Mean reversion';
  idea: string;
  rules: (p: Params) => string[];
  params: ParamSpec[];
  warmup: (p: Params) => number;
}

export const STRATEGIES: StrategySpec[] = [
  {
    id: 'sma-cross', name: 'Moving-average crossover', family: 'Trend following',
    idea: 'Trends persist: be invested while the short-term average is above the long-term one.',
    rules: p => [`Buy when the ${p.fast}-day SMA closes above the ${p.slow}-day SMA.`, 'Sell when it closes back below.'],
    params: [{ key: 'fast', label: 'Fast SMA', min: 5, max: 100, step: 5, value: 50 }, { key: 'slow', label: 'Slow SMA', min: 20, max: 300, step: 10, value: 200 }],
    warmup: p => p.slow,
  },
  {
    id: 'macd', name: 'MACD crossover', family: 'Momentum',
    idea: 'Ride momentum: be invested while MACD is above its signal line.',
    rules: p => [`Buy when MACD (${p.fast}, ${p.slow}) closes above its ${p.signal}-day signal line.`, 'Sell when it closes below.'],
    params: [{ key: 'fast', label: 'Fast EMA', min: 3, max: 30, step: 1, value: 12 }, { key: 'slow', label: 'Slow EMA', min: 10, max: 60, step: 1, value: 26 }, { key: 'signal', label: 'Signal EMA', min: 3, max: 20, step: 1, value: 9 }],
    warmup: p => p.slow + p.signal,
  },
  {
    id: 'momentum', name: 'Time-series momentum', family: 'Momentum',
    idea: 'What went up over the past year tends to keep going: hold only while the trailing return is positive.',
    rules: p => [`Hold while the price is above where it was ${p.lookback} trading days ago.`, 'Go to cash when it is below.'],
    params: [{ key: 'lookback', label: 'Lookback (days)', min: 20, max: 300, step: 10, value: 250 }],
    warmup: p => p.lookback,
  },
  {
    id: 'breakout', name: 'Channel breakout', family: 'Trend following',
    idea: 'Buy strength: a close above the recent range often starts a run. The classic rule of 1980s trend followers.',
    rules: p => [`Buy when the close is above the highest high of the previous ${p.entry} days.`, `Sell when the close is below the lowest low of the previous ${p.exit} days.`],
    params: [{ key: 'entry', label: 'Entry channel', min: 10, max: 120, step: 5, value: 55 }, { key: 'exit', label: 'Exit channel', min: 5, max: 60, step: 5, value: 20 }],
    warmup: p => Math.max(p.entry, p.exit),
  },
  {
    id: 'rsi-revert', name: 'RSI pullback', family: 'Mean reversion',
    idea: 'Short, sharp dips inside an uptrend tend to bounce: buy when a fast RSI is very low.',
    rules: p => [`Buy when RSI(${p.period}) closes below ${p.entry}${p.filter ? ' and the price is above its 200-day SMA' : ''}.`, `Sell when RSI(${p.period}) closes above ${p.exit}.`],
    params: [{ key: 'period', label: 'RSI period', min: 2, max: 14, step: 1, value: 2 }, { key: 'entry', label: 'Buy below', min: 5, max: 40, step: 1, value: 10 }, { key: 'exit', label: 'Sell above', min: 40, max: 90, step: 5, value: 70 }, { key: 'filter', label: 'Only above the 200-day SMA', min: 0, max: 1, step: 1, value: 1, toggle: true }],
    warmup: p => Math.max(p.period + 1, p.filter ? 200 : 0),
  },
  {
    id: 'bollinger-revert', name: 'Bollinger Band bounce', family: 'Mean reversion',
    idea: 'A close outside the lower band is stretched: buy it and take profit back at the average.',
    rules: p => [`Buy when the close is below the lower band (${p.period}-day SMA − ${p.k} standard deviations).`, `Sell when the close is back above the ${p.period}-day SMA.`],
    params: [{ key: 'period', label: 'Period', min: 10, max: 50, step: 1, value: 20 }, { key: 'k', label: 'Band width (σ)', min: 1, max: 3, step: 0.25, value: 2 }],
    warmup: p => p.period,
  },
];

export const strategyById = (id: StrategyId) => STRATEGIES.find(s => s.id === id)!;
export const defaultParams = (id: StrategyId): Params => Object.fromEntries(strategyById(id).params.map(p => [p.key, p.value]));

type Ohlc = Pick<StockCandle, 'open' | 'high' | 'low' | 'close'>;

// 1 = be invested after this close, 0 = be in cash. Only data up to bar i is read for target i.
export function strategyTargets(id: StrategyId, p: Params, bars: readonly Ohlc[]): Array<0 | 1> {
  const closes = bars.map(b => b.close);
  const n = bars.length;
  const out: Array<0 | 1> = Array(n).fill(0);
  if (id === 'sma-cross') {
    if (!(p.fast < p.slow)) throw new Error('The fast average must be shorter than the slow one.');
    const fast = averageSeries(closes, p.fast, 'SMA'), slow = averageSeries(closes, p.slow, 'SMA');
    for (let i = 0; i < n; i++) out[i] = fast[i] !== null && slow[i] !== null && fast[i]! > slow[i]! ? 1 : 0;
  } else if (id === 'macd') {
    macdSeries(closes, p.fast, p.slow, p.signal).forEach((pt, i) => { out[i] = pt.histogram !== null && pt.histogram > 0 ? 1 : 0; });
  } else if (id === 'momentum') {
    for (let i = p.lookback; i < n; i++) out[i] = closes[i] > closes[i - p.lookback] ? 1 : 0;
  } else if (id === 'breakout') {
    let state: 0 | 1 = 0;
    for (let i = Math.max(p.entry, p.exit); i < n; i++) {
      if (!state) { let hi = -Infinity; for (let j = i - p.entry; j < i; j++) hi = Math.max(hi, bars[j].high); if (closes[i] > hi) state = 1; }
      else { let lo = Infinity; for (let j = i - p.exit; j < i; j++) lo = Math.min(lo, bars[j].low); if (closes[i] < lo) state = 0; }
      out[i] = state;
    }
  } else if (id === 'rsi-revert') {
    const rsi = rsiSeries(closes, p.period);
    const trend = p.filter ? averageSeries(closes, 200, 'SMA') : [];
    let state: 0 | 1 = 0;
    for (let i = 0; i < n; i++) {
      const r = rsi[i];
      if (r !== null) {
        if (!state && r < p.entry && (!p.filter || (trend[i] !== null && closes[i] > trend[i]!))) state = 1;
        else if (state && r > p.exit) state = 0;
      }
      out[i] = state;
    }
  } else if (id === 'bollinger-revert') {
    const bands = bollingerSeries(closes, p.period, p.k);
    let state: 0 | 1 = 0;
    for (let i = 0; i < n; i++) {
      const b = bands[i];
      if (b.lower !== null) {
        if (!state && closes[i] < b.lower) state = 1;
        else if (state && closes[i] > b.middle!) state = 0;
      }
      out[i] = state;
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------ the engine

export interface BacktestRow { t: number; equity: number; bench: number; drawdown: number; benchDrawdown: number; invested: boolean }
export interface BacktestTrade { entryIndex: number; entryT: number; entryPrice: number; exitIndex?: number; exitT?: number; exitPrice?: number; returnPct: number; open: boolean; days: number }
export interface Stats {
  totalReturn: number; cagr?: number; volatility?: number; sharpe?: number; sortino?: number;
  maxDrawdown: number; calmar?: number; years: number;
}
export interface TradeStats { trades: number; winRate?: number; avgTrade?: number; avgWin?: number; avgLoss?: number; profitFactor?: number; exposure: number; avgDays?: number }
export interface BacktestResult { rows: BacktestRow[]; trades: BacktestTrade[]; stats: Stats; bench: Stats; tradeStats: TradeStats; start: number }

const DAY = 86_400_000;

// Annualised from daily returns: 252 trading days; risk-free rate taken as 0 to keep it simple.
export function seriesStats(values: readonly number[], times: readonly number[]): Stats {
  const n = values.length;
  const totalReturn = n ? values[n - 1] / values[0] - 1 : 0;
  const years = n > 1 ? (times[n - 1] - times[0]) / (365.25 * DAY) : 0;
  const returns: number[] = [];
  for (let i = 1; i < n; i++) returns.push(values[i] / values[i - 1] - 1);
  const mean = returns.length ? returns.reduce((s, r) => s + r, 0) / returns.length : 0;
  const sd = returns.length > 1 ? Math.sqrt(returns.reduce((s, r) => s + (r - mean) ** 2, 0) / (returns.length - 1)) : 0;
  const downside = returns.length ? Math.sqrt(returns.reduce((s, r) => s + Math.min(r, 0) ** 2, 0) / returns.length) : 0;
  let peak = -Infinity, maxDrawdown = 0;
  for (const v of values) { peak = Math.max(peak, v); maxDrawdown = Math.min(maxDrawdown, v / peak - 1); }
  const cagr = years > 0.05 && values[0] > 0 ? (values[n - 1] / values[0]) ** (1 / years) - 1 : undefined;
  return {
    totalReturn, years, maxDrawdown, cagr,
    volatility: returns.length > 1 ? sd * Math.sqrt(252) : undefined,
    sharpe: sd > 0 ? (mean / sd) * Math.sqrt(252) : undefined,
    sortino: downside > 0 ? (mean / downside) * Math.sqrt(252) : undefined,
    calmar: cagr !== undefined && maxDrawdown < 0 ? cagr / -maxDrawdown : undefined,
  };
}

export function tradeStats(trades: readonly BacktestTrade[], rows: readonly BacktestRow[]): TradeStats {
  const done = trades.filter(t => !t.open);
  const wins = done.filter(t => t.returnPct > 0), losses = done.filter(t => t.returnPct <= 0);
  const sum = (list: readonly BacktestTrade[]) => list.reduce((s, t) => s + t.returnPct, 0);
  const gross = sum(wins), lost = -sum(losses);
  return {
    trades: done.length,
    winRate: done.length ? wins.length / done.length : undefined,
    avgTrade: done.length ? sum(done) / done.length : undefined,
    avgWin: wins.length ? gross / wins.length : undefined,
    avgLoss: losses.length ? -lost / losses.length : undefined,
    profitFactor: lost > 0 ? gross / lost : undefined,
    exposure: rows.length > 1 ? rows.slice(1).filter(r => r.invested).length / (rows.length - 1) : 0,
    avgDays: done.length ? done.reduce((s, t) => s + t.days, 0) / done.length : undefined,
  };
}

export function backtest(bars: readonly StockCandle[], targets: readonly (0 | 1)[], options: { warmup: number; costBps?: number; cash?: number }): BacktestResult {
  const cost = (options.costBps ?? 5) / 10_000;
  const startCash = options.cash ?? 10_000;
  const start = Math.max(0, options.warmup - 1);
  if (bars.length - start < 3) throw new Error('Not enough price history for these settings. Pick a longer period or shorter lookbacks.');
  let cash = startCash, shares = 0, position: 0 | 1 = 0;
  const benchShares = (startCash * (1 - cost)) / bars[start + 1].open;
  const trades: BacktestTrade[] = [];
  const rows: BacktestRow[] = [{ t: bars[start].timestamp, equity: startCash, bench: startCash, drawdown: 0, benchDrawdown: 0, invested: false }];
  let peak = startCash, benchPeak = startCash;
  for (let j = start + 1; j < bars.length; j++) {
    const want = targets[j - 1];
    const open = bars[j].open;
    if (want !== position) {
      if (want) {
        shares = (cash * (1 - cost)) / open;
        trades.push({ entryIndex: j, entryT: bars[j].timestamp, entryPrice: open, returnPct: -cost, open: true, days: 0 });
        cash = 0;
      } else {
        cash = shares * open * (1 - cost);
        const trade = trades[trades.length - 1];
        trade.exitIndex = j; trade.exitT = bars[j].timestamp; trade.exitPrice = open; trade.open = false;
        trade.returnPct = (open * (1 - cost)) / (trade.entryPrice / (1 - cost)) - 1;
        trade.days = Math.round((trade.exitT - trade.entryT) / DAY);
        shares = 0;
      }
      position = want;
    }
    const equity = cash + shares * bars[j].close;
    const bench = benchShares * bars[j].close;
    peak = Math.max(peak, equity); benchPeak = Math.max(benchPeak, bench);
    rows.push({ t: bars[j].timestamp, equity, bench, drawdown: equity / peak - 1, benchDrawdown: bench / benchPeak - 1, invested: shares > 0 });
  }
  const last = trades[trades.length - 1];
  if (last?.open) {
    const close = bars[bars.length - 1].close;
    last.returnPct = close / (last.entryPrice / (1 - cost)) - 1;
    last.days = Math.round((bars[bars.length - 1].timestamp - last.entryT) / DAY);
  }
  const times = rows.map(r => r.t);
  return {
    rows, trades, start,
    stats: seriesStats(rows.map(r => r.equity), times),
    bench: seriesStats(rows.map(r => r.bench), times),
    tradeStats: tradeStats(trades, rows),
  };
}

export function runStrategy(id: StrategyId, params: Params, bars: readonly StockCandle[], costBps = 5) {
  const targets = strategyTargets(id, params, bars);
  return { targets, result: backtest(bars, targets, { warmup: strategyById(id).warmup(params), costBps }) };
}

// Stats for part of a run: the in-sample (first `split`) and out-of-sample (rest) periods.
export function splitStats(rows: readonly BacktestRow[], split = 0.7) {
  const cut = Math.max(1, Math.min(rows.length - 2, Math.round((rows.length - 1) * split)));
  const part = (from: number, to: number) => {
    const slice = rows.slice(from, to + 1);
    const times = slice.map(r => r.t);
    return { from: slice[0].t, to: slice[slice.length - 1].t, strategy: seriesStats(slice.map(r => r.equity), times), bench: seriesStats(slice.map(r => r.bench), times) };
  };
  return { inSample: part(0, cut), outOfSample: part(cut, rows.length - 1) };
}

// Run one parameter across a range of values, scoring each in- and out-of-sample: the best
// in-sample setting is rarely the best afterwards, which is what overfitting looks like.
export function parameterSweep(id: StrategyId, params: Params, bars: readonly StockCandle[], key: string, values: readonly number[], costBps = 5, split = 0.7) {
  return values.flatMap(value => {
    const p = { ...params, [key]: value };
    try {
      const { result } = runStrategy(id, p, bars, costBps);
      const parts = splitStats(result.rows, split);
      return [{ value, inSample: parts.inSample.strategy.sharpe, outOfSample: parts.outOfSample.strategy.sharpe, cagr: result.stats.cagr }];
    } catch { return []; }
  });
}

export const sweepValues = (spec: ParamSpec, count = 7) => {
  const values: number[] = [];
  const stepCount = Math.max(1, Math.floor((spec.max - spec.min) / spec.step));
  for (let i = 0; i < count; i++) values.push(+(spec.min + Math.round((stepCount * i) / (count - 1)) * spec.step).toFixed(4));
  return [...new Set(values)];
};

// Where the strategy stands on the latest close: in or out, and whether that changed today.
export function latestSignal(targets: readonly (0 | 1)[], bars: readonly StockCandle[]) {
  const n = targets.length;
  if (!n) return undefined;
  let since = n - 1;
  while (since > 0 && targets[since - 1] === targets[n - 1]) since -= 1;
  return { invested: targets[n - 1] === 1, changedToday: n > 1 && targets[n - 1] !== targets[n - 2], since: bars[since]?.timestamp, sinceIndex: since };
}
