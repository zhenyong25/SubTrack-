import type { CryptoTransaction } from '../types';
import { STABLECOINS } from './cryptoChains';
import { exchangePriceKey } from './cryptoExchangeService';

// What a coin was worth in US dollars at a past moment, to value crypto sent into or out of an
// exchange account. Binance's own hourly prices come first (every coin it lists, delisted pairs
// included); DefiLlama covers the rest. The past doesn't change, so answers are kept on this device.

const HOUR = 3600_000;
const CACHE_KEY = 'subtrack_crypto_past_prices_v1';
const BINANCE = 'https://data-api.binance.vision/api/v3/klines';
const LLAMA = 'https://coins.llama.fi/prices/historical';
const QUOTES = ['USDT', 'BUSD', 'FDUSD', 'USDC'];

export const pastPriceId = (asset: string, time: string) => `${asset.toUpperCase()}@${Math.floor(Date.parse(time) / HOUR)}`;

const readCache = (): Record<string, number> => {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}') || {}; } catch { return {}; }
};
const writeCache = (cache: Record<string, number>) => {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch { /* full or private mode: just look them up again */ }
};

const binanceAt = async (asset: string, hour: number, signal?: AbortSignal) => {
  for (const quote of QUOTES) {
    if (quote === asset) continue;
    const response = await fetch(`${BINANCE}?symbol=${asset}${quote}&interval=1h&startTime=${hour}&limit=1`, { signal }).catch(error => {
      if ((error as Error)?.name === 'AbortError') throw error;
      return null;
    });
    if (!response?.ok) continue; // 400: no such pair - try the next quote
    const rows = await response.json().catch(() => null);
    const row = Array.isArray(rows) ? rows[0] : undefined;
    // The pair may have opened later than asked: only accept a price from within a day of it.
    if (row && Math.abs(Number(row[0]) - hour) <= 24 * HOUR && Number(row[1]) > 0) return Number(row[1]);
  }
  return undefined;
};

const llamaAt = async (asset: string, hour: number, signal?: AbortSignal) => {
  const key = exchangePriceKey(asset);
  if (!key.startsWith('coingecko:')) return undefined;
  const response = await fetch(`${LLAMA}/${Math.floor(hour / 1000)}/${encodeURIComponent(key)}?searchWidth=12h`, { signal }).catch(error => {
    if ((error as Error)?.name === 'AbortError') throw error;
    return null;
  });
  if (!response?.ok) return undefined;
  const price = Number((await response.json().catch(() => null))?.coins?.[key]?.price);
  return price > 0 ? price : undefined;
};

// The USD price of each moved coin at the hour it moved, keyed by pastPriceId. Coins with no price
// anywhere are left out (the caller says how many).
export const pastPricesFor = async (items: CryptoTransaction[], signal?: AbortSignal, onProgress?: (done: number, total: number) => void): Promise<Map<string, number>> => {
  const cache = readCache();
  const prices = new Map<string, number>();
  const wanted = new Map<string, { asset: string; hour: number }>();
  items.forEach(item => {
    const asset = (item.type === 'deposit' ? item.inAsset : item.outAsset)?.toUpperCase();
    if (!asset) return;
    const id = pastPriceId(asset, item.time);
    if (STABLECOINS.has(asset)) prices.set(id, 1);
    else if (cache[id] > 0) prices.set(id, cache[id]);
    else wanted.set(id, { asset, hour: Math.floor(Date.parse(item.time) / HOUR) * HOUR });
  });
  const queue = [...wanted.entries()];
  let done = 0;
  onProgress?.(0, queue.length);
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [id, { asset, hour }] = next;
      const price = (await binanceAt(asset, hour, signal)) ?? (await llamaAt(asset, hour, signal));
      if (price) { prices.set(id, price); cache[id] = price; }
      done += 1;
      onProgress?.(done, wanted.size);
    }
  }));
  if (wanted.size) writeCache(cache);
  return prices;
};
