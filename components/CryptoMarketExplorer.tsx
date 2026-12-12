import React, { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';
import {
  DEX_NETWORKS, fetchCategories, fetchChains, fetchDexPairs, fetchDexVolumes, fetchExchanges,
  type DexPair, type DexVolumes, type MarketCategory, type MarketChain, type MarketExchange,
} from '../services/cryptoMarketData';

// The CoinMarketCap-style views of the market tab beyond the coin list: sectors, DEX pairs and
// volumes, exchanges and chains. Each loads when opened.

const formatUsdCompact = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 });
const formatUsd = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' });
const formatCount = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
export const compactUsd = (value?: number) => value === undefined ? '—' : formatUsdCompact.format(value);
export const priceUsd = (value?: number) => {
  if (value === undefined) return '—';
  if (value >= 1 || value === 0) return formatUsd.format(value);
  return value < 0.000001 ? '$' + value.toExponential(3) : '$' + value.toLocaleString(undefined, { maximumSignificantDigits: 5 });
};
const age = (time?: number) => {
  if (!time) return '—';
  const minutes = Math.max(0, (Date.now() - time) / 60_000);
  return minutes < 60 ? `${Math.round(minutes)}m` : minutes < 48 * 60 ? `${Math.round(minutes / 60)}h` : `${Math.round(minutes / 1440)}d`;
};

export function Change({ value }: { value?: number }) {
  if (value === undefined) return <span className="text-secondary">—</span>;
  const className = value > 0 ? 'text-emerald-700 dark:text-emerald-400' : value < 0 ? 'text-rose-700 dark:text-rose-400' : 'text-secondary';
  return <span className={`whitespace-nowrap font-semibold tabular-nums ${className}`}>{value > 0 ? '+' : ''}{Math.abs(value) >= 1000 ? formatCount.format(value) : value.toFixed(2)}%</span>;
}

const Logo: React.FC<{ src?: string; label: string; size?: number; square?: boolean }> = ({ src, label, size = 26, square = false }) => {
  const [failed, setFailed] = useState('');
  const style = { width: size, height: size };
  const shape = square ? 'rounded-md' : 'rounded-full';
  return src && src !== failed
    ? <img src={src} alt="" style={style} loading="lazy" onError={() => setFailed(src)} className={`shrink-0 ${shape} bg-background object-contain`} />
    : <span aria-hidden="true" style={style} className={`grid shrink-0 place-items-center ${shape} bg-primary/10 text-[9px] font-bold text-primary`}>{label.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase()}</span>;
};

// Load a feed when the view opens; `key` reloads it.
function useFeed<T>(load: (signal: AbortSignal) => Promise<T>, key: string) {
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>({ key: '' });
  useEffect(() => {
    const controller = new AbortController();
    setState(previous => ({ key, data: previous.key === key ? previous.data : undefined }));
    load(controller.signal).then(
      data => { if (!controller.signal.aborted) setState({ key, data }); },
      error => { if (!controller.signal.aborted) setState({ key, error: error instanceof Error ? error.message : 'Could not load this view.' }); },
    );
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { data: state.key === key ? state.data : undefined, error: state.key === key ? state.error : undefined, loading: state.key !== key || (!state.data && !state.error) };
}

function Status({ loading, error, empty, what }: { loading: boolean; error?: string; empty: boolean; what: string }) {
  if (error) return <p role="alert" className="m-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">{error}</p>;
  if (loading) return <p role="status" className="flex items-center justify-center gap-2 p-8 text-sm text-secondary"><Loader2 size={15} className="animate-spin" />Loading {what}…</p>;
  if (empty) return <p className="p-8 text-center text-sm text-secondary">Nothing to show yet.</p>;
  return null;
}

const th = 'whitespace-nowrap p-2.5 text-right';
const td = 'whitespace-nowrap px-2.5 py-2.5 text-right tabular-nums';
function Table({ label, head, children }: { label: string; head: React.ReactNode; children: React.ReactNode }) {
  return <div className="overflow-x-auto" role="region" aria-label={label} tabIndex={0}>
    <table className="w-full text-left text-xs">
      <thead className="bg-background text-[11px] font-semibold text-secondary"><tr>{head}</tr></thead>
      <tbody className="divide-y divide-border">{children}</tbody>
    </table>
  </div>;
}
function Source({ children }: { children: React.ReactNode }) {
  return <footer className="border-t border-border p-3 text-[11px] text-secondary">{children}</footer>;
}
const link = (href: string, label: string) => <a href={href} target="_blank" rel="noreferrer" className="font-semibold text-primary underline">{label}</a>;
function Pills<T extends string>({ label, options, value, onChange }: { label: string; options: { id: T; label: string }[]; value: T; onChange: (id: T) => void }) {
  return <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
    {options.map(option => <button key={option.id || 'all'} type="button" aria-pressed={value === option.id} onClick={() => onChange(option.id)}
      className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${value === option.id ? 'bg-primary/15 text-primary' : 'border border-border text-secondary hover:text-textMain'}`}>{option.label}</button>)}
  </div>;
}

// --- Sectors -----------------------------------------------------------------------------------
export function SectorsPanel({ onOpen }: { onOpen: (sector: { id: string; name: string }) => void }) {
  const { data, error, loading } = useFeed(fetchCategories, 'sectors');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'cap' | 'change' | 'volume'>('cap');
  const [shown, setShown] = useState(50);
  const rows = useMemo(() => (data ?? [])
    .filter(row => row.name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => sort === 'cap' ? b.cap - a.cap : (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity)), [data, query, sort]);
  return <>
    <div className="flex flex-wrap items-center gap-2 border-b border-border p-3 sm:p-4">
      <input type="search" aria-label="Filter sectors" placeholder="Filter sectors, e.g. RWA, AI, meme" value={query} onChange={event => { setQuery(event.target.value); setShown(50); }}
        className="min-w-0 flex-1 basis-56 rounded-lg border border-border bg-background px-2.5 py-2 text-xs text-textMain outline-none focus:border-primary" />
      <select aria-label="Sort sectors" value={sort} onChange={event => setSort(event.target.value as typeof sort)} className="rounded-lg border border-border bg-background px-2 py-2 text-xs text-textMain">
        <option value="cap">Market cap</option><option value="change">24h change</option><option value="volume">24h volume</option>
      </select>
    </div>
    <Status loading={loading} error={error} empty={!rows.length} what="sectors" />
    {!!rows.length && <Table label="Crypto sectors" head={<>
      <th scope="col" className="py-2.5 pl-3 pr-1">#</th><th scope="col" className="whitespace-nowrap p-2.5">Sector</th>
      <th scope="col" className="hidden whitespace-nowrap p-2.5 sm:table-cell">Top coins</th>
      <th scope="col" className={th}>Market cap</th><th scope="col" className={th}>24h</th><th scope="col" className={`${th} hidden md:table-cell`}>24h volume</th>
    </>}>
      {rows.slice(0, shown).map((row: MarketCategory, index) => <tr key={row.id} className="hover:bg-background/65">
        <td className="py-2.5 pl-3 pr-1 tabular-nums text-secondary">{index + 1}</td>
        <th scope="row" className="p-2.5 font-normal">
          <button type="button" onClick={() => onOpen(row)} className="text-left font-bold text-textMain hover:text-primary" aria-label={`Show ${row.name} coins`}>{row.name}</button>
        </th>
        <td className="hidden p-2.5 sm:table-cell"><span className="flex -space-x-1.5">{row.logos.map(src => <Logo key={src} src={src} label="" size={20} />)}</span></td>
        <td className={`${td} font-semibold text-textMain`}>{compactUsd(row.cap)}</td>
        <td className={td}><Change value={row.change} /></td>
        <td className={`${td} hidden text-secondary md:table-cell`}>{compactUsd(row.volume)}</td>
      </tr>)}
    </Table>}
    {rows.length > shown && <div className="border-t border-border p-3 text-center"><button type="button" onClick={() => setShown(shown + 50)} className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-primary">Show 50 more of {rows.length}</button></div>}
    <Source>{data ? `${data.length} sectors` : 'Sectors'} · Pick one to see its coins · {link('https://www.coingecko.com/en/categories', 'CoinGecko')}</Source>
  </>;
}

// --- DEX ---------------------------------------------------------------------------------------
type DexView = 'trending' | 'new' | 'volume';
export function DexPanel() {
  const [view, setView] = useState<DexView>('trending');
  const [network, setNetwork] = useState('');
  return <>
    <div className="space-y-2.5 border-b border-border p-3 sm:p-4">
      <Pills label="DEX view" value={view} onChange={setView} options={[{ id: 'trending', label: 'Trending pairs' }, { id: 'new', label: 'New pairs' }, { id: 'volume', label: 'DEX volume ranking' }]} />
      {view !== 'volume' && <Pills label="Chain" value={network} onChange={setNetwork} options={DEX_NETWORKS} />}
    </div>
    {view === 'volume' ? <DexVolumeTable /> : <DexPairsTable list={view} network={network} />}
  </>;
}

function DexPairsTable({ list, network }: { list: 'trending' | 'new'; network: string }) {
  const { data, error, loading } = useFeed(signal => fetchDexPairs(list, network, signal), `${list}:${network}`);
  const rows = data ?? [];
  return <>
    <Status loading={loading} error={error} empty={!rows.length} what="DEX pairs" />
    {!!rows.length && <Table label={list === 'new' ? 'New DEX pairs' : 'Trending DEX pairs'} head={<>
      <th scope="col" className="whitespace-nowrap py-2.5 pl-3 pr-2.5">Pair</th>
      <th scope="col" className={th}>Price</th><th scope="col" className={`${th} hidden lg:table-cell`}>1h</th><th scope="col" className={th}>24h</th>
      <th scope="col" className={`${th} hidden sm:table-cell`}>24h volume</th><th scope="col" className={`${th} hidden md:table-cell`}>Liquidity</th>
      <th scope="col" className={`${th} hidden lg:table-cell`}>FDV</th><th scope="col" className={`${th} hidden md:table-cell`}>24h buys / sells</th>
      <th scope="col" className={`${th} hidden sm:table-cell`}>Age</th>
    </>}>
      {rows.map((pair: DexPair) => <tr key={pair.id} className="hover:bg-background/65">
        <th scope="row" className="py-2 pl-3 pr-2.5 font-normal">
          <a href={pair.url} target="_blank" rel="noreferrer" className="flex max-w-[210px] items-center gap-2 hover:text-primary sm:max-w-none" title={`${pair.name} on ${pair.dex ?? pair.networkName} — opens GeckoTerminal`}>
            <Logo src={pair.logo} label={pair.symbol} />
            <span className="min-w-0">
              <span className="flex items-center gap-1 truncate font-bold text-textMain">{pair.name}<ExternalLink size={11} className="shrink-0 text-secondary" aria-hidden /></span>
              <span className="block truncate text-[10px] text-secondary">{pair.networkName}{pair.dex ? ` · ${pair.dex}` : ''}</span>
            </span>
          </a>
        </th>
        <td className={`${td} font-semibold text-textMain`}>{priceUsd(pair.price)}</td>
        <td className={`${td} hidden lg:table-cell`}><Change value={pair.h1} /></td>
        <td className={td}><Change value={pair.h24} /></td>
        <td className={`${td} hidden text-textMain sm:table-cell`}>{compactUsd(pair.volume)}</td>
        <td className={`${td} hidden text-secondary md:table-cell`}>{compactUsd(pair.liquidity)}</td>
        <td className={`${td} hidden text-secondary lg:table-cell`}>{compactUsd(pair.cap ?? pair.fdv)}</td>
        <td className={`${td} hidden md:table-cell`}>{pair.buys === undefined ? '—' : <><span className="text-emerald-700 dark:text-emerald-400">{formatCount.format(pair.buys)}</span><span className="text-secondary"> / </span><span className="text-rose-700 dark:text-rose-400">{formatCount.format(pair.sells ?? 0)}</span></>}</td>
        <td className={`${td} hidden text-secondary sm:table-cell`}>{age(pair.createdAt)}</td>
      </tr>)}
    </Table>}
    <Source>{list === 'new' ? 'Pools created most recently' : 'Pools with the most activity now'} · New tokens are high-risk: check liquidity before trading · {link('https://www.geckoterminal.com/', 'GeckoTerminal')}</Source>
  </>;
}

function DexVolumeTable() {
  const { data, error, loading } = useFeed<DexVolumes>(fetchDexVolumes, 'volume');
  const rows = data?.dexes ?? [];
  return <>
    {data && <dl className="grid grid-cols-2 gap-2 border-b border-border p-3 sm:grid-cols-3 sm:p-4">
      <div className="rounded-xl border border-border bg-background px-3 py-2"><dt className="text-[11px] font-semibold text-secondary">DEX volume (24h)</dt><dd className="mt-0.5 flex flex-wrap items-baseline gap-2 text-base font-bold tabular-nums text-textMain">{compactUsd(data.total)}<span className="text-[11px]"><Change value={data.change} /></span></dd></div>
      <div className="rounded-xl border border-border bg-background px-3 py-2"><dt className="text-[11px] font-semibold text-secondary">DEX volume (7d)</dt><dd className="mt-0.5 text-base font-bold tabular-nums text-textMain">{compactUsd(data.total7d)}</dd></div>
      {rows[0] && data.total ? <div className="rounded-xl border border-border bg-background px-3 py-2"><dt className="text-[11px] font-semibold text-secondary">Largest DEX</dt><dd className="mt-0.5 truncate text-base font-bold text-textMain">{rows[0].name} <span className="text-xs font-semibold text-secondary">{(rows[0].volume / data.total * 100).toFixed(1)}%</span></dd></div> : null}
    </dl>}
    <Status loading={loading} error={error} empty={!rows.length} what="DEX volumes" />
    {!!rows.length && <Table label="DEX volume ranking" head={<>
      <th scope="col" className="py-2.5 pl-3 pr-1">#</th><th scope="col" className="whitespace-nowrap p-2.5">Exchange</th>
      <th scope="col" className={th}>24h volume</th><th scope="col" className={th}>24h</th>
      <th scope="col" className={`${th} hidden sm:table-cell`}>7d volume</th><th scope="col" className={`${th} hidden md:table-cell`}>30d volume</th>
      <th scope="col" className="hidden whitespace-nowrap p-2.5 lg:table-cell">Chains</th>
    </>}>
      {rows.map((dex, index) => <tr key={dex.name} className="hover:bg-background/65">
        <td className="py-2.5 pl-3 pr-1 tabular-nums text-secondary">{index + 1}</td>
        <th scope="row" className="p-2 font-normal">
          {dex.url ? <a href={dex.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 font-bold text-textMain hover:text-primary"><Logo src={dex.logo} label={dex.name} size={22} />{dex.name}</a>
            : <span className="flex items-center gap-2 font-bold text-textMain"><Logo src={dex.logo} label={dex.name} size={22} />{dex.name}</span>}
        </th>
        <td className={`${td} font-semibold text-textMain`}>{compactUsd(dex.volume)}</td>
        <td className={td}><Change value={dex.change} /></td>
        <td className={`${td} hidden text-secondary sm:table-cell`}>{compactUsd(dex.volume7d)}</td>
        <td className={`${td} hidden text-secondary md:table-cell`}>{compactUsd(dex.volume30d)}</td>
        <td className="hidden max-w-[240px] truncate p-2.5 text-secondary lg:table-cell" title={dex.chains.join(', ')}>{dex.chains.slice(0, 3).join(', ')}{dex.chains.length > 3 ? ` +${dex.chains.length - 3}` : ''}</td>
      </tr>)}
    </Table>}
    <Source>Spot DEXs by trading volume, all chains · {link('https://defillama.com/dexs', 'DefiLlama')}</Source>
  </>;
}

// --- Exchanges ---------------------------------------------------------------------------------
export function ExchangesPanel({ btcPrice }: { btcPrice?: number }) {
  const { data, error, loading } = useFeed(fetchExchanges, 'exchanges');
  const [sort, setSort] = useState<'trust' | 'volume'>('trust');
  const rows = useMemo(() => (data ?? []).slice().sort((a, b) => sort === 'trust'
    ? (a.trustRank ?? Infinity) - (b.trustRank ?? Infinity) : (b.volumeBtc ?? -1) - (a.volumeBtc ?? -1)), [data, sort]);
  const volume = (row: MarketExchange) => row.volumeBtc === undefined ? '—' : btcPrice ? compactUsd(row.volumeBtc * btcPrice) : `${formatCount.format(row.volumeBtc)} BTC`;
  return <>
    <div className="border-b border-border p-3 sm:p-4">
      <Pills label="Sort exchanges" value={sort} onChange={setSort} options={[{ id: 'trust', label: 'Trust score' }, { id: 'volume', label: '24h volume' }]} />
    </div>
    <Status loading={loading} error={error} empty={!rows.length} what="exchanges" />
    {!!rows.length && <Table label="Crypto exchanges" head={<>
      <th scope="col" className="py-2.5 pl-3 pr-1">#</th><th scope="col" className="whitespace-nowrap p-2.5">Exchange</th>
      <th scope="col" className={th}>Trust score</th><th scope="col" className={th}>24h volume</th>
      <th scope="col" className={`${th} hidden sm:table-cell`}>Founded</th><th scope="col" className="hidden whitespace-nowrap p-2.5 md:table-cell">Country</th>
    </>}>
      {rows.map((row, index) => <tr key={row.id} className="hover:bg-background/65">
        <td className="py-2.5 pl-3 pr-1 tabular-nums text-secondary">{index + 1}</td>
        <th scope="row" className="p-2 font-normal">
          {row.url ? <a href={row.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 font-bold text-textMain hover:text-primary"><Logo src={row.logo} label={row.name} size={22} square />{row.name}</a>
            : <span className="flex items-center gap-2 font-bold text-textMain"><Logo src={row.logo} label={row.name} size={22} square />{row.name}</span>}
        </th>
        <td className={td}>{row.trust === undefined ? '—' : <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="flex gap-[2px]">{Array.from({ length: 10 }, (_, i) => <span key={i} className={`h-2.5 w-1 rounded-sm ${i < row.trust! ? 'bg-primary' : 'bg-border'}`} />)}</span>
          <span className="font-semibold text-textMain">{row.trust}/10</span></span>}</td>
        <td className={`${td} text-textMain`}>{volume(row)}</td>
        <td className={`${td} hidden text-secondary sm:table-cell`}>{row.year ?? '—'}</td>
        <td className="hidden p-2.5 text-secondary md:table-cell">{row.country ?? '—'}</td>
      </tr>)}
    </Table>}
    <Source>Centralised spot exchanges · Trust score rates liquidity, size and security, 1–10 · {link('https://www.coingecko.com/en/exchanges', 'CoinGecko')}</Source>
  </>;
}

// --- Chains ------------------------------------------------------------------------------------
export function ChainsPanel() {
  const { data, error, loading } = useFeed(fetchChains, 'chains');
  const rows: MarketChain[] = data?.chains ?? [];
  const top = rows[0]?.tvl ?? 1;
  return <>
    <Status loading={loading} error={error} empty={!rows.length} what="chains" />
    {data && !!rows.length && <p className="border-b border-border p-3 text-xs text-secondary sm:p-4">Total value locked in DeFi across all chains: <span className="font-bold text-textMain">{compactUsd(data.total)}</span></p>}
    {!!rows.length && <Table label="Chains by total value locked" head={<>
      <th scope="col" className="py-2.5 pl-3 pr-1">#</th><th scope="col" className="whitespace-nowrap p-2.5">Chain</th>
      <th scope="col" className={th}>Value locked (TVL)</th><th scope="col" className={th}>Share</th>
      <th scope="col" className="hidden w-[30%] p-2.5 md:table-cell"><span className="sr-only">Share bar</span></th>
    </>}>
      {rows.map((chain, index) => <tr key={chain.name} className="hover:bg-background/65">
        <td className="py-2.5 pl-3 pr-1 tabular-nums text-secondary">{index + 1}</td>
        <th scope="row" className="p-2 font-normal">
          <a href={chain.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 font-bold text-textMain hover:text-primary"><Logo src={chain.logo} label={chain.name} size={22} />{chain.name}{chain.symbol && <span className="text-[10px] font-semibold text-secondary">{chain.symbol}</span>}</a>
        </th>
        <td className={`${td} font-semibold text-textMain`}>{compactUsd(chain.tvl)}</td>
        <td className={`${td} text-secondary`}>{(chain.tvl / data!.total * 100).toFixed(chain.tvl / data!.total >= 0.1 ? 1 : 2)}%</td>
        <td className="hidden p-2.5 md:table-cell"><span className="block h-2 rounded-full bg-primary/80" style={{ width: `${Math.max(1, chain.tvl / top * 100)}%` }} /></td>
      </tr>)}
    </Table>}
    <Source>Value locked in DeFi apps on each chain · {link('https://defillama.com/chains', 'DefiLlama')}</Source>
  </>;
}

