// More of the crypto market, CoinMarketCap-style: sectors, the Fear & Greed index, DEX pairs and
// volumes, exchanges and chains. Free public APIs that allow browser requests (no key):
// CoinGecko (sectors, exchanges), GeckoTerminal (DEX pairs), DefiLlama (DEX volume, chain TVL)
// and alternative.me (Fear & Greed). CoinGecko's free tier allows only a few calls a minute,
// so every feed is kept for a while and only fetched when its view is opened.

const COINGECKO = 'https://api.coingecko.com/api/v3';
const GECKOTERMINAL = 'https://api.geckoterminal.com/api/v2';
const LLAMA = 'https://api.llama.fi';

const number = (value: unknown) => {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : undefined;
};
const positive = (value: unknown) => { const parsed = number(value); return parsed !== undefined && parsed >= 0 ? parsed : undefined; };
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : undefined;
// Only https images, so a feed can't point an <img> anywhere else.
const image = (value: unknown) => { const url = text(value); return url && /^https:\/\/[^\s"'<>]+$/.test(url) ? url : undefined; };
const slug = (value: unknown) => { const id = text(value); return id && /^[\w.:#-]+$/.test(id) ? id : undefined; };

// One fetch per URL at a time, and its answer kept for `ttl`.
const cache = new Map<string, { at: number; value: Promise<unknown> }>();
export const clearMarketDataCache = () => cache.clear();
async function getJson(url: string, ttl: number, signal?: AbortSignal): Promise<unknown> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  const value = (async () => {
    const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (response.status === 429) throw new Error('This feed is busy (rate-limited). Try again in a minute.');
    if (!response.ok) throw new Error('This feed is temporarily unavailable.');
    return response.json() as Promise<unknown>;
  })();
  cache.set(url, { at: Date.now(), value });
  value.catch(() => { if (cache.get(url)?.value === value) cache.delete(url); });
  // The shared request keeps going if one viewer leaves; this caller just stops waiting.
  if (!signal) return value;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    value.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
const MINUTE = 60_000;

// --- Fear & Greed ---------------------------------------------------------------------------
export interface FearGreed { value: number; label: string; yesterday?: number; lastWeek?: number; lastMonth?: number; updatedAt: number }
export function normalizeFearGreed(payload: unknown): FearGreed | undefined {
  const rows = record(payload).data;
  if (!Array.isArray(rows) || !rows.length) return undefined;
  const at = (index: number) => { const value = number(record(rows[index]).value); return value !== undefined && value >= 0 && value <= 100 ? value : undefined; };
  const value = at(0), label = text(record(rows[0]).value_classification);
  if (value === undefined || !label) return undefined;
  return { value, label, yesterday: at(1), lastWeek: at(7), lastMonth: at(30), updatedAt: (number(record(rows[0]).timestamp) ?? Date.now() / 1000) * 1000 };
}
export const fetchFearGreed = async (signal?: AbortSignal) => normalizeFearGreed(await getJson('https://api.alternative.me/fng/?limit=31', 30 * MINUTE, signal));

// --- Sectors (CoinGecko categories) ---------------------------------------------------------
export interface MarketCategory { id: string; name: string; cap: number; change?: number; volume?: number; logos: string[] }
export function normalizeCategories(payload: unknown): MarketCategory[] {
  if (!Array.isArray(payload)) throw new Error('The sectors feed returned an unexpected response.');
  const seen = new Set<string>();
  return payload.flatMap(input => {
    const row = record(input), id = slug(row.id), name = text(row.name), cap = positive(row.market_cap);
    if (!id || !name || !cap || seen.has(id)) return [];
    seen.add(id);
    const logos = Array.isArray(row.top_3_coins) ? row.top_3_coins.map(image).filter((url): url is string => Boolean(url)).slice(0, 3) : [];
    return [{ id, name, cap, change: number(row.market_cap_change_24h), volume: positive(row.volume_24h), logos }];
  }).sort((a, b) => b.cap - a.cap);
}
export const fetchCategories = async (signal?: AbortSignal) => normalizeCategories(await getJson(`${COINGECKO}/coins/categories`, 10 * MINUTE, signal));
// The sectors offered as quick filters on the coins list, CoinMarketCap-style.
export const FEATURED_SECTORS: { id: string; label: string }[] = [
  { id: 'real-world-assets-rwa', label: 'RWA' }, { id: 'artificial-intelligence', label: 'AI' }, { id: 'meme-token', label: 'Memes' },
  { id: 'decentralized-finance-defi', label: 'DeFi' }, { id: 'layer-1', label: 'Layer 1' }, { id: 'layer-2', label: 'Layer 2' },
  { id: 'stablecoins', label: 'Stablecoins' }, { id: 'gaming', label: 'Gaming' }, { id: 'depin', label: 'DePIN' },
  { id: 'solana-ecosystem', label: 'Solana' }, { id: 'base-ecosystem', label: 'Base' }, { id: 'binance-smart-chain', label: 'BNB Chain' },
];

// --- Exchanges (CoinGecko) ------------------------------------------------------------------
export interface MarketExchange { id: string; name: string; logo?: string; trust?: number; trustRank?: number; volumeBtc?: number; year?: number; country?: string; url?: string }
export function normalizeExchanges(payload: unknown): MarketExchange[] {
  if (!Array.isArray(payload)) throw new Error('The exchanges feed returned an unexpected response.');
  return payload.flatMap(input => {
    const row = record(input), id = slug(row.id), name = text(row.name);
    if (!id || !name) return [];
    const url = text(row.url);
    return [{
      id, name, logo: image(row.image), trust: positive(row.trust_score), trustRank: positive(row.trust_score_rank),
      volumeBtc: positive(row.trade_volume_24h_btc), year: positive(row.year_established), country: text(row.country),
      url: url && /^https?:\/\//.test(url) ? url : undefined,
    }];
  });
}
export const fetchExchanges = async (signal?: AbortSignal) => normalizeExchanges(await getJson(`${COINGECKO}/exchanges?per_page=100&page=1`, 10 * MINUTE, signal));

// --- DEX pairs (GeckoTerminal) --------------------------------------------------------------
export const DEX_NETWORKS: { id: string; label: string }[] = [
  { id: '', label: 'All chains' }, { id: 'solana', label: 'Solana' }, { id: 'eth', label: 'Ethereum' }, { id: 'base', label: 'Base' },
  { id: 'bsc', label: 'BNB Chain' }, { id: 'arbitrum', label: 'Arbitrum' }, { id: 'polygon_pos', label: 'Polygon' }, { id: 'ton', label: 'TON' },
];
export interface DexPair {
  id: string; name: string; symbol: string; tokenName?: string; logo?: string; network: string; networkName: string; dex?: string;
  price?: number; m5?: number; h1?: number; h6?: number; h24?: number; volume?: number; liquidity?: number; fdv?: number; cap?: number;
  buys?: number; sells?: number; createdAt?: number; url: string;
}
export function normalizeDexPairs(payload: unknown): DexPair[] {
  const body = record(payload), data = body.data;
  if (!Array.isArray(data)) throw new Error('The DEX feed returned an unexpected response.');
  const included = new Map<string, Record<string, unknown>>();
  if (Array.isArray(body.included)) body.included.forEach(item => { const row = record(item); if (typeof row.id === 'string') included.set(`${row.type}:${row.id}`, record(row.attributes)); });
  const related = (row: Record<string, unknown>, name: string) => {
    const data = record(record(record(row.relationships)[name]).data);
    return typeof data.id === 'string' ? { id: data.id, attributes: included.get(`${data.type}:${data.id}`) } : undefined;
  };
  return data.flatMap(input => {
    const row = record(input), a = record(row.attributes), id = slug(row.id), address = slug(a.address), name = text(a.name);
    const network = related(row, 'network')?.id ?? (id?.includes('_') ? id.slice(0, id.indexOf('_')) : undefined);
    if (!id || !address || !name || !network || !/^[\w-]+$/.test(network)) return [];
    const token = related(row, 'base_token')?.attributes ?? {};
    const change = record(a.price_change_percentage), tx = record(record(a.transactions).h24), created = text(a.pool_created_at);
    return [{
      id, name, symbol: text(token.symbol) ?? name.split(' / ')[0], tokenName: text(token.name), logo: image(token.image_url),
      network, networkName: text(related(row, 'network')?.attributes?.name) ?? DEX_NETWORKS.find(n => n.id === network)?.label ?? network,
      dex: text(related(row, 'dex')?.attributes?.name), price: positive(a.base_token_price_usd),
      m5: number(change.m5), h1: number(change.h1), h6: number(change.h6), h24: number(change.h24),
      volume: positive(record(a.volume_usd).h24), liquidity: positive(a.reserve_in_usd), fdv: positive(a.fdv_usd), cap: positive(a.market_cap_usd),
      buys: positive(tx.buys), sells: positive(tx.sells), createdAt: created && Number.isFinite(Date.parse(created)) ? Date.parse(created) : undefined,
      url: `https://www.geckoterminal.com/${network}/pools/${address}`,
    }];
  });
}
export async function fetchDexPairs(list: 'trending' | 'new', network: string, signal?: AbortSignal) {
  const path = network ? `/networks/${encodeURIComponent(network)}/${list}_pools` : `/networks/${list}_pools`;
  return normalizeDexPairs(await getJson(`${GECKOTERMINAL}${path}?include=base_token,dex,network&page=1`, 2 * MINUTE, signal));
}

// --- DEX volume ranking (DefiLlama) ---------------------------------------------------------
export interface DexVolume { name: string; logo?: string; chains: string[]; volume: number; change?: number; volume7d?: number; volume30d?: number; url?: string }
export interface DexVolumes { total?: number; change?: number; total7d?: number; dexes: DexVolume[] }
// The feed also carries prediction markets, bridges, launchpads and more: only spot DEXs count,
// and the totals are summed from them.
export function normalizeDexVolumes(payload: unknown, limit = 50): DexVolumes {
  const body = record(payload);
  if (!Array.isArray(body.protocols)) throw new Error('The DEX volume feed returned an unexpected response.');
  let total = 0, before = 0, total7d = 0;
  const dexes = body.protocols.flatMap(input => {
    const row = record(input), name = text(row.displayName) ?? text(row.name), volume = positive(row.total24h);
    if (!name || !volume || (row.category !== undefined && row.category !== 'Dexs')) return [];
    total += volume; before += positive(row.total48hto24h) ?? 0; total7d += positive(row.total7d) ?? 0;
    const id = slug(row.slug);
    return [{
      name, logo: image(row.logo), chains: Array.isArray(row.chains) ? row.chains.filter((c): c is string => typeof c === 'string') : [],
      volume, change: number(row.change_1d), volume7d: positive(row.total7d), volume30d: positive(row.total30d),
      url: id ? `https://defillama.com/protocol/${id}` : undefined,
    }];
  }).sort((a, b) => b.volume - a.volume).slice(0, limit);
  return { total: total || undefined, change: before ? (total / before - 1) * 100 : undefined, total7d: total7d || undefined, dexes };
}
export const fetchDexVolumes = async (signal?: AbortSignal) => normalizeDexVolumes(await getJson(`${LLAMA}/overview/dexs?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true`, 15 * MINUTE, signal));

// --- Chains by value locked in DeFi (DefiLlama) ---------------------------------------------
export interface MarketChain { name: string; tvl: number; symbol?: string; logo: string; url: string }
const chainIcon = (name: string) => `https://icons.llamao.fi/icons/chains/rsz_${({ 'OP Mainnet': 'optimism', 'BSC': 'binance' } as Record<string, string>)[name] ?? name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.jpg`;
export function normalizeChains(payload: unknown, limit = 60): { total: number; chains: MarketChain[] } {
  if (!Array.isArray(payload)) throw new Error('The chains feed returned an unexpected response.');
  const all = payload.flatMap(input => {
    const row = record(input), name = text(row.name), tvl = positive(row.tvl);
    if (!name || !tvl) return [];
    return [{ name, tvl, symbol: text(row.tokenSymbol), logo: chainIcon(name), url: `https://defillama.com/chain/${encodeURIComponent(name)}` }];
  }).sort((a, b) => b.tvl - a.tvl);
  return { total: all.reduce((sum, chain) => sum + chain.tvl, 0), chains: all.slice(0, limit) };
}
export const fetchChains = async (signal?: AbortSignal) => normalizeChains(await getJson(`${LLAMA}/v2/chains`, 15 * MINUTE, signal));
