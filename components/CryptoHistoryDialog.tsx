import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Banknote, ChevronRight, CreditCard, Download, Gift, Layers, Loader2, RefreshCw, TrendingDown, TrendingUp, Upload, Wallet, X } from 'lucide-react';
import CryptoCoinIcon, { CoinLogos } from './CryptoCoinIcon';
import type { CryptoSource, CryptoTransaction, CryptoTransactionType } from '../types';
import { historyCoverage, historySyncedAt, loadCryptoTransactions, saveCryptoTransactions, syncExchangeHistory, type SyncProgress } from '../services/cryptoHistoryService';
import { dedupeSpotImports, parseBinanceSpotReport, readSpotReport, spotReportOffset } from '../services/binanceSpotImport';
import { parseHtxTradeReport } from '../services/htxTradeImport';
import { cryptoFlows, fiatCashInUsd, fiatFlows, fiatMovements, withdrawalAddress } from '../services/cryptoHistorySummary';
import { historyFxKey, historyUsdRates } from '../services/cryptoHistoryFx';
import { pastPriceId, pastPricesFor } from '../services/cryptoPastPrices';
import CryptoSourceLogo from './CryptoSourceLogo';
import { EXCHANGES } from '../services/cryptoExchangeService';
import { dailyUsdPrices, FIAT, type DailyPriceOf } from '../services/cryptoDailyPrices';
import { dayOf, gainTimeline, heldAssets as assetsHeldOverTime, timelineDays } from '../services/cryptoHistoryTimeline';
import { averageCostPnl, pnlPriceAssets } from '../services/cryptoPnl';
import { buildTradeBook } from '../services/cryptoTrades';
import ExchangePerformance from './ExchangePerformance';
import { SeriesChart, SeriesChips, moneyFormatters, slotColor, useDarkMode, useHiddenSeries, type ChartSeries } from './SeriesChart';

// An exchange account's transaction history: sync it from the exchange, browse it, export it, and
// turn the money paid in into the "amount invested" used for profit.

interface Props {
  source: CryptoSource;
  heldAssets: string[]; // coins in the account now, from the last balance sync
  valueUsd?: number; // what the account holds now, for its return
  ownWallets?: Map<string, string>; // lower-cased address -> label of the wallets tracked here
  coinLogos?: Map<string, string>; // upper-cased symbol -> logo, from the wallet scans
  onUseInvested: (amount: number, currency: string, since?: string) => void;
  onClose: () => void;
}

const TYPE_LABEL: Record<CryptoTransactionType, string> = {
  buy: 'Card/bank buy', sell: 'Card/bank sell', trade: 'Spot trade', convert: 'Convert', deposit: 'Deposit', withdrawal: 'Withdrawal',
  'fiat-deposit': 'Bank deposit', 'fiat-withdrawal': 'Bank withdrawal', reward: 'Reward/airdrop', dust: 'Dust to BNB',
  'futures-trade': 'Futures fill', funding: 'Funding fee',
};
const TYPE_TONE: Partial<Record<CryptoTransactionType, string>> = {
  buy: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400', 'fiat-deposit': 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  sell: 'bg-red-500/15 text-red-600 dark:text-red-400', 'fiat-withdrawal': 'bg-red-500/15 text-red-600 dark:text-red-400',
  reward: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
};
const PAGE = 100;
const TRADE_TYPES = new Set<CryptoTransactionType>(['buy', 'sell', 'trade', 'convert', 'futures-trade']);

const amount = (value?: string) => {
  const number = Number(value);
  if (!value || !Number.isFinite(number)) return value || '';
  return number.toLocaleString(undefined, { maximumFractionDigits: Math.abs(number) >= 1000 ? 2 : Math.abs(number) >= 1 ? 4 : 8 });
};
function TransactionAmount({ value, asset, sign = '' }: { value?: string; asset?: string; sign?: string }) {
  if (!asset) return null;
  return <span className="inline-flex items-center gap-1.5">
    <CryptoCoinIcon asset={asset} />
    <span>{sign}{amount(value)} {asset}</span>
  </span>;
}
function DetailIcon({ item }: { item: CryptoTransaction }) {
  if (item.type === 'trade' || item.type === 'convert' || item.type === 'futures-trade' || item.type === 'funding') return <ArrowLeftRight size={15} aria-hidden="true" />;
  if (item.type === 'deposit' || item.type === 'withdrawal') return <Wallet size={15} aria-hidden="true" />;
  if (item.type === 'reward') return <Gift size={15} aria-hidden="true" />;
  if (/card/i.test(item.note || '')) return <CreditCard size={15} aria-hidden="true" />;
  return <Banknote size={15} aria-hidden="true" />;
}
const money = (value: number, currency: string) => {
  try { return value.toLocaleString(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }); } catch { return `${value.toFixed(2)} ${currency}`; }
};
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const csvCell = (value: unknown) => {
  const text = value === undefined || value === null ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const shortAddress = (address: string) => (address.length > 16 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address);
const NO_WALLETS = new Map<string, string>();

const CryptoHistoryDialog: React.FC<Props> = ({ source, heldAssets, valueUsd, ownWallets = NO_WALLETS, coinLogos = NO_WALLETS, onUseInvested, onClose }) => {
  const isBinance = !source.exchange || source.exchange === 'binance';
  const exchangeName = source.exchange ? EXCHANGES[source.exchange].name : 'the exchange';
  const isCoinbase = source.exchange === 'coinbase';
  const isHtx = source.exchange === 'htx';
  const [items, setItems] = useState<CryptoTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn'; lines: string[] } | null>(null);
  const [filter, setFilter] = useState<CryptoTransactionType | 'all'>('all');
  const [shown, setShown] = useState(PAGE);
  const [syncedAt, setSyncedAt] = useState(() => historySyncedAt(source.id));
  const [coverage, setCoverage] = useState(() => historyCoverage(source.id));
  const [pair, setPair] = useState('');
  const [spotFile, setSpotFile] = useState<File>();
  // HTX exports show Beijing time (UTC+8) unless the time column says otherwise.
  const [reportOffset, setReportOffset] = useState(source.exchange === 'htx' ? '+08:00' : '+00:00');
  const [importing, setImporting] = useState(false);
  const [assetSearch, setAssetSearch] = useState('');
  const matchPair = pair.trim().toUpperCase().match(/^([A-Z0-9]{1,16})\s*\/\s*([A-Z0-9]{1,16})$/);
  const extraPair = matchPair && matchPair[1] !== matchPair[2] ? { base: matchPair[1], quote: matchPair[2], symbol: matchPair[1] + matchPair[2] } : undefined;
  const controller = useRef<AbortController | null>(null);

  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  const reload = async () => {
    const result = await loadCryptoTransactions(source.id);
    setItems(result.transactions);
    return result;
  };
  useEffect(() => {
    let live = true;
    void loadCryptoTransactions(source.id).then(result => {
      if (!live) return;
      setItems(result.transactions);
      if (result.warning) setNotice({ tone: 'warn', lines: [result.warning] });
      setLoading(false);
    });
    return () => { live = false; controller.current?.abort(); };
  }, [source.id]);

  const sync = async () => {
    const abort = new AbortController();
    controller.current = abort;
    setNotice(null);
    setProgress({ label: 'Starting…', done: 0, total: 1 });
    try {
      const outcome = await syncExchangeHistory({ source, heldAssets, known: items, extraPair, onProgress: setProgress, signal: abort.signal });
      await reload();
      setSyncedAt(historySyncedAt(source.id));
      setCoverage(historyCoverage(source.id));
      const lines = [outcome.added ? `Found ${outcome.added} new record${outcome.added === 1 ? '' : 's'}.` : 'No new records from the sources checked.'];
      if (outcome.warning) lines.push(outcome.warning);
      lines.push(...outcome.errors.map(error => `${error} - it'll be retried on the next sync.`));
      setNotice({ tone: outcome.errors.length || outcome.warning ? 'warn' : 'ok', lines });
    } catch (error) {
      await reload();
      if ((error as Error)?.name === 'AbortError') setNotice({ tone: 'warn', lines: ['Stopped. What was read so far is saved; the next sync carries on from there.'] });
      else setNotice({ tone: 'warn', lines: [error instanceof Error ? error.message : 'Sync failed'] });
    } finally {
      setProgress(null);
      controller.current = null;
    }
  };

  const importSpot = async () => {
    if (!spotFile || importing) return;
    setImporting(true);
    setNotice(null);
    try {
      const csvs = await readSpotReport(spotFile);
      const parsed = isHtx ? parseHtxTradeReport(csvs, source.id, reportOffset) : parseBinanceSpotReport(csvs, source.id, reportOffset);
      const known = new Set(items.map(item => item.id));
      const merged = new Map([...items, ...parsed].map(item => [item.id, item]));
      const additions = dedupeSpotImports([...merged.values()]).filter(item => !known.has(item.id));
      const warning = await saveCryptoTransactions(source.id, additions);
      await reload();
      setFilter('trade');
      setAssetSearch('');
      setShown(PAGE);
      setNotice({ tone: warning ? 'warn' : 'ok', lines: [
        additions.length ? `Imported ${additions.length} spot fills.` : 'All spot fills in this report are already in the history.',
        ...(warning ? [warning] : []),
      ] });
    } catch (error) {
      setNotice({ tone: 'warn', lines: [error instanceof Error ? error.message : 'Could not import the report.'] });
    } finally {
      setImporting(false);
    }
  };

  const sorted = useMemo(() => [...items].reverse(), [items]); // newest first
  const types = useMemo(() => [...new Set(items.map(item => item.type))], [items]);
  const visible = useMemo(() => {
    const query = assetSearch.trim().toUpperCase();
    return sorted.filter(item => (filter === 'all' || item.type === filter) &&
      (!query || [item.inAsset, item.outAsset, item.feeAsset].some(asset => asset?.toUpperCase().includes(query))));
  }, [sorted, filter, assetSearch]);
  const flows = useMemo(() => fiatFlows(items), [items]);
  const first = items[0]?.time;

  // Crypto sent in and out, valued at the price when it moved.
  const movedItems = useMemo(() => items.filter(item => item.type === 'deposit' || item.type === 'withdrawal'), [items]);
  const [prices, setPrices] = useState<Map<string, number>>(new Map());
  const [pricing, setPricing] = useState<{ done: number; total: number } | null>(null);
  useEffect(() => {
    if (!movedItems.length) return undefined;
    const abort = new AbortController();
    void pastPricesFor(movedItems, abort.signal, (done, total) => setPricing(total ? { done, total } : null))
      .then(found => { setPrices(found); setPricing(null); })
      .catch(() => setPricing(null));
    return () => abort.abort();
  }, [movedItems]);
  const crypto = useMemo(() => cryptoFlows(items, (asset, time) => prices.get(pastPriceId(asset, time)), ownWallets), [items, prices, ownWallets]);
  const moveById = useMemo(() => new Map(crypto.moves.map(move => [move.item.id, move])), [crypto]);
  const [countSentIn, setCountSentIn] = useState(true);
  const cashMovements = useMemo(() => fiatMovements(items), [items]);
  const usesFx = cashMovements.some(move => move.currency !== 'USD');
  const [fx, setFx] = useState<{ moves: typeof cashMovements; rates: Map<string, number> }>();
  useEffect(() => {
    if (!usesFx) return;
    const abort = new AbortController();
    void historyUsdRates(cashMovements, abort.signal).then(rates => {
      if (!abort.signal.aborted) setFx({ moves: cashMovements, rates });
    });
    return () => abort.abort();
  }, [cashMovements, usesFx]);
  const loadingFx = usesFx && fx?.moves !== cashMovements;
  const cash = fiatCashInUsd(cashMovements, (currency, day) => !loadingFx ? fx?.rates.get(historyFxKey(currency, day)) : undefined);
  const hasCrypto = crypto.moves.length > 0;
  const takenOutUsd = cash.takenOut + crypto.sentOutUsd;
  const putInUsd = cash.paidIn + (countSentIn ? crypto.sentInUsd : 0);
  const netIn = putInUsd - takenOutUsd;
  const returnReady = !loadingFx && !cash.missing && !pricing && valueUsd !== undefined;
  const profit = returnReady ? valueUsd + takenOutUsd - putInUsd : undefined;
  const netCurrent = source.investedAmount != null && source.investedCurrency === 'USD' && Math.abs(source.investedAmount - netIn) < 0.005;
  const since = [...flows.flatMap(flow => flow.first ? [flow.first] : []), ...crypto.moves.filter(move => move.direction === 'in').map(move => move.item.time.slice(0, 10))].sort()[0];

  // Gain or loss across time: the records replayed day by day and valued at each day's prices.
  const syncing = progress !== null;
  const today = dayOf(Date.now());
  const [daily, setDaily] = useState<{ items: CryptoTransaction[]; priceOf: DailyPriceOf }>();
  const [dailyProgress, setDailyProgress] = useState<{ done: number; total: number } | null>(null);
  useEffect(() => {
    if (loading || syncing || !items.length) return undefined;
    const abort = new AbortController();
    const fiat = new Set([...FIAT, ...cashMovements.map(move => move.currency)]);
    // Prices for the balance timeline and for profit and loss (which also needs cash sides and the
    // currency each record's value is in), from the earliest day either needs them.
    const wanted = new Map(assetsHeldOverTime(items));
    pnlPriceAssets(items).forEach((day, asset) => { if (!wanted.has(asset) || day < wanted.get(asset)!) wanted.set(asset, day); });
    items.forEach(item => { if (item.valueCurrency) fiat.add(item.valueCurrency.toUpperCase()); });
    void dailyUsdPrices(wanted, fiat, today, abort.signal, (done, total) => setDailyProgress(total ? { done, total } : null))
      .then(priceOf => { if (!abort.signal.aborted) { setDaily({ items, priceOf }); setDailyProgress(null); } })
      .catch(() => setDailyProgress(null));
    return () => abort.abort();
  }, [items, cashMovements, loading, syncing, today]);
  const timeline = useMemo(() => {
    if (!daily || daily.items !== items || loadingFx || pricing) return undefined;
    const result = gainTimeline({
      items, days: timelineDays(items, today), cash: cashMovements, countSentIn, moves: crypto.moves, priceOf: daily.priceOf,
      cashRate: (currency, day) => fx?.rates.get(historyFxKey(currency, day)),
    });
    const rebuiltToday = result.points[result.points.length - 1]?.value;
    // Today uses the live balance, so the line ends on the headline figure.
    if (valueUsd !== undefined && result.points.length) {
      const last = result.points[result.points.length - 1];
      result.points[result.points.length - 1] = { ...last, value: valueUsd, gain: valueUsd + last.takenOut - last.putIn };
    }
    return { ...result, rebuiltToday };
  }, [daily, items, loadingFx, pricing, today, cashMovements, countSentIn, crypto.moves, fx, valueUsd]);
  // Profit and loss per coin, by average cost.
  const pnl = useMemo(() => (daily && daily.items === items ? averageCostPnl(items, daily.priceOf, today) : undefined), [daily, items, today]);
  // Closed trades, for the trading performance overview (the same rules as the Trades tab).
  const tradeBook = useMemo(() => (daily && daily.items === items ? buildTradeBook([{ sourceId: source.id, items }], daily.priceOf, today) : undefined), [daily, items, today, source.id]);
  const lastTradeAt = useMemo(() => items.filter(item => TRADE_TYPES.has(item.type)).reduce<string | undefined>((latest, item) => (!latest || item.time > latest ? item.time : latest), undefined), [items]);
  const [showAllCoins, setShowAllCoins] = useState(false);
  const [range, setRange] = useState<'3m' | '1y' | 'all'>('all');
  const dark = useDarkMode();
  const [hiddenSeries, toggleSeries] = useHiddenSeries();
  const usd = useMemo(() => moneyFormatters('USD'), []);
  const chartSeries: ChartSeries[] = [
    { key: 'gain', label: 'Gain or loss', color: slotColor(0, dark) },
    { key: 'value', label: 'Value held', color: slotColor(1, dark) },
    { key: 'net', label: 'Net put in', color: slotColor(2, dark) },
  ];
  const chartRows = useMemo(() => {
    if (!timeline) return [];
    const cutoff = range === 'all' ? '' : dayOf(Date.now() - (range === '3m' ? 91 : 365) * 86_400_000);
    return timeline.points.filter(point => point.day >= cutoff)
      .map(point => ({ time: point.time, gain: point.gain, value: point.value, net: point.putIn - point.takenOut }));
  }, [timeline, range]);
  const latestRow = chartRows[chartRows.length - 1] as Record<string, number> | undefined;
  const spanDays = chartRows.length > 1 ? (Number(chartRows[chartRows.length - 1].time) - Number(chartRows[0].time)) / 86_400_000 : 0;
  const tickFormat = (value: string | number) => new Date(Number(value)).toLocaleDateString(undefined, spanDays > 400 ? { month: 'short', year: '2-digit', timeZone: 'UTC' } : { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const labelFormat = (value: string | number) => new Date(Number(value)).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const rangeGain = chartRows.length > 1 ? Number(chartRows[chartRows.length - 1].gain) - Number(chartRows[0].gain) : undefined;
  const peak = timeline?.points.reduce<{ gain: number; day: string } | undefined>((best, point) => (!best || point.gain > best.gain ? { gain: point.gain, day: point.day } : best), undefined);
  const trough = timeline?.points.reduce<{ gain: number; day: string } | undefined>((worst, point) => (!worst || point.gain < worst.gain ? { gain: point.gain, day: point.day } : worst), undefined);
  const recordGap = timeline && valueUsd !== undefined && timeline.rebuiltToday !== undefined && Math.abs(timeline.rebuiltToday - valueUsd) > Math.max(1, valueUsd * 0.05);

  const exportCsv = () => {
    const header = ['Time (UTC)', 'Type', 'Received', 'Received asset', 'Paid/sent', 'Paid/sent asset', 'Fee', 'Fee asset', 'Note', 'Id'];
    const rows = items.map(item => [item.time, TYPE_LABEL[item.type], item.inAmount, item.inAsset, item.outAmount, item.outAsset, item.feeAmount, item.feeAsset, item.note, item.id.slice(source.id.length + 1)]);
    const blob = new Blob([[header, ...rows].map(row => row.map(csvCell).join(',')).join('\n')], { type: 'text/csv' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${source.label.replace(/[^\w-]+/g, '_')}_history.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const close =() => { if (!syncing || confirm('Stop syncing? What was read so far is kept.')) onClose(); };

  return createPortal(
    <CoinLogos.Provider value={coinLogos}>
      <dialog ref={dialog} aria-label={`${source.label} transaction history`}
        className="crypto-history-dialog m-auto rounded-2xl border border-border bg-surface text-textMain shadow-2xl"
        onCancel={event => { event.preventDefault(); close(); }}
        onClick={event => { if (event.target === event.currentTarget) close(); }}>
        <div className="shrink-0 p-4 border-b border-border flex justify-between items-start gap-3 bg-background">
          <div className="flex min-w-0 items-center gap-2.5">
            <CryptoSourceLogo exchange={source.exchange} size={28} />
            <div className="min-w-0">
              <h3 className="truncate text-base font-bold text-textMain">{source.label} · transaction history</h3>
              <p className="text-[11px] text-secondary">{syncedAt ? `Last synced ${new Date(syncedAt).toLocaleString()}` : 'Not synced yet'}{first ? ` · ${items.length} records since ${new Date(first).toLocaleDateString()}` : ''}</p>
            </div>
          </div>
          <button type="button" onClick={close} className="text-secondary hover:text-textMain p-1 -mr-1" aria-label="Close"><X size={18} /></button>
        </div>

        <div className="min-h-0 min-w-0 space-y-4 overflow-y-auto overscroll-contain p-4" data-crypto-history-scroll>
          {/* Sync */}
          <div className="flex flex-wrap items-center gap-2">
            {syncing ? (
              <button type="button" onClick={() => controller.current?.abort()} className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-2 text-xs font-bold text-secondary hover:text-textMain"><X size={14} />Stop</button>
            ) : (
              <button type="button" onClick={() => void sync()} disabled={loading || importing || Boolean(pair.trim() && !extraPair)} className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-white shadow-sm hover:opacity-90 disabled:opacity-40"><RefreshCw size={14} />{syncedAt ? 'Sync new activity' : 'Sync full history'}</button>
            )}
            {items.length > 0 && !syncing && <button type="button" onClick={exportCsv} className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-2 text-xs font-bold text-secondary hover:text-textMain"><Download size={14} />Export CSV</button>}
            {!syncedAt && !syncing && <p className="text-[11px] text-secondary">{isBinance ? 'The first sync reads everything back to 2017 and takes a few minutes.' : isCoinbase ? 'The first sync reads every Coinbase account\'s full history - buys, sells, converts, sends, rewards and bank transfers.' : `The first sync reads every crypto deposit and withdrawal ${exchangeName} still keeps.`} Later syncs only read what's new.</p>}
          </div>
          {!isBinance && !isCoinbase && (
            <p className="rounded-xl bg-background p-3 text-[11px] text-secondary">{exchangeName} shares crypto deposits and withdrawals through its API, which is what a return needs: money in and out of the account. It doesn't share card, bank or P2P purchases, so if you bought crypto there with cash, add what you paid to the amount invested yourself.{isHtx ? ' Spot trades come from HTX\'s trade export: see Import HTX spot trades below.' : ''}</p>
          )}
          {progress && (
            <div className="rounded-xl border border-primary/20 bg-primary/5 p-3" role="status" aria-live="polite">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex min-w-0 items-center gap-1.5 text-textMain"><Loader2 size={13} className="shrink-0 animate-spin" /><span className="truncate">{progress.label}</span></span>
                <span className="shrink-0 tabular-nums text-secondary">{progress.waiting ? `${exchangeName} asked to wait · ${progress.waiting}s` : `${Math.min(100, Math.round((progress.done / Math.max(1, progress.total)) * 100))}%`}</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-border">
                <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${Math.min(100, (progress.done / Math.max(1, progress.total)) * 100)}%` }} />
              </div>
            </div>
          )}
          {notice && (
            <div className={`flex items-start gap-2 rounded-xl border p-3 text-xs ${notice.tone === 'ok' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'}`}>
              <div className="min-w-0 flex-1 space-y-1">
                {notice.lines.map(line => <p key={line} className="flex items-start gap-1.5">{notice.tone === 'warn' && <AlertTriangle size={13} className="mt-0.5 shrink-0" />}{line}</p>)}
              </div>
              <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss" className="-m-1 shrink-0 rounded p-1 opacity-70 hover:opacity-100"><X size={13} /></button>
            </div>
          )}

          {/* The estimate, the money behind it, and how it moved over time */}
          {(hasCrypto || flows.length > 0) && (
            <div className="space-y-4" data-crypto-flows>
              <section className="rounded-2xl border border-border bg-background/40 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h4 className="text-[11px] font-bold uppercase tracking-wider text-secondary">Estimated gain or loss</h4>
                    {profit !== undefined ? (
                      <div data-return>
                        <p className={`mt-1 flex flex-wrap items-center gap-x-2 text-xl font-extrabold tabular-nums sm:text-2xl ${profit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                          <span className="inline-flex items-center gap-2">{profit >= 0 ? <TrendingUp size={22} aria-hidden="true" className="shrink-0" /> : <TrendingDown size={22} aria-hidden="true" className="shrink-0" />}{money(Math.abs(profit), 'USD')} {profit < 0 ? 'estimated loss' : profit > 0 ? 'estimated gain' : '· Break-even'}</span>
                          {putInUsd > 0 && <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${profit >= 0 ? 'bg-emerald-500/15' : 'bg-red-500/15'}`}>{profit > 0 ? '+' : profit < 0 ? '−' : ''}{Math.abs(profit / putInUsd * 100).toFixed(1)}%</span>}
                        </p>
                        <p className="mt-1 text-xs text-secondary">{money(valueUsd!, 'USD')} held here + {money(takenOutUsd, 'USD')} out − {money(putInUsd, 'USD')} in</p>
                      </div>
                    ) : <p role="status" className="mt-1 flex items-center gap-1.5 text-xs text-secondary">{(loadingFx || pricing) && <Loader2 size={13} className="animate-spin" />}{loadingFx || pricing ? 'Looking up historical exchange rates and transfer prices…' : cash.missing ? 'A historical exchange rate is missing. The combined gain or loss is unavailable.' : 'Sync the exchange balance to include your current holdings.'}</p>}
                  </div>
                  {!usesFx && hasCrypto && !netCurrent &&
                    <button type="button" onClick={() => onUseInvested(Math.round(netIn * 100) / 100, 'USD', since)}
                      disabled={!returnReady || netIn < 0 || crypto.unpriced > 0}
                      className="rounded-lg border border-border px-2.5 py-1.5 text-xs font-bold text-textMain hover:border-primary/50 disabled:opacity-50">Use as amount invested</button>}
                </div>

                <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    { label: 'Put in', value: putInUsd, icon: <ArrowDownLeft size={13} />, note: hasCrypto && countSentIn && crypto.sentInUsd > 0 ? 'cash + crypto sent in' : 'cash and buys' },
                    { label: 'Taken out', value: takenOutUsd, icon: <ArrowUpRight size={13} />, note: 'sells, withdrawals' },
                    { label: 'Held now', value: valueUsd, icon: <Wallet size={13} />, note: valueUsd === undefined ? 'sync the balance' : 'live balance' },
                    { label: 'Net put in', value: netIn, icon: <Layers size={13} />, note: 'in − out' },
                  ].map(tile => (
                    <div key={tile.label} className="min-w-0 rounded-xl bg-background p-3">
                      <dt className="flex items-center gap-1.5 text-[11px] font-semibold text-secondary">{tile.icon}{tile.label}</dt>
                      <dd className="mt-1 truncate text-base font-bold tabular-nums text-textMain">{tile.value === undefined || (loadingFx && tile.label !== 'Held now') ? '—' : usd.money(tile.value)}</dd>
                      <dd className="truncate text-[10px] text-secondary">{tile.note}</dd>
                    </div>
                  ))}
                </dl>

                <div className="mt-4 border-t border-border pt-4" data-gain-chart>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-textMain">Gain or loss over time</h4>
                      <p className="text-[11px] text-secondary">Balances rebuilt from every record, spot trades included, and valued at each day's closing price.</p>
                    </div>
                    <div role="group" aria-label="Chart range" className="flex rounded-lg bg-background p-0.5">
                      {(['3m', '1y', 'all'] as const).map(option => (
                        <button key={option} type="button" aria-pressed={range === option} onClick={() => setRange(option)}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-bold ${range === option ? 'bg-surface text-textMain shadow-sm' : 'text-secondary hover:text-textMain'}`}>
                          {option === 'all' ? 'All' : option.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>
                  {timeline && chartRows.length > 1 ? (
                    <>
                      <div className="mt-3"><SeriesChips series={chartSeries} latest={latestRow ?? {}} hidden={hiddenSeries} onToggle={toggleSeries} format={usd.money} /></div>
                      <div className="mt-3 h-64 w-full" role="img" aria-label={`Estimated gain or loss from ${labelFormat(chartRows[0].time)} to ${labelFormat(chartRows[chartRows.length - 1].time)}, ending at ${usd.signed(Number(latestRow?.gain ?? 0))}`}>
                        <SeriesChart id="crypto-history-gain" data={chartRows} xKey="time" series={chartSeries} hidden={hiddenSeries} dark={dark} timeAxis zeroLine
                          format={usd.signed} axisFormat={usd.axis} tickFormat={tickFormat} labelFormat={labelFormat} />
                      </div>
                      <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-3">
                        {rangeGain !== undefined && <div className="rounded-lg bg-background px-3 py-2"><dt className="text-[11px] text-secondary">Change over {range === 'all' ? 'all time' : range === '1y' ? 'the last year' : 'the last 3 months'}</dt><dd className={`font-bold tabular-nums ${rangeGain >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>{usd.signed(rangeGain)}</dd></div>}
                        {peak && <div className="rounded-lg bg-background px-3 py-2"><dt className="text-[11px] text-secondary">Best · {labelFormat(Date.parse(peak.day))}</dt><dd className="font-bold tabular-nums text-textMain">{usd.signed(peak.gain)}</dd></div>}
                        {trough && <div className="rounded-lg bg-background px-3 py-2"><dt className="text-[11px] text-secondary">Worst · {labelFormat(Date.parse(trough.day))}</dt><dd className="font-bold tabular-nums text-textMain">{usd.signed(trough.gain)}</dd></div>}
                      </dl>
                    </>
                  ) : (
                    <p role="status" className="mt-3 flex h-24 items-center justify-center gap-2 rounded-xl bg-background text-xs text-secondary">
                      {syncing ? 'The chart updates when the sync finishes.'
                        : dailyProgress ? <><Loader2 size={13} className="animate-spin" />Looking up daily prices… {dailyProgress.done}/{dailyProgress.total} coins</>
                          : !timeline ? <><Loader2 size={13} className="animate-spin" />Rebuilding balances…</>
                            : 'Not enough history in this range to draw a line.'}
                    </p>
                  )}
                  {timeline && (timeline.unpricedAssets.length > 0 || timeline.negativeAssets.length > 0 || recordGap) && (
                    <ul className="mt-2 space-y-1 text-[11px] text-amber-700 dark:text-amber-300">
                      {timeline.unpricedAssets.length > 0 && <li className="flex items-start gap-1.5"><AlertTriangle size={12} className="mt-0.5 shrink-0" />No daily price for {timeline.unpricedAssets.join(', ')} on some days; those days leave it out of the value held.</li>}
                      {timeline.negativeAssets.length > 0 && <li className="flex items-start gap-1.5"><AlertTriangle size={12} className="mt-0.5 shrink-0" />{timeline.negativeAssets.join(', ')} went below zero when the records were replayed, so an earlier buy, deposit or trade is missing. Import the Spot Trade History report to fill it in.</li>}
                      {recordGap && <li className="flex items-start gap-1.5"><AlertTriangle size={12} className="mt-0.5 shrink-0" />The records rebuild {usd.money(timeline.rebuiltToday!)} for today but the account holds {usd.money(valueUsd!)}. Today's point uses the live balance, so the line jumps at the end; the past is only as complete as the records.</li>}
                    </ul>
                  )}
                </div>

                <div className="mt-3 space-y-1 text-[11px] text-secondary">
                  <p>USD estimate for this exchange.{usesFx && <> Cash flows use the ECB rate on the transaction date or the preceding published day. <a href="https://frankfurter.dev/" target="_blank" rel="noreferrer" className="underline">Exchange rate source</a></>}</p>
                  {(!syncedAt || Boolean(coverage.errors?.length) || crypto.unpriced > 0) && <p className="flex items-start gap-1.5 text-amber-700 dark:text-amber-300"><AlertTriangle size={12} className="mt-0.5 shrink-0" />This estimate uses the records and prices available. Missing sells or withdrawals can change it.</p>}
                  {crypto.moves.some(move => move.ownWallet) && <p>Assets moved to your tracked wallets are excluded from the cash-out total. Their current value is outside this exchange estimate.</p>}
                </div>
              </section>

              <div className={`grid gap-4 ${flows.length > 0 && hasCrypto ? 'lg:grid-cols-2' : ''}`}>
                {/* Fiat cash flows in their original currencies */}
                {flows.length > 0 && (
                  <section className="rounded-2xl border border-border p-4">
                    <h4 className="flex items-center gap-1.5 text-sm font-bold text-textMain"><Banknote size={15} aria-hidden="true" />Cash in and out</h4>
                    <p className="mt-0.5 text-[11px] text-secondary">Money in includes buys and bank deposits. Money out includes sells and bank withdrawals.</p>
                    <ul className="mt-3 space-y-2">
                      {flows.map(flow => {
                        const current = source.investedAmount != null && source.investedCurrency === flow.currency && Math.abs(source.investedAmount - flow.net) < 0.005;
                        const total = flow.paidIn + flow.takenOut || 1;
                        return (
                          <li key={flow.currency} className="min-w-0 rounded-xl bg-background p-3 text-xs">
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                              <span className="rounded-md bg-surface px-1.5 py-0.5 text-[11px] font-bold text-secondary">{flow.currency}</span>
                              <p className="flex flex-wrap items-baseline gap-x-1.5 text-textMain">
                                <strong className="text-base tabular-nums">{money(Math.abs(flow.net), flow.currency)}</strong>
                                <span className="text-secondary">{flow.net < 0 ? 'net cash out' : flow.net > 0 ? 'net cash in' : 'net cash flow'}</span>
                              </p>
                            </div>
                            <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-border" aria-hidden="true">
                              <div className="bg-emerald-500" style={{ width: `${flow.paidIn / total * 100}%` }} />
                              <div className="bg-red-500" style={{ width: `${flow.takenOut / total * 100}%` }} />
                            </div>
                            <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-secondary">
                              <dt className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-emerald-500" />Money in</dt><dd className="text-right font-semibold tabular-nums text-textMain">{money(flow.paidIn, flow.currency)}</dd>
                              <dt className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-red-500" />Money out</dt><dd className="text-right font-semibold tabular-nums text-textMain">{money(flow.takenOut, flow.currency)}</dd>
                            </dl>
                            {current
                              ? <p className="mt-2 text-[11px] text-secondary">{usesFx ? 'Saved amount invested covers this currency only' : 'Saved as amount invested'}</p>
                              : flows.length === 1 && <button type="button" onClick={() => onUseInvested(Math.round(flow.net * 100) / 100, flow.currency, flow.first)} disabled={flow.net < 0}
                                  className="mt-2 rounded-lg border border-border px-2.5 py-1.5 font-bold text-textMain hover:border-primary/50 disabled:opacity-40">Use as amount invested</button>}
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                )}

                {/* Crypto sent in and out */}
                {hasCrypto && (
                  <section className="rounded-2xl border border-border p-4">
                    <h4 className="flex items-center gap-1.5 text-sm font-bold text-textMain"><Wallet size={15} aria-hidden="true" />Crypto transfers</h4>
                    <p className="mt-0.5 text-[11px] text-secondary">Valued at the coin's price in US dollars at the hour it moved.{pricing ? ` Looking up prices… ${pricing.done}/${pricing.total}` : ''}</p>
                    <dl className="mt-2 divide-y divide-border text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                        <dt className="text-secondary">Sent in from elsewhere · {crypto.moves.filter(m => m.direction === 'in').length}</dt>
                        <dd className="flex items-center gap-3">
                          <label className="flex items-center gap-1.5 text-[11px] text-secondary"><input type="checkbox" checked={countSentIn} onChange={event => setCountSentIn(event.target.checked)} className="accent-primary" />Count as money put in</label>
                          <span className={`font-bold tabular-nums ${countSentIn ? 'text-textMain' : 'text-secondary line-through'}`}>{money(crypto.sentInUsd, 'USD')}</span>
                        </dd>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                        <dt className="text-secondary">Sent out ({isBinance ? 'withdrawals and Binance Pay' : 'withdrawals'}) · {crypto.moves.filter(m => m.direction === 'out' && !m.ownWallet).length}</dt>
                        <dd className="font-bold tabular-nums text-textMain">{money(crypto.sentOutUsd, 'USD')}</dd>
                      </div>
                      {crypto.toOwnUsd > 0 && (
                        <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                          <dt className="text-secondary">To your own wallets · {crypto.moves.filter(m => m.ownWallet).length} <span className="opacity-70">- still yours, so not counted as taken out</span></dt>
                          <dd className="tabular-nums text-secondary">{money(crypto.toOwnUsd, 'USD')}</dd>
                        </div>
                      )}
                    </dl>
                    {crypto.unpriced > 0 && !pricing && <p className="mt-1 flex items-start gap-1.5 text-[11px] text-amber-700 dark:text-amber-300"><AlertTriangle size={12} className="mt-0.5 shrink-0" />{crypto.unpriced} transfer{crypto.unpriced === 1 ? '' : 's'} had no price anywhere and {crypto.unpriced === 1 ? 'is' : 'are'} left out.</p>}
                    {countSentIn && crypto.sentInUsd > 0 && <p className="mt-1 text-[11px] text-secondary">Untick "Count as money put in" if the crypto came from a wallet whose own amount invested already includes it.</p>}
                  </section>
                )}
              </div>
            </div>
          )}

          {/* Trading performance: win rate, P/L ratio, return and the coins traded most */}
          {items.length > 0 && tradeBook && <ExchangePerformance trades={tradeBook.trades} lastTradeAt={lastTradeAt} futures={items.some(item => item.type === 'futures-trade')} />}

          {/* Earnings and losses per coin */}
          {items.length > 0 && (
            <section className="rounded-2xl border border-border p-4" aria-labelledby="pnl-heading">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h4 id="pnl-heading" className="text-sm font-bold text-textMain">Earnings and losses by coin</h4>
                  <p className="mt-0.5 text-[11px] text-secondary">Average cost: each coin's cost is what you paid{source.exchange === 'coinbase' ? ' (Coinbase\'s own value at the time)' : ' (the cash side, or the market price that day)'}. Selling or converting realises the difference; what you still hold is valued at today's price. In US dollars.</p>
                </div>
              </div>
              {!pnl ? (
                <p className="mt-3 flex items-center gap-2 text-xs text-secondary"><Loader2 size={13} className="animate-spin" />{dailyProgress ? `Looking up past prices · ${dailyProgress.done}/${dailyProgress.total}` : 'Working it out…'}</p>
              ) : (
                <>
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {[
                      { label: 'Realised', value: pnl.realized, note: 'from sells and converts', signed: true },
                      { label: 'Unrealised', value: pnl.unrealized, note: 'on what you still hold', signed: true },
                      { label: 'Total', value: pnl.realized + pnl.unrealized, note: 'realised + unrealised', signed: true },
                      { label: 'Rewards received', value: pnl.rewards, note: 'staking, interest, airdrops', signed: false },
                    ].map(stat => (
                      <div key={stat.label} className="rounded-xl bg-background p-3">
                        <p className="text-[10px] font-bold uppercase tracking-wide text-secondary">{stat.label}</p>
                        <p className={`mt-1 text-base font-extrabold tabular-nums ${!stat.signed ? 'text-textMain' : stat.value > 0 ? 'text-emerald-600 dark:text-emerald-400' : stat.value < 0 ? 'text-red-600 dark:text-red-400' : 'text-textMain'}`}>{stat.signed && stat.value > 0 ? '+' : ''}{money(stat.value, 'USD')}</p>
                        <p className="text-[10px] text-secondary">{stat.note}</p>
                      </div>
                    ))}
                  </div>
                  {pnl.coins.length > 0 && (
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full min-w-[640px] text-left text-xs">
                        <thead className="text-[10px] uppercase tracking-wide text-secondary">
                          <tr>
                            <th className="py-2 pr-3 font-bold">Coin</th>
                            <th className="py-2 pr-3 text-right font-bold">Held</th>
                            <th className="py-2 pr-3 text-right font-bold">Avg cost</th>
                            <th className="py-2 pr-3 text-right font-bold">Cost</th>
                            <th className="py-2 pr-3 text-right font-bold">Value now</th>
                            <th className="py-2 pr-3 text-right font-bold">Unrealised</th>
                            <th className="py-2 text-right font-bold">Realised</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {(showAllCoins ? pnl.coins : pnl.coins.slice(0, 10)).map(coin => {
                            const tone = (value?: number) => (value === undefined || Math.abs(value) < 0.005 ? 'text-secondary' : value > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400');
                            const signed = (value?: number) => (value === undefined ? '-' : `${value > 0.005 ? '+' : ''}${money(value, 'USD')}`);
                            return (
                              <tr key={coin.asset} className="text-textMain">
                                <td className="py-2 pr-3"><span className="inline-flex items-center gap-1.5 font-bold"><CryptoCoinIcon asset={coin.asset} />{coin.asset}{(coin.uncovered > 0 || coin.unpriced > 0) && <span title={[coin.uncovered > 0 ? `${amount(String(coin.uncovered))} ${coin.asset} was sold or sent beyond what the records show was held - its cost is unknown` : '', coin.unpriced > 0 ? `${coin.unpriced} record${coin.unpriced === 1 ? '' : 's'} had no price` : ''].filter(Boolean).join('. ')}><AlertTriangle size={12} className="text-amber-500" aria-label="Incomplete" /></span>}</span></td>
                                <td className="py-2 pr-3 text-right tabular-nums">{coin.quantity > 0 ? amount(String(coin.quantity)) : '-'}</td>
                                <td className="py-2 pr-3 text-right tabular-nums text-secondary">{coin.avgCost !== undefined ? money(coin.avgCost, 'USD') : '-'}</td>
                                <td className="py-2 pr-3 text-right tabular-nums">{coin.quantity > 0 ? money(coin.cost, 'USD') : '-'}</td>
                                <td className="py-2 pr-3 text-right tabular-nums">{coin.valueNow !== undefined ? money(coin.valueNow, 'USD') : '-'}</td>
                                <td className={`py-2 pr-3 text-right font-semibold tabular-nums ${tone(coin.unrealized)}`}>{coin.quantity > 0 ? signed(coin.unrealized) : '-'}</td>
                                <td className={`py-2 text-right font-semibold tabular-nums ${tone(coin.realized)}`}>{signed(coin.realized)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      {pnl.coins.length > 10 && <button type="button" onClick={() => setShowAllCoins(value => !value)} className="mt-2 w-full rounded-xl border border-border py-2 text-xs font-bold text-secondary hover:text-textMain">{showAllCoins ? 'Show fewer' : `Show all ${pnl.coins.length} coins`}</button>}
                    </div>
                  )}
                  {(pnl.incomplete || pnl.unpriced > 0) && (
                    <p className="mt-2 flex items-start gap-1.5 text-[11px] text-amber-700 dark:text-amber-300"><AlertTriangle size={12} className="mt-0.5 shrink-0" />
                      {pnl.incomplete ? 'Some coins were sold or sent out beyond what the records show was ever held, so part of their cost is missing and their results lean high. ' : ''}
                      {pnl.unpriced > 0 ? `${pnl.unpriced} record${pnl.unpriced === 1 ? '' : 's'} had no value or past price and ${pnl.unpriced === 1 ? 'is' : 'are'} left out. ` : ''}
                      Hover the marked coins for details.</p>
                  )}
                  <p className="mt-2 text-[11px] text-secondary">An estimate from the records, not tax advice. Crypto sent in from elsewhere starts at its value when it arrived.</p>
                </>
              )}
            </section>
          )}

          {/* Filling gaps in the records */}
          {isHtx && (
            <details className="group rounded-2xl border border-border p-4 text-xs text-secondary" data-htx-import>
              <summary className="flex cursor-pointer list-none items-center gap-2 font-bold text-textMain [&::-webkit-details-marker]:hidden">
                <ChevronRight size={14} className="shrink-0 transition-transform group-open:rotate-90" aria-hidden="true" />
                <Upload size={14} className="shrink-0 text-primary" aria-hidden="true" />Import HTX spot trades · {items.filter(item => item.type === 'trade').length} trades
              </summary>
              <p className="mt-2">HTX's API only shares the last 120 days of trades, so older spot and margin trades come from its export:</p>
              <ol className="mt-1 list-inside list-decimal space-y-0.5">
                <li>On htx.com, open <span className="font-semibold text-textMain">Orders → Spot &amp; Margin</span> (Order History or Details) and choose <span className="font-semibold text-textMain">Export</span>. This covers the last four months.</li>
                <li>For older trades, use the same page's option to apply for your <span className="font-semibold text-textMain">full history</span>; HTX prepares it and sends a file to download.</li>
                <li>Pick the trade file here (CSV, or a ZIP of CSVs; save an Excel file as CSV first). English and Chinese exports both work.</li>
              </ol>
              <a href="https://www.htx.com/" target="_blank" rel="noreferrer" className="mt-1 inline-block font-semibold text-primary underline">Open htx.com</a>
              <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]">
                <label className="grid min-w-0 gap-1">HTX trade export (CSV or ZIP)
                  <input type="file" accept=".csv,.zip,.txt" disabled={syncing || importing}
                    className="max-w-full rounded-lg border border-dashed border-border bg-background p-1.5 text-textMain file:mr-2 file:rounded-md file:border-0 file:bg-surface file:px-2 file:py-1 file:text-xs file:font-bold file:text-textMain"
                    onChange={event => setSpotFile(event.target.files?.[0])} />
                </label>
                <label className="grid gap-1">Times are in UTC
                  <input value={reportOffset} onChange={event => setReportOffset(event.target.value)} disabled={importing}
                    className="w-24 rounded-lg border border-border bg-background px-2 py-1.5 text-textMain" />
                </label>
              </div>
              <button type="button" disabled={!spotFile || loading || importing || syncing} onClick={() => void importSpot()}
                className="mt-3 flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 font-bold text-white disabled:opacity-50">
                {importing ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}{importing ? 'Importing…' : 'Import HTX trades'}
              </button>
              <p className="mt-2">Importing the same file twice adds nothing new. Deposits and withdrawals still come from Sync.</p>
            </details>
          )}
          {isBinance && (
            <div className="grid gap-3 md:grid-cols-2">
              <details className="group rounded-2xl border border-border p-4 text-xs text-secondary">
                <summary className="flex cursor-pointer list-none items-center gap-2 font-bold text-textMain [&::-webkit-details-marker]:hidden">
                  <ChevronRight size={14} className="shrink-0 transition-transform group-open:rotate-90" aria-hidden="true" />
                  <Upload size={14} className="shrink-0 text-primary" aria-hidden="true" />Import Binance Spot Trade History
                </summary>
                <p className="mt-2">For missing spot buys and sells, export Spot → Trade History from Binance. Asset History lists balance changes. Use the spot report for individual fills and fees.</p>
                <a href="https://www.binance.com/en/my/download-center" target="_blank" rel="noreferrer" className="mt-1 inline-block font-semibold text-primary underline">Open Binance Data Download Center</a>
                <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]">
                  <label className="grid min-w-0 gap-1">Spot Trade History CSV or ZIP
                    <input type="file" accept=".csv,.zip" disabled={syncing || importing}
                      className="max-w-full rounded-lg border border-dashed border-border bg-background p-1.5 text-textMain file:mr-2 file:rounded-md file:border-0 file:bg-surface file:px-2 file:py-1 file:text-xs file:font-bold file:text-textMain"
                      onChange={event => {
                        const file = event.target.files?.[0];
                        setSpotFile(file);
                        if (file) setReportOffset(spotReportOffset(file.name) ?? '+00:00');
                      }} />
                  </label>
                  <label className="grid gap-1">Report UTC offset
                    <input value={reportOffset} onChange={event => setReportOffset(event.target.value)} disabled={importing}
                      className="w-24 rounded-lg border border-border bg-background px-2 py-1.5 text-textMain" />
                  </label>
                </div>
                <button type="button" disabled={!spotFile || loading || importing || syncing} onClick={() => void importSpot()}
                  className="mt-3 flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 font-bold text-white disabled:opacity-50">
                  {importing ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}{importing ? 'Importing…' : 'Import spot trades'}
                </button>
              </details>
              <details className="group rounded-2xl border border-border p-4 text-xs text-secondary">
                <summary className="flex cursor-pointer list-none items-center gap-2 font-bold text-textMain [&::-webkit-details-marker]:hidden">
                  <ChevronRight size={14} className="shrink-0 transition-transform group-open:rotate-90" aria-hidden="true" />
                  <ArrowLeftRight size={14} className="shrink-0 text-primary" aria-hidden="true" />Spot trade coverage · {items.filter(item => item.type === 'trade').length} records
                </summary>
                <p className="mt-2">Binance returns spot fills one pair at a time. Sync checks available pairs based on your balances and history. Older or delisted pairs may need the Binance Spot Trade History export.</p>
                {coverage.spotPairsRead !== undefined && <p className="mt-1">{coverage.spotPairsRead} pairs read on the last sync.</p>}
                {Boolean(coverage.errors?.length) && <ul className="mt-1 list-inside list-disc text-amber-700 dark:text-amber-300">{coverage.errors!.map(error => <li key={error}>{error}</li>)}</ul>}
                <label className="mt-3 grid gap-1">Include a known pair on next sync
                  <input value={pair} onChange={event => setPair(event.target.value)} disabled={syncing} maxLength={35}
                    placeholder="DOGE/USDT" aria-invalid={Boolean(pair.trim() && !extraPair)} className="w-40 rounded-lg border border-border bg-background px-2 py-1.5 text-textMain" />
                </label>
                {pair.trim() && !extraPair && <p className="mt-1">Enter two different tickers separated by a slash, such as ADA/USDT.</p>}
              </details>
            </div>
          )}

          {/* Records */}
          {loading ? (
            <p className="flex items-center justify-center gap-2 rounded-xl bg-background p-8 text-xs text-secondary"><Loader2 size={14} className="animate-spin" />Loading…</p>
          ) : items.length === 0 ? (
            <p className="rounded-xl bg-background p-8 text-center text-xs text-secondary">{syncing ? 'Records appear here as each kind finishes.' : `No history yet. Sync to read it from ${exchangeName} with your read-only key.`}</p>
          ) : (
            <div>
              <input type="search" aria-label="Filter transaction assets" placeholder="Find a coin, e.g. DOGE"
                value={assetSearch} onChange={event => { setAssetSearch(event.target.value); setShown(PAGE); }}
                className="mb-2 w-full max-w-xs rounded-lg border border-border bg-background px-3 py-2 text-xs text-textMain" />
              {types.length > 1 && (
                <div role="group" aria-label="Filter by type" className="mb-2 flex flex-wrap gap-1">
                  {(['all', ...types] as const).map(type => (
                    <button key={type} type="button" aria-pressed={filter === type} onClick={() => { setFilter(type); setShown(PAGE); }}
                      className={`rounded-lg px-2.5 py-1 text-xs font-bold ${filter === type ? 'bg-primary text-white' : 'bg-background text-secondary hover:text-textMain'}`}>
                      {type === 'all' ? 'All' : TYPE_LABEL[type]} <span className="tabular-nums opacity-70">{type === 'all' ? items.length : items.filter(item => item.type === type).length}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="max-w-full overflow-x-auto" tabIndex={0} role="region" aria-label="Transaction records">
                <table data-records className="w-full min-w-[680px] text-left text-xs">
                  <thead className="text-[10px] uppercase tracking-wide text-secondary">
                    <tr>
                      <th className="py-2 pr-3 font-bold">Date</th>
                      <th className="py-2 pr-3 font-bold">Type</th>
                      <th className="py-2 pr-3 text-right font-bold">Received</th>
                      <th className="py-2 pr-3 text-right font-bold">Paid / sent</th>
                      <th className="py-2 pr-3 text-right font-bold">Fee</th>
                      <th className="py-2 font-bold">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {visible.slice(0, shown).map(item => (
                      <tr key={item.id} className="text-textMain">
                        <td className="whitespace-nowrap py-2 pr-3 tabular-nums text-secondary">{when(item.time)}</td>
                        <td className="py-2 pr-3"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold ${TYPE_TONE[item.type] || 'bg-background text-secondary'}`}>{TYPE_LABEL[item.type]}</span></td>
                        <td className="whitespace-nowrap py-2 pr-3 text-right font-semibold tabular-nums text-emerald-600 dark:text-emerald-400"><TransactionAmount value={item.inAmount} asset={item.inAsset} sign="+" />{item.type === 'deposit' && moveById.get(item.id)?.usd !== undefined && <span className="block text-[10px] font-normal text-secondary">≈ {money(moveById.get(item.id)!.usd!, 'USD')}</span>}</td>
                        <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums"><TransactionAmount value={item.outAmount} asset={item.outAsset} sign="−" />{item.type === 'withdrawal' && moveById.get(item.id)?.usd !== undefined && <span className="block text-[10px] text-secondary">≈ {money(moveById.get(item.id)!.usd!, 'USD')}</span>}</td>
                        <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums text-secondary"><TransactionAmount value={item.feeAmount} asset={item.feeAsset} /></td>
                        <td className="max-w-[220px] truncate py-2 text-secondary" title={item.note}>{(item.note || item.type === 'trade' || item.type === 'convert') && <span className="mr-1.5 inline-block align-middle"><DetailIcon item={item} /></span>}{(() => {
                          const own = moveById.get(item.id)?.ownWallet;
                          if (own) return <span className="font-semibold text-textMain">To your wallet: {own}</span>;
                          if (item.id.startsWith(`${source.id}:spot-csv:`)) return <>{item.note} <span className="ml-1 text-[10px]">· Spot CSV</span></>;
                          if (!item.note && item.type === 'convert' && item.outAsset && item.inAsset) return `${item.outAsset} → ${item.inAsset}`;
                          const address = withdrawalAddress(item);
                          return address ? item.note!.replace(address, shortAddress(address)) : item.note;
                        })()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {visible.length === 0 && <p className="py-3 text-xs text-secondary">No transactions match these filters.</p>}
              {visible.length > shown && (
                <button type="button" onClick={() => setShown(count => count + PAGE)} className="mt-3 w-full rounded-xl border border-border py-2 text-xs font-bold text-secondary hover:text-textMain">Show more ({visible.length - shown} left)</button>
              )}
            </div>
          )}
        </div>
      </dialog>
    </CoinLogos.Provider>,
      document.body
  );
};

export default CryptoHistoryDialog;
