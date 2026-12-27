const API = 'https://api.coingecko.com/api/v3';
export const MARKET_LIMIT = 100;
export const MARKET_REFRESH_MS = 120_000;

export interface MarketCoin {
  id: string;
  name: string;
  symbol: string;
  logo?: string;
  rank?: number;
  price?: number;
  hour?: number;
  day?: number;
  week?: number;
  cap?: number;
  volume?: number;
  supply?: number;
  high?: number;
  low?: number;
  ath?: number;
  history: number[];
}

export interface MarketSnapshot {
  coins: MarketCoin[];
  global?: { cap?: number; volume?: number; dominance?: number; ethDominance?: number; change?: number; coins?: number; markets?: number };
  trending: Pick<MarketCoin, 'id' | 'name' | 'symbol' | 'logo'>[];
  fetchedAt: number;
}

const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : undefined;
const positive = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {};
const coinLabel = (input: unknown) => {
  const row = record(input);
  if (typeof row.id !== 'string' || !/^[a-zA-Z0-9._-]+$/.test(row.id) || typeof row.symbol !== 'string' || typeof row.name !== 'string') return undefined;
  const logo = typeof row.image === 'string' ? row.image : row.thumb;
  return {
    id: row.id, name: row.name, symbol: row.symbol.toUpperCase(),
    logo: typeof logo === 'string' && /^https:\/\/(?:coin-images\.coingecko\.com|assets\.coingecko\.com)\//.test(logo) ? logo : undefined,
  };
};

export function normalizeMarketCoins(payload: unknown): MarketCoin[] {
  if (!Array.isArray(payload)) throw new Error('The market feed returned an unexpected response.');
  const coins = new Map<string, MarketCoin>();
  for (const input of payload) {
    const label = coinLabel(input);
    if (!label || coins.has(label.id)) continue;
    const row = record(input);
    const prices = record(row.sparkline_in_7d).price;
    coins.set(label.id, {
      ...label, rank: positive(row.market_cap_rank), price: positive(row.current_price),
      hour: number(row.price_change_percentage_1h_in_currency),
      day: number(row.price_change_percentage_24h_in_currency) ?? number(row.price_change_percentage_24h),
      week: number(row.price_change_percentage_7d_in_currency),
      cap: positive(row.market_cap), volume: positive(row.total_volume), supply: positive(row.circulating_supply),
      high: positive(row.high_24h), low: positive(row.low_24h), ath: positive(row.ath),
      history: Array.isArray(prices) ? prices.filter(p => number(p) !== undefined && p > 0) : [],
    });
  }
  return [...coins.values()];
}

async function marketRequest(path: string, signal: AbortSignal) {
  const timeout = AbortSignal.timeout(12_000);
  const response = await fetch(API + path, { signal: AbortSignal.any([signal, timeout]) });
  if (response.status === 429) throw new Error('The market feed is rate-limited. Try again in a few minutes.');
  if (!response.ok) throw new Error('The market feed is temporarily unavailable.');
  return response.json() as Promise<unknown>;
}

async function quotes(signal: AbortSignal, ids?: string[], options: { category?: string; page?: number } = {}) {
  const params = new URLSearchParams({
    vs_currency: 'usd', order: 'market_cap_desc', per_page: String(MARKET_LIMIT), page: String(options.page ?? 1),
    sparkline: 'true', price_change_percentage: '1h,24h,7d',
  });
  if (ids?.length) params.set('ids', ids.join(','));
  if (options.category) params.set('category', options.category);
  return normalizeMarketCoins(await marketRequest(`/coins/markets?${params}`, signal));
}

// The next 100 coins by market cap (page 2 is ranks 101-200).
export const fetchMarketPage = (page: number, signal: AbortSignal) => quotes(signal, undefined, { page });
// The top coins of one sector (a CoinGecko category such as real-world-assets-rwa), kept a few minutes.
const sectorCache = new Map<string, { at: number; coins: MarketCoin[] }>();
export async function fetchSectorCoins(category: string, signal: AbortSignal, page = 1) {
  const key = `${category}:${page}`, hit = sectorCache.get(key);
  if (hit && Date.now() - hit.at < MARKET_REFRESH_MS) return hit.coins;
  const coins = await quotes(signal, undefined, { category, page });
  sectorCache.set(key, { at: Date.now(), coins });
  return coins;
}

let cached: MarketSnapshot | undefined;
export const cachedMarket = () => cached;

export async function fetchMarketSnapshot(signal: AbortSignal): Promise<MarketSnapshot> {
  const [main, global, trending] = await Promise.allSettled([
    quotes(signal), marketRequest('/global', signal), marketRequest('/search/trending', signal),
  ]);
  signal.throwIfAborted();
  if (main.status === 'rejected') throw main.reason;
  if (!main.value.length) throw new Error('The market feed returned no coins.');
  const totals = global.status === 'fulfilled' ? record(record(global.value).data) : undefined;
  const hot = trending.status === 'fulfilled' ? record(trending.value).coins : undefined;
  const result: MarketSnapshot = {
    coins: main.value, fetchedAt: Date.now(),
    global: totals ? {
      cap: positive(record(totals.total_market_cap).usd), volume: positive(record(totals.total_volume).usd),
      dominance: positive(record(totals.market_cap_percentage).btc), ethDominance: positive(record(totals.market_cap_percentage).eth),
      change: number(totals.market_cap_change_percentage_24h_usd),
      coins: positive(totals.active_cryptocurrencies), markets: positive(totals.markets),
    } : undefined,
    trending: Array.isArray(hot) ? hot.slice(0, 5).flatMap(row => {
      const coin = coinLabel(record(row).item);
      return coin ? [coin] : [];
    }) : [],
  };
  cached = result;
  return result;
}

export async function searchMarketCoins(query: string, signal: AbortSignal) {
  const payload = record(await marketRequest(`/search?${new URLSearchParams({ query })}`, signal)).coins;
  const matches = Array.isArray(payload) ? payload.slice(0, 20).flatMap(row => {
    const coin = coinLabel(row);
    return coin ? [coin] : [];
  }) : [];
  if (!matches.length) return [];
  const ranked = await quotes(signal, matches.map(item => item.id));
  const byId = new Map(ranked.map(coin => [coin.id, coin]));
  return matches.map(coin => byId.get(coin.id) ?? { ...coin, history: [] });
}

export function fetchWatchlistQuotes(ids: string[], signal: AbortSignal) {
  return ids.length ? quotes(signal, ids) : Promise.resolve([]);
}
