import type { CryptoSource } from '../types';
import { loadCryptoTransactions, supportsHistory } from './cryptoHistoryService';
import { cryptoFlows, fiatMovements } from './cryptoHistorySummary';
import { historyFxKey, historyUsdRates } from './cryptoHistoryFx';
import { pastPriceId, pastPricesFor } from './cryptoPastPrices';
import { dailyUsdPrices, FIAT } from './cryptoDailyPrices';
import { dayOf, gainTimeline, heldAssets, timelineDays, type TimelinePoint } from './cryptoHistoryTimeline';

// An exchange account's estimated gain or loss across time, from its synced transaction history:
// the same figures as the transaction history dialog (crypto sent in counts as money put in).

export interface HistoryGain {
  sourceId: string;
  points: TimelinePoint[]; // USD, daily-ish, from the first record to today (rebuilt balances)
  putInUsd: number;
  takenOutUsd: number;
  first: string; // YYYY-MM-DD of the first record
}

export const loadHistoryGain = async (source: CryptoSource, ownWallets: Map<string, string>, signal?: AbortSignal): Promise<HistoryGain | undefined> => {
  if (!supportsHistory(source)) return undefined;
  const { transactions: items } = await loadCryptoTransactions(source.id);
  if (!items.length || signal?.aborted) return undefined;
  const cash = fiatMovements(items);
  const rates = cash.some(move => move.currency !== 'USD') ? await historyUsdRates(cash, signal ?? new AbortController().signal) : new Map<string, number>();
  const moved = items.filter(item => item.type === 'deposit' || item.type === 'withdrawal');
  const moments = moved.length ? await pastPricesFor(moved, signal) : new Map<string, number>();
  const crypto = cryptoFlows(items, (asset, time) => moments.get(pastPriceId(asset, time)), ownWallets);
  const today = dayOf(Date.now());
  const priceOf = await dailyUsdPrices(heldAssets(items), new Set([...FIAT, ...cash.map(move => move.currency)]), today, signal);
  if (signal?.aborted) return undefined;
  const { points } = gainTimeline({
    items, days: timelineDays(items, today), cash, cashRate: (currency, day) => rates.get(historyFxKey(currency, day)),
    moves: crypto.moves, countSentIn: true, priceOf,
  });
  const last = points[points.length - 1];
  return last ? { sourceId: source.id, points, putInUsd: last.putIn, takenOutUsd: last.takenOut, first: points[0].day } : undefined;
};

// Today's point uses the live balance, so the series ends on the headline figure.
export const withLiveValue = (gain: HistoryGain, valueUsd: number | undefined): TimelinePoint[] => {
  if (valueUsd === undefined || !gain.points.length) return gain.points;
  const last = gain.points[gain.points.length - 1];
  return [...gain.points.slice(0, -1), { ...last, value: valueUsd, gain: valueUsd + last.takenOut - last.putIn }];
};
