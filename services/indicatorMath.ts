import { averageSeries } from './tickerTechnicalService';

// Indicators for the Learn tab: MACD, RSI and their signals, from daily closes. Missing history
// stays null (never a partial-window value). Pure, so it's testable.

export interface MacdPoint { macd: number | null; signal: number | null; histogram: number | null }

// MACD = EMA(fast) − EMA(slow); signal = EMA(signalPeriod) of the MACD line; histogram = MACD − signal.
// EMAs start from a simple average of their first full window, the common convention.
export function macdSeries(closes: readonly number[], fast = 12, slow = 26, signalPeriod = 9): MacdPoint[] {
  if (!(fast > 0 && slow > fast && signalPeriod > 0)) throw new Error('MACD needs 0 < fast < slow and a signal period above 0.');
  const fastEma = averageSeries(closes, fast, 'EMA');
  const slowEma = averageSeries(closes, slow, 'EMA');
  const line = closes.map((_, i) => (fastEma[i] !== null && slowEma[i] !== null ? fastEma[i]! - slowEma[i]! : null));
  const start = line.findIndex(value => value !== null);
  const signal: Array<number | null> = Array(closes.length).fill(null);
  if (start >= 0) averageSeries(line.slice(start) as number[], signalPeriod, 'EMA').forEach((value, i) => { signal[start + i] = value; });
  return line.map((macd, i) => ({ macd, signal: signal[i], histogram: macd !== null && signal[i] !== null ? macd - signal[i]! : null }));
}

// RSI with Wilder's smoothing: the first average gain and loss are simple means of `period`
// changes, then avg = (previous × (period − 1) + today) ÷ period. No losses at all reads 100.
export function rsiSeries(closes: readonly number[], period = 14): Array<number | null> {
  const out: Array<number | null> = Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const change = closes[i] - closes[i - 1];
    if (change > 0) gain += change; else loss -= change;
  }
  gain /= period; loss /= period;
  const rsi = () => (loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss));
  out[period] = rsi();
  for (let i = period + 1; i < closes.length; i++) {
    const change = closes[i] - closes[i - 1];
    gain = (gain * (period - 1) + Math.max(change, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-change, 0)) / period;
    out[i] = rsi();
  }
  return out;
}

export type CrossKind = 'bullish' | 'bearish';
export interface Cross { index: number; kind: CrossKind }

// Where the MACD line crosses its signal line: bullish when the histogram turns positive.
export function macdCrosses(points: readonly MacdPoint[]): Cross[] {
  const crosses: Cross[] = [];
  for (let i = 1; i < points.length; i++) {
    const before = points[i - 1].histogram, now = points[i].histogram;
    if (before === null || now === null) continue;
    if (before <= 0 && now > 0) crosses.push({ index: i, kind: 'bullish' });
    else if (before >= 0 && now < 0) crosses.push({ index: i, kind: 'bearish' });
  }
  return crosses;
}

// What the price did `days` bars after each signal, so a learner can see how reliable it was on
// this stock. A bullish signal "worked" if the price rose; a bearish one if it fell.
export interface SignalOutcome extends Cross { change?: number; worked?: boolean }
export function signalOutcomes(crosses: readonly Cross[], closes: readonly number[], days = 20) {
  const outcomes: SignalOutcome[] = crosses.map(cross => {
    const later = closes[cross.index + days];
    if (later === undefined) return { ...cross };
    const change = later / closes[cross.index] - 1;
    return { ...cross, change, worked: cross.kind === 'bullish' ? change > 0 : change < 0 };
  });
  const tally = (kind: CrossKind) => {
    const done = outcomes.filter(o => o.kind === kind && o.worked !== undefined);
    return { count: done.length, worked: done.filter(o => o.worked).length, avgChange: done.length ? done.reduce((s, o) => s + o.change!, 0) / done.length : undefined };
  };
  return { outcomes, bullish: tally('bullish'), bearish: tally('bearish') };
}

// Bollinger Bands (John Bollinger): a `period`-day SMA with bands `k` population standard
// deviations above and below. %B places the close inside the bands (0 = lower, 1 = upper);
// bandwidth = (upper − lower) ÷ middle, low when the price is quiet (a "squeeze").
export interface BollingerPoint { middle: number | null; upper: number | null; lower: number | null; percentB: number | null; bandwidth: number | null }
export function bollingerSeries(closes: readonly number[], period = 20, k = 2): BollingerPoint[] {
  const empty = { middle: null, upper: null, lower: null, percentB: null, bandwidth: null };
  return closes.map((close, i) => {
    if (i < period - 1) return empty;
    const window = closes.slice(i - period + 1, i + 1);
    const middle = window.reduce((s, v) => s + v, 0) / period;
    const sd = Math.sqrt(window.reduce((s, v) => s + (v - middle) ** 2, 0) / period);
    const upper = middle + k * sd, lower = middle - k * sd;
    return { middle, upper, lower, percentB: upper > lower ? (close - lower) / (upper - lower) : 0.5, bandwidth: middle ? (upper - lower) / middle : null };
  });
}

export interface Hlc { high: number; low: number; close: number }

// Average True Range (Wilder): true range = the largest of high − low, |high − previous close|
// and |low − previous close|; the first ATR is their simple mean, then Wilder smoothing.
export function atrSeries(bars: readonly Hlc[], period = 14): Array<number | null> {
  const out: Array<number | null> = Array(bars.length).fill(null);
  if (bars.length <= period) return out;
  const tr = bars.map((bar, i) => i === 0 ? bar.high - bar.low : Math.max(bar.high - bar.low, Math.abs(bar.high - bars[i - 1].close), Math.abs(bar.low - bars[i - 1].close)));
  let atr = tr.slice(1, period + 1).reduce((s, v) => s + v, 0) / period;
  out[period] = atr;
  for (let i = period + 1; i < bars.length; i++) { atr = (atr * (period - 1) + tr[i]) / period; out[i] = atr; }
  return out;
}

// Stochastic oscillator (George Lane): %K = where the close sits in the last `period` days'
// high–low range, 0–100; %D = its `smooth`-day SMA. A flat range reads 50.
export function stochasticSeries(bars: readonly Hlc[], period = 14, smooth = 3): Array<{ k: number | null; d: number | null }> {
  const k = bars.map((bar, i) => {
    if (i < period - 1) return null;
    const window = bars.slice(i - period + 1, i + 1);
    const hi = Math.max(...window.map(b => b.high)), lo = Math.min(...window.map(b => b.low));
    return hi > lo ? ((bar.close - lo) / (hi - lo)) * 100 : 50;
  });
  return k.map((value, i) => {
    if (value === null || i < period - 1 + smooth - 1) return { k: value, d: null };
    const window = k.slice(i - smooth + 1, i + 1) as number[];
    return { k: value, d: window.reduce((s, v) => s + v, 0) / smooth };
  });
}

// Annualised historical volatility: standard deviation of the last `days` daily log returns × √252.
export function historicalVol(closes: readonly number[], days = 30): number | undefined {
  const window = closes.slice(-(days + 1));
  if (window.length < 3) return undefined;
  const r = window.slice(1).map((c, i) => Math.log(c / window[i]));
  const mean = r.reduce((s, v) => s + v, 0) / r.length;
  const sd = Math.sqrt(r.reduce((s, v) => s + (v - mean) ** 2, 0) / (r.length - 1));
  return sd * Math.sqrt(252);
}
