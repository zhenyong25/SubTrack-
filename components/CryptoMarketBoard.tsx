import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, Coins, Gauge, Landmark, Layers, Link2, RefreshCw, Repeat, Search, Star, X } from 'lucide-react';
import CryptoAssetChart from './CryptoAssetChart';
import { cachedMarket, fetchMarketPage, fetchMarketSnapshot, fetchSectorCoins, fetchWatchlistQuotes, MARKET_LIMIT, MARKET_REFRESH_MS, searchMarketCoins, type MarketCoin } from '../services/cryptoMarketBoard';
import { FEATURED_SECTORS, fetchCategories, fetchFearGreed, type FearGreed } from '../services/cryptoMarketData';
import { ChainsPanel, DexPanel, ExchangesPanel, SectorsPanel } from './CryptoMarketExplorer';

// The market's sections, CoinMarketCap-style.
type Section = 'coins' | 'sectors' | 'dex' | 'exchanges' | 'chains';
const SECTIONS: { id: Section; label: string; icon: typeof Coins }[] = [
  { id: 'coins', label: 'Coins', icon: Coins }, { id: 'sectors', label: 'Sectors', icon: Layers }, { id: 'dex', label: 'DEX', icon: Repeat },
  { id: 'exchanges', label: 'Exchanges', icon: Landmark }, { id: 'chains', label: 'Chains', icon: Link2 },
];
const MAX_PAGES = 5; // up to the top 500 coins
type View = 'ranked' | 'gainers' | 'losers' | 'watchlist';
type Sort = 'rank' | 'price' | 'volume' | 'day' | 'week';
const VIEWS: { id: View; label: string }[] = [
  { id: 'ranked', label: 'Ranked' }, { id: 'gainers', label: 'Gainers' },
  { id: 'losers', label: 'Losers' }, { id: 'watchlist', label: 'Watchlist' },
];
const WATCH_KEY = 'subtrack_crypto_market_watchlist_v1';
const PER_PAGE = 20;
const formatCompact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 2 });
const formatUsdCompact = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 });
const formatUsd = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' });
const compact = (value?: number) => value === undefined ? '—' : formatUsdCompact.format(value);
const price = (value?: number) => {
  if (value === undefined) return '—';
  if (value >= 1 || value === 0) return formatUsd.format(value);
  return value < 0.000001 ? '$' + value.toExponential(3) : '$' + value.toLocaleString(undefined, { maximumSignificantDigits: 5 });
};
const supply = (value?: number) => value === undefined ? '—' : formatCompact.format(value);
const readWatchlist = (): string[] => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(WATCH_KEY) || '[]');
    return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string' && /^[\w.-]+$/.test(id)))].slice(0, MARKET_LIMIT) : [];
  } catch { return []; }
};

function Change({ value }: { value?: number }) {
  if (value === undefined) return <span className="text-secondary">—</span>;
  const className = value > 0 ? 'text-emerald-700 dark:text-emerald-400' : value < 0 ? 'text-rose-700 dark:text-rose-400' : 'text-secondary';
  return <span className={`whitespace-nowrap font-semibold tabular-nums ${className}`}>{value > 0 ? '+' : ''}{value.toFixed(2)}%</span>;
}

function CoinIcon({ coin }: { coin: Pick<MarketCoin, 'name' | 'logo' | 'symbol'> }) {
  const [failed, setFailed] = useState('');
  return coin.logo && coin.logo !== failed
    ? <img src={coin.logo} alt="" width={30} height={30} loading="lazy" onError={() => setFailed(coin.logo!)} className="h-[30px] w-[30px] shrink-0 rounded-full bg-background object-contain" />
    : <span aria-hidden="true" className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full bg-primary/10 text-[9px] font-bold text-primary">{coin.symbol.slice(0, 3)}</span>;
}

function Sparkline({ points, name }: { points: number[]; name: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (points.length < 2) return;
    const canvas = ref.current!, ctx = canvas.getContext('2d');
    if (!ctx) return;
    const min = Math.min(...points), span = Math.max(...points) - min;
    const path = points.map((p, i) => [4 + 192 * i / (points.length - 1), span ? 50 - 44 * (p - min) / span : 28]);
    const color = points[0] <= points[points.length - 1] ? '#16a67d' : '#e45871';
    const fill = ctx.createLinearGradient(0, 0, 0, 56);
    fill.addColorStop(0, color + '42');
    fill.addColorStop(1, color + '00');
    ctx.clearRect(0, 0, 200, 56);
    ctx.beginPath();
    path.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.lineTo(196, 56); ctx.lineTo(4, 56); ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
    ctx.beginPath();
    path.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.strokeStyle = color; ctx.stroke();
  }, [points]);
  return points.length < 2 ? <span className="text-secondary">—</span>
    : <canvas ref={ref} role="img" aria-label={`${name} 7-day price trend`} width={200} height={56} className="ml-auto h-7 w-[100px]" />;
}

function Metric({ label, value, change, note }: { label: string; value: string; change?: number; note?: string }) {
  return <div className="min-w-0 rounded-xl border border-border bg-surface px-3 py-2.5">
    <dt className="text-[11px] font-semibold text-secondary">{label}</dt>
    <dd className="mt-1 flex flex-wrap items-baseline gap-x-2 text-lg font-bold tabular-nums text-textMain">{value}
      {change !== undefined && <span className="text-[11px]" title="Change in the past 24 hours"><Change value={change} /></span>}
    </dd>
    {note && <dd className="mt-0.5 truncate text-[10px] text-secondary">{note}</dd>}
  </div>;
}

// The Fear & Greed index (0 extreme fear - 100 extreme greed) on a marked scale; the label
// says the mood, so the colour is never the only cue.
function FearGreedMetric({ index }: { index?: FearGreed }) {
  const past = index ? [['Yesterday', index.yesterday], ['Last week', index.lastWeek], ['Last month', index.lastMonth]].filter(([, v]) => v !== undefined) as [string, number][] : [];
  return <div className="min-w-0 rounded-xl border border-border bg-surface px-3 py-2.5" title={past.map(([label, value]) => `${label}: ${value}`).join(' · ')}>
    <dt className="flex items-center gap-1 text-[11px] font-semibold text-secondary"><Gauge size={12} aria-hidden />Fear &amp; Greed</dt>
    <dd className="mt-1 flex flex-wrap items-baseline gap-x-2 text-lg font-bold tabular-nums text-textMain">{index ? index.value : '—'}
      {index && <span className="text-[11px] font-semibold text-secondary">{index.label}</span>}
    </dd>
    {index && <dd aria-hidden="true" className="relative mt-1.5 h-1.5 rounded-full bg-gradient-to-r from-rose-500 via-amber-400 to-emerald-500">
      <span className="absolute top-1/2 h-3 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-textMain ring-2 ring-surface" style={{ left: `${index.value}%` }} />
    </dd>}
    {index?.yesterday !== undefined && <dd className="mt-1 text-[10px] text-secondary">Yesterday {index.yesterday}{index.lastWeek !== undefined ? ` · week ago ${index.lastWeek}` : ''}</dd>}
  </div>;
}

const col = 'py-3 pl-3 pr-3';
export default function CryptoMarketBoard() {
  const [snapshot, setSnapshot] = useState(cachedMarket);
  const [busy, setBusy] = useState(!snapshot);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [view, setView] = useState<View>('ranked');
  const [sort, setSort] = useState<Sort>('rank');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [watch, setWatch] = useState(readWatchlist);
  const [watchQuotes, setWatchQuotes] = useState<MarketCoin[]>([]);
  const [watchError, setWatchError] = useState('');
  const [searchResult, setSearchResult] = useState<MarketCoin[]>();
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [chart, setChart] = useState<Pick<MarketCoin, 'id' | 'name' | 'symbol' | 'logo' | 'price' | 'day'>>();
  const searchController = useRef<AbortController | null>(null);
  const [section, setSection] = useState<Section>('coins');
  const [sector, setSector] = useState<{ id: string; name: string }>();
  const [sectorCoins, setSectorCoins] = useState<{ id: string; coins?: MarketCoin[]; error?: string }>();
  const [morePages, setMorePages] = useState<MarketCoin[][]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState('');
  const [fearGreed, setFearGreed] = useState<FearGreed>();
  const [sectorCaps, setSectorCaps] = useState<{ defi?: number; defiChange?: number; stable?: number; stableChange?: number; rwa?: number; rwaChange?: number }>({});

  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    const load = async (force = false) => {
      if (loading || (!force && Date.now() - (cachedMarket()?.fetchedAt ?? 0) < MARKET_REFRESH_MS)) return;
      loading = true;
      setBusy(true);
      try {
        const result = await fetchMarketSnapshot(controller.signal);
        if (!controller.signal.aborted) { setSnapshot(result); setError(''); }
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Could not load market data.');
      } finally {
        loading = false;
        if (!controller.signal.aborted) setBusy(false);
      }
    };
    const check = () => { if (document.visibilityState === 'visible') void load(); };
    void load(refresh > 0);
    const timer = window.setInterval(check, MARKET_REFRESH_MS);
    document.addEventListener('visibilitychange', check);
    return () => { controller.abort(); window.clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, [refresh]);

  useEffect(() => {
    if (view !== 'watchlist' || !snapshot) return;
    const listed = new Set(snapshot.coins.map(coin => coin.id));
    const extra = watch.filter(id => !listed.has(id));
    setWatchError('');
    if (!extra.length) return;
    const controller = new AbortController();
    void fetchWatchlistQuotes(extra, controller.signal).then(coins => {
      if (!controller.signal.aborted) setWatchQuotes(coins);
    }).catch(() => { if (!controller.signal.aborted) setWatchError('Some watchlist quotes could not be refreshed.'); });
    return () => controller.abort();
  }, [snapshot, view, watch]);
  useEffect(() => () => searchController.current?.abort(), []);

  // Fear & Greed, and the DeFi, stablecoin and RWA totals (from the sectors feed, which is fetched
  // after the coins so CoinGecko's free tier isn't asked for everything at once).
  const loaded = Boolean(snapshot);
  useEffect(() => {
    if (!loaded) return;
    const controller = new AbortController();
    fetchFearGreed(controller.signal).then(setFearGreed, () => undefined);
    fetchCategories(controller.signal).then(categories => {
      const of = (id: string) => categories.find(row => row.id === id);
      const defi = of('decentralized-finance-defi'), stable = of('stablecoins'), rwa = of('real-world-assets-rwa');
      setSectorCaps({ defi: defi?.cap, defiChange: defi?.change, stable: stable?.cap, stableChange: stable?.change, rwa: rwa?.cap, rwaChange: rwa?.change });
    }, () => undefined);
    return () => controller.abort();
  }, [loaded, refresh]);

  // A sector's coins, when one is picked.
  useEffect(() => {
    if (!sector) { setSectorCoins(undefined); return; }
    const controller = new AbortController();
    setSectorCoins({ id: sector.id });
    fetchSectorCoins(sector.id, controller.signal).then(
      coins => { if (!controller.signal.aborted) setSectorCoins({ id: sector.id, coins }); },
      error => { if (!controller.signal.aborted) setSectorCoins({ id: sector.id, error: error instanceof Error ? error.message : 'Could not load this sector.' }); },
    );
    return () => controller.abort();
  }, [sector]);
  const openSector = (next?: { id: string; name: string }) => {
    cancelSearch(); setSector(next); setSection('coins'); setPage(1);
    if (view === 'watchlist') setView('ranked');
  };
  const loadMore = async () => {
    if (loadingMore || morePages.length + 1 >= MAX_PAGES) return;
    setLoadingMore(true); setMoreError('');
    try {
      const coins = await fetchMarketPage(morePages.length + 2, new AbortController().signal);
      setMorePages(pages => [...pages, coins]);
    } catch (error) {
      setMoreError(error instanceof Error ? error.message : 'Could not load more coins.');
    } finally { setLoadingMore(false); }
  };

  const top = snapshot?.coins;
  const allRanked = useMemo(() => {
    const coins = new Map<string, MarketCoin>();
    [...(top ?? []), ...morePages.flat()].forEach(coin => { if (!coins.has(coin.id)) coins.set(coin.id, coin); });
    return [...coins.values()];
  }, [top, morePages]);
  const sectorList = sector && sectorCoins?.id === sector.id ? sectorCoins.coins : undefined;
  const ranked = sector && view !== 'watchlist' ? sectorList ?? [] : allRanked;
  const filtered = useMemo(() => {
    const search = query.trim().toLowerCase();
    const saved = new Map([...watchQuotes, ...ranked].map(coin => [coin.id, coin]));
    const source: MarketCoin[] = searchResult ?? (view === 'watchlist'
      ? watch.map(id => saved.get(id) ?? { id, name: id, symbol: id.toUpperCase(), history: [] })
      : ranked);
    const matches = source.filter(coin => {
      if (!searchResult && search && !`${coin.name} ${coin.symbol} ${coin.id}`.toLowerCase().includes(search)) return false;
      if (view === 'gainers' && !searchResult) return (coin.day ?? 0) > 0;
      if (view === 'losers' && !searchResult) return (coin.day ?? 0) < 0;
      return true;
    });
    if (searchResult) return matches;
    if (view === 'gainers' || view === 'losers') return matches.sort((a, b) => view === 'gainers' ? b.day! - a.day! : a.day! - b.day!);
    return matches.sort((a, b) => sort === 'rank' ? (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.name.localeCompare(b.name)
      : (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity) || a.name.localeCompare(b.name));
  }, [ranked, query, searchResult, sort, view, watch, watchQuotes]);
  const pages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
  const currentPage = Math.min(page, pages);
  const visible = filtered.slice((currentPage - 1) * PER_PAGE, currentPage * PER_PAGE);
  const toggleStar = (id: string) => {
    const next = watch.includes(id) ? watch.filter(saved => saved !== id) : [...watch, id];
    if (next.length > MARKET_LIMIT) return;
    setWatch(next);
    try { localStorage.setItem(WATCH_KEY, JSON.stringify(next)); } catch { /* Still available until the page closes. */ }
  };
  const cancelSearch = () => {
    searchController.current?.abort();
    setSearchResult(undefined); setSearching(false); setSearchError('');
  };
  const searchAll = async () => {
    if (query.trim().length < 2 || searching) return;
    cancelSearch();
    const controller = new AbortController();
    searchController.current = controller;
    setSearching(true);
    try {
      const results = await searchMarketCoins(query.trim(), controller.signal);
      if (!controller.signal.aborted) { setSearchResult(results); setPage(1); }
    } catch (error) {
      if (!controller.signal.aborted) setSearchError(error instanceof Error ? error.message : 'Could not search the market.');
    } finally {
      if (!controller.signal.aborted) setSearching(false);
    }
  };

  return <section aria-labelledby="crypto-market-heading" className="min-w-0 space-y-4">
    <header className="overflow-hidden rounded-2xl border border-border bg-background p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="crypto-market-heading" className="flex items-center gap-2 text-xl font-extrabold text-textMain sm:text-2xl"><Activity size={22} className="text-primary" /> Crypto market</h2>
          <p className="mt-1 text-xs font-medium text-secondary">{snapshot ? `USD · Updated ${new Date(snapshot.fetchedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : 'Prices shown in USD'}</p>
        </div>
        <button type="button" disabled={busy} onClick={() => setRefresh(value => value + 1)} className="flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-xs font-semibold text-textMain hover:border-primary disabled:opacity-60">
          <RefreshCw size={14} className={busy ? 'animate-spin' : ''} />{busy ? 'Refreshing…' : 'Refresh market'}
        </button>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        <Metric label="Global market cap" value={compact(snapshot?.global?.cap)} change={snapshot?.global?.change}
          note={snapshot?.global?.coins ? `${supply(snapshot.global.coins)} coins · ${supply(snapshot.global.markets)} markets` : undefined} />
        <Metric label="Global 24h volume" value={compact(snapshot?.global?.volume)}
          note={snapshot?.global?.volume && snapshot.global.cap ? `${(snapshot.global.volume / snapshot.global.cap * 100).toFixed(1)}% of market cap` : undefined} />
        <Metric label="Bitcoin dominance" value={snapshot?.global?.dominance === undefined ? '—' : `${snapshot.global.dominance.toFixed(1)}%`}
          note={snapshot?.global?.ethDominance === undefined ? undefined : `Ethereum ${snapshot.global.ethDominance.toFixed(1)}%`} />
        <FearGreedMetric index={fearGreed} />
        <Metric label="DeFi market cap" value={compact(sectorCaps.defi)} change={sectorCaps.defiChange} />
        <Metric label="Stablecoins" value={compact(sectorCaps.stable)} change={sectorCaps.stableChange}
          note={sectorCaps.rwa === undefined ? undefined : `Real-world assets ${compact(sectorCaps.rwa)}`} />
      </dl>
      {!!snapshot?.trending.length && <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="mr-1 text-xs font-semibold text-secondary">Trending on CoinGecko</span>
        {snapshot.trending.map(coin => <button key={coin.id} type="button" onClick={() => setChart(coin)} title={coin.name}
          className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs font-bold text-textMain hover:border-primary">{coin.symbol}</button>)}
      </div>}
    </header>
    {error && <p role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">{error} {snapshot && 'Showing the last fetched prices.'}</p>}
    <nav aria-label="Market sections" className="flex gap-1 overflow-x-auto pb-0.5">
      {SECTIONS.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-pressed={section === id} onClick={() => setSection(id)}
        className={`flex shrink-0 items-center gap-1.5 rounded-xl border px-3.5 py-2 text-sm font-bold ${section === id ? 'border-primary bg-primary text-white' : 'border-border bg-surface text-secondary hover:text-textMain'}`}>
        <Icon size={15} aria-hidden />{label}
      </button>)}
    </nav>
    {section !== 'coins' ? <div className="overflow-hidden rounded-2xl border border-border bg-surface">
      {section === 'sectors' && <SectorsPanel onOpen={openSector} />}
      {section === 'dex' && <DexPanel />}
      {section === 'exchanges' && <ExchangesPanel btcPrice={allRanked.find(coin => coin.id === 'bitcoin')?.price} />}
      {section === 'chains' && <ChainsPanel />}
    </div> : <div className="overflow-hidden rounded-2xl border border-border bg-surface">
      <div className="space-y-3 border-b border-border p-3 sm:p-4">
        {view !== 'watchlist' && !searchResult && <div role="group" aria-label="Sector" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
          <button type="button" aria-pressed={!sector} onClick={() => openSector(undefined)}
            className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold ${!sector ? 'border-primary bg-primary/15 text-primary' : 'border-border text-secondary hover:text-textMain'}`}>All coins</button>
          {sector && !FEATURED_SECTORS.some(item => item.id === sector.id) && <button type="button" aria-pressed="true" onClick={() => openSector(undefined)}
            className="flex shrink-0 items-center gap-1 rounded-full border border-primary bg-primary/15 px-3 py-1 text-xs font-semibold text-primary">{sector.name}<X size={12} aria-label="Clear sector" /></button>}
          {FEATURED_SECTORS.map(item => <button key={item.id} type="button" aria-pressed={sector?.id === item.id} onClick={() => openSector(sector?.id === item.id ? undefined : { id: item.id, name: item.label })}
            className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold ${sector?.id === item.id ? 'border-primary bg-primary/15 text-primary' : 'border-border text-secondary hover:text-textMain'}`}>{item.label}</button>)}
          <button type="button" onClick={() => setSection('sectors')} className="shrink-0 rounded-full px-2 py-1 text-xs font-semibold text-primary">All sectors →</button>
        </div>}
        <div className="flex flex-wrap gap-1.5" aria-label="Market view">
          {VIEWS.map(({ id, label }) => {
            const Icon = id === 'watchlist' ? Star : id === 'gainers' ? ArrowUpRight : id === 'losers' ? ArrowDownRight : Activity;
            return <button key={id} type="button" aria-pressed={view === id} onClick={() => { cancelSearch(); setView(id); setPage(1); }}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${view === id ? 'bg-primary/15 text-primary' : 'text-secondary hover:bg-background'}`}>
              <Icon size={14} />{label}{id === 'watchlist' && watch.length ? ` (${watch.length})` : ''}
            </button>;
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <form className="flex min-w-0 flex-1 basis-64 items-center gap-2" onSubmit={event => { event.preventDefault(); void searchAll(); }}>
            <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-border bg-background px-2.5 focus-within:border-primary">
              <Search size={15} className="shrink-0 text-secondary" />
              <input type="search" aria-label="Search coins" placeholder="Filter by name or ticker" value={query}
                onChange={event => { cancelSearch(); setQuery(event.target.value); setPage(1); }}
                className="min-w-0 flex-1 bg-transparent py-2 text-xs text-textMain outline-none" />
            </label>
            <button disabled={query.trim().length < 2 || searching} type="submit" className="shrink-0 rounded-lg border border-border px-2.5 py-2 text-xs font-semibold text-primary disabled:opacity-45">{searching ? 'Searching…' : 'Search all'}</button>
          </form>
          {(view === 'ranked' || view === 'watchlist') && !searchResult && <select aria-label="Sort coins" value={sort} onChange={event => { setSort(event.target.value as Sort); setPage(1); }}
            className="rounded-lg border border-border bg-background px-2 py-2 text-xs text-textMain">
            <option value="rank">Market cap rank</option><option value="price">Highest price</option><option value="volume">Highest 24h volume</option>
            <option value="day">24h change</option><option value="week">7d change</option>
          </select>}
        </div>
        {searchError && <p role="alert" className="text-xs text-rose-600 dark:text-rose-300">{searchError}</p>}
        {searchResult && <p className="text-xs text-secondary">CoinGecko search results <button type="button" className="ml-1 font-semibold text-primary" onClick={cancelSearch}>Back to local filter</button></p>}
        {view === 'watchlist' && watchError && <p className="text-xs text-secondary">{watchError}</p>}
      </div>
      {sector && view !== 'watchlist' && !searchResult && sectorCoins?.error ? <p role="alert" className="m-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">{sectorCoins.error}</p>
        : (busy && !snapshot && !searchResult) || (sector && view !== 'watchlist' && !searchResult && !sectorList) ? <p role="status" className="p-8 text-center text-sm text-secondary">{sector ? `Loading ${sector.name} coins…` : 'Loading market prices…'}</p>
        : visible.length ? <div className="overflow-x-auto" role="region" aria-label="Crypto market prices" tabIndex={0}>
          <table className="w-full text-left text-xs">
            <thead className="bg-background text-[11px] font-semibold text-secondary">
              <tr>
                <th scope="col" className="py-2.5 pl-3 pr-1"><span className="sr-only">Watchlist</span><Star size={13} aria-hidden="true" /></th>
                <th scope="col" className="whitespace-nowrap py-2.5 pl-2 pr-3">Coin</th>
                <th scope="col" className="whitespace-nowrap p-2.5 text-right">Price</th>
                <th scope="col" className="whitespace-nowrap p-2.5 text-right">24h</th>
                <th scope="col" className="hidden whitespace-nowrap p-2.5 text-right lg:table-cell">1h</th>
                <th scope="col" className="hidden whitespace-nowrap p-2.5 text-right md:table-cell">7d</th>
                <th scope="col" className="hidden whitespace-nowrap p-2.5 text-right sm:table-cell">Market cap</th>
                <th scope="col" className="hidden whitespace-nowrap p-2.5 text-right lg:table-cell">24h volume</th>
                <th scope="col" className="hidden whitespace-nowrap py-2.5 pl-2 pr-3 text-right md:table-cell">7d trend</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {visible.map(coin => {
                const starred = watch.includes(coin.id);
                return <tr key={coin.id} className="hover:bg-background/65">
                  <td className="py-2 pl-2">
                    <button type="button" aria-label={`${starred ? 'Remove' : 'Add'} ${coin.name} ${starred ? 'from' : 'to'} watchlist`} aria-pressed={starred}
                      disabled={!starred && watch.length >= MARKET_LIMIT}
                      onClick={() => toggleStar(coin.id)} className={`grid h-8 w-8 place-items-center rounded-lg hover:bg-background ${starred ? 'text-amber-500' : 'text-secondary'}`}>
                      <Star size={15} fill={starred ? 'currentColor' : 'none'} />
                    </button>
                  </td>
                  <th scope="row" className="max-w-[134px] py-2 pr-1 font-normal sm:max-w-none">
                    <button type="button" title={coin.name} aria-label={`View ${coin.name} market chart`} onClick={() => setChart(coin)} className="flex max-w-full items-center gap-2 rounded-lg text-left hover:text-primary">
                      <CoinIcon coin={coin} />
                      <span className="min-w-0"><span className="block truncate font-bold text-textMain">{coin.name}</span><span className="block truncate text-[10px] text-secondary">{coin.rank ? `#${coin.rank} · ` : ''}{coin.symbol}</span></span>
                    </button>
                  </th>
                  <td className="whitespace-nowrap px-2 py-3 text-right font-semibold tabular-nums text-textMain">{price(coin.price)}</td>
                  <td className="whitespace-nowrap px-2 py-3 text-right"><Change value={coin.day} /></td>
                  <td className={`${col} hidden text-right lg:table-cell`}><Change value={coin.hour} /></td>
                  <td className={`${col} hidden text-right md:table-cell`}><Change value={coin.week} /></td>
                  <td className={`${col} hidden whitespace-nowrap text-right tabular-nums text-textMain sm:table-cell`}>{compact(coin.cap)}</td>
                  <td className={`${col} hidden whitespace-nowrap text-right tabular-nums text-secondary lg:table-cell`}>{compact(coin.volume)}</td>
                  <td className={`${col} hidden text-right md:table-cell`}><Sparkline points={coin.history} name={coin.name} /></td>
                </tr>;
              })}
            </tbody>
          </table>
        </div> : <p className="p-8 text-center text-sm text-secondary">{view === 'watchlist' && !watch.length && !searchResult ? 'Star a coin to add it to your watchlist.' : error && !snapshot && !searchResult ? 'Prices are unavailable. Refresh to retry.' : 'No coins match this view.'}</p>}
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border p-3 text-[11px] text-secondary">
        <p>{filtered.length ? `${(currentPage - 1) * PER_PAGE + 1}–${Math.min(currentPage * PER_PAGE, filtered.length)} of ${filtered.length}` : '0 coins'} · {searchResult ? 'Search results' : view === 'watchlist' ? 'Saved on this browser' : sector ? `Top ${ranked.length} in ${sector.name}` : `Top ${ranked.length || MARKET_LIMIT} by market cap`} · <a href="https://www.coingecko.com/" target="_blank" rel="noreferrer" className="font-semibold text-primary underline">CoinGecko</a></p>
        {!sector && !searchResult && view !== 'watchlist' && top && morePages.length + 1 < MAX_PAGES && currentPage === pages && <span className="flex items-center gap-2">
          {moreError && <span role="alert" className="text-rose-600 dark:text-rose-300">{moreError}</span>}
          <button type="button" disabled={loadingMore} onClick={() => void loadMore()} className="rounded-lg border border-border px-2.5 py-1 font-semibold text-primary disabled:opacity-50">{loadingMore ? 'Loading…' : `Load ranks ${allRanked.length + 1}–${allRanked.length + MARKET_LIMIT}`}</button>
        </span>}
        {pages > 1 && <div className="flex items-center gap-1">
          <button type="button" aria-label="Previous market page" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)} className="rounded-lg border border-border p-1 text-textMain disabled:opacity-35"><ChevronLeft size={16} /></button>
          <span className="px-1 tabular-nums">{currentPage} / {pages}</span>
          <button type="button" aria-label="Next market page" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)} className="rounded-lg border border-border p-1 text-textMain disabled:opacity-35"><ChevronRight size={16} /></button>
        </div>}
      </footer>
    </div>}
    {chart && (() => {
      const detail = [...ranked, ...watchQuotes, ...(searchResult ?? [])].find(coin => coin.id === chart.id);
      return <CryptoAssetChart markets={[{ ...chart, key: `coingecko:${chart.id}` }]} onClose={() => setChart(undefined)}
        overview={detail ? [
          { label: 'Market cap', value: compact(detail.cap) }, { label: '24h volume', value: compact(detail.volume) },
          { label: 'Circulating supply', value: supply(detail.supply) }, { label: '24h range', value: detail.low === undefined || detail.high === undefined ? '—' : `${price(detail.low)} – ${price(detail.high)}` },
          { label: 'All-time high', value: price(detail.ath) },
        ] : undefined} />;
    })()}
  </section>;
}
