import React, { useMemo, useState } from 'react';
import { AlertTriangle, ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { rateSpikes, type BrokerStatement } from '../services/brokerStatementParser';
import InvestmentLogo from './InvestmentLogo';
import { moneyFormatters, slotColor } from './SeriesChart';

// Trades, ending positions and day-by-day borrowing for one statement, filtered together by
// symbol. Longs and shorts are shown as two groups on one scale so the sign is never the only cue.

const BOX = 'min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-sm';
const H = 'text-[11px] font-bold uppercase tracking-wider text-secondary';
const day = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00`);
const shortDate = (value: string) => day(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const qty = (value: number) => Math.abs(value).toLocaleString(undefined, { maximumFractionDigits: 4 });
const price = (value: number) => value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 });

// Logo lookups want "9992.HK" for a Hong Kong code such as 09992.
const logoSymbol = (symbol: string, exchange = '') => /^\d{4,6}$/.test(symbol) || /SEHK|HK/i.test(exchange) ? `${symbol.replace(/^0+/, '').padStart(4, '0')}.HK` : symbol;
const Logo: React.FC<{ symbol: string; name: string; exchange?: string; size?: string }> = ({ symbol, name, exchange, size = 'h-7 w-7' }) =>
  <InvestmentLogo investment={{ kind: 'Stocks', symbol: logoSymbol(symbol, exchange), name: name || symbol, color: '#64748b' }} className={`${size} shrink-0 rounded-lg !p-0.5 text-[10px]`} />;

const Pill: React.FC<{ active: boolean; onClick: () => void; children: React.ReactNode; title?: string }> = ({ active, onClick, children, title }) =>
  <button type="button" aria-pressed={active} title={title} onClick={onClick}
    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition ${active ? 'border-primary bg-primary text-white' : 'border-border bg-background text-secondary hover:border-primary/40 hover:text-textMain'}`}>{children}</button>;

export const StatementDetails: React.FC<{ statement: BrokerStatement; dark: boolean }> = ({ statement: s, dark }) => {
  const f = moneyFormatters(s.baseCurrency);
  const [symbol, setSymbol] = useState('');
  const [side, setSide] = useState<'all' | 'Buy' | 'Sell'>('all');
  const [allTrades, setAllTrades] = useState(false);
  const spikes = useMemo(() => rateSpikes([s]), [s]);

  // Every symbol in this statement, with its name and how often it appears.
  const symbols = useMemo(() => {
    const map = new Map<string, { symbol: string; name: string; exchange: string; count: number }>();
    const add = (sym: string, name: string, exchange = '') => { if (!sym) return; const e = map.get(sym) || { symbol: sym, name, exchange, count: 0 }; e.count += 1; if (!e.name || e.name === sym) e.name = name; map.set(sym, e); };
    s.positions.forEach(p => add(p.symbol, p.name, p.exchange));
    s.trades.forEach(t => add(t.symbol, t.name, t.exchange));
    s.borrowing.forEach(d => add(d.symbol, d.name));
    return [...map.values()].sort((a, b) => b.count - a.count || a.symbol.localeCompare(b.symbol));
  }, [s]);
  const active = symbols.some(x => x.symbol === symbol) ? symbol : '';
  const match = (sym: string) => !active || sym === active;

  const trades = s.trades.filter(t => match(t.symbol) && (side === 'all' || t.side === side));
  const positions = s.positions.filter(p => match(p.symbol));
  const longs = positions.filter(p => p.baseValue >= 0).sort((a, b) => b.baseValue - a.baseValue);
  const shorts = positions.filter(p => p.baseValue < 0).sort((a, b) => a.baseValue - b.baseValue);
  const scale = Math.max(1, ...s.positions.map(p => Math.abs(p.baseValue)));
  const borrowing = [...s.borrowing].filter(d => match(d.symbol)).sort((a, b) => b.date.localeCompare(a.date) || b.fee - a.fee);
  const longTotal = longs.reduce((sum, p) => sum + p.baseValue, 0), shortTotal = shorts.reduce((sum, p) => sum + p.baseValue, 0);
  const hasCost = positions.some(p => p.unrealizedPnl !== undefined);
  const unrealized = positions.reduce((sum, p) => sum + (p.unrealizedPnl ?? 0) * p.fxRate, 0);
  const tradeFees = trades.reduce((sum, t) => sum + (t.fee ?? 0), 0);
  const borrowFees = borrowing.reduce((sum, d) => sum + d.fee, 0);
  const nameOf = (sym: string) => symbols.find(x => x.symbol === sym)?.name || sym;

  if (!symbols.length) return null;
  return <div className="space-y-4">
    {/* One filter for all three sections */}
    <div className={BOX}>
      <div className="flex items-center justify-between gap-3"><p className={H}>Filter by symbol</p>{active && <button type="button" className="text-xs font-bold text-primary" onClick={() => setSymbol('')}>Clear</button>}</div>
      <div className="mt-2 flex gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible" role="group" aria-label="Symbol">
        <Pill active={!active} onClick={() => setSymbol('')}>All <span className="opacity-70">{symbols.length}</span></Pill>
        {symbols.map(x => <Pill key={x.symbol} active={active === x.symbol} title={x.name} onClick={() => setSymbol(active === x.symbol ? '' : x.symbol)}>
          <Logo symbol={x.symbol} name={x.name} exchange={x.exchange} size="h-4 w-4" />{x.symbol}
        </Pill>)}
      </div>
    </div>

    <div className="grid gap-4 lg:grid-cols-5">
      {/* Ending positions: longs and shorts on one shared scale */}
      <div className={`${BOX} lg:col-span-2`}>
        <p className={H}>Ending positions</p>
        <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
          <div><p className="text-secondary">Long</p><p className="font-bold tabular-nums text-textMain">{f.money(longTotal)}</p></div>
          <div><p className="text-secondary">Short</p><p className="font-bold tabular-nums text-textMain">{f.money(Math.abs(shortTotal))}</p></div>
          <div><p className="text-secondary">Net</p><p className="font-bold tabular-nums text-textMain">{f.money(longTotal + shortTotal)}</p></div>
        </div>
        {hasCost && <p className="mt-2 text-xs text-secondary">Unrealized profit on these holdings <b className={unrealized >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-300'}>{f.signed(unrealized)}</b> (value minus what they cost, as the broker reports).</p>}
        {[['Long', longs, slotColor(0, dark), ArrowUpRight], ['Short', shorts, slotColor(1, dark), ArrowDownRight]].map(([label, list, color, Icon]) => (list as typeof positions).length > 0 && <div key={label as string} className="mt-4">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-bold text-textMain"><Icon size={14} style={{ color: color as string }} />{label as string} · {(list as typeof positions).length}</p>
          <ul className="space-y-2.5">{(list as typeof positions).map(p => <li key={p.symbol + p.exchange} className="flex items-center gap-2.5">
            <Logo symbol={p.symbol} name={p.name} exchange={p.exchange} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="min-w-0 truncate"><b className="text-textMain">{p.symbol}</b> <span className="text-secondary">{qty(p.quantity)} @ {price(p.close)}{p.costPrice !== undefined ? ` · cost ${price(p.costPrice)}` : ''}</span>{p.unrealizedPnl !== undefined && <span className={`ml-1 font-semibold ${p.unrealizedPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-300'}`}>{p.unrealizedPnl >= 0 ? '+' : ''}{p.unrealizedPnl.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>}</span>
                <span className="shrink-0 font-bold tabular-nums text-textMain">{f.money(Math.abs(p.baseValue))}</span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-border/50"><div className="h-1.5 rounded-full" style={{ width: `${Math.abs(p.baseValue) / scale * 100}%`, background: color as string }} /></div>
            </div>
          </li>)}</ul>
        </div>)}
        {!positions.length && <p className="mt-3 text-xs text-secondary">{active ? `No ${active} position at the end of this statement.` : 'No positions.'}</p>}
      </div>

      {/* Trades */}
      <div className={`${BOX} lg:col-span-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><p className={H}>Trades</p><p className="mt-0.5 text-xs text-secondary">{trades.length} shown · {tradeFees.toFixed(2)} {s.trades[0]?.currency || ''} in fees</p></div>
          <div className="flex gap-1" role="group" aria-label="Side">{(['all', 'Buy', 'Sell'] as const).map(x => <Pill key={x} active={side === x} onClick={() => setSide(x)}>{x === 'all' ? 'All' : x}</Pill>)}</div>
        </div>
        {trades.length ? <><ul className="mt-3 divide-y divide-border">{(allTrades ? trades : trades.slice(0, 10)).map((t, i) => <li key={i} className="flex items-center gap-3 py-2">
          <Logo symbol={t.symbol} name={t.name} exchange={t.exchange} size="h-8 w-8" />
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 text-sm"><b className="text-textMain">{t.symbol}</b>
              <span className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] font-semibold text-textMain"><span className="h-1.5 w-1.5 rounded-full" style={{ background: slotColor(t.side === 'Buy' ? 0 : 1, dark) }} />{t.side}{t.effect ? ` to ${t.effect.toLowerCase()}` : ''}</span></p>
            <p className="truncate text-xs text-secondary">{t.date ? shortDate(t.date) : ''}{t.time ? ` · ${t.time.slice(0, 5)}` : ''} · {qty(t.quantity)} @ {price(t.price)}{t.exchange ? ` · ${t.exchange}` : ''}</p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-sm font-bold tabular-nums text-textMain">{t.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })} <span className="text-[11px] font-semibold text-secondary">{t.currency}</span></p>
            <p className="text-[11px] tabular-nums text-secondary">fee {t.fee?.toFixed(2) ?? '—'}</p>
          </div>
        </li>)}</ul>{trades.length > 10 && <button type="button" className="mt-2 w-full rounded-xl border border-border py-2 text-xs font-bold text-primary hover:bg-background" onClick={() => setAllTrades(v => !v)}>{allTrades ? 'Show fewer' : `Show all ${trades.length} trades`}</button>}</> : <p className="mt-3 text-xs text-secondary">No {side === 'all' ? '' : `${side.toLowerCase()} `}trades{active ? ` in ${active}` : ''}.</p>}
      </div>
    </div>

    {/* Borrowing, day by day */}
    {s.borrowing.length > 0 && <div className={BOX}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><p className={H}>Securities borrowing, day by day</p><p className="mt-0.5 text-xs text-secondary">{borrowing.length} position-days · {borrowFees.toFixed(2)} {s.borrowing[0]?.currency} in fees, newest first</p></div>
        {spikes.some(x => match(x.symbol)) && <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-600 dark:text-amber-400"><AlertTriangle size={13} />{spikes.filter(x => match(x.symbol)).length} expensive day{spikes.filter(x => match(x.symbol)).length === 1 ? '' : 's'}</span>}
      </div>
      <div className="mt-3 max-h-[28rem] overflow-auto rounded-xl border border-border">
        <table className="w-full min-w-[560px] text-left text-xs">
          <thead className="sticky top-0 bg-surface text-secondary"><tr>{['Date', 'Symbol', 'Shares', 'Price', 'Value', 'Rate a year', 'Fee', 'Month to date'].map((h, i) => <th key={h} className={`px-3 py-2 font-semibold ${i > 1 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
          <tbody className="tabular-nums text-textMain">{borrowing.map((d, i) => {
            const spike = spikes.some(x => x.date === d.date && x.symbol === d.symbol);
            return <tr key={i} className={`border-t border-border ${spike ? 'bg-amber-500/10' : ''}`}>
              <td className="whitespace-nowrap px-3 py-1.5">{shortDate(d.date)}</td>
              <td className="px-3 py-1.5"><span className="flex items-center gap-2"><Logo symbol={d.symbol} name={nameOf(d.symbol)} size="h-5 w-5" /><b>{d.symbol}</b></span></td>
              <td className="px-3 py-1.5 text-right">{qty(d.quantity)}</td>
              <td className="px-3 py-1.5 text-right">{price(d.price)}</td>
              <td className="px-3 py-1.5 text-right">{d.amount.toLocaleString()}</td>
              <td className={`px-3 py-1.5 text-right ${spike ? 'font-bold text-amber-700 dark:text-amber-300' : ''}`}>{spike && <AlertTriangle size={11} className="mr-1 inline" aria-label="Expensive to borrow" />}{d.rate}%</td>
              <td className="px-3 py-1.5 text-right">{d.fee.toFixed(2)}</td>
              <td className="px-3 py-1.5 text-right text-secondary">{d.monthToDate.toFixed(2)}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      {!borrowing.length && <p className="mt-2 text-xs text-secondary">No borrowing{active ? ` for ${active}` : ''}.</p>}
    </div>}
  </div>;
};
