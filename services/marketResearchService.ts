import type { StockOptionChain } from '../server/stockOptions';
import { normalizeTickerSymbol } from './stockQuoteService';

export type { StockOptionChain };

// Starting lists for Investments > Stocks > Research. They're well-known, liquid names to
// screen - a list here is not a recommendation.

export type UniverseId = 'mine' | 'assets' | 'sectors' | 'us-large' | 'defensive' | 'singapore' | 'malaysia' | 'hongkong';

export interface Universe { id: UniverseId; label: string; note: string; symbols: string[] }

export const UNIVERSES: Universe[] = [
  { id: 'mine', label: 'My holdings + list', note: 'Your stock holdings plus any tickers you add', symbols: [] },
  { id: 'assets', label: 'Asset classes', note: 'Stocks, bonds, gold, property and cash-like ETFs', symbols: ['SPY', 'QQQ', 'IWM', 'VEA', 'VWO', 'TLT', 'IEF', 'BIL', 'LQD', 'HYG', 'GLD', 'VNQ'] },
  { id: 'sectors', label: 'US sectors', note: 'The 11 S&P 500 sector ETFs', symbols: ['XLK', 'XLF', 'XLV', 'XLE', 'XLY', 'XLP', 'XLI', 'XLU', 'XLB', 'XLRE', 'XLC'] },
  { id: 'us-large', label: 'US large caps', note: 'Twenty of the biggest US companies', symbols: ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'AVGO', 'TSLA', 'BRK-B', 'JPM', 'LLY', 'V', 'UNH', 'XOM', 'MA', 'COST', 'WMT', 'JNJ', 'PG', 'HD'] },
  { id: 'defensive', label: 'Defensive & dividend', note: 'Steadier businesses and low-volatility ETFs', symbols: ['KO', 'PEP', 'PG', 'JNJ', 'MCD', 'WMT', 'COST', 'VZ', 'DUK', 'SO', 'O', 'SCHD', 'VIG', 'USMV', 'SPLV'] },
  { id: 'singapore', label: 'Singapore (SGX)', note: 'STI heavyweights, REITs and the STI ETF', symbols: ['ES3.SI', 'D05.SI', 'O39.SI', 'U11.SI', 'Z74.SI', 'S68.SI', 'C38U.SI', 'A17U.SI', 'C6L.SI', 'BN4.SI', 'S63.SI', 'Y92.SI'] },
  { id: 'malaysia', label: 'Malaysia (Bursa)', note: 'FBM KLCI heavyweights', symbols: ['1155.KL', '1295.KL', '1023.KL', '5347.KL', '4707.KL', '6033.KL', '5225.KL', '8869.KL', '4863.KL', '6012.KL', '5819.KL', '3816.KL'] },
  { id: 'hongkong', label: 'Hong Kong (HKEX)', note: 'Hang Seng heavyweights and the tracker fund', symbols: ['2800.HK', '0700.HK', '9988.HK', '0005.HK', '1299.HK', '0939.HK', '3690.HK', '0388.HK', '0941.HK', '1810.HK'] },
];

export const SECTOR_NAMES: Record<string, string> = {
  XLK: 'Technology', XLF: 'Financials', XLV: 'Health care', XLE: 'Energy', XLY: 'Consumer discretionary', XLP: 'Consumer staples',
  XLI: 'Industrials', XLU: 'Utilities', XLB: 'Materials', XLRE: 'Real estate', XLC: 'Communication',
};

export type MarketId = 'US' | 'SG' | 'MY' | 'HK';
export const MARKETS: Record<MarketId, { label: string; index: string; indexName: string; timezone: string }> = {
  US: { label: 'US', index: 'SPY', indexName: 'S&P 500 (SPY)', timezone: 'America/New_York' },
  SG: { label: 'Singapore', index: '^STI', indexName: 'Straits Times Index', timezone: 'Asia/Singapore' },
  MY: { label: 'Malaysia', index: '^KLSE', indexName: 'FBM KLCI', timezone: 'Asia/Kuala_Lumpur' },
  HK: { label: 'Hong Kong', index: '^HSI', indexName: 'Hang Seng Index', timezone: 'Asia/Hong_Kong' },
};

export const marketOf = (symbol: string): MarketId =>
  /\.SI$/i.test(symbol) ? 'SG' : /\.KL$/i.test(symbol) ? 'MY' : /\.HK$/i.test(symbol) ? 'HK' : 'US';

// Beta is measured against the stock's home index, or against the S&P 500 for every ticker.
// Against an index in another time zone, the markets aren't open at the same time, so weekly
// returns are used instead of daily ones.
export type BenchmarkMode = 'local' | 'spy';
export const benchmarkFor = (symbol: string, mode: BenchmarkMode) => {
  const market = marketOf(symbol);
  if (mode === 'spy') return { symbol: 'SPY', weekly: market !== 'US' };
  return { symbol: MARKETS[market].index, weekly: false };
};

// ------------------------------------------------------------------------------------ settings

export interface ResearchSettings {
  universe: UniverseId;
  custom: string[]; // extra tickers for "My holdings + list"
  benchmark: BenchmarkMode;
  riskFree: number;
  marketPremium: number;
  borrowRate: number;
  maintenance: number;
  capital: number;
  pulseMarket: MarketId;
}

export const DEFAULT_RESEARCH_SETTINGS: ResearchSettings = {
  universe: 'assets', custom: [], benchmark: 'local', riskFree: 0.04, marketPremium: 0.05,
  borrowRate: 0.065, maintenance: 0.25, capital: 10000, pulseMarket: 'US',
};

const SETTINGS_KEY = 'subtrack.research.settings.v1';

export function loadResearchSettings(): ResearchSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    if (!raw || typeof raw !== 'object') return DEFAULT_RESEARCH_SETTINGS;
    const merged = { ...DEFAULT_RESEARCH_SETTINGS, ...raw } as ResearchSettings;
    const finite = (value: unknown, fallback: number, min: number, max: number) =>
      typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : fallback;
    return {
      universe: UNIVERSES.some(u => u.id === merged.universe) ? merged.universe : DEFAULT_RESEARCH_SETTINGS.universe,
      custom: Array.isArray(merged.custom) ? merged.custom.filter((s): s is string => typeof s === 'string').map(normalizeTickerSymbol).filter(Boolean).slice(0, 50) : [],
      benchmark: merged.benchmark === 'spy' ? 'spy' : 'local',
      riskFree: finite(merged.riskFree, 0.04, 0, 0.3),
      marketPremium: finite(merged.marketPremium, 0.05, 0, 0.3),
      borrowRate: finite(merged.borrowRate, 0.065, 0, 0.5),
      maintenance: finite(merged.maintenance, 0.25, 0.05, 0.9),
      capital: finite(merged.capital, 10000, 1, 1e12),
      pulseMarket: merged.pulseMarket in MARKETS ? merged.pulseMarket : 'US',
    };
  } catch {
    return DEFAULT_RESEARCH_SETTINGS;
  }
}

export function saveResearchSettings(settings: ResearchSettings) {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* storage full or blocked - settings just won't persist */ }
}

// ------------------------------------------------------------------------------------ option chains

// Same-origin route (server/stockOptions.ts). `expiration` is unix seconds from a previous answer.
export async function fetchOptionChain(symbol: string, expiration?: number, signal?: AbortSignal): Promise<StockOptionChain> {
  const trimmed = normalizeTickerSymbol(symbol);
  const response = await fetch(`/api/stock-options?symbol=${encodeURIComponent(trimmed)}${expiration ? `&date=${expiration}` : ''}`, { signal });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error?.message || `Option chain lookup failed (${response.status}).`);
  if (!data || !Array.isArray(data.expirations)) throw new Error('Option chains aren\'t available on this server yet - restart the dev server or redeploy.');
  return data as StockOptionChain;
}

// The expiry closest to `targetDays` out (default ~35 days: the usual income window, where time
// decay is fast but there's still premium to collect).
export function pickExpiration(expirations: readonly number[], nowMs = Date.now(), targetDays = 35): number | undefined {
  const future = expirations.filter(e => e * 1000 > nowMs + 86_400_000);
  if (!future.length) return undefined;
  return future.reduce((best, e) => (Math.abs(e * 1000 - nowMs - targetDays * 86_400_000) < Math.abs(best * 1000 - nowMs - targetDays * 86_400_000) ? e : best));
}
