import React, { useMemo, useState } from 'react';
import { Bar, CartesianGrid, Cell, ComposedChart, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, CheckCircle2, ChevronDown, Info, Loader2, Search, TrendingDown, TrendingUp } from 'lucide-react';
import type { CryptoSource } from '../types';
import type { ClosedTrade, OpenPosition } from '../services/cryptoTrades';
import { byAsset, byHold, byPeriod, bySide, bySource, byWeekday, compareWindows, duration, isLoss, isWin, rollingWinRate, tradeInsights, tradeStats, type GroupRow, type Insight, type TradeStats } from '../services/cryptoTradeStats';
import { useCryptoTradeBook } from './useCryptoTradeBook';
import { Swatch, chartChrome, moneyFormatters, slotColor, useDarkMode } from './SeriesChart';
import CryptoSourceLogo from './CryptoSourceLogo';
import CryptoCoinIcon, { CoinLogos } from './CryptoCoinIcon';

// Crypto > Trades: every closed trade across the exchanges with a synced history - spot round
// trips and futures longs and shorts - analysed the way a trader would: edge, consistency, risk,
// what works, what doesn't, and the trend. In US dollars (services/cryptoTrades.ts explains how).

const BOX = 'min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-sm';
const H = 'text-[11px] font-bold uppercase tracking-wider text-secondary';
const DAY = 86_400_000;
const f = moneyFormatters('USD');
const tone = (value?: number) => (value === undefined || Math.abs(value) < 0.005 ? 'text-textMain' : value > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-300');
const pct = (value?: number, digits = 0) => (value === undefined ? '—' : `${(value * 100).toFixed(digits)}%`);
const signedPct = (value?: number, digits = 1) => (value === undefined ? '—' : `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value * 100).toFixed(digits)}%`);
const priceText = (value?: number) => (value === undefined || !Number.isFinite(value) ? '—' : value >= 1 ? f.money(value) : `$${value.toPrecision(3)}`);
const qtyText = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: value >= 1000 ? 2 : value >= 1 ? 4 : 8 });
const dateText = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const monthName = (key: string) => new Date(`${key.slice(0, 7)}-01T00:00:00`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
// Round axis ticks that always include zero: 1, 2, 2.5 or 5 times a power of ten apart.
const niceTicks = (values: number[], count = 5) => {
  const low = Math.min(0, ...values), high = Math.max(0, ...values);
  const raw = (high - low) / Math.max(1, count - 1) || 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * power).find(candidate => candidate >= raw) ?? 10 * power;
  const ticks: number[] = [];
  for (let tick = Math.floor(low / step) * step; tick <= Math.ceil(high / step) * step + step / 2; tick += step) ticks.push(Math.round(tick * 100) / 100);
  return ticks;
};
const weekName = (key: string) => new Date(`${key}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

type Period = '30d' | '90d' | '1y' | 'all';
const PERIOD_DAYS: Record<Period, number> = { '30d': 30, '90d': 90, '1y': 365, all: Infinity };

function Pills<T extends string>({ value, onChange, options, label }: { value: T; onChange: (value: T) => void; options: Array<[T, string]>; label: string }) {
  return <div className="flex gap-1 rounded-full border border-border bg-background p-0.5" role="group" aria-label={label}>
    {options.map(([id, text]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}
      className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${value === id ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}>{text}</button>)}
  </div>;
}

const Tile: React.FC<{ label: string; value: React.ReactNode; note?: React.ReactNode; title?: string }> = ({ label, value, note, title }) => (
  <div className="rounded-xl border border-border bg-background p-3" title={title}>
    <dt className="text-[11px] font-semibold text-secondary">{label}</dt>
    <dd className="mt-0.5 text-lg font-extrabold tabular-nums text-textMain">{value}</dd>
    {note && <dd className="text-[11px] text-secondary">{note}</dd>}
  </div>
);

// Profit or loss per row, from a shared centre line.
const DivergingRows: React.FC<{ rows: GroupRow[]; dark: boolean; empty?: string; coins?: boolean }> = ({ rows, dark, empty = 'Nothing yet.', coins }) => {
  const max = Math.max(1, ...rows.map(row => Math.abs(row.pnl)));
  if (!rows.some(row => row.trades)) return <p className="text-xs text-secondary">{empty}</p>;
  return <ul className="space-y-2">{rows.map(row => <li key={row.key} className="text-xs">
    <div className="flex items-center justify-between gap-2">
      <span className="inline-flex min-w-0 items-center gap-1.5 text-textMain">{coins && <CryptoCoinIcon asset={row.key} size={18} />}<span className="truncate">{row.label} <span className="text-secondary">· {row.trades} trade{row.trades === 1 ? '' : 's'}{row.winRate !== undefined ? ` · ${pct(row.winRate)} won` : ''}</span></span></span>
      <span className={`shrink-0 font-semibold tabular-nums ${tone(row.pnl)}`}>{row.trades ? f.signed(row.pnl) : '—'}</span>
    </div>
    <div className="relative mt-1 h-1.5 rounded-full bg-border/50">
      <span className="absolute top-0 h-1.5 rounded-full" style={{ left: row.pnl < 0 ? `${50 - Math.abs(row.pnl) / max * 50}%` : '50%', width: `${Math.abs(row.pnl) / max * 50}%`, background: slotColor(row.pnl < 0 ? 1 : 0, dark) }} />
      <span className="absolute left-1/2 top-[-2px] h-2.5 w-px bg-secondary/60" />
    </div>
  </li>)}</ul>;
};

const InsightIcon: React.FC<{ insight: Insight }> = ({ insight }) => insight.tone === 'good'
  ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="Working" />
  : insight.tone === 'bad' ? <AlertTriangle size={16} className="mt-0.5 shrink-0 text-red-600 dark:text-red-300" aria-label="Needs attention" />
    : <Info size={16} className="mt-0.5 shrink-0 text-secondary" aria-label="Note" />;

const sideLabel = (trade: { market: string; side: string }) => (trade.market === 'futures' ? (trade.side === 'long' ? 'Long' : 'Short') : 'Spot');

const NO_LOGOS = new Map<string, string>();

interface Props {
  sources: CryptoSource[];
  refreshKey: number;
  livePrices: Map<string, number>;
  coinLogos?: Map<string, string>; // upper-cased symbol -> logo, from the wallet scans
  onOpenHistory?: (source: CryptoSource) => void;
}

const CryptoTradesPanel: React.FC<Props> = ({ sources, refreshKey, livePrices, coinLogos = NO_LOGOS, onOpenHistory }) => {
  const dark = useDarkMode();
  const chrome = chartChrome(dark);
  const { loading, progress, book, counted, error } = useCryptoTradeBook(sources, refreshKey, livePrices);
  const [period, setPeriod] = useState<Period>('all');
  const [market, setMarket] = useState<'all' | 'spot' | 'futures'>('all');
  const [side, setSide] = useState<'all' | 'long' | 'short'>('all');
  const [sourceId, setSourceId] = useState('all');
  const [groupBy, setGroupBy] = useState<'auto' | 'week' | 'month'>('auto');
  const labelOf = (id: string) => sources.find(source => source.id === id)?.label || 'Removed';
  const historyCapable = counted.length > 0 || sources.some(source => source.kind === 'exchange');
  const now = Date.now();

  const all = book?.trades ?? [];
  const trades = useMemo(() => all.filter(trade =>
    (period === 'all' || Date.parse(trade.closedAt) > now - PERIOD_DAYS[period] * DAY)
    && (market === 'all' || trade.market === market)
    && (side === 'all' || trade.side === side)
    && (sourceId === 'all' || trade.sourceId === sourceId)), [all, period, market, side, sourceId]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = useMemo(() => (book?.open ?? []).filter(position => (market === 'all' || position.market === market) && (side === 'all' || position.side === side) && (sourceId === 'all' || position.sourceId === sourceId)), [book, market, side, sourceId]);
  const stats = useMemo(() => tradeStats(trades), [trades]);
  const insights = useMemo(() => tradeInsights(trades, open, now), [trades, open]); // eslint-disable-line react-hooks/exhaustive-deps
  const span = trades.length ? Date.parse(trades[trades.length - 1].closedAt) - Date.parse(trades[0].closedAt) : 0;
  const grouping = groupBy === 'auto' ? (span < 120 * DAY ? 'week' : 'month') : groupBy;
  const periods = useMemo(() => byPeriod(trades, grouping), [trades, grouping]);
  const periodTicks = useMemo(() => niceTicks(periods.flatMap(row => [row.pnl, row.cumulative])), [periods]);
  const rolling = useMemo(() => rollingWinRate(trades), [trades]);
  const sides = useMemo(() => bySide(trades), [trades]);
  const assets = useMemo(() => byAsset(trades), [trades]);
  const holds = useMemo(() => byHold(trades), [trades]);
  const weekdays = useMemo(() => byWeekday(trades), [trades]);
  const exchanges = useMemo(() => bySource(trades, labelOf), [trades]); // eslint-disable-line react-hooks/exhaustive-deps
  const form = useMemo(() => compareWindows(all.filter(trade => (market === 'all' || trade.market === market) && (side === 'all' || trade.side === side) && (sourceId === 'all' || trade.sourceId === sourceId)), now, 30), [all, market, side, sourceId]); // eslint-disable-line react-hooks/exhaustive-deps
  const hasFutures = all.some(trade => trade.market === 'futures') || (book?.open ?? []).some(position => position.market === 'futures');
  const tradedSources = [...new Set(all.map(trade => trade.sourceId))];
  const unrealized = open.reduce((total, position) => total + (position.unrealizedUsd ?? 0), 0);

  // ------------------------------------------------------------------------------- empty states
  if (!historyCapable) return <section className={BOX}>
    <p className={H}>Trade analysis</p>
    <p className="mt-2 text-sm text-textMain">Connect an exchange to analyse your trades.</p>
    <p className="mt-1 text-xs text-secondary">Wallets show balances only; trades come from an exchange's transaction history (Binance, Coinbase, KuCoin or HTX), read with a read-only key. Binance also gives futures longs and shorts.</p>
  </section>;
  if (!book) return <section className={BOX}>
    <p className={H}>Trade analysis</p>
    {error ? <p className="mt-2 text-sm text-red-600 dark:text-red-300">{error}</p>
      : <p className="mt-3 flex items-center gap-2 text-xs text-secondary"><Loader2 size={14} className="animate-spin" />{loading ? `Reading your trade history${progress?.total ? ` · pricing ${progress.done} of ${progress.total} coins` : '…'}` : 'No exchange history synced yet.'}</p>}
  </section>;
  if (!all.length) return <section className={BOX}>
    <p className={H}>Trade analysis</p>
    <p className="mt-2 text-sm text-textMain">No closed trades in your synced history yet.</p>
    <p className="mt-1 text-xs text-secondary">A trade counts once a coin is sold, traded or converted away, or a futures position is closed. Sync each exchange's history from its card on the Portfolio tab (the clock button){hasFutures ? '' : ' - for Binance that now includes futures from the last 3 months'}.</p>
    <SourceList counted={counted} onOpenHistory={onOpenHistory} />
  </section>;

  const best = stats.best, worst = stats.worst;
  return <CoinLogos.Provider value={coinLogos}><div className="space-y-4">
    {/* ------------------------------------------------------------------------ headline */}
    <section className={BOX} aria-labelledby="crypto-trades-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p id="crypto-trades-heading" className={H}>Trade analysis{loading && <Loader2 size={12} className="ml-2 inline animate-spin" aria-label="Updating" />}</p>
          <p className="mt-0.5 text-xs text-secondary">{stats.count} closed trade{stats.count === 1 ? '' : 's'} across {tradedSources.length} exchange{tradedSources.length === 1 ? '' : 's'}{trades.length ? `, ${dateText(trades[0].closedAt)} – ${dateText(trades[trades.length - 1].closedAt)}` : ''}. Results after fees{hasFutures ? ' and funding' : ''}, in US dollars.</p>
        </div>
        <Pills label="Period" value={period} onChange={setPeriod} options={[['30d', '30D'], ['90d', '90D'], ['1y', '1Y'], ['all', 'All']]} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {hasFutures && <Pills label="Market" value={market} onChange={setMarket} options={[['all', 'Spot + futures'], ['spot', 'Spot'], ['futures', 'Futures']]} />}
        {hasFutures && <Pills label="Direction" value={side} onChange={setSide} options={[['all', 'Long + short'], ['long', 'Long'], ['short', 'Short']]} />}
        {tradedSources.length > 1 && <Pills label="Exchange" value={sourceId} onChange={setSourceId} options={[['all', 'All exchanges'], ...tradedSources.map(id => [id, labelOf(id)] as [string, string])]} />}
      </div>

      {!stats.count ? <p className="mt-4 rounded-xl border border-dashed border-border px-3 py-4 text-center text-xs text-secondary">No trades closed in this period with these filters.</p> : <>
        <dl className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile label="Net profit / loss" value={<span className={tone(stats.net)}>{f.signed(stats.net)}</span>} note={`${f.money(stats.volume)} traded${open.length ? ` · ${f.signed(unrealized)} unrealised` : ''}`} />
          <Tile label="Win rate" value={pct(stats.winRate)} note={`${stats.wins} won · ${stats.losses} lost${stats.flat ? ` · ${stats.flat} even` : ''}`}
            title="Share of trades that won, of those that won or lost" />
          <Tile label="Profit factor" value={stats.profitFactor === undefined ? (stats.wins ? '∞' : '—') : stats.profitFactor.toFixed(2)} note={`Won ${f.money(stats.grossWin)} ÷ lost ${f.money(stats.grossLoss)}`}
            title="Gross profit divided by gross loss. Above 1 makes money; 1.5+ is a solid edge; 2+ is strong." />
          <Tile label="Expectancy" value={<span className={tone(stats.expectancy)}>{stats.expectancy === undefined ? '—' : f.signed(stats.expectancy)}</span>} note={`per trade · avg return ${signedPct(stats.avgReturn)}`}
            title="What an average trade makes or loses: the net result divided by the number of trades" />
          <Tile label="Average win / loss" value={<><span className={tone(1)}>{stats.avgWin === undefined ? '—' : f.signed(stats.avgWin)}</span> <span className="text-secondary">/</span> <span className={tone(-1)}>{stats.avgLoss === undefined ? '—' : f.signed(stats.avgLoss)}</span></>}
            note={stats.payoff !== undefined ? `Payoff ${stats.payoff.toFixed(2)}× · break-even at ${pct(stats.breakEvenWinRate)} won` : undefined} />
          <Tile label="Max drawdown" value={<span className={stats.maxDrawdown.amount ? tone(-1) : ''}>{stats.maxDrawdown.amount ? f.money(-stats.maxDrawdown.amount) : '—'}</span>}
            note={stats.currentDrawdown > 0.005 ? `Now ${f.money(-stats.currentDrawdown)} below the peak` : 'At the peak now'} title="Deepest fall of the running total from its high, trade by trade" />
          <Tile label="Streaks" value={<><span className={tone(1)}>{stats.maxWinStreak}W</span> <span className="text-secondary">/</span> <span className={tone(-1)}>{stats.maxLossStreak}L</span></>}
            note={stats.streak.kind === 'none' ? 'Longest runs' : `Now ${stats.streak.count} ${stats.streak.kind === 'win' ? 'win' : 'loss'}${stats.streak.count === 1 ? '' : stats.streak.kind === 'win' ? 's' : 'es'} in a row`} />
          <Tile label="Costs" value={f.money(-(stats.fees - Math.min(0, stats.funding)))} note={`${f.money(stats.fees)} fees${hasFutures ? ` · ${f.signed(stats.funding)} funding` : ''}${stats.grossWin ? ` · ${pct((stats.fees - Math.min(0, stats.funding)) / stats.grossWin)} of wins` : ''}`} />
        </dl>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          {([['Best trade', best], ['Worst trade', worst]] as const).map(([label, trade]) => <div key={label} className="rounded-xl border border-border bg-background p-3 text-sm font-bold tabular-nums">
            <p className="text-[11px] font-semibold text-secondary">{label}</p>
            {trade ? <><span className={tone(trade.pnlUsd)}>{f.signed(trade.pnlUsd)}</span> <span className="text-[11px] font-semibold text-secondary">{trade.asset} {sideLabel(trade).toLowerCase()} · {dateText(trade.closedAt)}{trade.returnPct !== undefined ? ` · ${signedPct(trade.returnPct)}` : ''}</span></> : '—'}
          </div>)}
          <div className="rounded-xl border border-border bg-background p-3 text-sm font-bold tabular-nums">
            <p className="text-[11px] font-semibold text-secondary">Average hold</p>
            <span className={tone(1)}>{stats.avgHoldWin ? duration(stats.avgHoldWin) : '—'}</span> <span className="text-[11px] font-semibold text-secondary">winners</span>{' · '}
            <span className={tone(-1)}>{stats.avgHoldLoss ? duration(stats.avgHoldLoss) : '—'}</span> <span className="text-[11px] font-semibold text-secondary">losers</span>
          </div>
        </div>
      </>}
    </section>

    {stats.count > 0 && <>
      {/* ---------------------------------------------------------------------- the trend */}
      <section className={BOX}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className={H}>Profit and loss by {grouping}</p><p className="mt-0.5 text-xs text-secondary">Each bar is a {grouping}'s closed trades; the line is the running total.</p></div>
          <Pills label="Group by" value={groupBy} onChange={setGroupBy} options={[['auto', 'Auto'], ['week', 'Week'], ['month', 'Month']]} />
        </div>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs"><span className="inline-flex items-center gap-1.5 text-textMain"><Swatch color={slotColor(0, dark)} />Profit</span><span className="inline-flex items-center gap-1.5 text-textMain"><Swatch color={slotColor(1, dark)} />Loss</span><span className="inline-flex items-center gap-1.5 text-textMain"><span className="h-0.5 w-3 rounded" style={{ background: chrome.axis }} />Running total</span></div>
        <div className="mt-2 h-64"><ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={periods} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
            <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
            <XAxis dataKey="key" tickFormatter={key => (grouping === 'month' ? monthName(String(key)) : weekName(String(key)))} minTickGap={24} tick={{ fontSize: 11, fill: chrome.axis }} tickLine={false} axisLine={false} />
            <YAxis width={72} tickFormatter={f.axis} tick={{ fontSize: 11, fill: chrome.axis }} tickLine={false} axisLine={false} ticks={periodTicks} domain={[periodTicks[0], periodTicks[periodTicks.length - 1]]} />
            <ReferenceLine y={0} stroke={chrome.axis} strokeOpacity={0.5} />
            <Tooltip cursor={{ fill: chrome.grid, fillOpacity: 0.3 }} content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null;
              const row = periods.find(p => p.key === label);
              if (!row) return null;
              return <div className="min-w-[190px] rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg">
                <p className="mb-1 font-semibold text-secondary">{grouping === 'month' ? monthName(row.key) : `Week of ${weekName(row.key)}`}</p>
                <p className="flex justify-between gap-4"><span className="text-textMain">Profit / loss</span><b className={`tabular-nums ${tone(row.pnl)}`}>{f.signed(row.pnl)}</b></p>
                <p className="flex justify-between gap-4"><span className="text-textMain">Trades</span><span className="tabular-nums text-textMain">{row.trades} · {row.wins}W {row.losses}L</span></p>
                <p className="flex justify-between gap-4"><span className="text-textMain">Fees</span><span className="tabular-nums text-textMain">{f.money(row.fees)}</span></p>
                <p className="flex justify-between gap-4"><span className="text-textMain">Running total</span><span className="tabular-nums text-textMain">{f.signed(row.cumulative)}</span></p>
              </div>;
            }} />
            <Bar dataKey="pnl" radius={[4, 4, 4, 4]} maxBarSize={40} isAnimationActive={false}>
              {periods.map(row => <Cell key={row.key} fill={slotColor(row.pnl >= 0 ? 0 : 1, dark)} />)}
            </Bar>
            <Line dataKey="cumulative" type="monotone" stroke={chrome.axis} strokeWidth={2} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer></div>
      </section>

      <div className="grid gap-4 lg:grid-cols-5">
        {/* -------------------------------------------------------------------- insights */}
        <section className={`${BOX} lg:col-span-3`}>
          <p className={H}>Trader's read</p>
          <p className="mt-0.5 text-xs text-secondary">What the numbers say about how you trade, for the filters above.</p>
          {insights.length ? <ul className="mt-3 space-y-3">{insights.map(insight => <li key={insight.title} className="flex gap-2.5">
            <InsightIcon insight={insight} />
            <div className="min-w-0"><p className="text-sm font-bold text-textMain">{insight.title}</p><p className="text-xs text-secondary">{insight.detail}</p></div>
          </li>)}</ul> : <p className="mt-3 text-xs text-secondary">A few more closed trades are needed for a read.</p>}
        </section>

        {/* ----------------------------------------------------------------- recent form */}
        <section className={`${BOX} lg:col-span-2`}>
          <p className={H}>Recent form</p>
          <p className="mt-0.5 text-xs text-secondary">The last 30 days against the 30 before (all periods; other filters apply).</p>
          <FormTable recent={form.recent} previous={form.previous} />
          {rolling.points.length >= 2 && <>
            <p className="mt-4 text-xs font-bold text-textMain">Win rate over your last {rolling.size} trades</p>
            <p className="text-[11px] text-secondary">Dashed: the win rate your payoff needs to break even{stats.breakEvenWinRate !== undefined ? ` (${pct(stats.breakEvenWinRate)})` : ''}.</p>
            <div className="mt-2 h-36"><ResponsiveContainer width="100%" height="100%">
              <LineChart data={rolling.points} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
                <XAxis dataKey="time" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={t => new Date(Number(t)).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} minTickGap={32} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
                <YAxis width={36} domain={[0, 1]} ticks={[0, 0.5, 1]} tickFormatter={v => pct(Number(v))} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
                {stats.breakEvenWinRate !== undefined && <ReferenceLine y={stats.breakEvenWinRate} stroke={chrome.axis} strokeDasharray="4 3" />}
                <Tooltip content={({ active, payload }) => {
                  const point = active && payload?.[0]?.payload as { time: number; winRate: number; avgPnl: number } | undefined;
                  return point ? <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg">
                    <p className="font-semibold text-secondary">{new Date(point.time).toLocaleDateString()}</p>
                    <p className="text-textMain">{pct(point.winRate)} won · {f.signed(point.avgPnl)} per trade</p>
                  </div> : null;
                }} />
                <Line dataKey="winRate" stroke={slotColor(0, dark)} strokeWidth={2} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer></div>
          </>}
        </section>
      </div>

      {/* --------------------------------------------------------------- long vs short */}
      {hasFutures && sides.length > 0 && <section className={BOX}>
        <p className={H}>Long vs short</p>
        <div className="mt-3 grid gap-3 md:grid-cols-2">{(['long', 'short'] as const).map(key => {
          const list = trades.filter(trade => trade.side === key && (market !== 'spot'));
          const s = tradeStats(list);
          const futuresOnly = list.filter(trade => trade.market === 'futures').length;
          return <div key={key} className="rounded-xl border border-border bg-background p-3">
            <p className="flex items-center gap-1.5 text-sm font-bold text-textMain">{key === 'long' ? <TrendingUp size={15} style={{ color: slotColor(0, dark) }} /> : <TrendingDown size={15} style={{ color: slotColor(1, dark) }} />}{key === 'long' ? 'Long' : 'Short'}
              <span className="text-[11px] font-semibold text-secondary">{s.count} trade{s.count === 1 ? '' : 's'}{key === 'long' && s.count > futuresOnly ? ` (${s.count - futuresOnly} spot)` : ''}</span></p>
            {s.count ? <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
              {([['Net', <span className={tone(s.net)}>{f.signed(s.net)}</span>], ['Win rate', pct(s.winRate)], ['Profit factor', s.profitFactor?.toFixed(2) ?? '—'], ['Per trade', <span className={tone(s.expectancy)}>{s.expectancy === undefined ? '—' : f.signed(s.expectancy)}</span>]] as Array<[string, React.ReactNode]>).map(([label, value]) =>
                <div key={label}><dt className="text-secondary">{label}</dt><dd className="font-bold tabular-nums text-textMain">{value}</dd></div>)}
            </dl> : <p className="mt-2 text-xs text-secondary">None in this view.</p>}
          </div>;
        })}</div>
      </section>}

      {/* ------------------------------------------------------------------- by coin */}
      <section className={BOX}>
        <p className={H}>By coin</p>
        <p className="mt-0.5 text-xs text-secondary">{assets.filter(a => a.pnl > 0.005).length} of {assets.length} coins made money.</p>
        <div className="mt-3 grid gap-5 lg:grid-cols-2">
          {([['Biggest winners', assets.filter(a => a.pnl > 0.005).slice(0, 6), TrendingUp, 0], ['Biggest losers', assets.filter(a => a.pnl < -0.005).reverse().slice(0, 6), TrendingDown, 1]] as const).map(([label, list, Icon, slot]) => <div key={label} className="min-w-0">
            <p className="mb-2 flex items-center gap-1.5 text-xs font-bold text-textMain"><Icon size={14} style={{ color: slotColor(slot, dark) }} />{label}</p>
            {list.length ? <DivergingRows rows={list} dark={dark} coins /> : <p className="text-xs text-secondary">None.</p>}
          </div>)}
        </div>
        {assets.length > 6 && <AllCoins rows={assets} />}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className={BOX}>
          <p className={H}>By holding time</p>
          <p className="mt-0.5 mb-3 text-xs text-secondary">Which timeframe pays: scalps, day trades, swings or longer holds.</p>
          <DivergingRows rows={holds} dark={dark} empty="Holding times are unknown for these trades." />
        </section>
        <section className={BOX}>
          <p className={H}>By day of the week</p>
          <p className="mt-0.5 mb-3 text-xs text-secondary">The day each trade closed, in your time zone.</p>
          <DivergingRows rows={weekdays} dark={dark} />
        </section>
      </div>
      {exchanges.length > 1 && sourceId === 'all' && <section className={BOX}>
        <p className={H}>By exchange</p>
        <div className="mt-3"><DivergingRows rows={exchanges} dark={dark} /></div>
      </section>}
    </>}

    {/* -------------------------------------------------------------- open positions */}
    {open.length > 0 && <OpenPositions positions={open} labelOf={labelOf} unrealized={unrealized} />}

    {/* --------------------------------------------------------------- closed trades */}
    {stats.count > 0 && <ClosedTrades trades={trades} labelOf={labelOf} dark={dark} />}

    {/* -------------------------------------------------------------------- coverage */}
    <section className={`${BOX} text-xs text-secondary`}>
      <p className={H}>What's counted</p>
      <SourceList counted={counted} onOpenHistory={onOpenHistory} />
      <ul className="mt-3 list-disc space-y-1 pl-4">
        <li>Spot trades use average cost per coin on each exchange: a sale's result is what it sold for, less what those coins cost on average, less the trading fee. Fills of one coin on one pair within 30 minutes are one trade.</li>
        <li>Crypto sent in from elsewhere starts at its value on arrival, so a coin moved between exchanges restarts its cost there. Wallets have no trade history and aren't included.</li>
        {hasFutures ? <li>Futures (Binance) are rebuilt from each fill: a position is one trade from opening to flat. Returns are on the position's size, not the margin used. Binance only gives the last 3 months; older fills stay saved here once synced.</li>
          : <li>Futures longs and shorts come from Binance: sync its history again to read the last 3 months of fills and funding.</li>}
        {book.rewardsUsd > 0.005 && <li>Rewards and airdrops ({f.money(book.rewardsUsd)}) aren't trades: they enter at their value when received.</li>}
        {Math.abs(book.unassignedFundingUsd) > 0.005 && <li>{f.signed(book.unassignedFundingUsd)} of funding was paid or received with no position found open in the records, so it's left out of the trades.</li>}
        {book.uncovered.length > 0 && <li className="text-amber-700 dark:text-amber-300">Sold or sent more {book.uncovered.slice(0, 8).join(', ')}{book.uncovered.length > 8 ? '…' : ''} than the records show was ever held: some history is missing, so those trades only count the part that could be matched (marked partial).</li>}
        {book.unpriced > 0 && <li className="text-amber-700 dark:text-amber-300">{book.unpriced} record{book.unpriced === 1 ? '' : 's'} had no price that day and {book.unpriced === 1 ? 'is' : 'are'} left out.</li>}
      </ul>
    </section>
  </div></CoinLogos.Provider>;
};

const SourceList: React.FC<{ counted: Array<{ source: CryptoSource; records: number; futures: number }>; onOpenHistory?: (source: CryptoSource) => void }> = ({ counted, onOpenHistory }) => counted.length ? (
  <ul className="mt-3 flex flex-wrap gap-2">{counted.map(({ source, records, futures }) => <li key={source.id}>
    <button type="button" disabled={!onOpenHistory} onClick={() => onOpenHistory?.(source)} title={onOpenHistory ? 'Open its transaction history to sync' : undefined}
      className="flex items-center gap-2 rounded-full border border-border bg-background px-3 py-1.5 text-xs font-semibold text-textMain enabled:hover:border-primary/40">
      <CryptoSourceLogo exchange={source.exchange} chain={source.chains?.[0]} size={18} />{source.label}
      <span className="font-normal text-secondary">{records ? `${records.toLocaleString()} records${futures ? ` · ${futures.toLocaleString()} futures fills` : ''}` : 'not synced'}</span>
    </button>
  </li>)}</ul>
) : null;

const FormTable: React.FC<{ recent: TradeStats; previous: TradeStats }> = ({ recent, previous }) => {
  const rows: Array<[string, (s: TradeStats) => React.ReactNode, (s: TradeStats) => number | undefined]> = [
    ['Trades', s => s.count, s => s.count],
    ['Win rate', s => pct(s.winRate), s => s.winRate],
    ['Net', s => <span className={tone(s.net)}>{f.signed(s.net)}</span>, s => s.net],
    ['Per trade', s => <span className={tone(s.expectancy)}>{s.expectancy === undefined ? '—' : f.signed(s.expectancy)}</span>, s => s.expectancy],
    ['Profit factor', s => s.profitFactor?.toFixed(2) ?? '—', s => s.profitFactor],
  ];
  return <table className="mt-3 w-full text-xs">
    <thead className="text-secondary"><tr><th className="py-1 text-left font-semibold" /><th className="py-1 text-right font-semibold">Last 30 days</th><th className="py-1 text-right font-semibold">30 before</th><th className="w-6" /></tr></thead>
    <tbody className="tabular-nums text-textMain">{rows.map(([label, show, value]) => {
      const a = value(recent), b = value(previous);
      const up = a !== undefined && b !== undefined && a > b, down = a !== undefined && b !== undefined && a < b;
      return <tr key={label} className="border-t border-border">
        <td className="py-1.5 text-secondary">{label}</td><td className="py-1.5 text-right font-bold">{recent.count ? show(recent) : '—'}</td><td className="py-1.5 text-right">{previous.count ? show(previous) : '—'}</td>
        <td className="text-right">{recent.count > 0 && previous.count > 0 && label !== 'Trades' && (up ? <ArrowUp size={12} className="inline text-emerald-600 dark:text-emerald-400" aria-label="up" /> : down ? <ArrowDown size={12} className="inline text-red-600 dark:text-red-300" aria-label="down" /> : null)}</td>
      </tr>;
    })}</tbody>
  </table>;
};

const AllCoins: React.FC<{ rows: GroupRow[] }> = ({ rows }) => {
  const [open, setOpen] = useState(false);
  return <div className="mt-4 rounded-xl border border-border">
    <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open} className="inline-flex items-center gap-1.5 p-3 text-xs font-bold text-primary"><ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />All {rows.length} coins</button>
    {open && <div className="max-h-96 overflow-auto"><table className="w-full min-w-[560px] text-left text-xs">
      <thead className="sticky top-0 bg-surface text-secondary"><tr>{['Coin', 'Trades', 'Won', 'Win rate', 'Traded', 'Fees', 'Avg return', 'Profit / loss'].map((h, i) => <th key={h} className={`px-3 py-2 font-semibold ${i ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
      <tbody className="tabular-nums text-textMain">{rows.map(row => <tr key={row.key} className="border-t border-border">
        <td className="px-3 py-1.5 font-bold"><span className="inline-flex items-center gap-1.5"><CryptoCoinIcon asset={row.key} />{row.label}</span></td><td className="px-3 py-1.5 text-right">{row.trades}</td><td className="px-3 py-1.5 text-right">{row.wins}</td>
        <td className="px-3 py-1.5 text-right">{pct(row.winRate)}</td><td className="px-3 py-1.5 text-right">{f.money(row.volume)}</td><td className="px-3 py-1.5 text-right text-secondary">{f.money(row.fees)}</td>
        <td className={`px-3 py-1.5 text-right ${tone(row.avgReturn)}`}>{signedPct(row.avgReturn)}</td><td className={`px-3 py-1.5 text-right font-bold ${tone(row.pnl)}`}>{f.signed(row.pnl)}</td>
      </tr>)}</tbody>
    </table></div>}
  </div>;
};

const OpenPositions: React.FC<{ positions: OpenPosition[]; labelOf: (id: string) => string; unrealized: number }> = ({ positions, labelOf, unrealized }) => (
  <section className="min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-sm">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <div><p className={H}>Open positions</p><p className="mt-0.5 text-xs text-secondary">Still held according to the trade records, at their average cost{positions.some(p => p.market === 'futures') ? ' (futures at the average entry)' : ''}.</p></div>
      <p className="text-sm font-bold tabular-nums">Unrealised <span className={tone(unrealized)}>{f.signed(unrealized)}</span></p>
    </div>
    <div className="mt-3 max-h-96 overflow-auto rounded-xl border border-border"><table className="w-full min-w-[640px] text-left text-xs">
      <thead className="sticky top-0 bg-surface text-secondary"><tr>{['Coin', 'Exchange', 'Amount', 'Avg cost', 'Price now', 'Value', 'Unrealised', 'Since'].map((h, i) => <th key={h} className={`px-3 py-2 font-semibold ${i >= 2 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
      <tbody className="tabular-nums text-textMain">{positions.map(p => <tr key={p.id} className="border-t border-border">
        <td className="whitespace-nowrap px-3 py-1.5"><span className="inline-flex items-center gap-1.5"><CryptoCoinIcon asset={p.asset} /><b>{p.asset}</b></span> <span className="text-secondary">· {p.market === 'futures' ? `${p.side} ${p.pair ?? ''}` : 'spot'}</span></td>
        <td className="px-3 py-1.5 text-secondary">{labelOf(p.sourceId)}</td>
        <td className="px-3 py-1.5 text-right">{qtyText(p.quantity)}</td><td className="px-3 py-1.5 text-right">{priceText(p.avgPrice)}</td><td className="px-3 py-1.5 text-right">{priceText(p.priceNow)}</td>
        <td className="px-3 py-1.5 text-right">{p.valueNow === undefined ? '—' : f.money(p.valueNow)}</td>
        <td className={`whitespace-nowrap px-3 py-1.5 text-right font-bold ${tone(p.unrealizedUsd)}`}>{p.unrealizedUsd === undefined ? '—' : <>{f.signed(p.unrealizedUsd)} <span className="font-normal">{p.costUsd > 0 ? signedPct(p.unrealizedUsd / p.costUsd) : ''}</span></>}</td>
        <td className="whitespace-nowrap px-3 py-1.5 text-right text-secondary">{dateText(p.openedAt)}</td>
      </tr>)}</tbody>
    </table></div>
  </section>
);

type SortKey = 'closedAt' | 'asset' | 'pnlUsd' | 'returnPct' | 'holdMs' | 'costUsd';
const ClosedTrades: React.FC<{ trades: ClosedTrade[]; labelOf: (id: string) => string; dark: boolean }> = ({ trades, labelOf, dark }) => {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<'all' | 'win' | 'loss'>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'closedAt', dir: -1 });
  const [limit, setLimit] = useState(50);
  const q = query.trim().toLowerCase();
  const shown = trades.filter(t => (!q || `${t.asset} ${t.pair} ${labelOf(t.sourceId)}`.toLowerCase().includes(q)) && (result === 'all' || (result === 'win' ? isWin(t) : isLoss(t))));
  const value = (t: ClosedTrade) => (sort.key === 'asset' ? t.asset : sort.key === 'closedAt' ? t.closedAt : t[sort.key] ?? -Infinity);
  const sorted = [...shown].sort((a, b) => { const x = value(a), y = value(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
  const max = Math.max(1, ...shown.map(t => Math.abs(t.pnlUsd)));
  const total = shown.reduce((s, t) => s + t.pnlUsd, 0);
  const header = (key: SortKey, label: string, right = true) => {
    const active = sort.key === key;
    const Icon = !active ? ArrowUpDown : sort.dir === 1 ? ArrowUp : ArrowDown;
    return <th className={`px-3 py-2 font-semibold ${right ? 'text-right' : ''}`} aria-sort={active ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={() => setSort(cur => ({ key, dir: cur.key === key ? (cur.dir === 1 ? -1 : 1) : key === 'asset' ? 1 : -1 }))} className={`inline-flex items-center gap-1 hover:text-textMain ${active ? 'text-textMain' : ''}`}>{label}<Icon size={11} className={active ? '' : 'opacity-40'} /></button>
    </th>;
  };
  return <section className="min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-sm">
    <p className={H}>Closed trades</p>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <label className="relative min-w-[10rem] flex-1"><Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-secondary" /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search coin, pair or exchange" aria-label="Search closed trades" className="w-full rounded-lg border border-border bg-background py-1.5 pl-8 pr-2 text-xs text-textMain" /></label>
      <Pills label="Result" value={result} onChange={setResult} options={[['all', 'All'], ['win', 'Wins'], ['loss', 'Losses']]} />
    </div>
    <p className="pt-2 text-[11px] text-secondary">{shown.length} trades · total <b className={tone(total)}>{f.signed(total)}</b></p>
    <div className="mt-2 max-h-[32rem] overflow-auto rounded-xl border border-border"><table className="w-full min-w-[860px] text-left text-xs">
      <thead className="sticky top-0 z-10 bg-surface text-secondary"><tr>
        {header('closedAt', 'Closed', false)}{header('asset', 'Trade', false)}<th className="px-3 py-2 text-right font-semibold">Amount</th><th className="px-3 py-2 text-right font-semibold">Entry → exit</th>
        {header('costUsd', 'Size')}{header('holdMs', 'Held')}<th className="px-3 py-2 text-right font-semibold">Fees</th>{header('pnlUsd', 'Profit / loss')}{header('returnPct', 'Return')}<th className="w-24 px-3 py-2" />
      </tr></thead>
      <tbody className="tabular-nums text-textMain">{sorted.slice(0, limit).map(t => <tr key={t.id} className="border-t border-border">
        <td className="whitespace-nowrap px-3 py-1.5">{dateText(t.closedAt)}</td>
        <td className="whitespace-nowrap px-3 py-1.5"><span className="inline-flex items-center gap-1.5 align-middle"><CryptoCoinIcon asset={t.asset} /><b>{t.asset}</b></span> <span className={`ml-1 rounded px-1.5 py-0.5 text-[10px] font-bold ${t.side === 'short' ? 'bg-red-500/10 text-red-700 dark:text-red-300' : t.market === 'futures' ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-background text-secondary'}`}>{sideLabel(t)}</span>
          <span className="ml-1 text-secondary">{t.pair} · {labelOf(t.sourceId)}{t.fills > 1 ? ` · ${t.fills} fills` : ''}</span>
          {t.partial && <span className="ml-1 rounded bg-amber-500/15 px-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300" title="Opened before the records begin, or more was sold than they show was held">partial</span>}</td>
        <td className="px-3 py-1.5 text-right">{qtyText(t.quantity)}</td>
        <td className="whitespace-nowrap px-3 py-1.5 text-right">{priceText(t.entryPrice)} → {priceText(t.exitPrice)}</td>
        <td className="px-3 py-1.5 text-right">{f.money(t.costUsd)}</td>
        <td className="px-3 py-1.5 text-right text-secondary">{t.holdMs === undefined ? '—' : duration(t.holdMs)}</td>
        <td className="px-3 py-1.5 text-right text-secondary" title={t.fundingUsd ? `Funding ${f.signed(t.fundingUsd)}` : undefined}>{f.money(t.feesUsd)}{t.fundingUsd ? <span className="block text-[10px]">{f.signed(t.fundingUsd)} funding</span> : null}</td>
        <td className={`px-3 py-1.5 text-right font-bold ${tone(t.pnlUsd)}`}>{f.signed(t.pnlUsd)}</td>
        <td className={`px-3 py-1.5 text-right ${tone(t.returnPct)}`}>{signedPct(t.returnPct)}</td>
        <td className="px-3 py-1.5"><div className="h-1.5 rounded-full bg-border/50"><div className="h-1.5 rounded-full" style={{ width: `${Math.abs(t.pnlUsd) / max * 100}%`, background: slotColor(t.pnlUsd >= 0 ? 0 : 1, dark) }} /></div></td>
      </tr>)}{!sorted.length && <tr><td colSpan={10} className="px-3 py-4 text-center text-secondary">No trades match.</td></tr>}</tbody>
    </table></div>
    {sorted.length > limit && <button type="button" onClick={() => setLimit(l => l + 100)} className="mt-2 text-xs font-bold text-primary">Show more ({sorted.length - limit} left)</button>}
  </section>;
};

export default CryptoTradesPanel;
