import React, { useMemo, useState } from 'react';
import { Area, Bar, CartesianGrid, Cell, ComposedChart, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ClosedTrade } from '../services/cryptoTrades';
import { duration } from '../services/cryptoTradeStats';
import { assetOrderOf, exchangePerformance, type PerformanceBar, type PerformancePeriod } from '../services/exchangePerformance';
import { chartChrome, moneyFormatters, slotColor, Swatch, useDarkMode } from './SeriesChart';

// One exchange's trading performance, leaderboard style: the figures down the side, the running
// return, profit and loss per day (week / month for long periods) and the coins traded most.

const f = moneyFormatters('USD');
const tone = (value?: number) => (value === undefined || Math.abs(value) < 0.005 ? 'text-textMain' : value > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-300');
const pct = (value?: number, digits = 1) => (value === undefined ? '—' : `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value * 100).toFixed(digits)}%`);
const PERIODS: Array<[PerformancePeriod, string]> = [['7d', '7D'], ['30d', '30D'], ['90d', '90D'], ['1y', '1Y'], ['all', 'All']];
const H = 'text-xs font-bold text-textMain';

const barLabel = (key: string, bucket: 'day' | 'week' | 'month', long = false) => {
  const date = new Date(bucket === 'month' ? `${key}-01T00:00:00Z` : `${key}T00:00:00Z`);
  const text = date.toLocaleDateString(undefined, bucket === 'month' ? { month: 'short', year: 'numeric', timeZone: 'UTC' } : { day: 'numeric', month: 'short', ...(long ? { year: 'numeric' } : {}), timeZone: 'UTC' });
  return bucket === 'week' && long ? `Week of ${text}` : text;
};

const Row: React.FC<{ label: string; title?: string; children: React.ReactNode }> = ({ label, title, children }) => (
  <div className="flex items-baseline justify-between gap-3 py-1.5">
    <dt className={`text-secondary ${title ? 'cursor-help underline decoration-dotted underline-offset-2' : ''}`} title={title}>{label}</dt>
    <dd className="text-right font-bold tabular-nums text-textMain">{children}</dd>
  </div>
);

interface Props {
  trades: ClosedTrade[]; // this exchange's closed trades
  lastTradeAt?: string; // the latest trade record, open positions included
  futures: boolean;
}

const ExchangePerformance: React.FC<Props> = ({ trades, lastTradeAt, futures }) => {
  const dark = useDarkMode();
  const chrome = chartChrome(dark);
  const [period, setPeriod] = useState<PerformancePeriod>('30d');
  const order = useMemo(() => assetOrderOf(trades), [trades]);
  const p = useMemo(() => exchangePerformance(trades, period, Date.now(), order), [trades, period, order]);
  const { stats } = p;
  const lastAt = [lastTradeAt, p.lastTradedAt].filter((v): v is string => !!v).sort().pop();
  const decided = stats.wins + stats.losses;
  const colorOf = (asset: string, other?: boolean) => {
    const slot = order.indexOf(asset);
    return other || slot < 0 || slot > 7 ? chrome.zero : slotColor(slot, dark);
  };
  const traded = p.bars.filter(bar => bar.trades > 0);
  // Enough decimals that a narrow return range doesn't print the same tick twice.
  const returnSpan = Math.max(...p.bars.map(bar => Math.abs(bar.returnPct)), 0);
  const returnDigits = returnSpan >= 0.2 ? 0 : returnSpan >= 0.02 ? 1 : 2;

  const BarTip = ({ active, payload }: { active?: boolean; payload?: Array<{ payload: PerformanceBar }> }) => {
    const bar = active ? payload?.[0]?.payload : undefined;
    if (!bar) return null;
    return <div className="min-w-[170px] rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-semibold text-secondary">{barLabel(bar.key, p.bucket, true)}</p>
      <p className="flex justify-between gap-4"><span className="text-textMain">Profit / loss</span><b className={`tabular-nums ${tone(bar.pnl)}`}>{f.signed(bar.pnl)}</b></p>
      <p className="flex justify-between gap-4"><span className="text-textMain">Trades closed</span><span className="tabular-nums text-textMain">{bar.trades}</span></p>
      <p className="flex justify-between gap-4"><span className="text-textMain">Running total</span><span className="tabular-nums text-textMain">{f.signed(bar.cumulative)} · {pct(bar.returnPct)}</span></p>
    </div>;
  };

  return (
    <section className="rounded-2xl border border-border p-4" aria-labelledby="performance-heading" data-exchange-performance>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 id="performance-heading" className="text-sm font-bold text-textMain">Trading performance</h4>
          <p className="mt-0.5 text-[11px] text-secondary">From the trades you closed here{futures ? ', spot and futures' : ''}, after fees, in US dollars. Return is profit ÷ the cost of what was sold.</p>
        </div>
        <div className="flex gap-1 rounded-full border border-border bg-background p-0.5" role="group" aria-label="Period">
          {PERIODS.map(([value, label]) => <button key={value} type="button" onClick={() => setPeriod(value)} aria-pressed={period === value}
            className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${period === value ? 'bg-surface text-textMain shadow-sm' : 'text-secondary hover:text-textMain'}`}>{label}</button>)}
        </div>
      </div>

      {!trades.length ? (
        <p className="mt-3 rounded-xl border border-dashed border-border px-3 py-4 text-center text-xs text-secondary">No closed trades yet. A trade counts once a coin is sold, traded or converted away{futures ? ', or a futures position is closed' : ''}.</p>
      ) : (
        <div className="mt-3 grid gap-4 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
          {/* ------------------------------------------------------------ the figures */}
          <div className="text-xs">
            <p className={H}>Performance</p>
            <dl className="mt-1 divide-y divide-border/60">
              <Row label="PnL (USD)"><span className={tone(stats.net)}>{stats.count ? f.signed(stats.net) : '—'}</span></Row>
              <Row label="Return" title="Profit ÷ the cost of what was sold or closed in this period"><span className={tone(p.returnPct)}>{pct(p.returnPct, 2)}</span></Row>
              <Row label="Win rate" title="Trades that won, of those that won or lost">{decided ? `${((stats.winRate ?? 0) * 100).toFixed(2)}%` : '—'}</Row>
              <Row label="Max drawdown" title="Deepest fall of the running profit from its high, trade by trade"><span className={stats.maxDrawdown.amount > 0.005 ? tone(-1) : ''}>{stats.maxDrawdown.amount > 0.005 ? f.money(-stats.maxDrawdown.amount) : '—'}</span></Row>
            </dl>
            <p className={`${H} mt-4`}>Trading data</p>
            {decided > 0 && <div className="mt-2 flex h-1.5 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={`${stats.wins} winning, ${stats.losses} losing`}>
              <span className="rounded-full" style={{ width: `${(stats.wins / decided) * 100}%`, background: slotColor(0, dark) }} />
              <span className="flex-1 rounded-full" style={{ background: slotColor(1, dark) }} />
            </div>}
            <dl className="mt-1 divide-y divide-border/60">
              <Row label="Winning / losing"><span className="inline-flex items-center gap-1"><Swatch color={slotColor(0, dark)} />{stats.wins}</span> <span className="text-secondary">/</span> <span className="inline-flex items-center gap-1"><Swatch color={slotColor(1, dark)} />{stats.losses}</span></Row>
              <Row label="P/L ratio" title="Average winning trade ÷ average losing trade">{p.plRatio !== undefined ? `${p.plRatio.toFixed(2)} : 1` : stats.wins ? 'no losses' : '—'}</Row>
              <Row label="Avg. holding time">{p.avgHoldMs !== undefined ? duration(p.avgHoldMs) : '—'}</Row>
              <Row label="Trades per week">{p.perWeek === undefined ? '—' : p.perWeek < 0.01 ? 'under 0.01' : p.perWeek.toFixed(2)}</Row>
              <Row label="Last traded">{lastAt ? new Date(lastAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—'}</Row>
            </dl>
          </div>

          {/* ------------------------------------------------------------- the charts */}
          {!stats.count ? (
            <p className="self-center rounded-xl border border-dashed border-border px-3 py-6 text-center text-xs text-secondary">No trades closed in this period. Last one: {lastAt ? new Date(lastAt).toLocaleDateString() : '—'}.</p>
          ) : (
            <div className="min-w-0 space-y-4">
              <div>
                <p className={H}>Return over time <span className={`ml-1 tabular-nums ${tone(p.returnPct)}`}>{pct(p.returnPct, 2)}</span></p>
                <div className="mt-1 h-40"><ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={p.bars} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
                    <XAxis dataKey="key" tickFormatter={key => barLabel(String(key), p.bucket)} minTickGap={28} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
                    <YAxis width={48} allowDecimals tickFormatter={v => `${(Number(v) * 100).toFixed(returnDigits)}%`} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
                    <ReferenceLine y={0} stroke={chrome.zero} />
                    <Tooltip content={<BarTip />} cursor={{ stroke: chrome.axis, strokeDasharray: '3 3' }} />
                    <Area dataKey="returnPct" type="monotone" stroke={slotColor(0, dark)} strokeWidth={2} fill={slotColor(0, dark)} fillOpacity={0.12} dot={false} activeDot={{ r: 4, stroke: chrome.surface, strokeWidth: 2 }} isAnimationActive={false} />
                  </ComposedChart>
                </ResponsiveContainer></div>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className={H}>Profit and loss by {p.bucket}</p>
                  <span className="flex gap-3 text-[11px] text-textMain"><span className="inline-flex items-center gap-1.5"><Swatch color={slotColor(0, dark)} />Profit</span><span className="inline-flex items-center gap-1.5"><Swatch color={slotColor(1, dark)} />Loss</span></span>
                </div>
                <div className="mt-1 h-40"><ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={p.bars} margin={{ top: 6, right: 8, left: 0, bottom: 0 }} barCategoryGap={2}>
                    <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
                    <XAxis dataKey="key" tickFormatter={key => barLabel(String(key), p.bucket)} minTickGap={28} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
                    <YAxis width={48} tickFormatter={v => f.axis(Number(v))} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
                    <ReferenceLine y={0} stroke={chrome.zero} />
                    <Tooltip content={<BarTip />} cursor={{ fill: chrome.grid, fillOpacity: 0.3 }} />
                    <Bar dataKey="pnl" radius={[4, 4, 4, 4]} maxBarSize={28} isAnimationActive={false}>
                      {p.bars.map(bar => <Cell key={bar.key} fill={slotColor(bar.pnl >= 0 ? 0 : 1, dark)} />)}
                    </Bar>
                  </ComposedChart>
                </ResponsiveContainer></div>
                <details className="mt-1 text-[11px] text-secondary">
                  <summary className="cursor-pointer font-semibold">Show as a table</summary>
                  <table className="mt-1 w-full text-left tabular-nums">
                    <thead><tr><th className="py-1 font-semibold">{p.bucket === 'day' ? 'Day' : p.bucket === 'week' ? 'Week of' : 'Month'}</th><th className="py-1 text-right font-semibold">Trades</th><th className="py-1 text-right font-semibold">Profit / loss</th><th className="py-1 text-right font-semibold">Return so far</th></tr></thead>
                    <tbody>{traded.map(bar => <tr key={bar.key} className="border-t border-border/60 text-textMain">
                      <td className="py-1">{barLabel(bar.key, p.bucket, true)}</td><td className="py-1 text-right">{bar.trades}</td>
                      <td className={`py-1 text-right ${tone(bar.pnl)}`}>{f.signed(bar.pnl)}</td><td className="py-1 text-right">{pct(bar.returnPct)}</td>
                    </tr>)}</tbody>
                  </table>
                </details>
              </div>

              {p.preference.length > 0 && <div>
                <p className={H}>Trading preference <span className="font-normal text-secondary">· share of the amount traded</span></p>
                <div className="mt-1 flex flex-wrap items-center gap-4">
                  <div className="relative h-32 w-32 shrink-0">
                    <ResponsiveContainer width="100%" height="100%"><PieChart>
                      <Pie data={p.preference} dataKey="volume" nameKey="asset" innerRadius="68%" outerRadius="100%" startAngle={90} endAngle={-270}
                        stroke={chrome.surface} strokeWidth={2} isAnimationActive={false}>
                        {p.preference.map(slice => <Cell key={slice.asset} fill={colorOf(slice.asset, slice.other)} />)}
                      </Pie>
                      <Tooltip content={({ active, payload }) => {
                        const slice = active ? payload?.[0]?.payload as { asset: string; volume: number; share: number } | undefined : undefined;
                        return slice ? <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg"><b className="text-textMain">{slice.asset}</b> <span className="text-secondary">{(slice.share * 100).toFixed(1)}% · {f.money(slice.volume)}</span></div> : null;
                      }} />
                    </PieChart></ResponsiveContainer>
                    <p className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-[10px] text-secondary"><b className="text-sm text-textMain tabular-nums">{f.axis(stats.volume)}</b>traded</p>
                  </div>
                  <ul className="w-full max-w-[14rem] flex-1 space-y-1 text-xs" aria-label="Trading preference">
                    {p.preference.map(slice => <li key={slice.asset} className="flex items-center justify-between gap-3">
                      <span className="inline-flex items-center gap-1.5 text-textMain"><Swatch color={colorOf(slice.asset, slice.other)} />{slice.asset}</span>
                      <span className="tabular-nums text-secondary">{Math.round(slice.share * 100)}%</span>
                    </li>)}
                  </ul>
                </div>
              </div>}
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export default ExchangePerformance;
