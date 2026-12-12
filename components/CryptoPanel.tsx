import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Coins, ExternalLink, Eye, EyeOff, History, KeyRound, Landmark, Loader2, Minus, Pencil, Plus, RefreshCw, ShieldCheck, Trash2, Wallet, X } from 'lucide-react';
import type { CryptoChain, CryptoExchange, CryptoSource } from '../types';
import { EXCHANGES, setExchangeKeys } from '../services/cryptoExchangeService';
import { CHAINS, EVM_CHAINS, chainsForFamily, detectAddressFamily, shortAddress, type AddressFamily } from '../services/cryptoChains';
import { fetchHistory, type HistoryRange } from '../services/cryptoPriceService';
import { valueHistory, type AssetRow } from '../services/cryptoPortfolio';
import { isWalletName, resolveWalletName } from '../services/cryptoNames';
import { fallbackRate, fetchUsdRate, type FxRate } from '../services/fxService';
import type { CryptoPortfolio } from './useCryptoPortfolio';
import CryptoSourceLogo from './CryptoSourceLogo';
import CryptoAirdropInsights from './CryptoAirdropInsights';
import CryptoAssetChart from './CryptoAssetChart';
import CryptoHistoryDialog from './CryptoHistoryDialog';
import { withLiveValue, type HistoryGain } from '../services/cryptoHistoryGains';
import { forgetCryptoHistory, supportsHistory } from '../services/cryptoHistoryService';
import { keyMoveError, moveKeyToAccount, useKeyPlaces } from '../services/exchangeAccessService';
import { SeriesChart, SeriesChips, foldParts, moneyFormatters, slotColor, useDarkMode, useHiddenSeries, type ChartRow, type ChartSeries } from './SeriesChart';
import { cryptoMarkets, type CryptoMarket } from '../services/cryptoMarketService';

// Crypto dashboard for the Investments tab: every wallet and exchange in one live view.

interface CryptoPanelProps {
  sources: CryptoSource[];
  selectedSource?: string;
  onSelectSource?: (id: string) => void;
  allPortfolio?: CryptoPortfolio;
  addRequest?: number;
  portfolio: CryptoPortfolio;
  baseCurrency: string;
  onSaveSource: (source: CryptoSource) => void;
  onSaveSources?: (sources: CryptoSource[]) => void; // several at once (amounts invested)
  investedRequest?: number; // bump to open the amounts-invested form
  onDeleteSource: (sourceId: string) => void;
  historyGains?: Map<string, HistoryGain>; // exchanges with a synced history: gain or loss over time
  onHistoryChanged?: () => void; // a history dialog closed: its records may have changed
  historyRequest?: { sourceId: string; count: number }; // bump to open an exchange's history dialog
}

const RANGES: HistoryRange[] = ['24h', '7d', '30d', '90d', '1y', '5y', 'all'];
const RANGE_DAYS: Record<HistoryRange, number> = { '24h': 1, '7d': 7, '30d': 30, '90d': 90, '1y': 365, '5y': 5 * 365, all: Infinity };
const NO_GAINS = new Map<string, HistoryGain>();
// Allocation colours in a fixed order (assigned by rank of value, never cycled); the rest is "Other".
const ALLOCATION_COLORS = ['#3b82f6', '#8b5cf6', '#10b981', '#f59e0b', '#ec4899', '#06b6d4', '#ef4444'];
const OTHER_COLOR = '#64748b';
const SOURCE_COLORS = ['#f59e0b', '#8b5cf6', '#06b6d4', '#10b981', '#ec4899', '#3b82f6', '#ef4444', '#64748b'];
const FAMILY_LABEL: Record<AddressFamily, string> = { bitcoin: 'Bitcoin', evm: 'EVM (Ethereum & L2s)', solana: 'Solana', tron: 'Tron' };

const INPUT_CLASS = 'w-full bg-background border border-border rounded-xl p-3 text-sm text-textMain focus:border-primary outline-none';
const LABEL_CLASS = 'block text-[10px] font-bold uppercase tracking-wide text-secondary mb-1';
const BOX = 'min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-sm';

const usd = (value: number, digits = 2) => `${value < 0 ? '-' : ''}$${Math.abs(value).toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
const signedUsd = (value: number) => `${value > 0 ? '+' : ''}${usd(value)}`;
const price = (value?: number) => (value === undefined ? '-' : value >= 1 ? usd(value) : `$${value.toPrecision(3)}`);
const pct = (value?: number, digits = 2) => (value === undefined ? '-' : `${value > 0 ? '+' : ''}${value.toFixed(digits)}%`);
const amountText = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: value >= 1000 ? 2 : value >= 1 ? 4 : 8 });
const tone = (value?: number) => (value === undefined || value === 0 ? 'text-secondary' : value > 0 ? 'text-emerald-500' : 'text-red-500');
const ago = (timestamp?: number) => {
  if (!timestamp) return 'never';
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  return `${Math.round(seconds / 3600)}h ago`;
};
const chainName = (chain: string) => (chain in CHAINS ? CHAINS[chain as CryptoChain].name : chain === 'manual' ? 'Manual holdings' : 'Exchanges');
const chainColor = (chain: string) => (chain in CHAINS ? CHAINS[chain as CryptoChain].color : OTHER_COLOR);

// Coin logo: the explorer's icon when there is one, else a public icon set, else initials.
const CoinLogo: React.FC<{ symbol: string; logo?: string; size?: number }> = ({ symbol, logo, size = 32 }) => {
  const candidates = useMemo(() => [logo, `https://assets.coincap.io/assets/icons/${symbol.toLowerCase().replace(/\.e$/, '')}@2x.png`].filter(Boolean) as string[], [logo, symbol]);
  const [index, setIndex] = useState(0);
  const style = { width: size, height: size };
  if (index >= candidates.length) {
    return <span style={style} className="flex shrink-0 items-center justify-center rounded-full bg-background text-[10px] font-extrabold text-secondary">{symbol.slice(0, 3).toUpperCase()}</span>;
  }
  return <img src={candidates[index]} alt="" style={style} className="shrink-0 rounded-full bg-background object-contain" loading="lazy" onError={() => setIndex(i => i + 1)} />;
};

const Stat: React.FC<{ label: string; value: string; note?: string; valueTone?: string }> = ({ label, value, note, valueTone = 'text-textMain' }) => (
  <div className="rounded-2xl border border-border bg-background p-4">
    <p className="text-[11px] font-bold uppercase tracking-wider text-secondary">{label}</p>
    <p className={`mt-2 text-lg font-extrabold tabular-nums sm:text-xl ${valueTone}`}>{value}</p>
    {note && <p className="mt-1 text-[11px] text-secondary">{note}</p>}
  </div>
);

const Bars: React.FC<{ rows: { key: string; label: React.ReactNode; value: number; color: string }[]; total: number }> = ({ rows, total }) => (
  <div className="space-y-2.5">
    <div className="flex h-3 w-full gap-[2px] overflow-hidden rounded-full bg-background" aria-hidden>
      {rows.map(row => <span key={row.key} style={{ width: `${total > 0 ? (row.value / total) * 100 : 0}%`, backgroundColor: row.color }} className="h-full first:rounded-l-full last:rounded-r-full" />)}
    </div>
    {rows.map(row => (
      <div key={row.key} className="flex items-center gap-2 text-xs">
        <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: row.color }} />
        <span className="min-w-0 flex-1 truncate text-textMain">{row.label}</span>
        <span className="tabular-nums text-secondary">{usd(row.value, 0)}</span>
        <span className="w-12 text-right font-bold tabular-nums text-textMain">{total > 0 ? `${((row.value / total) * 100).toFixed(1)}%` : '-'}</span>
      </div>
    ))}
  </div>
);

// A wallet or exchange card's move over the last 24 hours: arrow, dollars and percent.
const DayChange: React.FC<{ value: number; change?: number }> = ({ value, change }) => {
  if (change === undefined || value <= 0) return null;
  const before = value - change;
  const percent = before > 0 ? (change / before) * 100 : undefined;
  const flat = Math.abs(change) < 0.005;
  const Icon = flat ? Minus : change > 0 ? ArrowUpRight : ArrowDownRight;
  const label = flat ? "No change in 24h" : `${change > 0 ? "Up" : "Down"} ${usd(Math.abs(change))}${percent === undefined ? "" : ` (${Math.abs(percent).toFixed(2)}%)`} in 24h`;
  return (
    <p className={`mt-0.5 inline-flex items-center justify-end gap-0.5 text-[11px] font-bold tabular-nums ${flat ? "text-secondary" : tone(change)}`} title={label} aria-label={label}>
      <Icon size={12} aria-hidden />{flat ? usd(0) : signedUsd(change)}{percent !== undefined && !flat && <span className="font-semibold opacity-80">({pct(percent)})</span>}<span className="ml-0.5 font-normal text-secondary">24h</span>
    </p>
  );
};

const CryptoPanel: React.FC<CryptoPanelProps> = ({ sources: allSources, selectedSource = 'all', onSelectSource, portfolio, allPortfolio = portfolio, addRequest = 0, baseCurrency, onSaveSource, onSaveSources, investedRequest = 0, onDeleteSource, historyGains = NO_GAINS, onHistoryChanged, historyRequest }) => {
  const sources = useMemo(() => selectedSource === 'all' ? allSources : allSources.filter(source => source.id === selectedSource), [allSources, selectedSource]);
  const { summary, priced, scans } = portfolio;
  const [range, setRange] = useState<HistoryRange>('7d');
  const [history, setHistory] = useState<{ timestamp: number; value: number }[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [showAllAssets, setShowAllAssets] = useState(false);
  const [assetMarkets, setAssetMarkets] = useState<CryptoMarket[] | null>(null);
  const [editing, setEditing] = useState<CryptoSource | 'new' | null>(null);
  const [fx, setFx] = useState<FxRate>(() => fallbackRate(baseCurrency));
  const [, setTick] = useState(0);

  useEffect(() => { void fetchUsdRate(baseCurrency).then(setFx); }, [baseCurrency]);
  // Re-render every 10s so "updated 20s ago" stays truthful between refreshes.
  useEffect(() => { const timer = window.setInterval(() => setTick(t => t + 1), 10_000); return () => window.clearInterval(timer); }, []);

  // Value history at today's holdings, for the 25 largest positions (they're nearly all of it).
  const visible = useMemo(() => priced.filter(b => !b.hidden).sort((a, b) => b.valueUsd - a.valueUsd), [priced]);
  const historyKeys = useMemo(() => [...new Set(visible.map(b => b.priceKey).filter(Boolean) as string[])].slice(0, 25), [visible]);
  const historyKeyList = historyKeys.join(',');
  const [historyPrices, setHistoryPrices] = useState<Map<string, { timestamp: number; price: number }[]>>(new Map());
  useEffect(() => {
    if (!historyKeys.length) { setHistoryPrices(new Map()); return; }
    const controller = new AbortController();
    setHistoryLoading(true);
    fetchHistory(historyKeys, range, controller.signal)
      .then(setHistoryPrices)
      .catch(() => { if (!controller.signal.aborted) setHistoryPrices(new Map()); })
      .finally(() => { if (!controller.signal.aborted) setHistoryLoading(false); });
    return () => controller.abort();
  }, [historyKeyList, range]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const points = valueHistory(visible, historyPrices);
    // The last point is always the live value.
    setHistory(points.length ? [...points, { timestamp: Math.floor(Date.now() / 1000), value: summary.totalUsd }] : []);
  }, [historyPrices, visible, summary.totalUsd]);
  // The same history split by wallet / exchange (largest kept, the rest folded into "Other").
  const dark = useDarkMode();
  const [hiddenSeries, toggleSeries] = useHiddenSeries();
  const chart = useMemo(() => {
    const order = [...allSources.map(source => source.id), 'manual'];
    const ids = [...new Set(visible.map(balance => balance.sourceId))].sort((a, b) => (order.indexOf(a) + 1 || 999) - (order.indexOf(b) + 1 || 999));
    const parts = ids.length > 1 ? ids.map(id => ({ key: `source:${id}`, id, label: id === 'manual' ? 'Manual' : allSources.find(source => source.id === id)?.label || 'Removed', latest: visible.filter(b => b.sourceId === id).reduce((sum, b) => sum + b.valueUsd, 0) })) : [];
    const { kept, folded } = foldParts(parts);
    const groups = [...kept.map(part => ({ key: part.key, ids: [part.id] })), ...(folded.length ? [{ key: 'other', ids: folded.map(part => part.id) }] : [])];
    const lines = groups.map(group => {
      const members = visible.filter(balance => group.ids.includes(balance.sourceId));
      return { key: group.key, points: valueHistory(members, historyPrices), live: members.reduce((sum, b) => sum + b.valueUsd, 0) };
    });
    const rows: ChartRow[] = history.map((point, index) => {
      const row: ChartRow = { timestamp: point.timestamp, total: point.value };
      lines.forEach(line => { row[line.key] = index === history.length - 1 ? line.live : line.points[index]?.value ?? line.live; });
      return row;
    });
    const series: ChartSeries[] = [{ key: 'total', label: 'Total', color: slotColor(0, dark) },
      ...kept.map((part, index) => ({ key: part.key, label: part.label, color: slotColor(index + 1, dark) })),
      ...(folded.length ? [{ key: 'other', label: 'Other', color: slotColor(kept.length + 1, dark) }] : [])];
    return { rows, series };
  }, [history, visible, historyPrices, allSources, dark]);
  const rangeChange = history.length > 1 ? history[history.length - 1].value - history[0].value : undefined;
  const rangeChangePct = history.length > 1 && history[0].value > 0 ? (history[history.length - 1].value / history[0].value - 1) * 100 : undefined;

  // Gain or loss over time. An exchange with a synced history replays its records (value held +
  // taken out - put in on each day); any other source with an amount invested is value - invested.
  const [chartMode, setChartMode] = useState<'value' | 'gain'>('gain');
  const gain = useMemo(() => {
    const now = Date.now();
    const cutoff = RANGE_DAYS[range] === Infinity ? -Infinity : now - RANGE_DAYS[range] * 86_400_000;
    const toUsd = (amount: number, currency?: string) => (!currency || currency === 'USD' ? amount : currency === baseCurrency && fx.rate > 0 ? amount / fx.rate : undefined);
    const lines: Array<{ key: string; label: string; putIn: number; points: Array<{ t: number; gain: number }>; start: number }> = [];
    sources.forEach(source => {
      const live = allPortfolio.summary.bySource[source.id];
      const recorded = historyGains.get(source.id);
      if (recorded) {
        const points = withLiveValue(recorded, live);
        lines.push({ key: `source:${source.id}`, label: source.label, putIn: points[points.length - 1].putIn, start: points[0].time,
          points: [...points.slice(0, -1).map(point => ({ t: point.time, gain: point.gain })), { t: now, gain: points[points.length - 1].gain }] });
        return;
      }
      const basis = source.investedAmount == null ? undefined : toUsd(source.investedAmount, source.investedCurrency || baseCurrency);
      if (basis === undefined) return;
      const members = visible.filter(balance => balance.sourceId === source.id);
      const start = source.investedSince ? Date.parse(source.investedSince) : -Infinity;
      const past = valueHistory(members, historyPrices).map(point => ({ t: point.timestamp * 1000, gain: point.value - basis }));
      lines.push({ key: `source:${source.id}`, label: source.label, putIn: basis, start,
        points: [...past, { t: now, gain: (live ?? members.reduce((sum, b) => sum + b.valueUsd, 0)) - basis }] });
    });
    if (!lines.length) return undefined;
    const at = (line: typeof lines[number], t: number) => {
      if (t < line.start) return 0;
      let value = 0;
      for (const point of line.points) { if (point.t > t) break; value = point.gain; }
      return value;
    };
    const first = Math.min(...lines.map(line => line.points[0]?.t ?? now));
    const from = Math.max(cutoff, first);
    const times = [...new Set([from, ...lines.flatMap(line => line.points.map(point => point.t)).filter(t => t > from && t <= now)])].sort((a, b) => a - b);
    // Thin long histories to about 400 points (keep the ends).
    const step = Math.max(1, Math.ceil(times.length / 400));
    const kept = times.filter((_, index) => index % step === 0 || index === times.length - 1);
    const rows: ChartRow[] = kept.map(t => {
      const row: ChartRow = { timestamp: Math.floor(t / 1000), total: 0 };
      lines.forEach(line => { const value = at(line, t); row[line.key] = value; row.total = Number(row.total) + value; });
      return row;
    });
    const series: ChartSeries[] = [{ key: 'total', label: lines.length > 1 ? 'Total' : 'Gain or loss', color: slotColor(0, dark) },
      ...(lines.length > 1 ? lines.map((line, index) => ({ key: line.key, label: line.label, color: slotColor(index + 1, dark) })) : [])];
    const total = Number(rows[rows.length - 1]?.total ?? 0);
    const putIn = lines.reduce((sum, line) => sum + line.putIn, 0);
    return { rows, series, total, putIn, pct: putIn > 0 ? total / putIn * 100 : undefined, change: rows.length > 1 ? total - Number(rows[0].total) : undefined, counted: lines.length };
  }, [sources, historyGains, allPortfolio.summary.bySource, visible, historyPrices, range, baseCurrency, fx.rate, dark]);
  const showGain = chartMode === 'gain' && gain !== undefined;
  const shownChart = showGain ? gain : chart;
  const longRange = range === '1y' || range === '5y' || range === 'all';

  const sourceById = useMemo(() => new Map(sources.map(source => [source.id, source])), [sources]);
  const sourceLabel = (id: string) => (id === 'manual' ? 'Manual' : sourceById.get(id)?.label || 'Removed');
  const allocation = useMemo(() => {
    const top = summary.assets.slice(0, ALLOCATION_COLORS.length);
    const rest = summary.assets.slice(ALLOCATION_COLORS.length).reduce((sum, a) => sum + a.valueUsd, 0);
    return [
      ...top.map((asset, index) => ({ key: asset.key, label: asset.symbol, value: asset.valueUsd, color: ALLOCATION_COLORS[index] })),
      ...(rest > 0 ? [{ key: 'other', label: `Other (${summary.assets.length - top.length})`, value: rest, color: OTHER_COLOR }] : []),
    ];
  }, [summary.assets]);
  const networks = useMemo(
    () => Object.entries(summary.byChain as Record<string, number>).sort((a, b) => b[1] - a[1]).map(([chain, value]) => ({ key: chain, label: chainName(chain), value, color: chainColor(chain) })),
    [summary.byChain],
  );
  const largest = summary.assets[0];
  const errors = sources.flatMap(source => (scans[source.id]?.errors || []).map(error => ({ source, error })));
  const local = (value: number) => (baseCurrency === 'USD' ? '' : `≈ ${(value * fx.rate).toLocaleString(undefined, { maximumFractionDigits: 0 })} ${baseCurrency}`);

  // ------------------------------------------------------------------ add / edit wallet
  const [label, setLabel] = useState('');
  const [address, setAddress] = useState('');
  // Amount invested, for profit and return (optional, shared by the wallet and exchange editors).
  const [invested, setInvested] = useState({ amount: '', currency: baseCurrency, since: '' });
  const loadInvested = (source: CryptoSource | 'new') => setInvested(source === 'new' || source.investedAmount == null
    ? { amount: '', currency: baseCurrency, since: '' }
    : { amount: String(source.investedAmount), currency: source.investedCurrency || baseCurrency, since: source.investedSince || '' });
  const investedValue = Number(invested.amount);
  const investedValid = !invested.amount.trim() || (Number.isFinite(investedValue) && investedValue >= 0);
  const investedFields = (): Pick<CryptoSource, 'investedAmount' | 'investedCurrency' | 'investedSince'> => invested.amount.trim() && investedValid
    ? { investedAmount: investedValue, investedCurrency: invested.currency, investedSince: invested.since || undefined }
    : { investedAmount: undefined, investedCurrency: undefined, investedSince: undefined };
  const investedInputs = (prefix: string) => (
    <div className="rounded-xl bg-background p-3">
      <p className={LABEL_CLASS}>Amount invested (optional)</p>
      <div className="grid grid-cols-[1fr_6rem] gap-2">
        <input id={`${prefix}-invested`} aria-label="Amount invested" inputMode="decimal" value={invested.amount} onChange={event => setInvested(current => ({ ...current, amount: event.target.value }))} placeholder="0.00" className={INPUT_CLASS} />
        <select aria-label="Currency invested" value={invested.currency} onChange={event => setInvested(current => ({ ...current, currency: event.target.value }))} className={INPUT_CLASS}>
          {[...new Set([baseCurrency, 'USD', 'SGD', 'MYR', 'EUR', 'GBP'])].map(code => <option key={code} value={code}>{code}</option>)}
        </select>
      </div>
      <label htmlFor={`${prefix}-since`} className={`${LABEL_CLASS} mt-2 block`}>Invested since (optional)</label>
      <input id={`${prefix}-since`} type="date" value={invested.since} onChange={event => setInvested(current => ({ ...current, since: event.target.value }))} className={INPUT_CLASS} />
      <p className={`mt-1 text-[11px] ${investedValid ? 'text-secondary' : 'text-red-500'}`}>{investedValid ? 'Everything you put in, less anything you took out. Used for the profit chart and the return on the Crypto card.' : 'Enter an amount of 0 or more.'}</p>
    </div>
  );
  const [chains, setChains] = useState<CryptoChain[]>([]);
  // A name (vitalik.eth, you.base.eth) is looked up and the address behind it is what's tracked.
  const isName = isWalletName(address);
  const [resolved, setResolved] = useState<{ name: string; address: string | null } | null>(null);
  useEffect(() => {
    if (!isName) { setResolved(null); return; }
    const name = address.trim().toLowerCase();
    if (resolved?.name === name) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void resolveWalletName(name, controller.signal)
        .then(found => setResolved({ name, address: found }))
        .catch(() => { if (!controller.signal.aborted) setResolved({ name, address: null }); });
    }, 400);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [address, isName]); // eslint-disable-line react-hooks/exhaustive-deps
  const resolving = isName && resolved?.name !== address.trim().toLowerCase();
  const effectiveAddress = isName ? (!resolving && resolved?.address) || '' : address.trim();
  const family = detectAddressFamily(effectiveAddress);
  const openEditor = (source: CryptoSource | 'new') => {
    setEditing(source);
    setLabel(source === 'new' ? '' : source.label);
    setAddress(source === 'new' ? '' : source.address || '');
    setChains(source === 'new' ? [] : source.chains || []);
    loadInvested(source);
  };
  useEffect(() => { if (addRequest > 0) openEditor('new'); }, [addRequest]);
  // A different kind of address gets that family's networks (all EVM networks for a 0x address).
  useEffect(() => {
    if (!family) return;
    setChains(current => (current.length && current.every(chain => chainsForFamily(family).includes(chain)) ? current : chainsForFamily(family)));
  }, [family]);
  const changeAddress = (value: string) => setAddress(value);
  const duplicate = family && allSources.some(source => source.address?.toLowerCase() === effectiveAddress.toLowerCase() && (editing === 'new' || source.id !== (editing as CryptoSource)?.id));
  const canSave = Boolean(family && chains.length && !duplicate && investedValid);
  const saveWallet = (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSave || !family) return;
    const existing = editing !== 'new' ? editing : undefined;
    onSaveSource({
      id: existing?.id || crypto.randomUUID(),
      kind: 'wallet',
      label: label.trim() || (isName ? address.trim().toLowerCase() : `${FAMILY_LABEL[family].split(' ')[0]} wallet ${shortAddress(effectiveAddress)}`),
      address: effectiveAddress,
      chains,
      color: existing?.color || SOURCE_COLORS[sources.length % SOURCE_COLORS.length],
      customTokens: existing?.customTokens,
      ...investedFields(),
      createdAt: existing?.createdAt,
    });
    setEditing(null);
  };

  // ------------------------------------------------------------------ wallets & exchanges list filter
  const [sourceKind, setSourceKind] = useState<'all' | 'wallet' | 'exchange'>('all');
  const [hideEmpty, setHideEmpty] = useState(false);
  const [sourceSort, setSourceSort] = useState<'value' | 'name' | 'added'>('value');
  // Addresses of the wallets tracked here, so a withdrawal to one of them reads as a move, not money out.
  const coinLogos = useMemo(() => new Map(allPortfolio.summary.assets.filter(asset => asset.logo).map(asset => [asset.symbol.toUpperCase(), asset.logo!])), [allPortfolio]);
  const ownWallets = useMemo(() => new Map(allSources.filter(source => source.kind === 'wallet' && source.address).map(source => [source.address!.toLowerCase(), source.label])), [allSources]);
  const sourceValue = (source: CryptoSource) => allPortfolio.summary.bySource[source.id] || 0;
  const EMPTY_USD = 0.01;
  const emptyCount = allSources.filter(source => sourceValue(source) < EMPTY_USD).length;
  const shownSources = allSources
    .filter(source => (sourceKind === 'all' || source.kind === sourceKind) && (!hideEmpty || sourceValue(source) >= EMPTY_USD || source.id === selectedSource))
    .sort((a, b) => sourceSort === 'value' ? sourceValue(b) - sourceValue(a)
      : sourceSort === 'name' ? a.label.localeCompare(b.label)
      : (b.createdAt || '').localeCompare(a.createdAt || ''));

  // ------------------------------------------------------------------ amounts invested, all sources at once
  type InvestedDraft = { amount: string; currency: string; since: string };
  const [investedOpen, setInvestedOpen] = useState(false);
  const [investedDrafts, setInvestedDrafts] = useState<Record<string, InvestedDraft>>({});
  const openInvested = () => {
    setInvestedDrafts(Object.fromEntries(allSources.map(source => [source.id, {
      amount: source.investedAmount == null ? '' : String(source.investedAmount),
      currency: source.investedCurrency || baseCurrency,
      since: source.investedSince || '',
    }])));
    setInvestedOpen(true);
  };
  useEffect(() => { if (investedRequest > 0 && allSources.length) openInvested(); }, [investedRequest]); // eslint-disable-line react-hooks/exhaustive-deps
  const draftValid = (draft: InvestedDraft) => !draft.amount.trim() || (Number.isFinite(Number(draft.amount)) && Number(draft.amount) >= 0);
  const investedChanges = allSources.flatMap(source => {
    const draft = investedDrafts[source.id];
    if (!draft || !draftValid(draft)) return [];
    const amount = draft.amount.trim() ? Number(draft.amount) : undefined;
    const next: CryptoSource = { ...source, investedAmount: amount, investedCurrency: amount === undefined ? undefined : draft.currency, investedSince: amount === undefined ? undefined : draft.since || undefined };
    const same = next.investedAmount === source.investedAmount && (next.investedCurrency || '') === (source.investedCurrency || '') && (next.investedSince || '') === (source.investedSince || '');
    return same ? [] : [next];
  });
  const investedAllValid = Object.values(investedDrafts).every(draftValid);
  const draftTotal = allSources.reduce((sum, source) => {
    const draft = investedDrafts[source.id];
    return draft && draft.amount.trim() && draftValid(draft) && draft.currency === baseCurrency ? sum + Number(draft.amount) : sum;
  }, 0);
  const saveInvested = (event: React.FormEvent) => {
    event.preventDefault();
    if (!investedAllValid) return;
    if (investedChanges.length) {
      if (onSaveSources) onSaveSources(investedChanges);
      else investedChanges.forEach(onSaveSource);
    }
    setInvestedOpen(false);
  };

  // ------------------------------------------------------------------ add / edit exchange
  const [exchangeEditing, setExchangeEditing] = useState<CryptoSource | 'new' | null>(null);
  const [exchange, setExchange] = useState<CryptoExchange>('binance');
  const [exchangeLabel, setExchangeLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const openExchangeEditor = (source: CryptoSource | 'new') => {
    setExchangeEditing(source);
    setExchange(source === 'new' ? 'binance' : source.exchange || 'binance');
    setExchangeLabel(source === 'new' ? '' : source.label);
    // The secret is never shown again; leaving these blank keeps the key already saved.
    setApiKey(''); setApiSecret(''); setPassphrase('');
    loadInvested(source);
  };
  const keyPlaceOf = useKeyPlaces();
  const storedKeys = exchangeEditing && exchangeEditing !== 'new' ? keyPlaceOf(exchangeEditing.id) : null;
  const typedKeys = Boolean(apiKey.trim() && apiSecret.trim() && (!EXCHANGES[exchange].needsPassphrase || passphrase.trim()));
  const canSaveExchange = (typedKeys || Boolean(storedKeys && !apiKey && !apiSecret)) && investedValid;
  const saveExchange = (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSaveExchange || !exchangeEditing) return;
    const existing = exchangeEditing !== 'new' ? exchangeEditing : undefined;
    const id = existing?.id || crypto.randomUUID();
    // Kept on this device first; the next sync moves it into the account (the exchange has to be
    // saved there before its key can be).
    if (typedKeys) setExchangeKeys(id, { apiKey: apiKey.trim(), apiSecret: apiSecret.trim(), passphrase: passphrase.trim() || undefined });
    onSaveSource({
      id,
      kind: 'exchange',
      exchange,
      label: exchangeLabel.trim() || EXCHANGES[exchange].name,
      color: existing?.color || EXCHANGES[exchange].color,
      ...investedFields(),
      createdAt: existing?.createdAt,
    });
    if (existing && typedKeys) void moveKeyToAccount(id, true).finally(() => portfolio.rescan(id)); // new sources are scanned as soon as they appear
    setExchangeEditing(null);
  };
  // ------------------------------------------------------------------ transaction history
  const [historySource, setHistorySource] = useState<CryptoSource | null>(null);
  useEffect(() => {
    const source = historyRequest && allSources.find(item => item.id === historyRequest.sourceId);
    if (source && supportsHistory(source)) setHistorySource(source);
  }, [historyRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  const removeSource = (source: CryptoSource) => {
    const what = source.kind === 'exchange' ? `${source.label}? Its saved API key is deleted; your exchange account isn't touched.` : `${source.label}? Nothing happens to the wallet itself.`;
    if (!confirm(`Stop tracking ${what}`)) return;
    if (source.kind === 'exchange') { setExchangeKeys(source.id, null); forgetCryptoHistory(source.id); }
    onDeleteSource(source.id);
  };

  const visibleAssets: AssetRow[] = showAllAssets ? summary.assets : summary.assets.slice(0, 12);

  return (
    <section className="crypto-panel bg-surface rounded-2xl border border-border p-4 shadow-sm space-y-4" aria-labelledby="crypto-heading">
      {assetMarkets && <CryptoAssetChart markets={assetMarkets} onClose={() => setAssetMarkets(null)} />}
      {historySource && (
        <CryptoHistoryDialog
          source={allSources.find(item => item.id === historySource.id) || historySource}
          heldAssets={(scans[historySource.id]?.balances || []).map(balance => balance.symbol || '').filter(Boolean)}
          valueUsd={allPortfolio.summary.bySource[historySource.id]}
          ownWallets={ownWallets}
          coinLogos={coinLogos}
          onUseInvested={(amount, currency, since) => {
            const current = allSources.find(item => item.id === historySource.id) || historySource;
            onSaveSource({ ...current, investedAmount: amount, investedCurrency: currency, investedSince: since || current.investedSince });
          }}
          onClose={() => { setHistorySource(null); onHistoryChanged?.(); }}
        />
      )}
      {/* Header: live total */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.2em] text-primary">
            Crypto
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold normal-case tracking-normal text-emerald-600 dark:text-emerald-400" title="Prices refresh every 30s; wallets are rescanned every 5 minutes">
              <span className="relative flex h-1.5 w-1.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" /><span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" /></span>
              Live 24/7
            </span>
          </p>
          <h3 id="crypto-heading" className="mt-1 text-2xl font-extrabold tabular-nums text-textMain sm:text-3xl">{usd(summary.totalUsd)}</h3>
          <p className="mt-1 text-xs text-secondary">
            <span className={`font-bold ${tone(summary.change24hUsd)}`}>{signedUsd(summary.change24hUsd)} ({pct(summary.change24hPct)})</span> today
            {local(summary.totalUsd) && <> · {local(summary.totalUsd)}</>}
          </p>
          {gain && (
            <p className="mt-0.5 text-xs text-secondary" data-crypto-overall>
              <span className={`font-bold ${tone(gain.total)}`}>{signedUsd(gain.total)}{gain.pct !== undefined && <> ({pct(gain.pct, 1)})</>}</span> overall
              {gain.putIn > 0 && <> on {usd(gain.putIn)} put in</>}
            </p>
          )}
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:items-end">
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => { portfolio.rescan(); void portfolio.refreshPrices(); }} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-border px-3 py-2 text-xs font-bold text-secondary hover:text-textMain" aria-label="Refresh balances and prices">
              <RefreshCw size={14} className={portfolio.scanning || portfolio.pricing ? 'animate-spin' : ''} />Refresh
            </button>
            <button type="button" onClick={() => openExchangeEditor('new')} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-border px-3 py-2 text-xs font-bold text-secondary hover:text-textMain"><Landmark size={14} />Add exchange</button>
            <button type="button" onClick={() => openEditor('new')} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-primary px-3 py-2 text-xs font-bold text-white shadow-sm hover:opacity-90"><Plus size={14} />Add wallet</button>
          </div>
          <p className="text-[11px] text-secondary">Prices {ago(portfolio.pricedAt)}{portfolio.scanning ? ' · scanning wallets…' : ''}</p>
        </div>
      </div>

      {(portfolio.priceError || errors.length > 0) && (
        <div className="space-y-1 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
          {portfolio.priceError && <p className="flex items-center gap-1.5"><AlertTriangle size={13} />Live prices: {portfolio.priceError} - showing the last known prices.</p>}
          {errors.map(({ source, error }) => <p key={`${source.id}-${error}`} className="flex items-center gap-1.5"><AlertTriangle size={13} />{source.label} - {error}{/[.!?]$/.test(error) ? '' : '.'} {source.kind === 'exchange' ? 'Showing the last synced balances; retrying in about a minute.' : 'Showing its last known balances there; retrying in about a minute.'}</p>)}
        </div>
      )}

      {allSources.length === 0 && summary.assets.length === 0 ? (
        <div className="rounded-xl bg-background p-8 text-center">
          <Wallet size={28} className="mx-auto text-secondary" />
          <p className="mt-3 text-sm font-bold text-textMain">Track your crypto wherever it's held</p>
          <p className="mx-auto mt-1 max-w-md text-xs text-secondary">Paste a public wallet address - Bitcoin, Ethereum and its L2s, Solana or Tron - or connect an exchange with a read-only API key. Everything is priced live, around the clock.</p>
          <div className="mt-4 flex justify-center gap-2">
            <button type="button" onClick={() => openEditor('new')} className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-white"><Plus size={14} />Add wallet</button>
            <button type="button" onClick={() => openExchangeEditor('new')} className="inline-flex items-center gap-1.5 rounded-xl border border-border px-4 py-2 text-xs font-bold text-secondary hover:text-textMain"><Landmark size={14} />Add exchange</button>
          </div>
        </div>
      ) : (
        <>
          {/* Value, or gain or loss, over time */}
          <div className={BOX} data-crypto-chart>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-sm font-bold text-textMain">{showGain ? 'Gain or loss over time' : 'Value over time'}</h4>
                  {gain && (
                    <div role="group" aria-label="Chart shows" className="flex rounded-lg bg-background p-0.5">
                      {([['value', 'Value'], ['gain', 'Gain or loss']] as const).map(([mode, text]) => (
                        <button key={mode} type="button" aria-pressed={chartMode === mode} onClick={() => setChartMode(mode)}
                          className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${chartMode === mode ? 'bg-surface text-textMain shadow-sm' : 'text-secondary hover:text-textMain'}`}>{text}</button>
                      ))}
                    </div>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-secondary">
                  {showGain ? <>Value held + taken out − put in, on each day. Exchanges with a synced history replay every record, spot trades included.{' '}
                    {gain.change !== undefined && <span className={`font-bold ${tone(gain.change)}`}>{signedUsd(gain.change)} over {range === 'all' ? 'all time' : range}</span>}</>
                    : <>Today's holdings at past prices.{' '}
                    {rangeChange !== undefined && <span className={`font-bold ${tone(rangeChange)}`}>{signedUsd(rangeChange)} ({pct(rangeChangePct)}) over {range === 'all' ? 'all time' : range}</span>}</>}
                </p>
              </div>
              <div role="group" aria-label="Chart range" className="flex flex-wrap gap-1 rounded-xl bg-background p-1">
                {RANGES.map(option => (
                  <button key={option} type="button" aria-pressed={range === option} onClick={() => setRange(option)} className={`rounded-lg px-2.5 py-1 text-xs font-bold ${range === option ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}>{option === 'all' ? 'All' : option.toUpperCase()}</button>
                ))}
              </div>
            </div>
            {shownChart.rows.length > 1 && shownChart.series.length > 1 && <div className="mt-3"><SeriesChips series={shownChart.series} latest={(shownChart.rows.at(-1) || {}) as Record<string, number>} hidden={hiddenSeries} onToggle={toggleSeries} format={value => showGain ? signedUsd(value) : usd(value)} /></div>}
            <div className="mt-3 h-64 min-w-0" role="img" aria-label={showGain ? `Crypto gain or loss over ${range}, now ${signedUsd(gain.total)}` : `Crypto value over ${range}`}>
              {shownChart.rows.length > 1 ? (
                <SeriesChart id="crypto" data={shownChart.rows} xKey="timestamp" timeAxis series={shownChart.series} hidden={hiddenSeries} dark={dark} zeroLine={showGain}
                  format={value => showGain ? signedUsd(value) : usd(value)} axisFormat={moneyFormatters('USD').axis}
                  tickFormat={value => new Date(Number(value) * 1000).toLocaleString(undefined, range === '24h' ? { hour: 'numeric' } : longRange ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' })}
                  labelFormat={value => new Date(Number(value) * 1000).toLocaleString(undefined, longRange ? { day: 'numeric', month: 'short', year: 'numeric' } : { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} />
              ) : (
                <div className="flex h-full items-center justify-center rounded-xl bg-background text-xs text-secondary">
                  {historyLoading || portfolio.scanning ? <><Loader2 size={14} className="mr-2 animate-spin" />Loading price history…</> : 'No price history yet.'}
                </div>
              )}
            </div>
            {showGain && gain.counted < sources.length && <p className="mt-2 text-[11px] text-secondary">{sources.length - gain.counted} source{sources.length - gain.counted === 1 ? '' : 's'} without a synced history or an amount invested {sources.length - gain.counted === 1 ? 'is' : 'are'} left out.</p>}
          </div>

          {/* Key figures */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="24h change" value={signedUsd(summary.change24hUsd)} note={pct(summary.change24hPct)} valueTone={tone(summary.change24hUsd)} />
            <Stat label="Largest holding" value={largest ? largest.symbol : '-'} note={largest ? `${(largest.share * 100).toFixed(1)}% of crypto · ${usd(largest.valueUsd, 0)}` : undefined} />
            <Stat label="Stablecoins" value={usd(summary.stableUsd, 0)} note={summary.totalUsd > 0 ? `${((summary.stableUsd / summary.totalUsd) * 100).toFixed(1)}% held as dollars` : undefined} />
            <Stat label="Where it's held" value={`${sources.length} source${sources.length === 1 ? '' : 's'}`} note={`${networks.length} network${networks.length === 1 ? '' : 's'} · ${summary.assets.length} coins`} />
          </div>

          {/* Allocation + networks */}
          <div className="grid gap-3 md:grid-cols-2">
            <div className={BOX}>
              <h4 className="text-sm font-bold text-textMain">Allocation</h4>
              <p className="mb-3 mt-0.5 text-xs text-secondary">The same coin on different networks counts once.</p>
              <Bars rows={allocation} total={summary.totalUsd} />
            </div>
            <div className={BOX}>
              <h4 className="text-sm font-bold text-textMain">By network</h4>
              <p className="mb-3 mt-0.5 text-xs text-secondary">Where your value sits on-chain.</p>
              <Bars rows={networks} total={summary.totalUsd} />
            </div>
          </div>

          {/* Holdings */}
          <div className={BOX}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-textMain">Holdings</h4>
                <p className="mt-0.5 text-xs text-secondary">{selectedSource === 'all' ? 'Live prices · every wallet and network combined.' : `Holdings in ${sourceLabel(selectedSource)}.`}</p>
              </div>
              {summary.hidden.length > 0 && (
                <button type="button" onClick={() => setShowHidden(value => !value)} className="inline-flex items-center gap-1 text-xs font-bold text-secondary hover:text-textMain">
                  {showHidden ? <EyeOff size={13} /> : <Eye size={13} />}{showHidden ? 'Hide' : 'Show'} {summary.hidden.length} hidden token{summary.hidden.length === 1 ? '' : 's'}
                </button>
              )}
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead className="text-[10px] uppercase tracking-wide text-secondary">
                  <tr>
                    <th className="py-2 pr-3 font-bold">Asset</th>
                    <th className="py-2 pr-3 text-right font-bold">Price</th>
                    <th className="py-2 pr-3 text-right font-bold">24h</th>
                    <th className="py-2 pr-3 text-right font-bold">Amount</th>
                    <th className="py-2 pr-3 text-right font-bold">Value</th>
                    <th className="py-2 pr-3 text-right font-bold">Share</th>
                    <th className="py-2 font-bold">Held in</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {visibleAssets.map(asset => (
                    <tr key={asset.key} className="text-textMain">
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-2.5">
                          <CoinLogo symbol={asset.symbol} logo={asset.logo} />
                          <div className="min-w-0">
                            <p className="font-bold">{asset.symbol}{asset.isStable && <span className="ml-1.5 rounded bg-background px-1.5 py-0.5 text-[9px] font-bold text-secondary">STABLE</span>}</p>
                            {cryptoMarkets(asset.symbol, priced).length > 0
                              ? <button type="button" onClick={() => setAssetMarkets(cryptoMarkets(asset.symbol, priced))} aria-label={`View ${asset.symbol} price chart`} className="mt-0.5 text-[11px] font-semibold text-primary hover:underline">View chart</button>
                              : <span className="mt-0.5 block text-[10px] text-secondary">Chart unavailable</span>}
                            {asset.name && <p className="max-w-[160px] truncate text-[11px] text-secondary">{asset.name}</p>}
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{price(asset.priceUsd)}</td>
                      <td className={`py-2.5 pr-3 text-right font-semibold tabular-nums ${tone(asset.change24h)}`}>{pct(asset.change24h)}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{amountText(asset.amount)}</td>
                      <td className="py-2.5 pr-3 text-right font-bold tabular-nums">{usd(asset.valueUsd)}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums text-secondary">{(asset.share * 100).toFixed(1)}%</td>
                      <td className="py-2.5">
                        <div className="flex flex-wrap gap-1">
                          {asset.chains.map(chain => <span key={chain} className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold" style={{ color: CHAINS[chain].color, backgroundColor: `${CHAINS[chain].color}1f` }}><CryptoSourceLogo chain={chain} size={14} />{CHAINS[chain].name}</span>)}
                          {asset.sourceIds.filter(id => !sourceById.get(id)?.address).map(id => <span key={id} className="inline-flex items-center gap-1 rounded-full bg-background px-1.5 py-0.5 text-[10px] font-bold text-secondary">{sourceById.get(id)?.exchange && <CryptoSourceLogo exchange={sourceById.get(id)!.exchange} size={14} />}{sourceLabel(id)}</span>)}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {summary.assets.length > 12 && (
              <button type="button" onClick={() => setShowAllAssets(value => !value)} className="mt-3 w-full rounded-xl border border-border py-2 text-xs font-bold text-secondary hover:text-textMain">
                {showAllAssets ? 'Show fewer' : `Show all ${summary.assets.length}`}
              </button>
            )}
            {showHidden && (
              <div className="mt-3 rounded-xl bg-background p-3">
                <p className="text-[11px] text-secondary">Not counted: tokens flagged as spam or with an unreliable price (airdropped scam tokens are common), tokens with no market price, and dust under $0.01.</p>
                <ul className="mt-2 max-h-60 space-y-1 overflow-y-auto text-[11px]">
                  {summary.hidden.slice(0, 200).map((balance, index) => (
                    <li key={`${balance.sourceId}-${balance.priceKey}-${index}`} className="flex justify-between gap-2 text-secondary">
                      <span className="truncate">{balance.symbol} · {balance.chain ? CHAINS[balance.chain].name : sourceLabel(balance.sourceId)}</span>
                      <span className="shrink-0">{balance.hidden === 'spam' ? 'spam / unreliable' : balance.hidden === 'dust' ? 'dust' : 'no price'}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Sources */}
          <div className={BOX}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-textMain">Wallets & exchanges</h4>
              {allSources.length > 0 && <button type="button" onClick={openInvested} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-bold text-textMain hover:border-primary/50"><Coins size={13} aria-hidden />Amounts invested{allSources.some(source => source.investedAmount == null && !historyGains.has(source.id)) && <span className="rounded-full bg-amber-500/15 px-1.5 text-[10px] text-amber-600 dark:text-amber-400">{allSources.filter(source => source.investedAmount == null && !historyGains.has(source.id)).length} missing</span>}</button>}
            </div>
            <p className="mt-0.5 text-xs text-secondary">Click a wallet or exchange to see its holdings. Click it again to show all.</p>
            {allSources.length > 1 && (
              <div className="mt-3 flex flex-wrap items-center gap-2" data-source-filter>
                <div role="group" aria-label="Show wallets or exchanges" className="flex gap-1 rounded-xl bg-background p-1">
                  {([['all', 'All', null], ['wallet', 'Wallets', Wallet], ['exchange', 'Exchanges', Landmark]] as const).map(([id, text, Icon]) => {
                    const count = id === 'all' ? allSources.length : allSources.filter(source => source.kind === id).length;
                    return (
                      <button key={id} type="button" aria-pressed={sourceKind === id} onClick={() => setSourceKind(id)} disabled={id !== 'all' && count === 0}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold transition-colors disabled:opacity-40 ${sourceKind === id ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}>
                        {Icon && <Icon size={13} aria-hidden />}{text}<span className={`tabular-nums ${sourceKind === id ? 'text-white/80' : 'text-secondary'}`}>{count}</span>
                      </button>
                    );
                  })}
                </div>
                {emptyCount > 0 && (
                  <button type="button" aria-pressed={hideEmpty} onClick={() => setHideEmpty(value => !value)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold ${hideEmpty ? 'border-primary/60 text-primary' : 'border-border text-secondary hover:text-textMain'}`}>
                    {hideEmpty ? <EyeOff size={13} aria-hidden /> : <Eye size={13} aria-hidden />}Hide empty ({emptyCount})
                  </button>
                )}
                <select aria-label="Sort wallets and exchanges" value={sourceSort} onChange={event => setSourceSort(event.target.value as typeof sourceSort)} className="ml-auto rounded-lg border border-border bg-background px-2 py-1.5 text-xs font-semibold text-textMain">
                  <option value="value">Largest first</option>
                  <option value="name">Name</option>
                  <option value="added">Newest added</option>
                </select>
              </div>
            )}
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              {shownSources.length === 0 && <p className="rounded-xl bg-background p-4 text-center text-xs text-secondary md:col-span-2">Nothing matches. <button type="button" onClick={() => { setSourceKind('all'); setHideEmpty(false); }} className="font-bold text-primary">Show all</button></p>}
              {shownSources.map(source => {
                const scan = scans[source.id];
                const value = allPortfolio.summary.bySource[source.id] || 0;
                const selected = selectedSource === source.id;
                const toggle = () => onSelectSource?.(selected ? 'all' : source.id);
                return (
                  <div key={source.id} onClick={event => { if (!(event.target as HTMLElement).closest('button, a')) toggle(); }} className={`rounded-xl border p-3 transition-colors ${onSelectSource ? 'cursor-pointer' : ''} ${selected ? 'border-primary bg-primary/10 ring-1 ring-primary' : 'border-border bg-background hover:border-primary/50'}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <button type="button" aria-pressed={selected} aria-label={`Holdings for ${source.label}`} onClick={toggle} className="flex max-w-full items-center gap-2 text-left text-sm font-bold text-textMain rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                          <CryptoSourceLogo exchange={source.exchange} chain={source.chains?.length === 1 ? source.chains[0] : undefined} size={24} />
                          <span className="truncate">{source.label}</span>
                          {selected && <span className="shrink-0 rounded-full bg-primary px-2 py-0.5 text-[10px] text-white">Selected</span>}
                        </button>
                        {source.address && <p className="mt-0.5 font-mono text-[11px] text-secondary" title={source.address}>{shortAddress(source.address)}</p>}
                        {source.exchange && (keyPlaceOf(source.id)
                          ? <p className="mt-0.5 flex items-center gap-1 text-[11px] text-secondary" title={keyPlaceOf(source.id) === 'device' ? (keyMoveError(source.id) ? `Not saved to your account yet: ${keyMoveError(source.id)}` : 'Saved to your account on the next sync when you\'re signed in') : 'Encrypted in your account - any device you sign into can sync'}><ShieldCheck size={11} className="text-emerald-500" />{EXCHANGES[source.exchange].name} · read-only key {keyPlaceOf(source.id) === 'account' ? 'saved to your account' : 'on this device'}{keyMoveError(source.id) && <AlertTriangle size={11} className="text-amber-500" aria-label="Not saved to your account" />}</p>
                          : <button type="button" onClick={() => openExchangeEditor(source)} className="mt-0.5 flex items-center gap-1 text-[11px] font-bold text-amber-600 dark:text-amber-400"><KeyRound size={11} />Add the API key</button>)}
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-sm font-extrabold tabular-nums text-textMain">{usd(value)}</p>
                        <DayChange value={value} change={allPortfolio.summary.bySourceChange24h[source.id]} />
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {(source.chains || []).map(chain => (
                        <a key={chain} href={source.address ? CHAINS[chain].explorer(source.address) : undefined} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold hover:opacity-80" style={{ color: CHAINS[chain].color, backgroundColor: `${CHAINS[chain].color}1f` }}>
                          <CryptoSourceLogo chain={chain} size={14} />{CHAINS[chain].name}<ExternalLink size={9} />
                        </a>
                      ))}
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <p className="text-[11px] text-secondary">
                        {scan?.scanning ? 'Scanning…' : `Scanned ${ago(scan?.scannedAt)}`}
                        {scan?.errors?.length ? <span className="text-amber-600 dark:text-amber-400" title={scan.errors.join('\n')}> · {scan.balances.length === 0 ? 'sync failed - see the warning above' : `${scan.errors.length} ${source.kind === 'exchange' ? 'part' : 'network'}${scan.errors.length === 1 ? '' : 's'} failed`}</span> : null}
                      </p>
                      <div className="flex">
                        {supportsHistory(source) && keyPlaceOf(source.id) && <button type="button" aria-label={`Transaction history for ${source.label}`} title="Transaction history" onClick={() => setHistorySource(source)} className="rounded-lg p-1.5 text-secondary hover:bg-surface hover:text-textMain"><History size={13} /></button>}
                        <button type="button" aria-label={`Rescan ${source.label}`} title="Rescan" onClick={() => portfolio.rescan(source.id)} className="rounded-lg p-1.5 text-secondary hover:bg-surface hover:text-textMain"><RefreshCw size={13} className={scan?.scanning ? 'animate-spin' : ''} /></button>
                        <button type="button" aria-label={`Edit ${source.label}`} title="Edit" onClick={() => (source.kind === 'exchange' ? openExchangeEditor(source) : openEditor(source))} className="rounded-lg p-1.5 text-secondary hover:bg-surface hover:text-textMain"><Pencil size={13} /></button>
                        <button type="button" aria-label={`Remove ${source.label}`} title="Remove" onClick={() => removeSource(source)} className="rounded-lg p-1.5 text-secondary hover:bg-red-500/10 hover:text-red-500"><Trash2 size={13} /></button>
                      </div>
                    </div>
                  </div>
                );
              })}
              <div className="grid min-h-[110px] grid-cols-2 gap-2">
                <button type="button" onClick={() => openEditor('new')} className="flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-border text-xs font-bold text-secondary hover:border-primary hover:text-primary"><Plus size={14} />Add wallet</button>
                <button type="button" onClick={() => openExchangeEditor('new')} className="flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-border text-xs font-bold text-secondary hover:border-primary hover:text-primary"><Landmark size={14} />Add exchange</button>
              </div>
            </div>
            {summary.bySource.manual > 0 && <p className="mt-3 text-[11px] text-secondary">Includes {usd(summary.bySource.manual)} of manually added crypto holdings (listed below).</p>}
          </div>
        </>
      )}

      <CryptoAirdropInsights sources={sources} />

      {investedOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-start sm:items-center justify-center p-2 sm:p-4 overflow-y-auto" onClick={() => setInvestedOpen(false)}>
          <div role="dialog" aria-label="Amounts invested" className="bg-surface w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden animate-scale-in border border-border my-4 sm:my-8" onClick={event => event.stopPropagation()}>
            <div className="p-4 border-b border-border flex justify-between items-center bg-background">
              <div>
                <h3 className="text-base font-bold text-textMain">Amounts invested</h3>
                <p className="text-[11px] text-secondary">For each wallet or exchange: everything you put in, less anything you took out. Used for the profit chart and the Crypto return. Leave blank to skip.</p>
              </div>
              <button type="button" onClick={() => setInvestedOpen(false)} className="text-secondary hover:text-textMain p-1 -mr-1" aria-label="Close"><X size={18} /></button>
            </div>
            <form onSubmit={saveInvested} className="p-4">
              <ul className="divide-y divide-border">
                {allSources.map(source => {
                  const draft = investedDrafts[source.id] || { amount: '', currency: baseCurrency, since: '' };
                  const set = (patch: Partial<InvestedDraft>) => setInvestedDrafts(current => ({ ...current, [source.id]: { ...draft, ...patch } }));
                  return (
                    <li key={source.id} className="grid grid-cols-[1fr_auto] items-center gap-2 py-2.5 sm:grid-cols-[minmax(0,1fr)_8rem_5.5rem_9.5rem]">
                      <div className="col-span-2 flex min-w-0 items-center gap-2 sm:col-span-1">
                        <CryptoSourceLogo exchange={source.exchange} chain={source.chains?.length === 1 ? source.chains[0] : undefined} size={20} />
                        <span className="min-w-0"><span className="block truncate text-sm font-semibold text-textMain">{source.label}</span><span className="text-[11px] text-secondary">Now {usd(allPortfolio.summary.bySource[source.id] || 0)}</span></span>
                      </div>
                      <input aria-label={`Amount invested in ${source.label}`} inputMode="decimal" value={draft.amount} onChange={event => set({ amount: event.target.value })} placeholder="0.00" className={`${INPUT_CLASS} ${draftValid(draft) ? '' : 'border-red-500'}`} />
                      <select aria-label={`Currency for ${source.label}`} value={draft.currency} onChange={event => set({ currency: event.target.value })} className={INPUT_CLASS}>
                        {[...new Set([baseCurrency, 'USD', 'SGD', 'MYR', 'EUR', 'GBP'])].map(code => <option key={code} value={code}>{code}</option>)}
                      </select>
                      <input aria-label={`Invested since, ${source.label}`} title="Invested since (optional)" type="date" value={draft.since} onChange={event => set({ since: event.target.value })} className={`${INPUT_CLASS} col-span-2 sm:col-span-1`} />
                    </li>
                  );
                })}
              </ul>
              <p className={`mt-2 text-[11px] ${investedAllValid ? 'text-secondary' : 'text-red-500'}`}>{investedAllValid ? <>Total in {baseCurrency}: <span className="font-bold text-textMain">{draftTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>{Object.values<InvestedDraft>(investedDrafts).some(d => d.amount.trim() && d.currency !== baseCurrency) ? ' (amounts in other currencies not added)' : ''}. The date is optional: from then, the wallet counts in the chart.</> : 'Amounts must be 0 or more.'}</p>
              <div className="flex gap-2 pt-3">
                <button type="button" onClick={() => setInvestedOpen(false)} className="flex-1 rounded-xl border border-border py-3 text-sm font-bold text-secondary hover:text-textMain">Cancel</button>
                <button type="submit" disabled={!investedAllValid} className="flex-1 rounded-xl bg-primary py-3 text-sm font-bold text-white disabled:opacity-40">{investedChanges.length ? `Save ${investedChanges.length} change${investedChanges.length === 1 ? '' : 's'}` : 'Done'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {exchangeEditing && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-start sm:items-center justify-center p-2 sm:p-4 overflow-y-auto" onClick={() => setExchangeEditing(null)}>
          <div role="dialog" aria-label={exchangeEditing === 'new' ? 'Add exchange' : 'Edit exchange'} className="bg-surface w-full max-w-md rounded-2xl shadow-2xl overflow-hidden animate-scale-in border border-border my-4 sm:my-8" onClick={event => event.stopPropagation()}>
            <div className="p-4 border-b border-border flex justify-between items-center bg-background">
              <div>
                <h3 className="text-base font-bold text-textMain">{exchangeEditing === 'new' ? 'Connect an exchange' : `Edit ${exchangeEditing.label}`}</h3>
                <p className="text-[11px] text-secondary">Read-only API key - balances only, never trading or withdrawals.</p>
              </div>
              <button type="button" onClick={() => setExchangeEditing(null)} className="text-secondary hover:text-textMain p-1 -mr-1" aria-label="Close"><X size={18} /></button>
            </div>
            <form onSubmit={saveExchange} className="space-y-3 p-4" autoComplete="off">
              <div>
                <p className={LABEL_CLASS}>Exchange</p>
                <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
                  {(Object.keys(EXCHANGES) as CryptoExchange[]).map(id => (
                    <button key={id} type="button" aria-pressed={exchange === id} disabled={exchangeEditing !== 'new'} onClick={() => setExchange(id)}
                      className={`flex flex-col items-center gap-1 rounded-xl border p-2 text-[11px] font-bold transition-colors disabled:cursor-default ${exchange === id ? 'border-primary bg-background text-textMain ring-1 ring-primary' : 'border-border text-secondary hover:text-textMain disabled:opacity-40'}`}>
                      <CryptoSourceLogo exchange={id} size={24} />{EXCHANGES[id].name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="rounded-xl bg-background p-3 text-[11px] text-secondary">
                <p className="font-bold text-textMain">Create a read-only key on {EXCHANGES[exchange].name}</p>
                <p className="mt-1">{EXCHANGES[exchange].keyHelp}</p>
                <p className="mt-1">Never enable trading or withdrawals. When you're signed in, the key is encrypted by this app's server and saved to your account, so every device you sign into can sync; otherwise it stays in this browser. It's only ever used to read from {EXCHANGES[exchange].name}.</p>
              </div>
              <div>
                <label htmlFor="exchange-label" className={LABEL_CLASS}>Name (optional)</label>
                <input id="exchange-label" value={exchangeLabel} onChange={event => setExchangeLabel(event.target.value)} placeholder={EXCHANGES[exchange].name} className={INPUT_CLASS} />
              </div>
              <div>
                <label htmlFor="exchange-key" className={LABEL_CLASS}>{exchange === 'coinbase' ? 'API key name' : 'API key'}</label>
                <input id="exchange-key" value={apiKey} onChange={event => setApiKey(event.target.value)} placeholder={storedKeys ? 'Leave blank to keep the saved key' : exchange === 'coinbase' ? 'organizations/…/apiKeys/…' : ''} spellCheck={false} className={`${INPUT_CLASS} font-mono text-xs`} />
              </div>
              <div>
                <label htmlFor="exchange-secret" className={LABEL_CLASS}>{EXCHANGES[exchange].secretLabel}</label>
                {exchange === 'coinbase'
                  ? <textarea id="exchange-secret" rows={3} value={apiSecret} onChange={event => setApiSecret(event.target.value)} placeholder={storedKeys ? 'Leave blank to keep the saved key' : '-----BEGIN EC PRIVATE KEY-----…'} spellCheck={false} className={`${INPUT_CLASS} font-mono text-xs`} />
                  : <input id="exchange-secret" type="password" value={apiSecret} onChange={event => setApiSecret(event.target.value)} placeholder={storedKeys ? 'Leave blank to keep the saved key' : ''} spellCheck={false} autoComplete="new-password" className={`${INPUT_CLASS} font-mono text-xs`} />}
              </div>
              {EXCHANGES[exchange].needsPassphrase && (
                <div>
                  <label htmlFor="exchange-passphrase" className={LABEL_CLASS}>Passphrase</label>
                  <input id="exchange-passphrase" type="password" value={passphrase} onChange={event => setPassphrase(event.target.value)} placeholder={storedKeys ? 'Leave blank to keep the saved key' : 'Set when creating the key'} autoComplete="new-password" className={INPUT_CLASS} />
                </div>
              )}
              {investedInputs('exchange')}
              {storedKeys && <p className="flex items-center gap-1 text-[11px] text-secondary"><ShieldCheck size={12} className="text-emerald-500" />A key is saved {storedKeys === 'account' ? 'to your account' : 'on this device'}. Fill in all fields to replace it.</p>}
              <div className="flex gap-2 pt-1">
                <button type="button" onClick={() => setExchangeEditing(null)} className="flex-1 rounded-xl border border-border py-3 text-sm font-bold text-secondary hover:text-textMain">Cancel</button>
                <button type="submit" disabled={!canSaveExchange} className="flex-1 rounded-xl bg-primary py-3 text-sm font-bold text-white disabled:opacity-40">{exchangeEditing === 'new' ? 'Connect & sync' : 'Save'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-start sm:items-center justify-center p-2 sm:p-4 overflow-y-auto" onClick={() => setEditing(null)}>
          <div role="dialog" aria-label={editing === 'new' ? 'Add wallet' : 'Edit wallet'} className="bg-surface w-full max-w-md rounded-2xl shadow-2xl overflow-hidden animate-scale-in border border-border my-4 sm:my-8" onClick={event => event.stopPropagation()}>
            <div className="p-4 border-b border-border flex justify-between items-center bg-background">
              <div>
                <h3 className="text-base font-bold text-textMain">{editing === 'new' ? 'Add wallet' : 'Edit wallet'}</h3>
                <p className="text-[11px] text-secondary">Public address only - never a seed phrase or private key.</p>
              </div>
              <button type="button" onClick={() => setEditing(null)} className="text-secondary hover:text-textMain p-1 -mr-1" aria-label="Close"><X size={18} /></button>
            </div>
            <form onSubmit={saveWallet} className="space-y-3 p-4">
              <div>
                <label htmlFor="crypto-address" className={LABEL_CLASS}>Public address or name</label>
                <input id="crypto-address" autoFocus value={address} onChange={event => changeAddress(event.target.value)} placeholder="bc1…, 0x…, T…, Solana, or name.eth / name.base.eth" spellCheck={false} autoComplete="off" className={`${INPUT_CLASS} font-mono text-xs`} />
                <p className={`mt-1 text-[11px] ${address && !family && !resolving ? 'text-red-500' : 'text-secondary'}`}>
                  {!address
                    ? 'The network is detected from the address. ENS names and Basenames work too.'
                    : isName
                      ? resolving
                        ? <span className="inline-flex items-center gap-1"><Loader2 size={11} className="animate-spin" />Looking up {address.trim()}…</span>
                        : family
                          ? <>Resolves to <span className="font-mono">{shortAddress(effectiveAddress)}</span> · EVM (Ethereum & L2s)</>
                          : `No address is set for ${address.trim()}.`
                      : family ? `${FAMILY_LABEL[family]} address` : "That doesn't look like a Bitcoin, EVM, Solana or Tron address."}
                  {duplicate && <span className="text-red-500"> · already tracked</span>}
                </p>
              </div>
              {family === 'evm' && (
                <div>
                  <p className={LABEL_CLASS}>Networks to scan</p>
                  <div className="flex flex-wrap gap-1.5">
                    {EVM_CHAINS.map(chain => {
                      const on = chains.includes(chain);
                      return (
                        <button key={chain} type="button" aria-pressed={on} onClick={() => setChains(current => (on ? current.filter(c => c !== chain) : [...current, chain]))}
                          className={`rounded-full border px-2.5 py-1 text-xs font-bold transition-colors ${on ? 'border-transparent text-white' : 'border-border text-secondary hover:text-textMain'}`}
                          style={on ? { backgroundColor: CHAINS[chain].color } : undefined}>
                          <CryptoSourceLogo chain={chain} size={14} />{CHAINS[chain].name}
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-1 text-[11px] text-secondary">Ethereum finds every token; the L2s and BNB Chain read the native coin plus popular tokens.</p>
                </div>
              )}
              <div>
                <label htmlFor="crypto-label" className={LABEL_CLASS}>Name (optional)</label>
                <input id="crypto-label" value={label} onChange={event => setLabel(event.target.value)} placeholder="e.g. Ledger, MetaMask, Phantom" className={INPUT_CLASS} />
              </div>
              {investedInputs('crypto')}
              <div className="flex gap-2 pt-1">
                <button type="button" onClick={() => setEditing(null)} className="flex-1 rounded-xl border border-border py-3 text-sm font-bold text-secondary hover:text-textMain">Cancel</button>
                <button type="submit" disabled={!canSave} className="flex-1 rounded-xl bg-primary py-3 text-sm font-bold text-white disabled:opacity-40">{editing === 'new' ? 'Add & scan' : 'Save'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};

export default CryptoPanel;
