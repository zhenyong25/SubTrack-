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
  light: { grid: '#cbd5e1', axis: '#64748b', zero: '#94a3b8' },
  dark: { grid: '#334155', axis: '#94a3b8', zero: '#64748b' },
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
  const rows = payload.filter((item, index, all) => item.dataKey !== undefined && byKey.has(String(item.dataKey)) && all.findIndex(other => other.dataKey === item.dataKey) === index);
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
      <YAxis width={64} tickFormatter={axisFormat} tick={{ fontSize: 11, fill: chrome.axis }} tickLine={false} axisLine={false} domain={['auto', 'auto']} />
      {zeroLine && <ReferenceLine y={0} stroke={chrome.zero} strokeWidth={1.5} />}
      <Tooltip content={<SeriesTooltip series={shown} format={format} labelFormat={labelFormat} />} cursor={{ stroke: chrome.axis, strokeWidth: 1, strokeDasharray: '4 4' }} />
      {lead && <Area dataKey={lead.key} name={lead.label} type="monotone" stroke={lead.color} strokeWidth={2.5} fill={`url(#${gradient})`}
        dot={single ? { r: 4, fill: lead.color } : false} activeDot={{ r: 5, stroke: 'var(--color-surface, #fff)', strokeWidth: 2 }} isAnimationActive={false} />}
      {rest.map(item => <Line key={item.key} dataKey={item.key} name={item.label} type="monotone" stroke={item.color} strokeWidth={2}
        dot={single ? { r: 4, fill: item.color } : false} activeDot={{ r: 4, stroke: 'var(--color-surface, #fff)', strokeWidth: 2 }} isAnimationActive={false} />)}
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
