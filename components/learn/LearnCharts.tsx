import React, { createContext, useContext } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts';
import { Table2 } from 'lucide-react';
import { chartChrome, Swatch, useDarkMode } from '../SeriesChart';

// Charts shared by Learn and Paper trade: horizontal bars, an outcome dot strip, a histogram, a
// risk/reward ladder, a compact figures row (instead of a grid of cards) and a table toggle.

const TIP = 'rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg';

// ------------------------------------------------------------------------------------- figures

// Key numbers in one panel, divided by hairlines. <Stat> inside renders without its own card.
export const FiguresContext = createContext(false);
export const useInFigures = () => useContext(FiguresContext);
export const Figures: React.FC<{ children: React.ReactNode; className?: string } & { [data: `data-${string}`]: unknown }> = ({ children, className = 'mt-3', ...data }) => (
  <FiguresContext.Provider value>
    <div {...data} className={`${className} grid grid-cols-2 overflow-hidden rounded-xl bg-background ring-1 ring-border sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] [&>*]:border-b [&>*]:border-r [&>*]:border-border/60`}>{children}</div>
  </FiguresContext.Provider>
);

// ----------------------------------------------------------------------------------- table toggle

export const ShowTable: React.FC<{ children: React.ReactNode; label?: string }> = ({ children, label = 'Show as a table' }) => (
  <details className="group mt-2">
    <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 text-[11px] font-bold text-primary"><Table2 size={12} />{label}<span className="text-secondary group-open:hidden">›</span></summary>
    <div className="mt-2 overflow-x-auto">{children}</div>
  </details>
);

export const Legend: React.FC<{ items: Array<[string, string]> }> = ({ items }) => (
  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-textMain">{items.map(([label, color]) => <span key={label} className="inline-flex items-center gap-1.5"><Swatch color={color} />{label}</span>)}</div>
);

// --------------------------------------------------------------------------------- horizontal bars

export interface HBarSeries { key: string; label: string; color: string }
export interface HBarRow { label: string; tip?: React.ReactNode; [key: string]: unknown }

export const HBars: React.FC<{
  rows: HBarRow[]; series: HBarSeries[]; format: (v: number) => string;
  colorOf?: (row: HBarRow, key: string) => string | undefined; domain?: [number | string, number | string];
  reference?: { value: number; label: string }; labelWidth?: number; barSize?: number; id?: string;
}> = ({ rows, series, format, colorOf, domain, reference, labelWidth = 128, barSize, id }) => {
  const dark = useDarkMode();
  const chrome = chartChrome(dark);
  const per = series.length > 1 ? 14 * series.length + 12 : 26;
  return (
    <div style={{ height: rows.length * per + 34 }} data-hbars={id}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 16, left: 0, bottom: 0 }} barGap={2} barCategoryGap={series.length > 1 ? 6 : 5}>
          <CartesianGrid stroke={chrome.grid} strokeOpacity={0.5} horizontal={false} />
          <XAxis type="number" domain={domain ?? [(min: number) => Math.min(0, min), (max: number) => Math.max(0, max)]} tickFormatter={v => format(Number(v))} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
          <YAxis type="category" dataKey="label" width={labelWidth} tick={{ fontSize: 11, fill: chrome.axis }} tickLine={false} axisLine={false} interval={0} />
          <ReferenceLine x={0} stroke={chrome.zero} />
          {reference && <ReferenceLine x={reference.value} stroke={chrome.axis} strokeDasharray="4 3" label={{ value: reference.label, position: 'top', fontSize: 10, fill: chrome.axis }} />}
          <Tooltip cursor={{ fill: chrome.grid, fillOpacity: 0.25 }} content={({ active, payload }) => {
            const row = active ? payload?.[0]?.payload as HBarRow | undefined : undefined;
            if (!row) return null;
            return <div className={TIP}><p className="mb-1 font-semibold text-textMain">{row.label}</p>
              {series.map(s => typeof row[s.key] === 'number' && <p key={s.key} className="flex items-center justify-between gap-4 text-textMain"><span className="inline-flex items-center gap-1.5"><Swatch color={colorOf?.(row, s.key) ?? s.color} />{s.label}</span><b className="tabular-nums">{format(row[s.key] as number)}</b></p>)}
              {row.tip && <div className="mt-1 text-secondary">{row.tip}</div>}</div>;
          }} />
          {series.map(s => <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={4} barSize={barSize ?? (series.length > 1 ? 12 : 16)} isAnimationActive={false}>
            {colorOf && rows.map((row, i) => <Cell key={i} fill={colorOf(row, s.key) ?? s.color} />)}
          </Bar>)}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
};

// ------------------------------------------------------------------------------------ outcome dots

// One dot per event (e.g. each MACD crossover), placed at what the price did afterwards, one row
// per kind of event. A diamond marks each row's average; the zero line is "no change".
export interface OutcomeGroup { label: string; color: string; points: Array<{ value: number; note: string }> }
export const OutcomeDots: React.FC<{ groups: OutcomeGroup[]; format: (v: number) => string; xLabel: string; id?: string }> = ({ groups, format, xLabel, id }) => {
  const dark = useDarkMode();
  const chrome = chartChrome(dark);
  // Spread dots a little vertically (deterministic) so equal outcomes don't hide each other.
  const data = groups.map((g, gi) => g.points.map((p, pi) => ({ x: p.value, y: gi + (((pi * 37) % 11) / 11 - 0.5) * 0.5, note: p.note, group: g.label })));
  const means = groups.map((g, gi) => (g.points.length ? { x: g.points.reduce((s, p) => s + p.value, 0) / g.points.length, y: gi, note: `Average of ${g.points.length}`, group: g.label } : null)).filter(Boolean) as Array<{ x: number; y: number; note: string; group: string }>;
  const all = groups.flatMap(g => g.points.map(p => p.value));
  const span = Math.max(0.01, ...all.map(Math.abs));
  return (
    <div data-outcome-dots={id}>
      <div style={{ height: groups.length * 46 + 40 }}>
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 6, right: 16, left: 0, bottom: 4 }}>
            <CartesianGrid stroke={chrome.grid} strokeOpacity={0.5} horizontal={false} />
            <XAxis type="number" dataKey="x" domain={[-span * 1.1, span * 1.1]} tickFormatter={v => format(Number(v))} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
            <YAxis type="number" dataKey="y" domain={[-0.6, groups.length - 0.4]} ticks={groups.map((_, i) => i)} tickFormatter={v => groups[Number(v)]?.label ?? ''} width={112} tick={{ fontSize: 11, fill: chrome.axis }} tickLine={false} axisLine={false} reversed />
            <ZAxis range={[36, 36]} />
            <ReferenceLine x={0} stroke={chrome.zero} />
            <Tooltip cursor={false} content={({ active, payload }) => { const p = active ? payload?.[0]?.payload as { x: number; note: string; group: string } | undefined : undefined; return p ? <div className={TIP}><p className="font-semibold text-textMain">{p.group}</p><p className="text-secondary">{p.note}</p><p className="text-textMain">{xLabel}: <b className="tabular-nums">{format(p.x)}</b></p></div> : null; }} />
            {groups.map((g, gi) => <Scatter key={g.label} data={data[gi]} fill={g.color} fillOpacity={0.7} stroke={chrome.surface} strokeWidth={1} isAnimationActive={false} />)}
            <Scatter data={means} shape="diamond" fill={chrome.axis} stroke={chrome.surface} strokeWidth={1.5} isAnimationActive={false} legendType="none" />
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      <p className="text-[10px] text-secondary">Each dot is one event; ◆ is the average. Right of the line = the price was higher afterwards.</p>
    </div>
  );
};

// ---------------------------------------------------------------------------------------- histogram

export const Histogram: React.FC<{ series: Array<{ key: string; label: string; color: string; values: number[] }>; bins: number[]; format: (v: number) => string; id?: string }> = ({ series, bins, format, id }) => {
  const dark = useDarkMode();
  const chrome = chartChrome(dark);
  // bins are the edges; the first and last buckets also catch everything beyond them.
  const rows = bins.slice(0, -1).map((lo, i) => {
    const hi = bins[i + 1], first = i === 0, last = i === bins.length - 2;
    const row: Record<string, number | string> = { label: first ? `< ${format(hi)}` : last ? `≥ ${format(lo)}` : `${format(lo)}…${format(hi)}`, lo, hi };
    series.forEach(s => { row[s.key] = s.values.filter(v => (first || v >= lo) && (last || v < hi)).length; });
    return row;
  });
  return (
    <div data-histogram={id}>
      {series.length > 1 && <Legend items={series.map(s => [s.label, s.color])} />}
      <div className="mt-1 h-40"><ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 6, right: 8, left: 0, bottom: 0 }} barGap={2}>
          <CartesianGrid stroke={chrome.grid} strokeOpacity={0.5} vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: rows.length > 6 ? 9 : 10, fill: chrome.axis }} tickLine={false} axisLine={false} interval={0} />
          <YAxis width={28} allowDecimals={false} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
          <Tooltip cursor={{ fill: chrome.grid, fillOpacity: 0.25 }} content={({ active, payload }) => { const row = active ? payload?.[0]?.payload as Record<string, number | string> | undefined : undefined; return row ? <div className={TIP}><p className="mb-1 font-semibold text-textMain">{row.label}</p>{series.map(s => <p key={s.key} className="flex items-center justify-between gap-4 text-textMain"><span className="inline-flex items-center gap-1.5"><Swatch color={s.color} />{s.label}</span><b className="tabular-nums">{row[s.key]} trade{row[s.key] === 1 ? '' : 's'}</b></p>)}</div> : null; }} />
          {series.map(s => <Bar key={s.key} dataKey={s.key} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />)}
        </BarChart>
      </ResponsiveContainer></div>
    </div>
  );
};

// ------------------------------------------------------------------------------------- plan ladder

// A trade plan drawn on one price line: the risk from stop to entry and the reward from entry to
// target, to scale, with the money at each end.
export const PlanLadder: React.FC<{ entry: number; stop?: number; target?: number; risk?: number; reward?: number; unit?: string }> = ({ entry, stop, target, risk, reward, unit = '' }) => {
  const dark = useDarkMode();
  const chrome = chartChrome(dark);
  const lo = Math.min(entry, stop ?? entry), hi = Math.max(entry, target ?? entry);
  if (!(hi > lo)) return <p className="mt-2 text-[11px] text-secondary">Set a stop{target === undefined ? ' and a target' : ''} to see the plan to scale.</p>;
  const span = hi - lo, at = (p: number) => ((p - lo) / span) * 100;
  const riskW = stop !== undefined ? at(entry) - at(stop) : 0, rewardW = target !== undefined ? at(target) - at(entry) : 0;
  const r = stop !== undefined && target !== undefined && entry > stop ? (target - entry) / (entry - stop) : undefined;
  const fmt = (p: number) => `${unit}${p.toFixed(2)}`;
  return (
    <figure className="mt-3" data-plan-ladder aria-label={`Plan: stop ${stop === undefined ? 'none' : fmt(stop)}, entry ${fmt(entry)}, target ${target === undefined ? 'none' : fmt(target)}`}>
      <div className="flex justify-between text-[10px] font-semibold text-secondary">
        <span>{stop !== undefined ? `Stop ${fmt(stop)}` : 'No stop'}</span><span>Entry {fmt(entry)}</span><span>{target !== undefined ? `Target ${fmt(target)}` : 'No target'}</span>
      </div>
      <div className="relative mt-1 flex h-7 overflow-hidden rounded-lg ring-1 ring-border" style={{ background: chrome.grid + '33' }}>
        {stop !== undefined && <div className="flex items-center justify-center text-[10px] font-bold text-white" style={{ marginLeft: `${at(stop)}%`, width: `${riskW}%`, background: '#ef4444' }}>{riskW > 18 ? `Risk ${risk !== undefined ? `$${risk.toFixed(2)}` : ''}` : ''}</div>}
        {target !== undefined && <div className="flex items-center justify-center text-[10px] font-bold text-white" style={{ marginLeft: stop === undefined ? `${at(entry)}%` : 0, width: `${rewardW}%`, background: '#10b981' }}>{rewardW > 18 ? `Reward ${reward !== undefined ? `$${reward.toFixed(2)}` : ''}` : ''}</div>}
        <div className="absolute inset-y-0 w-0.5 bg-textMain" style={{ left: `${at(entry)}%` }} aria-hidden />
      </div>
      <figcaption className="mt-1 text-[10px] text-secondary">{r !== undefined ? `Reward is ${r.toFixed(2)}× the risk: you'd need to win more than ${Math.round(100 / (1 + r))}% of trades like this to come out ahead.` : 'Red: what you lose at the stop. Green: what you make at the target.'}</figcaption>
    </figure>
  );
};
