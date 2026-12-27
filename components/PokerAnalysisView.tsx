import React, { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, CalendarDays, CalendarRange, CheckCircle2, Clock, Coins, Crosshair, DollarSign, Flag, Gauge, Info, Medal, Percent, Repeat, Search, Timer, Trophy, Upload, Users, Wallet } from 'lucide-react';
import type { PokerMttTournament } from '../types';
import { analyzeTournaments, type Breakdown, type Insight, type SegmentRow } from '../services/pokerAnalysisService';

// Poker > Analysis: what the tournament results say - where money is won and lost, how deep you
// go, and takeaways. Results only: decision-by-decision review needs hand histories.

const BOX = 'min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-sm';
const BAR_COLOR = { light: '#8b5cf6', dark: '#a78bfa' };
const usd = (value: number) => `${value < 0 ? '-' : ''}$${Math.abs(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signedUsd = (value: number) => `${value > 0 ? '+' : ''}${usd(value)}`;
const pct = (value?: number, signed = true) => (value === undefined ? '-' : `${signed && value > 0 ? '+' : ''}${(value * 100).toFixed(0)}%`);
const tone = (value: number) => (value > 0 ? 'text-emerald-500' : value < 0 ? 'text-red-500' : 'text-textMain');

const Tile: React.FC<{ label: string; value: string; note?: string; valueTone?: string; Icon?: React.ElementType }> = ({ label, value, note, valueTone = 'text-textMain', Icon }) => (
  <div className="min-w-0 rounded-2xl border border-border bg-background p-4">
    <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-secondary">{Icon && <Icon size={13} className="shrink-0 text-primary" aria-hidden />}{label}</p>
    <p className={`mt-2 break-words text-lg font-extrabold tabular-nums sm:text-xl ${valueTone}`}>{value}</p>
    {note && <p className="mt-1 text-[11px] text-secondary">{note}</p>}
  </div>
);

const INSIGHT_STYLE: Record<Insight['tone'], { Icon: React.ElementType; className: string }> = {
  good: { Icon: CheckCircle2, className: 'text-emerald-500' },
  bad: { Icon: AlertTriangle, className: 'text-amber-500' },
  neutral: { Icon: Info, className: 'text-secondary' },
};

// ROI as a bar either side of zero, capped at +/-100% so one outlier doesn't flatten the rest.
const RoiBar: React.FC<{ roi?: number }> = ({ roi }) => {
  if (roi === undefined) return null;
  const width = Math.min(1, Math.abs(roi)) * 50;
  return (
    <div className="relative hidden h-1.5 w-full rounded-full bg-background sm:block" aria-hidden>
      <div className="absolute inset-y-0 left-1/2 w-px bg-border" />
      <div className={`absolute inset-y-0 rounded-full ${roi >= 0 ? 'bg-emerald-500' : 'bg-red-500'}`} style={roi >= 0 ? { left: '50%', width: `${width}%` } : { right: '50%', width: `${width}%` }} />
    </div>
  );
};

const BREAKDOWN_ICON: Record<string, React.ElementType> = {
  format: Crosshair, speed: Timer, buyin: DollarSign, bullets: Repeat, time: Clock, day: CalendarDays, field: Users, month: CalendarRange, event: Trophy,
};
type SortKey = 'count' | 'itmRate' | 'profit' | 'roi';
const COLUMNS: { key: SortKey; label: string }[] = [{ key: 'count', label: 'Events' }, { key: 'itmRate', label: 'ITM' }, { key: 'profit', label: 'Profit' }, { key: 'roi', label: 'ROI' }];

// One breakdown as a table. Column headers sort; the event table also searches and can hide
// events played only once or twice.
const BreakdownCard: React.FC<{ breakdown: Breakdown; limit?: number; className?: string; searchable?: boolean }> = ({ breakdown, limit, className = '', searchable }) => {
  const [showAll, setShowAll] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean } | null>(null);
  const [query, setQuery] = useState('');
  const [minEvents, setMinEvents] = useState(1);
  const filtered = breakdown.rows.filter(row => row.count >= minEvents && (!query || row.label.toLowerCase().includes(query.trim().toLowerCase())));
  const sorted = sort ? [...filtered].sort((a: SegmentRow, b: SegmentRow) => {
    const x = a[sort.key] ?? -Infinity, y = b[sort.key] ?? -Infinity;
    return (sort.desc ? y - x : x - y) || b.count - a.count;
  }) : filtered;
  const rows = limit && !showAll ? sorted.slice(0, limit) : sorted;
  if (breakdown.rows.length === 0) return null;
  const Icon = BREAKDOWN_ICON[breakdown.id] || Trophy;
  const toggle = (key: SortKey) => setSort(current => (current?.key === key ? (current.desc ? { key, desc: false } : null) : { key, desc: true }));
  return (
    <div className={`${BOX} ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="flex items-center gap-1.5 text-sm font-bold text-textMain"><Icon size={15} className="text-primary" aria-hidden />{breakdown.title}</h5>
        {searchable && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative">
              <span className="sr-only">Search events</span>
              <Search size={13} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-secondary" aria-hidden />
              <input type="search" value={query} onChange={event => { setQuery(event.target.value); setShowAll(false); }} placeholder="Search events" className="w-40 rounded-lg border border-border bg-background py-1.5 pl-7 pr-2 text-xs text-textMain placeholder:text-secondary" />
            </label>
            <select aria-label="Minimum events" value={minEvents} onChange={event => { setMinEvents(Number(event.target.value)); setShowAll(false); }} className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-textMain">
              <option value={1}>All events</option>
              <option value={3}>Played 3+ times</option>
              <option value={5}>Played 5+ times</option>
            </select>
          </div>
        )}
      </div>
      <table className="mt-2 w-full table-fixed text-left text-xs">
        {/* Fixed widths for the numbers; the label takes what is left. */}
        <colgroup><col /><col className="w-14" /><col className="w-12" /><col className="w-[4.75rem]" /><col className="w-12 sm:w-28" /></colgroup>
        <thead className="text-[10px] uppercase tracking-wide text-secondary">
          <tr>
            <th className="py-1.5 pr-2 font-bold" />
            {COLUMNS.map(column => {
              const active = sort?.key === column.key;
              const SortIcon = active ? (sort!.desc ? ArrowDown : ArrowUp) : ArrowUpDown;
              return (
                <th key={column.key} className="py-1.5 pr-2 text-right font-bold last:pr-0" aria-sort={active ? (sort!.desc ? 'descending' : 'ascending') : 'none'}>
                  <button type="button" onClick={() => toggle(column.key)} className={`inline-flex items-center gap-0.5 uppercase hover:text-textMain ${active ? 'text-primary' : ''}`} title={`Sort by ${column.label.toLowerCase()}`}>
                    {column.label}<SortIcon size={10} aria-hidden className={active ? '' : 'opacity-40'} />
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map(row => (
            <tr key={row.key} className="text-textMain">
              <td className="truncate py-2 pr-2 font-semibold" title={row.label}>{row.label}</td>
              <td className="py-2 pr-2 text-right tabular-nums text-secondary" title={`${row.entries} entries · ${usd(row.buyIns)} in buy-ins`}>{row.count}</td>
              <td className="py-2 pr-2 text-right tabular-nums text-secondary">{pct(row.itmRate, false)}</td>
              <td className={`whitespace-nowrap py-2 pr-2 text-right font-bold tabular-nums ${tone(row.profit)}`}>{signedUsd(row.profit)}</td>
              <td className="py-2"><div className="flex items-center gap-2"><RoiBar roi={row.roi} /><span className={`w-10 shrink-0 text-right tabular-nums ${tone(row.roi || 0)}`}>{pct(row.roi)}</span></div></td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <p className="mt-2 text-center text-xs text-secondary">No events match.</p>}
      {limit && sorted.length > limit && (
        <button type="button" onClick={() => setShowAll(value => !value)} className="mt-2 text-xs font-semibold text-primary">{showAll ? 'Show fewer' : `Show all ${sorted.length}`}</button>
      )}
    </div>
  );
};

const PokerAnalysisView: React.FC<{ tournaments: PokerMttTournament[]; rangeFilter: React.ReactNode; dark: boolean; onImport?: () => void }> = ({ tournaments, rangeFilter, dark, onImport }) => {
  const analysis = useMemo(() => analyzeTournaments(tournaments), [tournaments]);
  const axisColor = dark ? '#94a3b8' : '#64748b';
  const importButton = onImport && (
    <button type="button" onClick={onImport} className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-white shadow-sm hover:opacity-90">
      <Upload size={14} />Import GG summaries
    </button>
  );

  return (
    <div className="space-y-4" data-poker-view="analysis">
      <div className="flex flex-wrap items-center justify-between gap-2">{rangeFilter}{importButton}</div>
      {analysis.count === 0 ? (
        <div className="rounded-xl bg-background p-6 text-center text-xs text-secondary">
          No tournaments in this range. Import your GGPoker tournament summaries (PokerCraft → Tournaments → download) to see the analysis.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <Tile Icon={Wallet} label="Profit" value={signedUsd(analysis.profit)} note={`${analysis.count} tournaments · ${analysis.entries} entries`} valueTone={tone(analysis.profit)} />
            <Tile Icon={Percent} label="ROI" value={pct(analysis.roi)} note={analysis.avgBuyIn ? `Average entry ${usd(analysis.avgBuyIn)}` : undefined} valueTone={tone(analysis.roi || 0)} />
            <Tile Icon={Coins} label="In the money" value={pct(analysis.itmRate, false)} note={`${analysis.cashes} cash${analysis.cashes === 1 ? '' : 'es'} · ${analysis.minCashes} under 3x · typical ~15%`} />
            <Tile Icon={Flag} label="Typical finish" value={analysis.medianFinish === undefined ? '-' : `Top ${Math.round(analysis.medianFinish * 100)}%`} note={analysis.withField ? `Median of ${analysis.withField} with field size` : 'Needs field sizes (GG import)'} />
            <Tile Icon={Medal} label="Deep runs" value={`${analysis.deepRuns} · ${analysis.finalTables} FT`} note={analysis.bestCash ? `Best ${usd(analysis.bestCash.amount)}${analysis.biggestMultiple ? ` · ${analysis.biggestMultiple.toFixed(1)}x buy-in` : ''}` : 'Top 5% finishes · final tables'} />
            <Tile Icon={Gauge} label="Buy-ins" value={analysis.buyInsNet === undefined ? '-' : `${analysis.buyInsNet > 0 ? '+' : ''}${analysis.buyInsNet.toFixed(1)}`} note={`Profit in average buy-ins · longest dry run ${analysis.longestDry}`} valueTone={tone(analysis.buyInsNet || 0)} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className={BOX}>
              <h4 className="flex items-center gap-1.5 text-sm font-bold text-textMain"><Info size={15} className="text-primary" aria-hidden />Takeaways</h4>
              <p className="mt-0.5 text-xs text-secondary">Worked out from results only. Hand-by-hand review needs hand histories.</p>
              <ul className="mt-3 space-y-3">
                {analysis.insights.map(insight => {
                  const { Icon, className } = INSIGHT_STYLE[insight.tone];
                  return (
                    <li key={insight.title} className="flex gap-2.5">
                      <Icon size={16} className={`mt-0.5 shrink-0 ${className}`} aria-label={insight.tone === 'good' ? 'Strength' : insight.tone === 'bad' ? 'Leak' : 'Note'} />
                      <div className="min-w-0"><p className="text-sm font-bold text-textMain">{insight.title}</p><p className="mt-0.5 text-xs leading-relaxed text-secondary">{insight.detail}</p></div>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className={BOX}>
              <h4 className="flex items-center gap-1.5 text-sm font-bold text-textMain"><Flag size={15} className="text-primary" aria-hidden />Where you finish</h4>
              <p className="mt-0.5 text-xs text-secondary">Tournaments by finishing position, as a share of the field.</p>
              {analysis.withField > 0 ? (
                <>
                  <div className="mt-3 h-64 min-w-0" role="img" aria-label={`Finish positions: ${analysis.buckets.map(b => `${b.label} ${b.count}`).join(', ')}`}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={analysis.buckets} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                        <CartesianGrid stroke={dark ? '#334155' : '#e2e8f0'} vertical={false} />
                        <XAxis dataKey="label" tick={{ fontSize: 11, fill: axisColor }} tickLine={false} axisLine={false} interval={0} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: axisColor }} tickLine={false} axisLine={false} />
                        <Tooltip
                          cursor={{ fill: dark ? '#334155' : '#e2e8f0', fillOpacity: 0.5 }}
                          contentStyle={{ background: 'var(--color-surface, #1e293b)', borderRadius: 12, border: '1px solid #64748b', color: axisColor, fontSize: 12 }}
                          formatter={(value: number, _name, item) => [`${value} tournaments · ${(item.payload as { paid: number }).paid} paid`, 'Finished']}
                        />
                        <Bar dataKey="count" fill={dark ? BAR_COLOR.dark : BAR_COLOR.light} radius={[4, 4, 0, 0]} maxBarSize={40} isAnimationActive={false} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <table className="sr-only"><caption>Finish positions</caption><tbody>{analysis.buckets.map(b => <tr key={b.key}><th>{b.label}</th><td>{b.count}</td><td>{b.paid} paid</td></tr>)}</tbody></table>
                  <p className="mt-2 text-[11px] text-secondary">Profit lives in the two left bars: a top-1% finish usually pays more than a month of min-cashes.</p>
                </>
              ) : (
                <p className="mt-3 rounded-xl bg-background p-4 text-center text-xs text-secondary">Import GG summaries to see this: hand-logged tournaments don't record the field size.</p>
              )}
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {analysis.breakdowns.filter(b => b.id !== 'event').map(breakdown => <BreakdownCard key={breakdown.id} breakdown={breakdown} limit={breakdown.id === 'month' ? 6 : undefined} />)}
          </div>
          {analysis.breakdowns.filter(b => b.id === 'event').map(breakdown => <BreakdownCard key={breakdown.id} breakdown={{ ...breakdown, title: 'By event (all buy-ins)' }} limit={8} searchable />)}
          <p className="text-[11px] text-secondary">Bounty-event payouts: GG summaries give one total, so a payout inside the paid places counts as a cash (bounties included) and one outside them as bounties.</p>
        </>
      )}
    </div>
  );
};

export default PokerAnalysisView;
