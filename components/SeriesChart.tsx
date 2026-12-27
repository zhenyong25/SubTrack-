import React, { useEffect, useState } from 'react';
import { Area, CartesianGrid, ComposedChart, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

// One chart language for every investment view: the headline series (usually Total) as an
// emphasised area, its parts as thin lines, chips that are legend + direct label + toggle, and
// one tooltip. Colours are the dataviz reference categorical slots in fixed order, with separate
// light and dark steps. Slots 1-3 validate all-pairs for colour blindness in both themes; a 4th
// series is allowed only because every series also carries a labelled chip with its value.

const SLOTS = {
  light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
};
const CHROME = {
  light: { grid: '#cbd5e1', axis: '#64748b', zero: '#94a3b8', surface: '#ffffff' },
  dark: { grid: '#334155', axis: '#94a3b8', zero: '#64748b', surface: '#0f172a' },
};
import { MAX_SERIES, foldParts } from '../services/chartSeries';
export { MAX_SERIES, foldParts };
export const slotColor = (slot: number, dark: boolean) => SLOTS[dark ? 'dark' : 'light'][slot % SLOTS.light.length];
export const chartChrome = (dark: boolean) => CHROME[dark ? 'dark' : 'light'];

export interface ChartSeries { key: string; label: string; color: string }
export type ChartRow = { [key: string]: number | string };

// SVG attributes can't read CSS variables, so follow the app's `dark` class directly.
export function useDarkMode() {
  const [dark, setDark] = useState(() => typeof document !== 'undefined' && document.documentElement.classList.contains('dark'));
  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => setDark(root.classList.contains('dark')));
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

export function useHiddenSeries() {
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const toggle = (key: string) => setHidden(current => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  return [hidden, toggle] as const;
}


export const Swatch: React.FC<{ color: string }> = ({ color }) => <span aria-hidden className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />;

export const SeriesChips: React.FC<{ series: ChartSeries[]; latest: Record<string, number>; hidden: Set<string>; onToggle: (key: string) => void; format: (value: number) => string }> = ({ series, latest, hidden, onToggle, format }) => (
  <div className="flex flex-wrap gap-2" role="group" aria-label="Series shown">
    {series.map(item => { const off = hidden.has(item.key); return <button key={item.key} type="button" aria-pressed={!off} onClick={() => onToggle(item.key)}
      title={off ? `Show ${item.label}` : `Hide ${item.label}`}
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs transition ${off ? 'border-dashed border-border text-secondary opacity-60' : 'border-border bg-background text-textMain hover:border-primary/50'}`}>
      <Swatch color={item.color} />
      <span className="font-semibold">{item.label}</span>
      <span className="font-bold tabular-nums">{format(latest[item.key] ?? 0)}</span>
    </button>; })}
  </div>
);

const SeriesTooltip: React.FC<{ active?: boolean; label?: string | number; payload?: Array<{ dataKey?: string | number; value?: number }>; series: ChartSeries[]; format: (value: number) => string; labelFormat: (value: string | number) => string }> = ({ active, label, payload, series, format, labelFormat }) => {
  if (!active || !payload?.length || label === undefined) return null;
  const byKey = new Map<string, ChartSeries>(series.map(item => [item.key, item]));
  const rows = payload.filter((item, index, all) => item.dataKey !== undefined && byKey.has(String(item.dataKey)) && all.findIndex(other => other.dataKey === item.dataKey) === index)
    .sort((a, b) => series.findIndex(s => s.key === String(a.dataKey)) - series.findIndex(s => s.key === String(b.dataKey))); // headline first, whatever the drawing order
  return <div className="min-w-[180px] rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg">
    <p className="mb-1.5 font-semibold text-secondary">{labelFormat(label)}</p>
    {rows.map((item, index) => { const info = byKey.get(String(item.dataKey))!; return <p key={info.key} className="flex items-center justify-between gap-4 py-0.5">
      <span className="flex items-center gap-2 text-textMain"><Swatch color={info.color} />{info.label}</span>
      <span className={`font-bold tabular-nums text-textMain ${index === 0 ? 'text-sm' : ''}`}>{format(Number(item.value))}</span>
    </p>; })}
  </div>;
};

export interface SeriesChartProps {
  data: ChartRow[];
  xKey: string;
  series: ChartSeries[]; // the first visible one is drawn as the area
  hidden?: Set<string>;
  dark: boolean;
  format: (value: number) => string; // tooltip values
  axisFormat: (value: number) => string;
  tickFormat: (value: string | number) => string;
  labelFormat: (value: string | number) => string;
  timeAxis?: boolean; // numeric x (timestamps), spaced by real time
  zeroLine?: boolean;
  id: string; // unique per page, for the gradient
}

export const SeriesChart: React.FC<SeriesChartProps> = ({ data, xKey, series, hidden, dark, format, axisFormat, tickFormat, labelFormat, timeAxis, zeroLine, id }) => {
  const chrome = chartChrome(dark);
  const shown = series.filter(item => !hidden?.has(item.key));
  const [lead, ...rest] = shown;
  const single = data.length === 1;
  const gradient = `series-fill-${id}`;
  return <ResponsiveContainer width="100%" height="100%">
    <ComposedChart data={data} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
      <defs>
        {lead && <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={lead.color} stopOpacity={0.22} />
          <stop offset="100%" stopColor={lead.color} stopOpacity={0.02} />
        </linearGradient>}
      </defs>
      <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
      <XAxis dataKey={xKey} tickFormatter={tickFormat} minTickGap={48} tick={{ fontSize: 11, fill: chrome.axis }} tickLine={false} axisLine={false} dy={6}
        {...(timeAxis ? { type: 'number' as const, scale: 'time' as const, domain: ['dataMin', 'dataMax'] } : {})} />
      <YAxis width={76} tickFormatter={axisFormat} tick={{ fontSize: 11, fill: chrome.axis }} tickLine={false} axisLine={false} domain={['auto', 'auto']} />
      {zeroLine && <ReferenceLine y={0} stroke={chrome.zero} strokeWidth={1.5} />}
      <Tooltip content={<SeriesTooltip series={shown} format={format} labelFormat={labelFormat} />} cursor={{ stroke: chrome.axis, strokeWidth: 1, strokeDasharray: '4 4' }} />
      {/* The headline series is a wide line under its parts, which are thinner and drawn on top: where it
          equals one part (the others at zero) both stay visible - the part inside the headline's band. */}
      {lead && <Area dataKey={lead.key} name={lead.label} type="monotone" stroke="none" fill={`url(#${gradient})`} legendType="none" tooltipType="none" activeDot={false} isAnimationActive={false} />}
      {lead && <Line dataKey={lead.key} name={lead.label} type="monotone" stroke={lead.color} strokeWidth={rest.length ? 4.5 : 2.5}
        dot={single ? { r: 4, fill: lead.color } : false} activeDot={{ r: 5, stroke: chrome.surface, strokeWidth: 2 }} isAnimationActive={false} />}
      {rest.map(item => <Line key={item.key} dataKey={item.key} name={item.label} type="monotone" stroke={item.color} strokeWidth={1.75}
        dot={single ? { r: 4, fill: item.color } : false} activeDot={{ r: 4, stroke: chrome.surface, strokeWidth: 2 }} isAnimationActive={false} />)}
    </ComposedChart>
  </ResponsiveContainer>;
};

// A small trend line for summary cards, in the same colour as that series in the main chart.
export const Sparkline: React.FC<{ data: ChartRow[]; dataKey: string; color: string; dark: boolean; zeroLine?: boolean }> = ({ data, dataKey, color, dark, zeroLine }) => data.length < 2 ? null : (
  <div className="h-10 w-full" aria-hidden>
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 4, right: 2, left: 2, bottom: 4 }}>
        <YAxis hide domain={['auto', 'auto']} />
        {zeroLine && <ReferenceLine y={0} stroke={chartChrome(dark).zero} strokeDasharray="3 3" />}
        <Line dataKey={dataKey} type="monotone" stroke={color} strokeWidth={2} dot={false} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  </div>
);

// Money in any currency, with a real minus sign and compact axis labels.
export const moneyFormatters = (currency: string) => {
  // "$" for US dollars, "SGD " (not a bare "$") for currencies that share the sign.
  const symbol = (() => {
    try { const text = (0).toLocaleString(undefined, { style: 'currency', currency, currencyDisplay: 'symbol' }).replace(/[\d.,\s ]/g, ''); return !text ? `${currency} ` : /^[A-Za-z]+$/.test(text) ? `${text} ` : text; }
    catch { return `${currency} `; }
  })();
  const sign = (value: number) => value < 0 ? '−' : '';
  const money = (value: number) => `${sign(value)}${symbol}${Math.abs(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return {
    money,
    signed: (value: number) => `${value > 0 ? '+' : ''}${money(value)}`,
    axis: (value: number) => `${sign(value)}${symbol}${Math.abs(value).toLocaleString(undefined, { notation: Math.abs(value) >= 1000 ? 'compact' : 'standard', maximumFractionDigits: 1 })}`,
  };
};

// One whole split into parts (<= 6): each part its own block with its share printed where it fits,
// and a legend naming the parts with their amounts.
export interface Part { key: string; label: string; value: number; color: string }
export const SegmentedBar: React.FC<{ title?: string; parts: Part[]; format: (value: number) => string; empty?: string }> = ({ title, parts, format, empty = 'Nothing to show' }) => {
  const shown = parts.filter(part => part.value > 0);
  const total = shown.reduce((sum, part) => sum + part.value, 0);
  return <div>
    {title && <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-secondary">{title}</p>}
    {total > 0 ? <div className="flex h-7 w-full gap-0.5" role="img" aria-label={`${title || 'Split'}: ${shown.map(part => `${part.label} ${format(part.value)}, ${(part.value / total * 100).toFixed(1)}%`).join('; ')}`}>
      {shown.map(part => { const share = part.value / total; return <div key={part.key} title={`${part.label}: ${format(part.value)} (${(share * 100).toFixed(1)}%)`}
        className="flex min-w-0 items-center overflow-hidden rounded px-2 text-xs font-bold text-white" style={{ width: `${share * 100}%`, background: part.color }}>
        {share >= 0.12 && <span className="truncate tabular-nums">{Math.round(share * 100)}%</span>}
      </div>; })}
    </div> : <div className="flex h-7 items-center rounded border border-dashed border-border px-2 text-xs text-secondary">{empty}</div>}
    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {parts.map(part => <span key={part.key} className="inline-flex items-center gap-1.5 text-textMain"><Swatch color={part.color} /><span className="font-semibold">{part.label}</span><span className="tabular-nums text-secondary">{format(part.value)}{total > 0 && part.value > 0 ? ` · ${(part.value / total * 100).toFixed(1)}%` : ''}</span></span>)}
    </div>
  </div>;
};

// Parts compared with each other: one bar each on a shared baseline, largest first, one hue.
export const RankedBars: React.FC<{ rows: Array<{ key: string; label: string; value: number; note?: string }>; color: string; format: (value: number) => string }> = ({ rows, color, format }) => {
  const max = Math.max(...rows.map(row => Math.abs(row.value)), 0) || 1;
  return <ul className="space-y-2">
    {rows.map(row => <li key={row.key} className="text-xs">
      <div className="flex items-baseline justify-between gap-3"><span className="min-w-0 truncate font-semibold text-textMain">{row.label}</span><span className="shrink-0 tabular-nums text-textMain">{format(row.value)}{row.note ? <span className="text-secondary"> · {row.note}</span> : null}</span></div>
      <div className="mt-1 h-2 rounded-full bg-border/50"><div className="h-2 rounded-full" style={{ width: `${Math.abs(row.value) / max * 100}%`, background: color }} /></div>
    </li>)}
  </ul>;
};
