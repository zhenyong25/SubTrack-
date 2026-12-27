import type { StockCandle } from './stockQuoteService';

export type MarketKind = 'Stocks' | 'ETFs' | 'Crypto';
export interface TrackedMarket { symbol: string; kind: MarketKind }
export const starterMarkets: TrackedMarket[] = [
  ...['SPY', 'QQQ', 'USMV', 'GLD', 'IEF'].map(symbol => ({ symbol, kind: 'ETFs' as const })),
  ...['MSFT', 'AAPL', 'BRK-B'].map(symbol => ({ symbol, kind: 'Stocks' as const })),
  ...['BTC-USD', 'ETH-USD', 'SOL-USD'].map(symbol => ({ symbol, kind: 'Crypto' as const })),
];
export const dayMs = 86400000;
export const assetCode = (symbol: string) => symbol.replace(/-USD$/, '');
export function marketSymbol(input: string, kind: MarketKind) {
  const code = input.trim().toUpperCase();
  if (kind === 'Crypto') {
    const base = assetCode(code);
    return /^[A-Z0-9]{1,14}$/.test(base) ? base + '-USD' : '';
  }
  return /^[A-Z][A-Z0-9]{0,9}(-[A-Z])?$/.test(code) ? code : '';
}

const mean = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length;
const change = (end: number, start: number) => (end / start - 1) * 100;
const percentile = (sorted: number[], p: number) => {
  const pos = (sorted.length - 1) * p;
  const left = Math.floor(pos);
  return sorted[left] + (sorted[Math.ceil(pos)] - sorted[left]) * (pos - left);
};

// Evaluate only information available by the close of session i.
function conditions(prices: number[], i: number, limit: number) {
  const history = prices.slice(i - 49, i + 1);
  const recent = history.slice(-21);
  const returns = recent.slice(1).map((price, j) => change(price, recent[j]));
  const average = mean(returns);
  const volatility = Math.sqrt(returns.reduce((sum, x) => sum + (x - average) ** 2, 0) / 19);
  const fast = mean(recent.slice(1));
  const slow = mean(history);
  const distance = change(prices[i], fast);
  const trend = fast > slow && prices[i] > slow;
  const near = Math.abs(distance) <= 2;
  return { fast, slow, trend, near, distance, volatility, pass: trend && near && volatility <= limit };
}

export function scanMarket(input: StockCandle[], kind: MarketKind, limit = 1.5, cost = 0.2, now = Date.now()) {
  const crypto = kind === 'Crypto';
  // Yahoo timestamps are session starts. Ignore today's UTC crypto bar and US
  // sessions until after the regular close (allowing a delay for final prices).
  const unique = new Map<number, StockCandle>();
  for (const bar of input) {
    if (![bar.timestamp, bar.open, bar.high, bar.low, bar.close].every(Number.isFinite)
      || bar.low <= 0 || bar.low > Math.min(bar.open, bar.close) || bar.high < Math.max(bar.open, bar.close)) continue;
    const day = Math.floor(bar.timestamp / dayMs);
    if (now < (crypto ? (day + 1) * dayMs : bar.timestamp + 7 * 3600000)) continue;
    unique.set(day, bar);
  }
  const bars = [...unique.values()].sort((a, b) => a.timestamp - b.timestamp);
  if (bars.length < 60) throw new Error('Need at least 60 completed sessions.');
  const prices = bars.map(bar => bar.close);
  const last = bars.length - 1;
  const current = conditions(prices, last, limit);
  const stale = now - bars[last].timestamp > (crypto ? 2.1 : 4.5) * dayMs;
  const gap = (i: number) => bars[i].timestamp - bars[i - 1].timestamp > (crypto ? 1.5 : 5.5) * dayMs;
  let start = 0;
  const outcomes: number[] = [];
  let worstDip = 0;
  let next = 49;
  for (let i = 1; i <= last; i++) {
    if (gap(i)) start = i;
    if (i < next || i - start < 49 || i + 10 > last || !conditions(prices, i, limit).pass) continue;
    const trade = bars.slice(i + 1, i + 11);
    if (trade.some((_, j) => gap(i + 1 + j))) continue;
    const entry = trade[0].open;
    outcomes.push(change(trade[9].close, entry) - cost);
    worstDip = Math.min(worstDip, change(Math.min(...trade.map(bar => bar.low)), entry) - cost);
    next = i + 10;
  }
  outcomes.sort((a, b) => a - b);
  const history = outcomes.length >= 10 ? {
    lower: percentile(outcomes, 0.25), median: percentile(outcomes, 0.5), upper: percentile(outcomes, 0.75),
    worst: outcomes[0], worstDip, average: mean(outcomes),
    positive: outcomes.filter(x => x > 0).length / outcomes.length * 100,
  } : null;
  const reason = stale ? 'Prices are out of date.' : last - start < 49 ? 'Recent history has a gap.'
    : current.volatility > limit ? 'Daily volatility exceeds your limit.'
    : !current.trend ? 'The uptrend is unconfirmed.'
    : !current.near ? 'Price is outside the pullback zone.'
    : !history ? 'Too few past setups to compare.'
    : history.median <= 0 || history.average <= 0 ? 'Past results were weak after costs.' : '';
  return {
    ...current, reason, history, samples: outcomes.length, stale, date: bars[last].timestamp,
    close: prices[last], daily: change(prices[last], prices[last - 1]), prices: prices.slice(-60),
    dates: bars.slice(-60).map(bar => bar.timestamp),
  };
}
export type MarketScan = ReturnType<typeof scanMarket>;

