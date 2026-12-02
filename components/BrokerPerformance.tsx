import React, { useMemo, useState } from 'react';
import { Bar, CartesianGrid, Cell, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, Search, TrendingDown, TrendingUp } from 'lucide-react';
import { BROKER_NAMES, closedTradeStats, closedTrades, missingMonths, performance, profitBridge, symbolActivity, symbolPerformance, type BrokerStatement, type ClosedTrade, type Convert, type Period, type SymbolPnl } from '../services/brokerStatementParser';
import InvestmentLogo from './InvestmentLogo';
import { Swatch, chartChrome, moneyFormatters, slotColor } from './SeriesChart';

// How the account did: profit after deposits, return, which months and stocks made or lost money,
// and where the result came from. Works for one account or all of them (converted by `convert`).

const BOX = 'min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-sm';
const H = 'text-[11px] font-bold uppercase tracking-wider text-secondary';
const monthName = (key: string) => new Date(`${key.slice(0, 7)}-01T00:00:00`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
const periodName = (key: string, period: Period) => period === 'year' ? key : monthName(key);
const pct = (value: number, digits = 1) => `${value > 0 ? '+' : ''}${(value * 100).toFixed(digits)}%`;
const tone = (value: number) => value > 0 ? 'text-emerald-600 dark:text-emerald-400' : value < 0 ? 'text-red-600 dark:text-red-300' : 'text-textMain';
const logoSymbol = (symbol: string) => /^\d{4,6}$/.test(symbol) ? `${symbol.replace(/^0+/, '').padStart(4, '0')}.HK` : symbol;

const Toggle: React.FC<{ value: string; options: Array<[string, string]>; onChange: (value: string) => void; label: string }> = ({ value, options, onChange, label }) =>
  <div className="flex gap-1 rounded-full border border-border bg-background p-0.5" role="group" aria-label={label}>
    {options.map(([id, text]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)} className={`rounded-full px-3 py-1 text-xs font-bold ${value === id ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}>{text}</button>)}
  </div>;

export const BrokerPerformance: React.FC<{ statements: BrokerStatement[]; currency: string; convert?: Convert; dark: boolean; title?: string }> = ({ statements, currency, convert, dark, title = 'Performance' }) => {
  const f = moneyFormatters(currency);
  const [period, setPeriod] = useState<'month' | 'year'>('month');
  const [year, setYear] = useState('all');
  const years = useMemo(() => [...new Set(statements.map(s => s.endDate.slice(0, 4)))].sort(), [statements]);
  const inScope = useMemo(() => statements.filter(s => year === 'all' || s.endDate.startsWith(year)), [statements, year]);
  const rows = useMemo(() => performance(inScope, period, convert), [inScope, period, convert]);
  const months = useMemo(() => period === 'month' ? rows : performance(inScope, 'month', convert), [rows, inScope, period, convert]);
  const stocks = useMemo(() => symbolPerformance(inScope, convert, period), [inScope, convert, period]);
  const bridge = useMemo(() => profitBridge(inScope, convert), [inScope, convert]);
  const gaps = useMemo(() => missingMonths(inScope), [inScope]);
  const closed = useMemo(() => closedTrades(inScope, convert), [inScope, convert]);
  const closedStats = useMemo(() => closedTradeStats(closed), [closed]);
  const chrome = chartChrome(dark);

  if (!rows.length) return null;
  const pnl = rows.reduce((s, r) => s + r.pnl, 0);
  const deposits = rows.reduce((s, r) => s + r.deposits, 0);
  const growth = months.reduce((g, r) => g * (1 + r.returnPct), 1) - 1;
  const up = months.filter(r => r.pnl > 0).length, down = months.filter(r => r.pnl < 0).length;
  const best = [...months].sort((a, b) => b.pnl - a.pnl)[0], worst = [...months].sort((a, b) => a.pnl - b.pnl)[0];
  const winners = stocks.filter(s => s.pnl > 0), losers = stocks.filter(s => s.pnl < 0);
  const grossWin = winners.reduce((s, x) => s + x.pnl, 0), grossLoss = -losers.reduce((s, x) => s + x.pnl, 0);
  const stockPeriods = stocks.reduce((s, x) => s + x.periods, 0), stockWins = stocks.reduce((s, x) => s + x.wins, 0);
  let running = 0;
  const chart = rows.map(r => ({ key: r.key, pnl: r.pnl, cumulative: (running += r.pnl) }));
  const bridgeRows = ([['Stocks bought & sold', bridge.stocks], ['Trading fees', bridge.tradingFees], ['Borrowing interest paid', bridge.borrowingPaid], ['Margin interest', bridge.marginInterest], ['Dividends', bridge.dividends], ['Coupons & rebates', bridge.coupons], ['ADR fees, GST & dividend fees', bridge.otherFees], ['Corporate actions (cash)', bridge.corporate], ['Currency & other', bridge.currency]] as Array<[string, number]>).filter(([, v]) => Math.abs(v) > 0.005);
  const bridgeMax = Math.max(1, ...bridgeRows.map(([, v]) => Math.abs(v)));
  const stockMax = Math.max(1, ...stocks.map(s => Math.abs(s.pnl)));
  const shown = [...winners.slice(0, 6), ...losers.slice(-6)];

  return <div className="space-y-4">
    <div className={BOX}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><p className={H}>{title}</p><p className="mt-0.5 text-xs text-secondary">Profit after the money you put in or took out, from {inScope.length} statement{inScope.length === 1 ? '' : 's'}. Amounts in {currency}.</p></div>
        <Toggle label="Group by" value={period} onChange={v => setPeriod(v as 'month' | 'year')} options={[['month', 'Month'], ['year', 'Year']]} />
      </div>
      {years.length > 1 && <div className="mt-3 flex gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label="Year">
        {['all', ...years].map(y => <button key={y} type="button" aria-pressed={year === y} onClick={() => setYear(y)} className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold ${year === y ? 'border-primary bg-primary text-white' : 'border-border bg-background text-secondary hover:text-textMain'}`}>{y === 'all' ? 'All years' : y}</button>)}
      </div>}
      {rows.some(r => r.spans.length) && <p className="mt-3 flex items-start gap-2 rounded-xl border border-border bg-background px-3 py-2 text-xs text-secondary"><AlertTriangle size={14} className="mt-0.5 shrink-0" />{[...new Set(rows.flatMap(r => r.spans))].join(', ')}: a statement covering several months has one start and end value, so its whole result is shown in the {period} it ends in. Monthly statements give a month-by-month split.</p>}
      {gaps.length > 0 && <p className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200"><AlertTriangle size={14} className="mt-0.5 shrink-0" />No statement for {gaps.map(monthName).join(', ')}: profit in {gaps.length === 1 ? 'that month is' : 'those months is'} missing. Upload {gaps.length === 1 ? 'it' : 'them'} for the full picture.</p>}

      <dl className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-background p-3"><dt className="text-[11px] font-semibold text-secondary">Profit / loss</dt><dd className={`mt-0.5 text-lg font-extrabold tabular-nums ${tone(pnl)}`}>{f.signed(pnl)}</dd><dd className="text-[11px] text-secondary">Return {pct(growth)} (time-weighted)</dd></div>
        <div className="rounded-xl border border-border bg-background p-3"><dt className="text-[11px] font-semibold text-secondary">Net deposits</dt><dd className="mt-0.5 text-lg font-extrabold tabular-nums text-textMain">{f.signed(deposits)}</dd><dd className="text-[11px] text-secondary">Value {f.money(rows[0].startNav)} → {f.money(rows.at(-1)!.endNav)}</dd></div>
        <div className="rounded-xl border border-border bg-background p-3"><dt className="text-[11px] font-semibold text-secondary">Months up</dt><dd className="mt-0.5 text-lg font-extrabold tabular-nums text-textMain">{up} of {up + down}</dd><dd className="text-[11px] text-secondary">{up + down ? `${Math.round(up / (up + down) * 100)}% winning months` : '—'}</dd></div>
        <div className="rounded-xl border border-border bg-background p-3"><dt className="text-[11px] font-semibold text-secondary">Best / worst month</dt><dd className="mt-0.5 text-sm font-extrabold tabular-nums"><span className={tone(best.pnl)}>{f.signed(best.pnl)}</span> <span className="text-[11px] font-semibold text-secondary">{monthName(best.key)}</span></dd><dd className="text-sm font-extrabold tabular-nums"><span className={tone(worst.pnl)}>{f.signed(worst.pnl)}</span> <span className="text-[11px] font-semibold text-secondary">{monthName(worst.key)}</span></dd></div>
      </dl>

      <div className="mt-4 grid gap-5 lg:grid-cols-5">
        <div className="min-w-0 lg:col-span-3">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs"><span className="inline-flex items-center gap-1.5 text-textMain"><Swatch color={slotColor(0, dark)} />Profit</span><span className="inline-flex items-center gap-1.5 text-textMain"><Swatch color={slotColor(1, dark)} />Loss</span><span className="inline-flex items-center gap-1.5 text-textMain"><span className="h-0.5 w-3 rounded" style={{ background: chrome.axis }} />Running total</span></div>
          <div className="mt-2 h-60"><ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chart} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
              <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
              <XAxis dataKey="key" tickFormatter={k => periodName(String(k), period)} minTickGap={24} tick={{ fontSize: 11, fill: chrome.axis }} tickLine={false} axisLine={false} />
              <YAxis width={76} tickFormatter={f.axis} tick={{ fontSize: 11, fill: chrome.axis }} tickLine={false} axisLine={false} domain={[(min: number) => Math.min(0, min), (max: number) => Math.max(0, max)]} />
              <Tooltip cursor={{ fill: chrome.grid, fillOpacity: 0.3 }} content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                const r = rows.find(x => x.key === label);
                return <div className="min-w-[190px] rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg">
                  <p className="mb-1 font-semibold text-secondary">{periodName(String(label), period)}{r && !r.complete ? ' · partial' : ''}</p>
                  {r && <>
                    <p className="flex justify-between gap-4"><span className="text-textMain">Profit / loss</span><b className={`tabular-nums ${tone(r.pnl)}`}>{f.signed(r.pnl)}</b></p>
                    <p className="flex justify-between gap-4"><span className="text-textMain">Return</span><b className="tabular-nums text-textMain">{pct(r.returnPct, 2)}</b></p>
                    <p className="flex justify-between gap-4"><span className="text-textMain">Net deposits</span><span className="tabular-nums text-textMain">{f.signed(r.deposits)}</span></p>
                  </>}
                  <p className="flex justify-between gap-4"><span className="text-textMain">Running total</span><span className="tabular-nums text-textMain">{f.signed(Number(payload.find(p => p.dataKey === 'cumulative')?.value ?? 0))}</span></p>
                </div>;
              }} />
              <Bar dataKey="pnl" name="Profit / loss" radius={[4, 4, 4, 4]} maxBarSize={48} isAnimationActive={false}>
                {chart.map(r => <Cell key={r.key} fill={slotColor(r.pnl >= 0 ? 0 : 1, dark)} />)}
              </Bar>
              <Line dataKey="cumulative" name="Running total" type="monotone" stroke={chrome.axis} strokeWidth={2} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer></div>
        </div>
        <div className="min-w-0 lg:col-span-2">
          <p className="text-xs font-bold text-textMain">Where the result came from</p>
          <ul className="mt-2 space-y-2">{bridgeRows.map(([label, value]) => <li key={label} className="text-xs">
            <div className="flex items-baseline justify-between gap-2"><span className="text-textMain">{label}</span><span className={`tabular-nums font-semibold ${tone(value)}`}>{f.signed(value)}</span></div>
            <div className="relative mt-1 h-1.5 rounded-full bg-border/50"><span className="absolute top-0 h-1.5 rounded-full" style={{ left: value < 0 ? `${50 - Math.abs(value) / bridgeMax * 50}%` : '50%', width: `${Math.abs(value) / bridgeMax * 50}%`, background: slotColor(value < 0 ? 1 : 0, dark) }} /><span className="absolute left-1/2 top-[-2px] h-2.5 w-px bg-secondary/60" /></div>
          </li>)}</ul>
          <p className="mt-2 text-[11px] text-secondary">“Currency &amp; other” is mostly exchange-rate moves on cash held in other currencies.</p>
        </div>
      </div>
    </div>

    {stocks.length > 0 && <div className={BOX}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><p className={H}>Stocks: winners and losers</p><p className="mt-0.5 text-xs text-secondary">Per stock over these statements: change in its holding + sales − purchases − its fees and borrowing + its dividends.</p></div>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-background p-3"><dt className="text-[11px] font-semibold text-secondary">Stocks in profit</dt><dd className="mt-0.5 text-lg font-extrabold tabular-nums text-textMain">{winners.length} of {stocks.length}</dd><dd className="text-[11px] text-secondary">{stocks.length ? `${Math.round(winners.length / stocks.length * 100)}% win rate` : ''}</dd></div>
        <div className="rounded-xl border border-border bg-background p-3"><dt className="text-[11px] font-semibold text-secondary">Winning {period}s per stock</dt><dd className="mt-0.5 text-lg font-extrabold tabular-nums text-textMain">{stockPeriods ? `${Math.round(stockWins / stockPeriods * 100)}%` : '—'}</dd><dd className="text-[11px] text-secondary">{stockWins} of {stockPeriods} stock-{period}s</dd></div>
        <div className="rounded-xl border border-border bg-background p-3"><dt className="text-[11px] font-semibold text-secondary">Profit factor</dt><dd className="mt-0.5 text-lg font-extrabold tabular-nums text-textMain">{grossLoss ? (grossWin / grossLoss).toFixed(2) : '—'}</dd><dd className="text-[11px] text-secondary">Gains {f.money(grossWin)} ÷ losses {f.money(grossLoss)}</dd></div>
        <div className="rounded-xl border border-border bg-background p-3"><dt className="text-[11px] font-semibold text-secondary">Average win / loss</dt><dd className="mt-0.5 text-sm font-extrabold tabular-nums"><span className={tone(1)}>{winners.length ? f.signed(grossWin / winners.length) : '—'}</span></dd><dd className="text-sm font-extrabold tabular-nums"><span className={tone(-1)}>{losers.length ? f.signed(-grossLoss / losers.length) : '—'}</span></dd></div>
      </dl>
      <div className="mt-4 grid gap-5 lg:grid-cols-2">
        {([['Biggest winners', winners.slice(0, 6), TrendingUp], ['Biggest losers', [...losers].reverse().slice(0, 6), TrendingDown]] as const).map(([label, list, Icon]) => <div key={label} className="min-w-0">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-bold text-textMain"><Icon size={14} style={{ color: slotColor(label === 'Biggest winners' ? 0 : 1, dark) }} />{label}</p>
          {list.length ? <ul className="space-y-1">{list.map(s => <StockRow key={s.symbol} stock={s} max={stockMax} statements={inScope} convert={convert} currency={currency} period={period} dark={dark} />)}</ul> : <p className="text-xs text-secondary">None.</p>}
        </div>)}
      </div>
      {stocks.length > shown.length && <AllStocks stocks={stocks} statements={inScope} convert={convert} currency={currency} period={period} dark={dark} />}
      <p className="mt-3 text-[11px] text-secondary">Shares you held before your first uploaded statement count from their value at that statement's start, not what you paid.{stocks.some(s => s.members) ? ' Stocks joined by an arrow were one company that changed through a corporate action (merger, spin-off or split), so they are counted together, with any cash it paid.' : ''}</p>
    </div>}

    {closedStats.count > 0 && <ClosedTrades stats={closedStats} trades={closed} currency={currency} dark={dark} />}

    <div className={BOX}>
      <p className={H}>{period === 'month' ? 'Month' : 'Year'} by {period}</p>
      <div className="mt-3 max-h-[26rem] overflow-auto rounded-xl border border-border"><table className="w-full min-w-[520px] text-left text-xs">
        <thead className="sticky top-0 bg-surface text-secondary"><tr>{[period === 'month' ? 'Month' : 'Year', 'Start value', 'Net deposits', 'End value', 'Profit / loss', 'Return'].map((h, i) => <th key={h} className={`px-3 py-2 font-semibold ${i ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
        <tbody className="tabular-nums text-textMain">{[...rows].reverse().map(r => <tr key={r.key} className="border-t border-border">
          <td className="whitespace-nowrap px-3 py-1.5">{periodName(r.key, period)}{r.spans.length > 0 && <span className="ml-1.5 text-[10px] text-secondary">({r.spans.join(', ')})</span>}{!r.complete && <span className="ml-1.5 rounded bg-amber-500/15 px-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300">partial</span>}</td>
          <td className="px-3 py-1.5 text-right">{f.money(r.startNav)}</td><td className="px-3 py-1.5 text-right">{r.deposits ? f.signed(r.deposits) : '—'}</td><td className="px-3 py-1.5 text-right">{f.money(r.endNav)}</td>
          <td className={`px-3 py-1.5 text-right font-bold ${tone(r.pnl)}`}>{f.signed(r.pnl)}</td><td className={`px-3 py-1.5 text-right ${tone(r.returnPct)}`}>{pct(r.returnPct, 2)}</td>
        </tr>)}</tbody>
      </table></div>
    </div>
  </div>;
};

type SortKey = 'date' | 'symbol' | 'quantity' | 'price' | 'value';
// Every closing trade with the broker's own realized profit (Tiger: FIFO, after fees).
const ClosedTrades: React.FC<{ stats: ReturnType<typeof closedTradeStats>; trades: ClosedTrade[]; currency: string; dark: boolean }> = ({ stats: c, trades, currency, dark }) => {
  const f = moneyFormatters(currency);
  const [open, setOpen] = useState(false);
  const tile = (label: string, value: React.ReactNode, note?: React.ReactNode) => <div className="rounded-xl border border-border bg-background p-3"><dt className="text-[11px] font-semibold text-secondary">{label}</dt><dd className="mt-0.5 text-lg font-extrabold tabular-nums text-textMain">{value}</dd>{note && <dd className="text-[11px] text-secondary">{note}</dd>}</div>;
  const trade = (t: ClosedTrade | null) => t ? <><span className={tone(t.value)}>{f.signed(t.value)}</span> <span className="text-[11px] font-semibold text-secondary">{t.symbol} · {t.date}</span></> : '—';
  const max = Math.max(1, ...trades.map(t => Math.abs(t.value)));
  // Table filters: search, result, broker, side; any column header sorts.
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<'all' | 'win' | 'loss'>('all');
  const [broker, setBroker] = useState<'all' | ClosedTrade['broker']>('all');
  const [side, setSide] = useState<'all' | 'Buy' | 'Sell'>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'value', dir: -1 });
  const brokers = Array.from(new Set(trades.map(t => t.broker))) as Array<ClosedTrade['broker']>;
  const q = query.trim().toLowerCase();
  const shown = trades.filter(t => (!q || `${t.symbol} ${t.name}`.toLowerCase().includes(q))
    && (result === 'all' || (result === 'win' ? t.value > 0.005 : t.value < -0.005))
    && (broker === 'all' || t.broker === broker) && (side === 'all' || t.side === side));
  const sortValue = (t: ClosedTrade): string | number => sort.key === 'date' ? `${t.date} ${t.time}` : sort.key === 'symbol' ? t.symbol : t[sort.key];
  const sorted = [...shown].sort((a, b) => { const x = sortValue(a), y = sortValue(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
  const total = shown.reduce((sum, t) => sum + t.value, 0);
  const wins = shown.filter(t => t.value > 0.005).length, losses = shown.filter(t => t.value < -0.005).length;
  const header = (key: SortKey, label: string, right = false) => {
    const active = sort.key === key;
    const Icon = !active ? ArrowUpDown : sort.dir === 1 ? ArrowUp : ArrowDown;
    return <th className={`px-3 py-2 font-semibold ${right ? 'text-right' : ''}`} aria-sort={active ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={() => setSort(cur => ({ key, dir: cur.key === key ? (cur.dir === 1 ? -1 : 1) : key === 'date' || key === 'symbol' ? 1 : -1 }))}
        className={`inline-flex items-center gap-1 hover:text-textMain ${active ? 'text-textMain' : ''}`}>{label}<Icon size={11} className={active ? '' : 'opacity-40'} /></button>
    </th>;
  };
  const pills = <T extends string>(value: T, set: (v: T) => void, options: Array<[T, string]>, label: string) =>
    <div className="flex gap-1 rounded-full border border-border bg-background p-0.5" role="group" aria-label={label}>
      {options.map(([id, text]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => set(id)} className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${value === id ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}>{text}</button>)}
    </div>;
  return <div className={BOX}>
    <p className={H}>Closed trades</p>
    <p className="mt-0.5 text-xs text-secondary">Each trade that closed a position and its profit after fees, matched first-in first-out. Tiger prints this figure; for moomoo it is worked out from the trades{trades.some(t => t.source === 'matched') ? ', with shares held before your first statement valued at its starting price' : ''}.</p>
    <dl className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {tile('Win rate', `${Math.round(c.winRate * 100)}%`, `${c.wins} won · ${c.losses} lost${c.flat ? ` · ${c.flat} even` : ''} of ${c.count}`)}
      {tile('Profit factor', c.profitFactor === null ? '—' : c.profitFactor.toFixed(2), `Won ${f.money(c.grossWin)} ÷ lost ${f.money(c.grossLoss)}`)}
      {tile('Average win / loss', <><span className={tone(1)}>{f.signed(c.avgWin)}</span> <span className="text-secondary">/</span> <span className={tone(-1)}>{f.signed(c.avgLoss)}</span></>, c.avgLoss ? `A win is ${(c.avgWin / -c.avgLoss).toFixed(2)}× a loss` : undefined)}
      {tile('Per trade', <span className={tone(c.expectancy)}>{f.signed(c.expectancy)}</span>, `Total ${f.signed(c.total)}`)}
    </dl>
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      <div className="rounded-xl border border-border bg-background p-3 text-sm font-bold tabular-nums"><p className="text-[11px] font-semibold text-secondary">Best trade</p>{trade(c.best)}</div>
      <div className="rounded-xl border border-border bg-background p-3 text-sm font-bold tabular-nums"><p className="text-[11px] font-semibold text-secondary">Worst trade</p>{trade(c.worst)}</div>
    </div>
    <button type="button" onClick={() => setOpen(v => !v)} className="mt-3 text-xs font-bold text-primary">{open ? 'Hide' : 'Show'} all {trades.length} closed trades</button>
    {open && <div className="mt-2 rounded-xl border border-border">
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-2">
        <label className="relative min-w-[10rem] flex-1"><Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-secondary" /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search stock" aria-label="Search closed trades" className="w-full rounded-lg border border-border bg-background py-1.5 pl-8 pr-2 text-xs text-textMain" /></label>
        {pills(result, setResult, [['all', 'All'], ['win', 'Wins'], ['loss', 'Losses']], 'Result')}
        {pills(side, setSide, [['all', 'Both'], ['Sell', 'Sells'], ['Buy', 'Covers']], 'Side')}
        {brokers.length > 1 && pills(broker, setBroker, [['all', 'All brokers'], ...brokers.map(b => [b, BROKER_NAMES[b]] as [ClosedTrade['broker'], string])], 'Broker')}
      </div>
      <p className="px-3 pt-2 text-[11px] text-secondary">{shown.length} of {trades.length} trades · {wins} won · {losses} lost · total <b className={tone(total)}>{f.signed(total)}</b></p>
      <div className="max-h-96 overflow-auto"><table className="w-full min-w-[520px] text-left text-xs">
        <thead className="sticky top-0 bg-surface text-secondary"><tr>{header('date', 'Date')}{header('symbol', 'Stock')}{header('quantity', 'Shares', true)}{header('price', 'Price', true)}{header('value', 'Profit / loss', true)}<th className="px-3 py-2" /></tr></thead>
        <tbody className="tabular-nums text-textMain">{sorted.map((t, i) => <tr key={i} className="border-t border-border">
          <td className="whitespace-nowrap px-3 py-1.5">{t.date}</td>
          <td className="px-3 py-1.5" title={t.name}><span className="flex items-center gap-2"><InvestmentLogo investment={{ kind: 'Stocks', symbol: logoSymbol(t.symbol), name: t.name || t.symbol, color: '#64748b' }} className="h-5 w-5 shrink-0 rounded-md !p-0.5 text-[8px]" /><b>{t.symbol}</b><span className="text-secondary">· {t.side === 'Buy' ? 'cover' : 'sell'} · {BROKER_NAMES[t.broker]}</span></span></td>
          <td className="px-3 py-1.5 text-right">{t.quantity}</td><td className="px-3 py-1.5 text-right">{t.price}</td>
          <td className={`px-3 py-1.5 text-right font-bold ${tone(t.value)}`}>{f.signed(t.value)}</td>
          <td className="w-28 px-3 py-1.5"><div className="h-1.5 rounded-full bg-border/50"><div className="h-1.5 rounded-full" style={{ width: `${Math.abs(t.value) / max * 100}%`, background: slotColor(t.value >= 0 ? 0 : 1, dark) }} /></div></td>
        </tr>)}{!sorted.length && <tr><td colSpan={6} className="px-3 py-4 text-center text-secondary">No closed trades match these filters.</td></tr>}</tbody>
      </table></div>
    </div>}
  </div>;
};

// One stock in the winners-and-losers style; tap it to see the months and trades behind its W/L.
const StockRow: React.FC<{ stock: SymbolPnl; max: number; statements: BrokerStatement[]; convert?: Convert; currency: string; period: Period; dark: boolean }> = ({ stock: s, max, statements, convert, currency, period, dark }) => {
  const f = moneyFormatters(currency);
  const [open, setOpen] = useState(false);
  const activity = useMemo(() => open ? symbolActivity(statements, s.members ?? [s.symbol], convert, period) : null, [open, statements, s, convert, period]);
  return <li className="rounded-xl">
    <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)} className="flex w-full items-center gap-2.5 rounded-xl px-1.5 py-1.5 text-left hover:bg-background">
      <InvestmentLogo investment={{ kind: 'Stocks', symbol: logoSymbol(s.members?.[0] ?? s.symbol), name: s.name || s.symbol, color: '#64748b' }} className="h-8 w-8 shrink-0 rounded-lg !p-0.5 text-[10px]" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2 text-xs"><span className="min-w-0 truncate" title={s.name}><b className="text-textMain">{s.symbol}</b> <span className="text-secondary">{s.members ? 'corporate action · ' : `${s.name !== s.symbol ? `${s.name} · ` : ''}`}{s.wins}W · {s.losses}L · {s.trades} trade{s.trades === 1 ? '' : 's'}</span></span><span className={`shrink-0 font-bold tabular-nums ${tone(s.pnl)}`}>{f.signed(s.pnl)}</span></div>
        <div className="mt-1 h-1.5 rounded-full bg-border/50"><div className="h-1.5 rounded-full" style={{ width: `${Math.abs(s.pnl) / max * 100}%`, background: slotColor(s.pnl >= 0 ? 0 : 1, dark) }} /></div>
      </div>
      <ChevronDown size={14} className={`shrink-0 text-secondary transition-transform ${open ? 'rotate-180' : ''}`} />
    </button>
    {open && activity && <div className="mb-2 ml-11 mr-1 mt-1 space-y-3 rounded-xl border border-border bg-background p-3 text-xs">
      <div>
        <p className="mb-1.5 font-semibold text-secondary">By {period}: {s.wins} winning, {s.losses} losing</p>
        <div className="flex flex-wrap gap-1.5">{activity.periods.map(p => <span key={p.key} className={`rounded-full border px-2 py-0.5 tabular-nums ${p.pnl >= 0 ? 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300' : 'border-red-500/40 text-red-700 dark:text-red-300'}`}>{period === 'year' ? p.key : monthName(p.key)} {f.signed(p.pnl)}</span>)}</div>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-5">
        {([['Bought & sold', s.trading], ['Fees', -s.fees], ['Borrowing', -s.borrow], ['Dividends', s.dividends], ['Corporate cash', s.corporate]] as Array<[string, number]>).filter(([, v]) => Math.abs(v) > 0.005).map(([k, v]) => <div key={k}><dt className="text-secondary">{k}</dt><dd className={`font-semibold tabular-nums ${tone(k === 'Fees' || k === 'Borrowing' ? -v : v)}`}>{k === 'Fees' || k === 'Borrowing' ? f.money(v) : f.signed(v)}</dd></div>)}
      </dl>
      {activity.trades.length ? <div className="max-h-72 overflow-auto rounded-lg border border-border"><table className="w-full min-w-[520px] text-left">
        <thead className="sticky top-0 bg-surface text-secondary"><tr>{['Date', 'Trade', 'Shares', 'Price', 'Amount', 'Fee', 'Profit / loss'].map((h, i) => <th key={h} className={`px-2 py-1.5 font-semibold ${i >= 2 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
        <tbody className="tabular-nums text-textMain">{activity.trades.map((t, i) => <tr key={i} className="border-t border-border">
          <td className="whitespace-nowrap px-2 py-1">{t.date}</td>
          <td className="whitespace-nowrap px-2 py-1"><span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full" style={{ background: slotColor(t.side === 'Buy' ? 0 : 1, dark) }} />{t.side}{t.effect ? ` to ${t.effect.toLowerCase()}` : ''}{s.members ? ` · ${t.symbol}` : ''}</span> <span className="text-secondary">· {BROKER_NAMES[t.broker]}</span></td>
          <td className="px-2 py-1 text-right">{t.quantity}</td><td className="px-2 py-1 text-right">{t.price}</td>
          <td className="px-2 py-1 text-right">{f.money(t.value)}</td><td className="px-2 py-1 text-right text-secondary">{f.money(t.feeValue)}</td>
          <td className={`px-2 py-1 text-right font-semibold ${t.realized === null ? 'text-secondary' : tone(t.realized)}`} title={t.source === 'matched' ? 'Worked out first-in first-out' : t.source === 'broker' ? 'As the broker reports it' : 'Opening trade'}>{t.realized === null ? '—' : f.signed(t.realized)}</td>
        </tr>)}</tbody>
      </table></div> : <p className="text-secondary">No trades in these statements; the result is the change in the value of shares held.</p>}
    </div>}
  </li>;
};

// Every stock, searchable, in the same style as the winners and losers.
const AllStocks: React.FC<{ stocks: SymbolPnl[]; statements: BrokerStatement[]; convert?: Convert; currency: string; period: Period; dark: boolean }> = ({ stocks, statements, convert, currency, period, dark }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const list = stocks.filter(s => !q || `${s.symbol} ${s.name} ${(s.members || []).join(' ')}`.toLowerCase().includes(q));
  const max = Math.max(1, ...stocks.map(s => Math.abs(s.pnl)));
  return <div className="mt-4 rounded-xl border border-border">
    <div className="flex flex-wrap items-center justify-between gap-2 p-3">
      <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open} className="inline-flex items-center gap-1.5 text-xs font-bold text-primary"><ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />All {stocks.length} stocks</button>
      {open && <label className="relative w-full sm:w-64"><Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-secondary" /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search symbol or company" aria-label="Search stocks" className="w-full rounded-lg border border-border bg-background py-1.5 pl-8 pr-2 text-xs text-textMain" /></label>}
    </div>
    {open && <ul className="max-h-[32rem] space-y-1 overflow-auto px-2 pb-2">
      {list.map(s => <StockRow key={s.symbol} stock={s} max={max} statements={statements} convert={convert} currency={currency} period={period} dark={dark} />)}
      {!list.length && <li className="p-3 text-xs text-secondary">No stock matches “{query}”.</li>}
    </ul>}
  </div>;
};
