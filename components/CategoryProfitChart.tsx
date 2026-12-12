import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, TrendingUp } from 'lucide-react';
import type { CryptoSource, InvestmentHolding, InvestmentValuation, PokerCashSession, PokerMttBankrollTransaction, PokerMttTournament } from '../types';
import { convertCurrency } from '../services/storageService';
import { fetchStockIntradayHistory, type StockIntradayHistory } from '../services/stockQuoteService';
import { categoryProfitHistory, PROFIT_CATEGORIES, type ProfitCategory, type ProfitRange } from '../services/categoryProfitService';
import { moneyFormatters, SeriesChart, SeriesChips, slotColor, type ChartSeries } from './SeriesChart';
import { QUOTABLE_KINDS } from './useLivePrices';
import { fetchHistory, type PricePoint } from '../services/cryptoPriceService';
import { valueHistory, type PricedBalance } from '../services/cryptoPortfolio';
import { withLiveValue, type HistoryGain } from '../services/cryptoHistoryGains';

// Asset categories > profit over time, in the base currency: one line per category and the total,
// each counted from when it was first recorded.

const RANGES: { id: ProfitRange; label: string; long: string }[] = [
  { id: '1M', label: '1M', long: 'month' }, { id: '3M', label: '3M', long: '3 months' }, { id: '6M', label: '6M', long: '6 months' },
  { id: '1Y', label: '1Y', long: 'year' }, { id: '5Y', label: '5Y', long: '5 years' }, { id: '10Y', label: '10Y', long: '10 years' }, { id: 'ALL', label: 'All', long: '' },
];
// Past a year, stocks need their full price history.
const needsMaxHistory = (range: ProfitRange) => range === 'ALL' || range === '5Y' || range === '10Y';
// Fixed slots so a category keeps its colour whichever others are shown.
const SLOT: Record<ProfitCategory | 'total', number> = { total: 0, Stocks: 1, Crypto: 2, 'Pokemon Cards': 3, Poker: 4 };

const CategoryProfitChart: React.FC<{
  holdings: InvestmentHolding[];
  valuations: InvestmentValuation[];
  tournaments: PokerMttTournament[];
  sessions: PokerCashSession[];
  bankroll: PokerMttBankrollTransaction[];
  baseCurrency: string;
  dark: boolean;
  cryptoSources?: CryptoSource[]; // synced wallets and exchanges
  cryptoBalances?: PricedBalance[]; // their balances now, priced
  onAddInvested?: () => void; // opens Crypto > Amounts invested
  cryptoHistoryGains?: Map<string, HistoryGain>; // exchanges with a synced history: their gain over time
  cryptoValueBySource?: Record<string, number>; // live USD value per source
}> = ({ holdings, valuations, tournaments, sessions, bankroll, baseCurrency, dark, cryptoSources = [], cryptoBalances = [], onAddInvested, cryptoHistoryGains, cryptoValueBySource }) => {
  const [range, setRange] = useState<ProfitRange>('1Y');
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [market, setMarket] = useState<Record<string, StockIntradayHistory>>({});
  const [loading, setLoading] = useState(false);
  const money = useMemo(() => moneyFormatters(baseCurrency), [baseCurrency]);

  // Daily closes for quoted holdings, so stocks move between saved valuations.
  const quoted = useMemo(() => holdings.filter(h => QUOTABLE_KINDS.includes(h.kind) && h.symbol), [holdings]);
  const quotedKey = quoted.map(h => `${h.id}:${h.symbol}`).join('|');
  useEffect(() => {
    if (!quoted.length) { setMarket({}); return; }
    const controller = new AbortController();
    setLoading(true);
    Promise.allSettled(quoted.map(async h => ({ id: h.id, data: await fetchStockIntradayHistory(h.symbol!, '1d', controller.signal, needsMaxHistory(range) ? 'max' : '1y') })))
      .then(results => {
        if (controller.signal.aborted) return;
        const next: Record<string, StockIntradayHistory> = {};
        results.forEach(result => { if (result.status === 'fulfilled' && result.value.data.candles.length) next[result.value.id] = result.value.data; });
        setMarket(next); setLoading(false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotedKey, needsMaxHistory(range)]);

  // Synced crypto: today's balances at past prices (a year of weekly prices), for the sources
  // that have an amount invested.
  // Exchanges with a synced history use it instead (their records give the gain on each day).
  const investedSources = useMemo(() => cryptoSources.filter(source => source.investedAmount != null && !cryptoHistoryGains?.has(source.id)), [cryptoSources, cryptoHistoryGains]);
  const investedBalances = useMemo(() => cryptoBalances.filter(b => !b.hidden && investedSources.some(source => source.id === b.sourceId)), [cryptoBalances, investedSources]);
  const cryptoKeys = [...new Set(investedBalances.map(b => b.priceKey).filter((key): key is string => Boolean(key) && !key!.startsWith('cex:')))].sort().join(',');
  const [cryptoPrices, setCryptoPrices] = useState<Map<string, PricePoint[]>>(new Map());
  useEffect(() => {
    if (!cryptoKeys) { setCryptoPrices(new Map()); return; }
    const controller = new AbortController();
    fetchHistory(cryptoKeys.split(','), '1y', controller.signal).then(prices => { if (!controller.signal.aborted) setCryptoPrices(prices); }).catch(() => undefined);
    return () => controller.abort();
  }, [cryptoKeys]);
  const cryptoInput = useMemo(() => [
    ...investedSources.map(source => {
      const own = investedBalances.filter(b => b.sourceId === source.id);
      const now = own.reduce((sum, b) => sum + b.valueUsd, 0);
      const past = valueHistory(own, cryptoPrices).map(point => ({ timestamp: point.timestamp * 1000, valueUsd: point.value }));
      return { id: source.id, investedAmount: source.investedAmount!, investedCurrency: source.investedCurrency || baseCurrency, investedSince: source.investedSince, points: [...past, { timestamp: Date.now(), valueUsd: now }] };
    }),
    // The gain itself as the value, on a cost of zero.
    ...[...(cryptoHistoryGains?.values() ?? [])].map(gain => ({
      id: gain.sourceId, investedAmount: 0, investedCurrency: 'USD', investedSince: gain.first,
      points: withLiveValue(gain, cryptoValueBySource?.[gain.sourceId]).map(point => ({ timestamp: point.time, valueUsd: point.gain })),
    })),
  ], [investedSources, investedBalances, cryptoPrices, baseCurrency, cryptoHistoryGains, cryptoValueBySource]);
  const historyCount = cryptoHistoryGains?.size ?? 0;
  const missingInvested = cryptoSources.length - investedSources.length - historyCount;

  const history = useMemo(() => categoryProfitHistory({
    cryptoSources: cryptoInput,
    holdings, valuations, market, tournaments, sessions, bankroll, range, now: Date.now(),
    toBase: (amount, currency) => convertCurrency(amount, currency || baseCurrency, baseCurrency),
  }), [holdings, valuations, market, tournaments, sessions, bankroll, range, baseCurrency, cryptoInput]);

  const series: ChartSeries[] = useMemo(() => [
    { key: 'total', label: 'Total', color: slotColor(SLOT.total, dark) },
    ...history.categories.map(c => ({ key: c, label: c, color: slotColor(SLOT[c], dark) })),
  ], [history.categories, dark]);
  const latest = (history.rows.at(-1) || {}) as Record<string, number>;
  const first = history.rows[0];
  const change = first ? latest.total - first.total : 0;
  const longRange = history.rows.length > 1 && history.rows.at(-1)!.timestamp - history.rows[0].timestamp > 400 * 86400000;
  const tick = (value: string | number) => new Date(Number(value)).toLocaleDateString(undefined, longRange ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' });
  const label = (value: string | number) => new Date(Number(value)).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const toggle = (key: string) => setHidden(current => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else if (next.size < series.length - 1) next.add(key);
    return next;
  });

  if (!history.categories.length) return null;
  return (
    <div className="mt-4 rounded-2xl border border-border bg-background p-4" data-category-profit>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 className="flex items-center gap-1.5 text-sm font-bold text-textMain"><TrendingUp size={15} className="text-primary" aria-hidden />Profit over time</h4>
          <p className="mt-0.5 text-xs text-secondary">
            In {baseCurrency}: value less cost for each holding since you recorded it, and poker results. {range === 'ALL' ? 'Change since the first record' : `Change over the last ${RANGES.find(r => r.id === range)?.long}`}: <span className={`font-bold ${change > 0 ? 'text-emerald-500' : change < 0 ? 'text-red-500' : 'text-textMain'}`}>{money.signed(change)}</span>
            {loading && <Loader2 size={12} className="ml-1.5 inline animate-spin" aria-label="Loading prices" />}
          </p>
        </div>
        <div role="group" aria-label="Profit chart range" className="flex flex-wrap gap-1 rounded-xl bg-surface p-1">
          {RANGES.map(r => (
            <button key={r.id} type="button" aria-pressed={range === r.id} onClick={() => setRange(r.id)} className={`rounded-lg px-2.5 py-1 text-xs font-bold ${range === r.id ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}>{r.label}</button>
          ))}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <SeriesChips series={series} latest={latest} hidden={hidden} onToggle={toggle} format={money.signed} />
        {!history.categories.includes('Crypto') && cryptoSources.length > 0 && onAddInvested && (
          <button type="button" onClick={onAddInvested} className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-border px-3 py-1.5 text-xs font-semibold text-secondary hover:border-primary hover:text-primary">
            <Plus size={12} aria-hidden />Crypto: add amounts invested
          </button>
        )}
      </div>
      <div className="mt-3 h-64 min-w-0" role="img" aria-label={`Profit over time in ${baseCurrency}: ${series.map(s => `${s.label} ${money.signed(latest[s.key] || 0)}`).join(', ')}`}>
        <SeriesChart id="category-profit" data={history.rows} xKey="timestamp" series={series} hidden={hidden} dark={dark} format={money.signed} axisFormat={money.axis} tickFormat={tick} labelFormat={label} timeAxis zeroLine />
      </div>
      <table className="sr-only">
        <caption>Profit by category, monthly</caption>
        <thead><tr><th>Date</th>{series.map(s => <th key={s.key}>{s.label}</th>)}</tr></thead>
        <tbody>{history.rows.filter((_, i, all) => i % 30 === 0 || i === all.length - 1).map(row => <tr key={row.timestamp}><th>{label(row.timestamp)}</th>{series.map(s => <td key={s.key}>{money.signed(Number(row[s.key] || 0))}</td>)}</tr>)}</tbody>
      </table>
      <p className="mt-2 text-[11px] text-secondary">
        Holdings use today's units and convert at today's rates, so the lines show performance, not currency moves.{' '}
        {missingInvested > 0 && <>{missingInvested} crypto wallet{missingInvested === 1 ? '' : 's'} or exchange{missingInvested === 1 ? '' : 's'} without an amount invested {missingInvested === 1 ? 'is' : 'are'} left out{onAddInvested ? <>: <button type="button" onClick={onAddInvested} className="font-bold text-primary hover:underline">add the amounts invested</button>. </> : ': add it under Crypto, Edit. '}</>}
        {investedSources.length > 0 && 'Crypto wallets use today\'s balances at past prices, back to a year. '}{historyCount > 0 && 'Exchanges with a synced history replay their records, spot trades included. '}
        {history.skipped > 0 && `${history.skipped} holding${history.skipped === 1 ? '' : 's'} with no cost recorded left out. `}
        Poker converts from USD.
      </p>
    </div>
  );
};

export default CategoryProfitChart;
