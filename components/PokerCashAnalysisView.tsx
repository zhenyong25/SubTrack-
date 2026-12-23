import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Scale, ArrowDown, ArrowUp, ArrowUpDown, CalendarDays, CalendarRange, CheckCircle2, Clock, Coins, Gauge, Hand, Info, Layers, Loader2, Percent, Search, Sparkles, Timer, TrendingUp, Upload, Users, Wallet } from 'lucide-react';
import { analyzeHands } from '../services/pokerHandAnalysis';
import { cashResults, MIN_ROW_HANDS, reconcileCash, type CashBreakdown, type CashInsight, type CashReconciliation, type CashRow, type CashSession } from '../services/pokerCashAnalysis';
import type { PokerCashSession } from '../types';
import type { HandFacts } from '../services/pokerHandAnalysis';
import { moneyFormatters, SeriesChart, SeriesChips, slotColor, type ChartSeries } from './SeriesChart';
import { HandImportDialog } from './PokerHandsView';
import { usePokerHands } from './usePokerHands';

// Results of imported cash-game hand histories: profit after rake, win rate, all-in luck,
// sessions, and where the money was won and lost.

const BOX = 'min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-sm';
const tone = (value: number) => (value > 0 ? 'text-emerald-500' : value < 0 ? 'text-red-500' : 'text-textMain');
const usd = moneyFormatters('USD');
const cents = (value: number) => usd.signed(value / 100);
const per100 = (value?: number) => (value === undefined ? '-' : `${value > 0 ? '+' : ''}${value.toFixed(1)}`);
const hoursText = (minutes: number) => (minutes >= 60 ? `${(minutes / 60).toFixed(1)} h` : `${Math.round(minutes)} min`);
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const Tile: React.FC<{ label: string; value: string; note?: string; valueTone?: string; Icon: React.ElementType }> = ({ label, value, note, valueTone = 'text-textMain', Icon }) => (
  <div className="min-w-0 rounded-2xl border border-border bg-background p-4">
    <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-secondary"><Icon size={13} className="shrink-0 text-primary" aria-hidden />{label}</p>
    <p className={`mt-2 break-words text-lg font-extrabold tabular-nums sm:text-xl ${valueTone}`}>{value}</p>
    {note && <p className="mt-1 text-[11px] text-secondary">{note}</p>}
  </div>
);

const INSIGHT_STYLE: Record<CashInsight['tone'], { Icon: React.ElementType; className: string; label: string }> = {
  good: { Icon: CheckCircle2, className: 'text-emerald-500', label: 'Good' },
  bad: { Icon: AlertTriangle, className: 'text-amber-500', label: 'Watch' },
  neutral: { Icon: Info, className: 'text-secondary', label: 'Note' },
};

const BREAKDOWN_ICON: Record<string, React.ElementType> = { stake: Coins, players: Users, into: Timer, time: Clock, day: CalendarDays, month: CalendarRange };

type SortDir = { key: string; desc: boolean } | null;
const SortHeader: React.FC<{ id: string; label: string; sort: SortDir; onSort: (key: string) => void; className?: string }> = ({ id, label, sort, onSort, className = '' }) => {
  const active = sort?.key === id;
  const SortIcon = active ? (sort!.desc ? ArrowDown : ArrowUp) : ArrowUpDown;
  return (
    <th className={`py-1.5 pr-2 text-right font-bold last:pr-0 ${className}`} aria-sort={active ? (sort!.desc ? 'descending' : 'ascending') : 'none'}>
      <button type="button" onClick={() => onSort(id)} className={`inline-flex items-center gap-0.5 uppercase hover:text-textMain ${active ? 'text-primary' : ''}`} title={`Sort by ${label.toLowerCase()}`}>
        {label}<SortIcon size={10} aria-hidden className={active ? '' : 'opacity-40'} />
      </button>
    </th>
  );
};
const nextSort = (key: string) => (current: SortDir): SortDir => (current?.key === key ? (current.desc ? { key, desc: false } : null) : { key, desc: true });
function sortRows<T>(rows: T[], sort: SortDir, value: (row: T, key: string) => number | undefined): T[] {
  if (!sort) return rows;
  return [...rows].sort((a, b) => {
    const x = value(a, sort.key) ?? -Infinity, y = value(b, sort.key) ?? -Infinity;
    return sort.desc ? y - x : x - y;
  });
}

// bb/100 as a bar either side of zero, capped at +/-100 so one small sample doesn't flatten the rest.
const WinBar: React.FC<{ value?: number }> = ({ value }) => {
  if (value === undefined) return null;
  const width = Math.min(1, Math.abs(value) / 100) * 50;
  return (
    <div className="relative hidden h-1.5 w-full rounded-full bg-background sm:block" aria-hidden>
      <div className="absolute inset-y-0 left-1/2 w-px bg-border" />
      <div className={`absolute inset-y-0 rounded-full ${value >= 0 ? 'bg-emerald-500' : 'bg-red-500'}`} style={value >= 0 ? { left: '50%', width: `${width}%` } : { right: '50%', width: `${width}%` }} />
    </div>
  );
};

const BreakdownCard: React.FC<{ breakdown: CashBreakdown }> = ({ breakdown }) => {
  const [sort, setSort] = useState<SortDir>(null);
  if (breakdown.rows.length === 0) return null;
  const rows = sortRows<CashRow>(breakdown.rows, sort, (row, key) => (key === 'hands' ? row.hands : key === 'net' ? row.net : row.bbPer100));
  const Icon = BREAKDOWN_ICON[breakdown.id] || Layers;
  return (
    <div className={BOX} data-cash-breakdown={breakdown.id}>
      <h5 className="flex items-center gap-1.5 text-sm font-bold text-textMain"><Icon size={15} className="text-primary" aria-hidden />{breakdown.title}</h5>
      <p className="mt-0.5 text-[11px] text-secondary">{breakdown.note}</p>
      <table className="mt-2 w-full table-fixed text-left text-xs">
        <colgroup><col /><col className="w-14" /><col className="w-[4.75rem]" /><col className="w-14 sm:w-28" /></colgroup>
        <thead className="text-[10px] uppercase tracking-wide text-secondary">
          <tr>
            <th className="py-1.5 pr-2 font-bold" />
            <SortHeader id="hands" label="Hands" sort={sort} onSort={key => setSort(nextSort(key))} />
            <SortHeader id="net" label="Profit" sort={sort} onSort={key => setSort(nextSort(key))} />
            <SortHeader id="bb" label="bb/100" sort={sort} onSort={key => setSort(nextSort(key))} />
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map(row => (
            <tr key={row.key} className="text-textMain">
              <td className="truncate py-2 pr-2 font-semibold" title={row.label}>{row.label}</td>
              <td className="py-2 pr-2 text-right tabular-nums text-secondary" title={`${row.sessions} session${row.sessions === 1 ? '' : 's'}`}>{row.hands.toLocaleString()}</td>
              <td className={`whitespace-nowrap py-2 pr-2 text-right font-bold tabular-nums ${tone(row.net)}`}>{cents(row.net)}</td>
              <td className="py-2" title={row.hands < MIN_ROW_HANDS ? `Only ${row.hands} hands: too few to read much into` : row.evBbPer100 !== undefined ? `All-in EV ${per100(row.evBbPer100)} bb/100` : undefined}>
                <div className="flex items-center gap-2"><WinBar value={row.bbPer100} /><span className={`w-12 shrink-0 text-right tabular-nums ${row.hands < MIN_ROW_HANDS ? 'text-secondary' : tone(row.bbPer100 || 0)}`}>{per100(row.bbPer100)}</span></div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const SessionsCard: React.FC<{ sessions: CashSession[]; onReview?: (id: string) => void }> = ({ sessions, onReview }) => {
  const [sort, setSort] = useState<SortDir>(null);
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const filtered = sessions.filter(s => !query || `${s.table} ${s.stake}`.toLowerCase().includes(query.trim().toLowerCase()));
  const sorted = sortRows<CashSession>(filtered, sort, (s, key) => (key === 'hands' ? s.hands : key === 'minutes' ? s.minutes : key === 'net' ? s.net : s.bbPer100));
  const rows = showAll ? sorted : sorted.slice(0, 10);
  return (
    <div className={BOX} data-cash-sessions>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="flex items-center gap-1.5 text-sm font-bold text-textMain"><CalendarDays size={15} className="text-primary" aria-hidden />Sessions</h5>
        <label className="relative">
          <span className="sr-only">Search sessions</span>
          <Search size={13} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-secondary" aria-hidden />
          <input type="search" value={query} onChange={event => { setQuery(event.target.value); setShowAll(false); }} placeholder="Table or stake" className="w-40 rounded-lg border border-border bg-background py-1.5 pl-7 pr-2 text-xs text-textMain placeholder:text-secondary" />
        </label>
      </div>
      <p className="mt-0.5 text-[11px] text-secondary">One row per table, split where you were away for over an hour. Newest first; tap a column to sort{onReview ? ', or a session to review its hands' : ''}.</p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[30rem] text-left text-xs">
          <thead className="text-[10px] uppercase tracking-wide text-secondary">
            <tr>
              <th className="py-1.5 pr-2 font-bold">Session</th>
              <SortHeader id="hands" label="Hands" sort={sort} onSort={key => setSort(nextSort(key))} />
              <SortHeader id="minutes" label="Time" sort={sort} onSort={key => setSort(nextSort(key))} />
              <SortHeader id="net" label="Profit" sort={sort} onSort={key => setSort(nextSort(key))} />
              <SortHeader id="bb" label="bb/100" sort={sort} onSort={key => setSort(nextSort(key))} />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map(s => (
              <tr key={s.id} className="text-textMain">
                <td className="py-2 pr-2">
                  {onReview ? (
                    <button type="button" onClick={() => onReview(s.id)} className="text-left font-semibold hover:text-primary" title="Review these hands">{when(s.start)}</button>
                  ) : <span className="font-semibold">{when(s.start)}</span>}
                  <span className="block text-[11px] text-secondary">{s.stake.replace('NLH ', '')} · {s.table}</span>
                </td>
                <td className="py-2 pr-2 text-right tabular-nums text-secondary">{s.hands}</td>
                <td className="py-2 pr-2 text-right tabular-nums text-secondary">{hoursText(s.minutes)}</td>
                <td className={`whitespace-nowrap py-2 pr-2 text-right font-bold tabular-nums ${tone(s.net)}`}>{cents(s.net)}</td>
                <td className={`py-2 text-right tabular-nums ${s.hands < MIN_ROW_HANDS ? 'text-secondary' : tone(s.bbPer100)}`} title={s.hands < MIN_ROW_HANDS ? `Only ${s.hands} hands: too few to read much into` : undefined}>{per100(s.bbPer100)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && <p className="mt-2 text-center text-xs text-secondary">No sessions match.</p>}
      {sorted.length > 10 && <button type="button" onClick={() => setShowAll(value => !value)} className="mt-2 text-xs font-semibold text-primary">{showAll ? 'Show fewer' : `Show all ${sorted.length}`}</button>}
    </div>
  );
};

const dayText = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

// Logged sessions (buy-in and cash-out typed in) against the imported hands, day by day.
const CompareCard: React.FC<{ check: CashReconciliation; onBuild?: () => void }> = ({ check, onBuild }) => {
  const [showAll, setShowAll] = useState(false);
  const [onlyOff, setOnlyOff] = useState(true);
  const off = (d: CashReconciliation['days'][number]) => d.difference === undefined || Math.abs(d.difference) >= 100;
  const filtered = onlyOff ? check.days.filter(off) : check.days;
  const rows = showAll ? filtered : filtered.slice(0, 10);
  const gap = check.hands - check.logged;
  return (
    <div className={BOX} data-cash-compare>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="flex items-center gap-1.5 text-sm font-bold text-textMain"><Scale size={15} className="text-primary" aria-hidden />Imported hands vs logged sessions</h5>
        <div className="flex flex-wrap items-center gap-3">{onBuild && <button type="button" onClick={onBuild} className="text-xs font-bold text-primary hover:underline">Use the hands for Sessions</button>}<label className="flex items-center gap-1.5 text-xs text-secondary"><input type="checkbox" checked={onlyOff} onChange={event => { setOnlyOff(event.target.checked); setShowAll(false); }} />Only days that differ</label></div>
      </div>
      <p className="mt-1 text-xs text-secondary">
        Sessions adds up the buy-ins and cash-outs you logged: <span className={`font-bold ${tone(check.logged)}`}>{cents(check.logged)}</span>. This page adds up the hands in your files: <span className={`font-bold ${tone(check.hands)}`}>{cents(check.hands)}</span>.
        {' '}A gap of <span className="font-bold text-textMain">{cents(gap)}</span>: {check.onlyLogged} day{check.onlyLogged === 1 ? '' : 's'} logged with no hands imported, {check.onlyHands} day{check.onlyHands === 1 ? '' : 's'} with hands but nothing logged{check.days.length - check.onlyLogged - check.onlyHands > 0 ? `, and ${cents(check.bothDifference)} on days that have both (${check.matched} within a dollar)` : ''}.
      </p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[30rem] text-left text-xs">
          <thead className="text-[10px] uppercase tracking-wide text-secondary">
            <tr><th className="py-1.5 pr-2 font-bold">Day</th><th className="py-1.5 pr-2 text-right font-bold">Logged</th><th className="py-1.5 pr-2 text-right font-bold">From hands</th><th className="py-1.5 pr-2 text-right font-bold">Difference</th><th className="py-1.5 font-bold">Why</th></tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map(d => (
              <tr key={d.date} className="text-textMain">
                <td className="whitespace-nowrap py-2 pr-2 font-semibold">{dayText(d.date)}</td>
                <td className={`whitespace-nowrap py-2 pr-2 text-right tabular-nums ${d.logged === undefined ? 'text-secondary' : tone(d.logged)}`} title={d.loggedSessions ? `${d.loggedSessions} session${d.loggedSessions === 1 ? '' : 's'}${d.loggedHours ? ` · ${d.loggedHours} h` : ''}` : undefined}>{d.logged === undefined ? '-' : cents(d.logged)}</td>
                <td className={`whitespace-nowrap py-2 pr-2 text-right tabular-nums ${d.hands === undefined ? 'text-secondary' : tone(d.hands)}`} title={d.handCount ? `${d.handCount} hands at ${d.tables} table${d.tables === 1 ? '' : 's'}` : undefined}>{d.hands === undefined ? '-' : cents(d.hands)}</td>
                <td className={`whitespace-nowrap py-2 pr-2 text-right font-bold tabular-nums ${d.difference === undefined ? 'text-secondary' : Math.abs(d.difference) < 100 ? 'text-emerald-500' : 'text-amber-500'}`}>{d.difference === undefined ? '-' : cents(d.difference)}</td>
                <td className="py-2 text-[11px] text-secondary">{d.hands === undefined ? 'No hands imported for this day' : d.logged === undefined ? `Not logged · ${d.handCount} hands` : Math.abs(d.difference!) < 100 ? 'Matches' : `Logged ${d.loggedSessions} · ${d.handCount} hands at ${d.tables} table${d.tables === 1 ? '' : 's'}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && <p className="mt-2 text-center text-xs text-secondary">Every day matches.</p>}
      {filtered.length > 10 && <button type="button" onClick={() => setShowAll(value => !value)} className="mt-2 text-xs font-semibold text-primary">{showAll ? 'Show fewer' : `Show all ${filtered.length}`}</button>}
      <ul className="mt-3 list-disc space-y-1 pl-4 text-[11px] text-secondary">
        <li>Days on only one side: sessions you logged but didn't download hands for, or hands you imported but never logged.</li>
        <li>Days on both sides that differ: a missing hand-history file for one of the tables, a session logged on the wrong day (the files use the time on GG's side, so late nights can land on the next day), or a typo in a buy-in or cash-out.</li>
        <li>Profit from hands is after rake and EV cashouts. Jackpot payouts, rakeback and other GG rewards aren't in hand histories, so they only show up in what you log.</li>
      </ul>
    </div>
  );
};

const PokerCashAnalysisView: React.FC<{
  rangeFilter: React.ReactNode;
  inRange: (date: string) => boolean;
  dark: boolean;
  onNotify?: (message: string) => void;
  onReviewSession?: (id: string) => void;
  logged?: PokerCashSession[]; // cash sessions logged by hand, in the same date range
  onBuildSessions?: () => void;
}> = ({ rangeFilter, inRange, dark, onNotify, onReviewSession, logged = [], onBuildSessions }) => {
  const { loading, parsed, existingIds, loadError } = usePokerHands('cash');
  const [importing, setImporting] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const ranged = useMemo(() => parsed.filter(h => inRange(h.playedAt.slice(0, 10))), [parsed, inRange]);
  const [results, setResults] = useState<ReturnType<typeof cashResults> | null>(null);
  const [facts, setFacts] = useState<HandFacts[]>([]);
  const check = useMemo(() => (logged.length && results ? reconcileCash(facts, logged) : null), [facts, logged, results]);

  // All-in equity takes a moment on big imports: let the page paint first.
  useEffect(() => {
    if (loading) return;
    setResults(null);
    const timer = window.setTimeout(() => { const all = analyzeHands(ranged, 'cash').facts; setFacts(all); setResults(cashResults(all)); }, 0);
    return () => window.clearTimeout(timer);
  }, [ranged, loading]);

  const series: ChartSeries[] = useMemo(() => [
    { key: 'net', label: 'Profit', color: slotColor(0, dark) },
    { key: 'ev', label: 'All-in EV', color: slotColor(1, dark) },
  ], [dark]);
  const [chartBy, setChartBy] = useState<'hands' | 'sessions'>('hands');
  const chartData = useMemo(() => (chartBy === 'hands' ? results?.timeline || [] : results?.sessionTimeline || []).map(p => ({ i: p.i, net: p.net / 100, ev: p.ev / 100 })), [results, chartBy]);
  const sessionLabel = (value: string | number) => {
    const point = results?.sessionTimeline[Number(value) - 1];
    if (!point) return `Session ${value}`;
    const day = new Date(point.start).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    return `Session ${value} · ${day} · ${point.stake} · ${point.hands} hands · ${cents(point.sessionNet)}`;
  };
  const latest = chartData.at(-1) || { net: 0, ev: 0 };

  const importButton = (
    <button type="button" onClick={() => setImporting(true)} className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-white shadow-sm hover:opacity-90">
      <Upload size={14} />Import hand histories
    </button>
  );

  return (
    <div className="space-y-4" data-poker-view="cash-analysis">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">{rangeFilter}</div>
        {importButton}
      </div>
      {loadError && <p role="alert" className="rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-500">{loadError}</p>}

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl bg-background p-6 text-xs text-secondary"><Loader2 size={14} className="animate-spin" />Loading hands…</div>
      ) : parsed.length === 0 ? (
        <div className="rounded-xl bg-background p-6 text-center text-xs text-secondary">
          <p className="text-sm font-bold text-textMain">No cash hand histories yet</p>
          <p className="mx-auto mt-1 max-w-md">In PokerCraft open Cash games, download the hand histories for your sessions, then import the .txt files or the .zip here. You'll see profit after rake, your win rate and how sure it is, all-in luck, and which stakes, tables and times work best for you.</p>
        </div>
      ) : ranged.length === 0 ? (
        <div className="rounded-xl bg-background p-6 text-center text-xs text-secondary">No cash hands in this range.</div>
      ) : !results ? (
        <div className="flex items-center justify-center gap-2 rounded-xl bg-background p-6 text-xs text-secondary"><Loader2 size={14} className="animate-spin" />Reviewing {ranged.length.toLocaleString()} hands…</div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
            <Tile Icon={Wallet} label="Profit" value={cents(results.net)} valueTone={tone(results.net)} note={`${results.hands.toLocaleString()} hands, after rake`} />
            <Tile Icon={TrendingUp} label="Win rate" value={`${per100(results.bbPer100)} bb/100`} valueTone={tone(results.bbPer100 || 0)} note={results.range ? `Likely true rate ${per100(results.range[0])} to ${per100(results.range[1])}` : 'bb won per 100 hands'} />
            <Tile Icon={Sparkles} label="All-in EV" value={`${per100(results.evBbPer100)} bb/100`} valueTone={tone(results.evBbPer100 || 0)} note={`${cents(results.evNet)} if all-ins paid their equity`} />
            <Tile Icon={Gauge} label="Hourly" value={results.hourly === undefined ? '-' : `${cents(results.hourly)}/h`} valueTone={tone(results.hourly || 0)} note={`${hoursText(results.minutes)} at the tables`} />
            <Tile Icon={Hand} label="Sessions" value={results.sessions.length.toLocaleString()} note={`${results.winningSessions} winning · ${results.sessions.length - results.winningSessions} losing or even`} />
            <Tile Icon={Percent} label="Rake paid" value={usd.money(results.rake / 100)} note={results.rakeBbPer100 === undefined ? 'Your share of pots you played' : `${results.rakeBbPer100.toFixed(1)} bb/100 · your share of pots`} />
          </div>

          <div className={BOX}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h5 className="flex items-center gap-1.5 text-sm font-bold text-textMain"><TrendingUp size={15} className="text-primary" aria-hidden />Profit over {chartBy}</h5>
                <p className="mt-0.5 text-[11px] text-secondary">Running profit after rake{chartBy === 'sessions' ? ', one point per table session' : ''}. All-in EV swaps each all-in with cards shown for its equity share of the pot, so the gap is luck.</p>
              </div>
              <div role="group" aria-label="Chart profit by" className="flex gap-1 rounded-xl bg-background p-1">
                {(['hands', 'sessions'] as const).map(option => (
                  <button key={option} type="button" aria-pressed={chartBy === option} onClick={() => setChartBy(option)} className={`rounded-lg px-2.5 py-1.5 text-xs font-bold capitalize transition-colors ${chartBy === option ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}>
                    {option}
                  </button>
                ))}
              </div>
              <SeriesChips series={series} latest={latest} hidden={hidden} onToggle={key => setHidden(current => { const next = new Set(current); if (next.has(key)) next.delete(key); else if (next.size < series.length - 1) next.add(key); return next; })} format={usd.signed} />
            </div>
            <div className="mt-3 h-64 min-w-0" role="img" aria-label={`Running profit over ${chartBy === 'hands' ? `${results.hands} hands` : `${results.sessions.length} sessions`}: ${cents(results.net)} actual, ${cents(results.evNet)} by all-in EV`}>
              <SeriesChart id="cash-profit" data={chartData} xKey="i" series={series} hidden={hidden} dark={dark} format={usd.signed} axisFormat={usd.axis} tickFormat={value => String(value)} labelFormat={chartBy === 'hands' ? value => `Hand ${value}` : sessionLabel} zeroLine />
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className={BOX}>
              <h5 className="flex items-center gap-1.5 text-sm font-bold text-textMain"><Info size={15} className="text-primary" aria-hidden />Takeaways</h5>
              <ul className="mt-3 space-y-3">
                {results.insights.map(insight => {
                  const { Icon, className, label } = INSIGHT_STYLE[insight.tone];
                  return (
                    <li key={insight.title} className="flex gap-2.5">
                      <Icon size={16} className={`mt-0.5 shrink-0 ${className}`} aria-label={label} />
                      <div className="min-w-0"><p className="text-sm font-bold text-textMain">{insight.title}</p><p className="mt-0.5 text-xs leading-relaxed text-secondary">{insight.detail}</p></div>
                    </li>
                  );
                })}
              </ul>
            </div>
            <SessionsCard sessions={results.sessions} onReview={onReviewSession} />
          </div>

          {check ? <CompareCard check={check} onBuild={onBuildSessions} /> : onBuildSessions && (
            <div className={`${BOX} flex flex-wrap items-center justify-between gap-2`}>
              <p className="text-xs text-secondary">No cash sessions logged in this range. Build them from these hands so Sessions, Overview and Bankroll count them.</p>
              <button type="button" onClick={onBuildSessions} className="text-xs font-bold text-primary hover:underline">Use the hands for Sessions</button>
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            {results.breakdowns.map(breakdown => <BreakdownCard key={breakdown.id} breakdown={breakdown} />)}
          </div>
          <p className="text-[11px] text-secondary">bb/100 in gray: under {MIN_ROW_HANDS} hands, too few to read much into. Cash hands you import here are separate from the sessions you log by hand.</p>
        </>
      )}

      {importing && (
        <HandImportDialog
          existingIds={existingIds}
          onImported={(count, message) => onNotify?.(`Imported ${count.toLocaleString()} hands. ${message}`)}
          onClose={() => setImporting(false)}
        />
      )}
    </div>
  );
};

export default PokerCashAnalysisView;
