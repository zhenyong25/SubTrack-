import React, { useMemo } from 'react';
import type { PokemonTrackedCard } from '../services/pokemonCardService';
import { collectionHistory, type PptPoint } from '../services/pptPriceService';
import { formatMoney, type Fx } from './PokemonPptPrices';
import { SeriesChart, SeriesChips, Swatch, moneyFormatters, slotColor, useDarkMode, useHiddenSeries, type ChartSeries } from './SeriesChart';

// The collection at a glance: value over time (Total, Slabs, Raw) in the shared chart language,
// and how the collection splits between raw cards and slabs, by count and by value.
// Slabs and Raw keep the same colours in every chart here (categorical slots 2 and 3).

const isSlab = (card: PokemonTrackedCard) => card.grade !== 'Raw';
const day = (value: string | number) => new Date(`${String(value).slice(0, 10)}T00:00:00`);


interface Part { key: 'slabs' | 'raw'; label: string; color: string; count: number; value: number }

// One whole split into parts: each part its own block, share printed where it fits.
const SegmentedBar: React.FC<{ title: string; parts: Part[]; measure: 'count' | 'value'; describe: (part: Part) => string }> = ({ title, parts, measure, describe }) => {
  const total = parts.reduce((sum, part) => sum + part[measure], 0);
  return <div>
    <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-secondary">{title}</p>
    {total > 0 ? <div className="flex h-7 w-full gap-0.5" role="img" aria-label={`${title}: ${parts.map(part => `${part.label} ${describe(part)}, ${Math.round(part[measure] / total * 100)}%`).join('; ')}`}>
      {parts.filter(part => part[measure] > 0).map(part => { const share = part[measure] / total; return <div key={part.key} title={`${part.label}: ${describe(part)} (${(share * 100).toFixed(1)}%)`}
        className="flex min-w-0 items-center overflow-hidden rounded px-2 text-xs font-bold text-white" style={{ width: `${share * 100}%`, background: part.color }}>
        {share >= 0.12 && <span className="truncate tabular-nums">{Math.round(share * 100)}%</span>}
      </div>; })}
    </div> : <div className="flex h-7 items-center rounded border border-dashed border-border px-2 text-xs text-secondary">No prices yet</div>}
  </div>;
};

export const PokemonCollectionCharts: React.FC<{ cards: PokemonTrackedCard[]; values: Record<string, number | null>; fx: Fx; pointsFor: (card: PokemonTrackedCard) => PptPoint[] }> = ({ cards, values, fx, pointsFor }) => {
  const dark = useDarkMode();
  const [hidden, toggle] = useHiddenSeries();
  const rows = useMemo(() => collectionHistory(cards, pointsFor), [cards, values]); // values change whenever the points do
  const money = (usd: number) => formatMoney(usd, fx);
  const axis = moneyFormatters(fx.currency).axis;
  const series: ChartSeries[] = [
    { key: 'total', label: 'Total', color: slotColor(0, dark) },
    { key: 'slabs', label: 'Slabs', color: slotColor(1, dark) },
    { key: 'raw', label: 'Raw', color: slotColor(2, dark) },
  ];
  const parts: Part[] = (['slabs', 'raw'] as const).map(key => {
    const list = cards.filter(card => (key === 'slabs') === isSlab(card));
    return { key, label: key === 'slabs' ? 'Slabs' : 'Raw', color: slotColor(key === 'slabs' ? 1 : 2, dark), count: list.length, value: list.reduce((sum, card) => sum + (values[card.id] ?? 0), 0) };
  });
  // Grades in their natural order, best first, on one baseline; slab grades in the slab colour.
  const grades = useMemo(() => {
    const counts = new Map<string, { count: number; value: number }>();
    cards.forEach(card => { const entry = counts.get(card.grade) || { count: 0, value: 0 }; entry.count += 1; entry.value += values[card.id] ?? 0; counts.set(card.grade, entry); });
    const rank = (grade: string) => grade === 'Raw' ? -1 : Number(grade.replace('PSA ', ''));
    return [...counts].sort((a, b) => rank(b[0]) - rank(a[0])).map(([grade, entry]) => ({ grade, ...entry }));
  }, [cards, values]);
  const maxCount = Math.max(1, ...grades.map(grade => grade.count));
  const latest = (rows.at(-1) || {}) as unknown as Record<string, number>;
  if (!cards.length) return null;

  return <div className="grid gap-3 lg:grid-cols-5">
    <div className="min-w-0 rounded-2xl border border-border bg-background p-4 lg:col-span-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-secondary">Collection value over time</p>
          <p className="mt-0.5 text-xs text-secondary">Your cards today at each day's price · {fx.currency}</p>
        </div>
      </div>
      {rows.length > 1 ? <>
        <div className="mt-3"><SeriesChips series={series} latest={latest} hidden={hidden} onToggle={toggle} format={money} /></div>
        <div className="mt-3 h-56">
          <SeriesChart id="pokemon" data={rows.map(row => ({ date: row.date, total: Number(row.total) * fx.rate, slabs: Number(row.slabs) * fx.rate, raw: Number(row.raw) * fx.rate }))}
            xKey="date" series={series} hidden={hidden} dark={dark}
            format={value => formatMoney(value / fx.rate, fx)} axisFormat={axis}
            tickFormat={value => day(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
            labelFormat={value => day(value).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })} />
        </div>
      </> : <div className="mt-3 flex h-56 items-center justify-center rounded-xl border border-dashed border-border p-6 text-center text-xs text-secondary">
        {rows.length ? 'Prices are saved once a day, so the chart starts tomorrow, when there are two days to compare.' : 'Connect your cards to live prices (open a card) and their value will be charted here day by day.'}
      </div>}
    </div>

    <div className="min-w-0 space-y-4 rounded-2xl border border-border bg-background p-4 lg:col-span-2">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Legend">
        {parts.map(part => <span key={part.key} className="inline-flex items-center gap-1.5 text-textMain"><Swatch color={part.color} /><span className="font-semibold">{part.label}</span><span className="text-secondary">{part.count} · {money(part.value)}</span></span>)}
      </div>
      <SegmentedBar title="By number of cards" parts={parts} measure="count" describe={part => `${part.count} ${part.count === 1 ? 'card' : 'cards'}`} />
      <SegmentedBar title="By value" parts={parts} measure="value" describe={part => money(part.value)} />
      <div>
        <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-secondary">By grade</p>
        <ul className="space-y-1.5">
          {grades.map(grade => <li key={grade.grade} className="grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-2 text-xs">
            <span className="font-semibold text-textMain">{grade.grade}</span>
            <span className="h-2 rounded-full bg-border/60"><span className="block h-2 rounded-full" style={{ width: `${grade.count / maxCount * 100}%`, background: slotColor(grade.grade === 'Raw' ? 2 : 1, dark) }} /></span>
            <span className="tabular-nums text-secondary">{grade.count} · {grade.value ? money(grade.value) : '-'}</span>
          </li>)}
        </ul>
      </div>
    </div>
  </div>;
};
