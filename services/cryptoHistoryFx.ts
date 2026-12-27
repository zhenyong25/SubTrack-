import type { FiatMovement } from './cryptoHistorySummary';

const DAY = 86_400_000;
const lookback = (date: string, days: number) => new Date(Date.parse(date) - days * DAY).toISOString().slice(0, 10);
export const historyFxKey = (currency: string, day: string) => `${currency}:${day}`;
const cache = new Map<string, number>();

// Requests contain only public currency codes and date ranges.
export async function historyUsdRates(moves: FiatMovement[], signal: AbortSignal) {
  const needed = new Map<string, Set<string>>();
  const result = new Map<string, number>();
  for (const { currency, day } of moves) {
    if (currency === 'USD' || !/^[A-Z]{3}$/.test(currency) || !Number.isFinite(Date.parse(day))) continue;
    const key = historyFxKey(currency, day);
    const cached = cache.get(key);
    if (cached !== undefined) { result.set(key, cached); continue; }
    const dates = needed.get(currency) ?? new Set<string>();
    dates.add(day);
    needed.set(currency, dates);
  }
  await Promise.all([...needed].map(async ([currency, dates]) => {
    const days = [...dates].sort();
    const from = lookback(days[0], 7);
    const to = days[days.length - 1];
    const params = new URLSearchParams({ base: currency, quotes: 'USD', providers: 'ecb', from, to });
    try {
      const response = await fetch(`https://api.frankfurter.dev/v2/rates?${params}`, { signal });
      if (!response.ok) return;
      const rows: unknown = await response.json();
      if (!Array.isArray(rows)) return;
      const byDay = new Map<string, number>();
      for (const row of rows) {
        if (typeof row?.date === 'string' && row.base === currency && row.quote === 'USD' &&
            Number.isFinite(row.rate) && row.rate > 0) byDay.set(row.date, row.rate);
      }
      for (const day of days) {
        for (let ago = 0; ago <= 7; ago++) {
          const rate = byDay.get(lookback(day, ago));
          if (rate === undefined) continue;
          const key = historyFxKey(currency, day);
          result.set(key, rate);
          cache.set(key, rate);
          break;
        }
      }
    } catch { /* Missing rates are surfaced in the return card. */ }
  }));
  return result;
}
