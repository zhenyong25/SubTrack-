import React, { useEffect, useState } from 'react';
import { Area, CartesianGrid, ComposedChart, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

// Cumulative poker profit: Total as the emphasised area, Tournaments and Cash as thin lines.
// Colours are the dataviz reference slots 1-3 (blue, orange, aqua), validated all-pairs for colour
// blindness against this app's surfaces in both themes (light #f8fafc, dark #1e293b). Orange and
// aqua sit under 3:1 on the light surface, so every series also carries a direct label (the chips).

export type SeriesKey = 'total' | 'tournaments' | 'cash';
export interface ProfitPoint { date: string; total: number; tournaments: number; cash: number }

const PALETTE = {
  light: { total: '#257de0', tournaments: '#f47230', cash: '#00b894', grid: '#cbd5e1', axis: '#64748b', zero: '#94a3b8' },
  dark: { total: '#338ced', tournaments: '#e76624', cash: '#00a888', grid: '#334155', axis: '#94a3b8', zero: '#64748b' },
};
export const SERIES_LABELS: Record<SeriesKey, string> = { total: 'Total', tournaments: 'Tournaments', cash: 'Cash games' };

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
export const seriesColor = (key: SeriesKey, dark: boolean) => PALETTE[dark ? 'dark' : 'light'][key];

const usd = (value: number) => `${value < 0 ? '−' : ''}$${Math.abs(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (value: number) => `${value > 0 ? '+' : ''}${usd(value)}`;
const axisMoney = (value: number) => `${value < 0 ? '−' : ''}$${Math.abs(value).toLocaleString(undefined, { notation: Math.abs(value) >= 10000 ? 'compact' : 'standard', maximumFractionDigits: 1 })}`;
const tickDate = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const longDate = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

const Swatch: React.FC<{ color: string; line?: boolean }> = ({ color, line }) => <span aria-hidden className={`inline-block shrink-0 rounded-full ${line ? 'h-0.5 w-3' : 'h-2 w-2'}`} style={{ background: color }} />;

export const ProfitTooltip: React.FC<{ active?: boolean; label?: string; payload?: Array<{ dataKey?: string; value?: number }>; dark: boolean }> = ({ active, label, payload, dark }) => {
  if (!active || !payload?.length || !label) return null;
  const rows = payload.filter((item, index, all) => item.dataKey && all.findIndex(other => other.dataKey === item.dataKey) === index);
  return <div className="min-w-[180px] rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg">
    <p className="mb-1.5 font-semibold text-secondary">{longDate(label)}</p>
    {rows.map(item => { const key = item.dataKey as SeriesKey; return <p key={key} className="flex items-center justify-between gap-4 py-0.5">
      <span className="flex items-center gap-2 text-textMain"><Swatch color={seriesColor(key, dark)} />{SERIES_LABELS[key]}</span>
      <span className={`font-bold tabular-nums text-textMain ${key === 'total' ? 'text-sm' : ''}`}>{signed(Number(item.value))}</span>
    </p>; })}
  </div>;
};

// Legend + direct labels in one: the series' colour, name and latest value; click to show or hide.
export const SeriesChips: React.FC<{ keys: SeriesKey[]; latest: ProfitPoint; hidden: Set<SeriesKey>; onToggle: (key: SeriesKey) => void; dark: boolean }> = ({ keys, latest, hidden, onToggle, dark }) => (
  <div className="flex flex-wrap gap-2" role="group" aria-label="Series shown">
    {keys.map(key => { const off = hidden.has(key); return <button key={key} type="button" aria-pressed={!off} onClick={() => onToggle(key)}
      title={off ? `Show ${SERIES_LABELS[key]}` : `Hide ${SERIES_LABELS[key]}`}
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs transition ${off ? 'border-dashed border-border text-secondary opacity-60' : 'border-border bg-background text-textMain hover:border-primary/50'}`}>
      <Swatch color={seriesColor(key, dark)} />
      <span className="font-semibold">{SERIES_LABELS[key]}</span>
      <span className="font-bold tabular-nums">{signed(latest[key])}</span>
    </button>; })}
  </div>
);

export const CumulativeProfitChart: React.FC<{ data: ProfitPoint[]; keys: SeriesKey[]; hidden: Set<SeriesKey>; dark: boolean }> = ({ data, keys, hidden, dark }) => {
  const colors = PALETTE[dark ? 'dark' : 'light'];
  const shown = keys.filter(key => !hidden.has(key));
  // The headline series (Total, or the only one) is an area; the parts are thin lines over it.
  const [lead, ...rest] = shown;
  const single = data.length === 1;
  return <ResponsiveContainer width="100%" height="100%">
    <ComposedChart data={data} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
      <defs>
        {lead && <linearGradient id={`poker-fill-${lead}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={colors[lead]} stopOpacity={0.22} />
          <stop offset="100%" stopColor={colors[lead]} stopOpacity={0.02} />
        </linearGradient>}
      </defs>
      <CartesianGrid stroke={colors.grid} strokeOpacity={0.6} vertical={false} />
      <XAxis dataKey="date" tickFormatter={tickDate} minTickGap={48} tick={{ fontSize: 11, fill: colors.axis }} tickLine={false} axisLine={false} dy={6} />
      <YAxis width={60} tickFormatter={axisMoney} tick={{ fontSize: 11, fill: colors.axis }} tickLine={false} axisLine={false} domain={['auto', 'auto']} />
      <ReferenceLine y={0} stroke={colors.zero} strokeWidth={1.5} />
      <Tooltip content={<ProfitTooltip dark={dark} />} cursor={{ stroke: colors.axis, strokeWidth: 1, strokeDasharray: '4 4' }} />
      {lead && <Area dataKey={lead} name={SERIES_LABELS[lead]} type="monotone" stroke={colors[lead]} strokeWidth={2.5} fill={`url(#poker-fill-${lead})`}
        dot={single ? { r: 4, fill: colors[lead] } : false} activeDot={{ r: 5, stroke: 'var(--color-surface, #fff)', strokeWidth: 2 }} isAnimationActive={false} />}
      {rest.map(key => <Line key={key} dataKey={key} name={SERIES_LABELS[key]} type="monotone" stroke={colors[key]} strokeWidth={2}
        dot={single ? { r: 4, fill: colors[key] } : false} activeDot={{ r: 4, stroke: 'var(--color-surface, #fff)', strokeWidth: 2 }} isAnimationActive={false} />)}
    </ComposedChart>
  </ResponsiveContainer>;
};

// A small trend line for the side cards, in the same colour as that series in the main chart.
export const ProfitSparkline: React.FC<{ data: ProfitPoint[]; series: SeriesKey; dark: boolean }> = ({ data, series, dark }) => data.length < 2 ? null : (
  <div className="h-10 w-full" aria-hidden>
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 4, right: 2, left: 2, bottom: 4 }}>
        <YAxis hide domain={['auto', 'auto']} />
        <ReferenceLine y={0} stroke={PALETTE[dark ? 'dark' : 'light'].zero} strokeDasharray="3 3" />
        <Line dataKey={series} type="monotone" stroke={seriesColor(series, dark)} strokeWidth={2} dot={false} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  </div>
);
