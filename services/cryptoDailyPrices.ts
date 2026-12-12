import { STABLECOINS } from './cryptoChains';
import { exchangePriceKey } from './cryptoExchangeService';

// Daily US-dollar prices for every coin and currency an exchange account held, to value it on each
// day of its history. Coins use Binance's daily closes (delisted pairs included) with DefiLlama for
// the rest; currencies use the ECB rate. Past days don't change, so they're kept on this device.
// Requests carry only public tickers and dates.

const DAY = 86_400_000;
const CACHE_KEY = 'subtrack_crypto_daily_prices_v1';
const BINANCE = 'https://data-api.binance.vision/api/v3/klines';
const LLAMA = 'https://coins.llama.fi/chart';
const QUOTES = ['USDT', 'BUSD', 'FDUSD', 'USDC'];
const FILL_DAYS = 7; // a missing day borrows the last close up to a week back (weekends for currencies, gaps for coins)
export const FIAT = new Set(['USD', 'EUR', 'GBP', 'AUD', 'CAD', 'SGD', 'JPY', 'BRL', 'TRY', 'MYR', 'NZD', 'CHF', 'HKD', 'IDR', 'INR', 'KRW', 'PHP', 'THB', 'ZAR', 'PLN', 'MXN', 'CZK', 'HUF', 'SEK', 'NOK', 'DKK', 'RON', 'ILS', 'CNY', 'ISK']);

type Series = { from: string; closes: Array<number | null> }; // closes[i] is the close on from + i days
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (day: string, days: number) => dayOf(Date.parse(day) + days * DAY);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

const readCache = (): Record<string, Series> => {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}') || {}; } catch { return {}; }
};
const writeCache = (cache: Record<string, Series>) => {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch { /* full or private mode: just look them up again */ }
};

const getJson = async (url: string, signal?: AbortSignal) => {
  const response = await fetch(url, { signal }).catch(error => {
    if ((error as Error)?.name === 'AbortError') throw error;
    return null;
  });
  return response?.ok ? response.json().catch(() => null) : null;
};

const binanceDaily = async (asset: string, from: string, to: string, signal?: AbortSignal) => {
  for (const quote of QUOTES) {
    if (quote === asset) continue;
    const closes = new Map<string, number>();
    let start = Date.parse(from);
    const end = Date.parse(to) + DAY;
    let listed = false;
    while (start < end) {
      const rows: unknown = await getJson(`${BINANCE}?symbol=${asset}${quote}&interval=1d&startTime=${start}&endTime=${end}&limit=1000`, signal);
      if (!Array.isArray(rows)) break; // 400: no such pair - try the next quote
      listed = true;
      if (!rows.length) break;
      for (const row of rows) if (Number(row[4]) > 0) closes.set(dayOf(Number(row[0])), Number(row[4]));
      start = Number(rows[rows.length - 1][0]) + DAY;
      if (rows.length < 1000) break;
    }
    if (listed && closes.size) return closes;
  }
  return undefined;
};

const llamaDaily = async (asset: string, from: string, to: string, signal?: AbortSignal) => {
  const key = exchangePriceKey(asset);
  if (!key.startsWith('coingecko:')) return undefined;
  const closes = new Map<string, number>();
  for (let start = from; start <= to; start = addDays(start, 300)) {
    const span = Math.min(300, daysBetween(start, to) + 1);
    const body = await getJson(`${LLAMA}/${encodeURIComponent(key)}?start=${Math.floor(Date.parse(start) / 1000)}&span=${span}&period=1d`, signal);
    const prices: unknown = body?.coins?.[key]?.prices;
    if (Array.isArray(prices)) for (const p of prices) if (Number(p?.price) > 0) closes.set(dayOf(Number(p.timestamp) * 1000), Number(p.price));
  }
  return closes.size ? closes : undefined;
};

const fiatDaily = async (currency: string, from: string, to: string, signal?: AbortSignal) => {
  const params = new URLSearchParams({ base: currency, quotes: 'USD', providers: 'ecb', from: addDays(from, -FILL_DAYS), to });
  const rows: unknown = await getJson(`https://api.frankfurter.dev/v2/rates?${params}`, signal);
  if (!Array.isArray(rows)) return undefined;
  const closes = new Map<string, number>();
  for (const row of rows) if (typeof row?.date === 'string' && row.base === currency && row.quote === 'USD' && row.rate > 0) closes.set(row.date, row.rate);
  return closes.size ? closes : undefined;
};

const toSeries = (from: string, to: string, closes: Map<string, number>, earlier?: Series): Series => {
  const series: Series = earlier ?? { from, closes: [] };
  const length = daysBetween(series.from, to) + 1;
  for (let i = 0; i < length; i++) {
    const found = closes.get(addDays(series.from, i));
    if (found !== undefined) series.closes[i] = found;
    else if (series.closes[i] === undefined) series.closes[i] = null;
  }
  series.closes.length = length;
  return series;
};

export type DailyPriceOf = (asset: string, day: string) => number | undefined;

// assets: ticker -> first day it was held. fiat: tickers that are currencies, not coins.
export const dailyUsdPrices = async (
  assets: Map<string, string>, fiat: Set<string>, today: string,
  signal?: AbortSignal, onProgress?: (done: number, total: number) => void,
): Promise<DailyPriceOf> => {
  const cache = readCache();
  const series = new Map<string, Series>();
  const wanted: Array<[string, string]> = [];
  assets.forEach((since, raw) => {
    const asset = raw.toUpperCase();
    if (asset === 'USD' || STABLECOINS.has(asset)) return;
    const cached = cache[asset];
    const covers = cached && cached.from <= since ? cached : undefined;
    if (covers) series.set(asset, covers); // used as is if the refresh below fails
    // Read again from the last cached day (its close wasn't final) when the cache stops before today.
    if (!covers || covers.closes.length < daysBetween(covers.from, today) + 1) wanted.push([asset, since]);
  });
  let done = 0;
  onProgress?.(0, wanted.length);
  const queue = [...wanted];
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [asset, since] = next;
      const cached = cache[asset];
      const reuse = cached && cached.from <= since ? cached : undefined;
      const from = reuse ? addDays(reuse.from, Math.max(0, reuse.closes.length - 1)) : since;
      const isFiat = fiat.has(asset) || FIAT.has(asset);
      const closes = isFiat ? await fiatDaily(asset, from, today, signal)
        : (await binanceDaily(asset, from, today, signal)) ?? (await llamaDaily(asset, from, today, signal));
      if (closes) {
        const updated = toSeries(reuse ? reuse.from : since, today, closes, reuse ? { from: reuse.from, closes: [...reuse.closes] } : undefined);
        series.set(asset, updated);
        cache[asset] = updated;
      } else if (reuse) series.set(asset, reuse);
      done += 1;
      onProgress?.(done, wanted.length);
    }
  }));
  if (wanted.length) writeCache(cache);
  return (raw, day) => {
    const asset = raw.toUpperCase();
    if (asset === 'USD' || STABLECOINS.has(asset)) return 1;
    const found = series.get(asset);
    if (!found) return undefined;
    const index = daysBetween(found.from, day);
    for (let i = Math.min(index, found.closes.length - 1); i >= 0 && i >= index - FILL_DAYS; i--) {
      const close = found.closes[i];
      if (close) return close;
    }
    return undefined;
  };
};
