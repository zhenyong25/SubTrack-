import type { ClosedTrade } from './cryptoTrades';
import { isLoss, isWin, tradeStats, type TradeStats } from './cryptoTradeStats';

// One exchange's trading performance for a period, the way copy-trading leaderboards show it:
// profit and loss, return, win rate, P/L ratio, holding time, how often you trade, a running
// return line, profit and loss per day (or week / month for long periods) and which coins you
// trade most. Built from the closed trades in services/cryptoTrades.ts. Pure, so it's testable.

const DAY = 86_400_000;
export type PerformancePeriod = '7d' | '30d' | '90d' | '1y' | 'all';
export const PERIOD_DAYS: Record<PerformancePeriod, number> = { '7d': 7, '30d': 30, '90d': 90, '1y': 365, all: Infinity };
export const MAX_PREFERENCE = 4; // coins named in the preference ring; the rest fold into Other

export type Bucket = 'day' | 'week' | 'month';
export interface PerformanceBar {
  key: string; // YYYY-MM-DD (a week: its Monday) or YYYY-MM
  pnl: number;
  trades: number;
  cumulative: number; // running profit and loss to the end of this bar
  returnPct: number; // running profit ÷ running cost of what was closed
}
export interface PreferenceSlice { asset: string; volume: number; share: number; other?: boolean }

export interface ExchangePerformance {
  stats: TradeStats;
  returnPct?: number; // net ÷ cost of what was closed
  plRatio?: number; // average win ÷ average loss
  avgHoldMs?: number;
  perWeek?: number;
  lastTradedAt?: string;
  bucket: Bucket;
  bars: PerformanceBar[];
  preference: PreferenceSlice[];
}

const isoDay = (time: number) => new Date(time).toISOString().slice(0, 10);
const mondayOf = (time: number) => {
  const date = new Date(time);
  const back = (date.getUTCDay() + 6) % 7;
  return isoDay(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - back));
};
export const bucketKey = (time: number, bucket: Bucket) => (bucket === 'day' ? isoDay(time) : bucket === 'week' ? mondayOf(time) : isoDay(time).slice(0, 7));

// Every bucket from `from` to `to`, empty ones included, so quiet days show as gaps.
const bucketKeys = (from: number, to: number, bucket: Bucket) => {
  const keys: string[] = [];
  const start = new Date(from);
  let cursor = bucket === 'month' ? Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1)
    : bucket === 'week' ? Date.parse(mondayOf(from)) : Date.parse(isoDay(from));
  while (cursor <= to) {
    keys.push(bucketKey(cursor, bucket));
    if (bucket === 'month') { const d = new Date(cursor); cursor = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); } else cursor += (bucket === 'week' ? 7 : 1) * DAY;
  }
  return keys;
};

export const exchangePerformance = (all: ClosedTrade[], period: PerformancePeriod, now: number, assetOrder: string[] = []): ExchangePerformance => {
  const days = PERIOD_DAYS[period];
  const sorted = [...all].sort((a, b) => a.closedAt.localeCompare(b.closedAt));
  const trades = Number.isFinite(days) ? sorted.filter(trade => Date.parse(trade.closedAt) > now - days * DAY) : sorted;
  const stats = tradeStats(trades);
  const from = Number.isFinite(days) ? now - days * DAY : trades.length ? Date.parse(trades[0].closedAt) : now;
  const spanDays = Math.max(1, (now - from) / DAY);
  const bucket: Bucket = spanDays <= 120 ? 'day' : spanDays <= 730 ? 'week' : 'month';

  const byKey = new Map<string, { pnl: number; trades: number; cost: number }>();
  for (const trade of trades) {
    const key = bucketKey(Date.parse(trade.closedAt), bucket);
    const row = byKey.get(key) || { pnl: 0, trades: 0, cost: 0 };
    byKey.set(key, { pnl: row.pnl + trade.pnlUsd, trades: row.trades + 1, cost: row.cost + trade.costUsd });
  }
  let cumulative = 0, cost = 0;
  const bars = trades.length ? bucketKeys(from, now, bucket).map(key => {
    const row = byKey.get(key) || { pnl: 0, trades: 0, cost: 0 };
    cumulative += row.pnl;
    cost += row.cost;
    return { key, pnl: row.pnl, trades: row.trades, cumulative, returnPct: cost > 0 ? cumulative / cost : 0 };
  }) : [];

  // Trading preference: share of the size traded, per coin. Coins keep one order (assetOrder,
  // normally by all-time volume) so a coin's colour doesn't change with the period.
  const volume = new Map<string, number>();
  trades.forEach(trade => volume.set(trade.asset, (volume.get(trade.asset) || 0) + trade.costUsd));
  const total = [...volume.values()].reduce((sum, value) => sum + value, 0);
  const rank = (asset: string) => { const at = assetOrder.indexOf(asset); return at < 0 ? Infinity : at; };
  const ranked = [...volume.entries()].filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1]);
  const named = ranked.slice(0, ranked.length > MAX_PREFERENCE + 1 ? MAX_PREFERENCE : MAX_PREFERENCE + 1).sort((a, b) => rank(a[0]) - rank(b[0]) || b[1] - a[1]);
  const rest = ranked.slice(named.length).reduce((sum, [, value]) => sum + value, 0);
  const preference: PreferenceSlice[] = total > 0 ? [
    ...named.map(([asset, value]) => ({ asset, volume: value, share: value / total })),
    ...(rest > 0 ? [{ asset: 'Other', volume: rest, share: rest / total, other: true }] : []),
  ] : [];

  const holds = trades.map(trade => trade.holdMs).filter((ms): ms is number => ms !== undefined);
  const decided = trades.filter(trade => isWin(trade) || isLoss(trade)).length;
  return {
    stats,
    returnPct: stats.volume > 0 ? stats.net / stats.volume : undefined,
    plRatio: decided ? stats.payoff : undefined,
    avgHoldMs: holds.length ? holds.reduce((sum, ms) => sum + ms, 0) / holds.length : undefined,
    perWeek: trades.length ? trades.length / Math.max(1, spanDays / 7) : undefined,
    lastTradedAt: sorted[sorted.length - 1]?.closedAt,
    bucket, bars, preference,
  };
};

// Coins by all-time size traded: the fixed colour order for the preference ring.
export const assetOrderOf = (trades: ClosedTrade[]) => {
  const volume = new Map<string, number>();
  trades.forEach(trade => volume.set(trade.asset, (volume.get(trade.asset) || 0) + trade.costUsd));
  return [...volume.entries()].sort((a, b) => b[1] - a[1]).map(([asset]) => asset);
};
