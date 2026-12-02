import React from 'react';
import { SeriesChart, SeriesChips as Chips, Sparkline, moneyFormatters, slotColor, type ChartSeries } from './SeriesChart';

// Cumulative poker profit, in the shared investment chart language (components/SeriesChart.tsx):
// Total as the emphasised area, Tournaments and Cash as thin lines - categorical slots 1-3.

export { useDarkMode } from './SeriesChart';
export type SeriesKey = 'total' | 'tournaments' | 'cash';
export interface ProfitPoint { date: string; total: number; tournaments: number; cash: number }

const SLOT: Record<SeriesKey, number> = { total: 0, tournaments: 1, cash: 2 };
export const SERIES_LABELS: Record<SeriesKey, string> = { total: 'Total', tournaments: 'Tournaments', cash: 'Cash games' };
export const seriesColor = (key: SeriesKey, dark: boolean) => slotColor(SLOT[key], dark);
const toSeries = (keys: SeriesKey[], dark: boolean): ChartSeries[] => keys.map(key => ({ key, label: SERIES_LABELS[key], color: seriesColor(key, dark) }));

const usd = moneyFormatters('USD');
const day = (value: string | number) => new Date(`${String(value).slice(0, 10)}T00:00:00`);
const tickDate = (value: string | number) => day(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const longDate = (value: string | number) => day(value).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

export const SeriesChips: React.FC<{ keys: SeriesKey[]; latest: ProfitPoint; hidden: Set<SeriesKey>; onToggle: (key: SeriesKey) => void; dark: boolean }> = ({ keys, latest, hidden, onToggle, dark }) => (
  <Chips series={toSeries(keys, dark)} latest={latest as unknown as Record<string, number>} hidden={hidden as Set<string>} onToggle={key => onToggle(key as SeriesKey)} format={usd.signed} />
);

export const CumulativeProfitChart: React.FC<{ data: ProfitPoint[]; keys: SeriesKey[]; hidden: Set<SeriesKey>; dark: boolean }> = ({ data, keys, hidden, dark }) => (
  <SeriesChart id="poker" data={data as unknown as Array<Record<string, number | string>>} xKey="date" series={toSeries(keys, dark)} hidden={hidden as Set<string>} dark={dark}
    format={usd.signed} axisFormat={usd.axis} tickFormat={tickDate} labelFormat={longDate} zeroLine />
);

export const ProfitSparkline: React.FC<{ data: ProfitPoint[]; series: SeriesKey; dark: boolean }> = ({ data, series, dark }) => (
  <Sparkline data={data as unknown as Array<Record<string, number | string>>} dataKey={series} color={seriesColor(series, dark)} dark={dark} zeroLine />
);
