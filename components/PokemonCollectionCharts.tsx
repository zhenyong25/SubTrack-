import React, { useMemo } from 'react';
import type { PokemonTrackedCard } from '../services/pokemonCardService';
import { collectionHistory, type PptPoint } from '../services/pptPriceService';
import { formatMoney, type Fx } from './PokemonPptPrices';
import { RARITY_TIERS, languageMix } from '../services/pokemonRarity';
import { languageShort } from '../services/pokemonSetInfo';
import { PokemonPullRates } from './PokemonPullRates';
import { SeriesChart, SeriesChips, Swatch, moneyFormatters, slotColor, useDarkMode, useHiddenSeries, type ChartSeries } from './SeriesChart';

// The collection at a glance: value over time (Total, Slabs, Raw) in the shared chart language,
// and how the collection splits between raw cards and slabs, by count and by value.
// Slabs and Raw keep the same colours in every chart here (categorical slots 2 and 3).

const isSlab = (card: PokemonTrackedCard) => card.grade !== 'Raw';
const day = (value: string | number) => new Date(`${String(value).slice(0, 10)}T00:00:00`);


interface Part { key: string; label: string; color: string; count: number; value: number }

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

  return <div className="space-y-3"><div className="grid gap-3 lg:grid-cols-5">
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
  </div>
  <PokemonLanguageRarity cards={cards} values={values} money={money} dark={dark} />
  <PokemonPullRates cards={cards} />
  </div>;
};

// Fixed colours per language so English is always the same blue wherever it appears.
const LANGUAGE_SLOTS: Record<string, number> = { English: 0, Japanese: 7, 'Traditional Chinese': 3, 'Simplified Chinese': 4, Korean: 6, Unknown: 5 };
const EXTRA_SLOTS = [6, 5, 1, 2];
const percent = (rate: number | null) => rate === null ? '-' : `${(rate * 100).toFixed(rate > 0 && rate < 0.1 ? 1 : 0)}%`;
type RateKey = 'hitRate' | 'sirRate' | 'irRate';
const RATES: [string, RateKey][] = [['Share that are hits', 'hitRate'], ['Share SIR / SAR', 'sirRate'], ['Share IR / AR', 'irRate']];

// The collection by printing language: how many cards and how much value each holds, which
// rarities make it up, and what share of each language's cards are hits (SIR/SAR, IR/AR, gold,
// ultra and shiny) among those whose rarity is known.
export const PokemonLanguageRarity: React.FC<{ cards: PokemonTrackedCard[]; values: Record<string, number | null>; money: (usd: number) => string; dark: boolean }> = ({ cards, values, money, dark }) => {
  const mix = useMemo(() => languageMix(cards, values), [cards, values]);
  const all = useMemo(() => languageMix(cards.map(card => ({ ...card, language: 'All' })), values)[0], [cards, values]);
  if (!mix.length || !all) return null;
  const colorOf = (language: string, index: number) => slotColor(LANGUAGE_SLOTS[language] ?? EXTRA_SLOTS[index % EXTRA_SLOTS.length], dark);
  const parts: Part[] = mix.map((entry, index) => ({ key: entry.language, label: entry.language, color: colorOf(entry.language, index), count: entry.count, value: entry.value }));
  const tiers = RARITY_TIERS.filter(tier => all.tiers[tier.key] > 0);
  const columns = mix.length > 1 ? [...mix, all] : mix;
  const unknown = all.tiers.unknown;
  // Cells tinted by their share of the language's cards with a known rarity.
  const shade = (count: number, of: number) => count && of ? `color-mix(in srgb, ${slotColor(1, dark)} ${Math.round(8 + count / of * 55)}%, transparent)` : undefined;

  return <div className="grid gap-3 lg:grid-cols-5">
    <div className="min-w-0 space-y-4 rounded-2xl border border-border bg-background p-4 lg:col-span-2">
      <div>
        <p className="text-[11px] font-bold uppercase tracking-wider text-secondary">By language</p>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Language legend">
          {parts.map(part => <span key={part.key} className="inline-flex items-center gap-1.5 text-textMain"><Swatch color={part.color} /><span className="font-semibold">{part.label}</span><span className="text-secondary">{part.count} · {money(part.value)}</span></span>)}
        </div>
      </div>
      <SegmentedBar title="Cards by language" parts={parts} measure="count" describe={part => `${part.count} ${part.count === 1 ? 'card' : 'cards'}`} />
      <SegmentedBar title="Value by language" parts={parts} measure="value" describe={part => money(part.value)} />
      <div>
        <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-secondary">Share of hits by language</p>
        <ul className="space-y-1.5">
          {mix.map((entry, index) => <li key={entry.language} className="grid grid-cols-[7.5rem_minmax(0,1fr)_auto] items-center gap-2 text-xs" title={`${entry.hits} hits of ${entry.known} cards with a known rarity`}>
            <span className="truncate font-semibold text-textMain">{entry.language}</span>
            <span className="h-2 rounded-full bg-border/60"><span className="block h-2 rounded-full" style={{ width: `${(entry.hitRate ?? 0) * 100}%`, background: colorOf(entry.language, index) }} /></span>
            <span className="tabular-nums text-secondary">{percent(entry.hitRate)} · {entry.hits}/{entry.known}</span>
          </li>)}
        </ul>
      </div>
    </div>

    <div className="min-w-0 rounded-2xl border border-border bg-background p-4 lg:col-span-3">
      <p className="text-[11px] font-bold uppercase tracking-wider text-secondary">Rarity by language</p>
      <p className="mt-0.5 text-xs text-secondary">Cards of each rarity you hold, per printing language. The shares at the bottom are of your own cards with a known rarity. For the odds of pulling each rarity from a pack, see Pull rates per pack below.</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[26rem] border-separate border-spacing-0.5 text-xs">
          <thead><tr>
            <th className="py-1 pr-2 text-left font-semibold text-secondary">Rarity</th>
            {columns.map((entry, index) => <th key={entry.language} className="px-2 py-1 text-right font-semibold text-textMain" title={entry.language}>
              {entry === all ? 'All' : <span className="inline-flex items-center gap-1"><Swatch color={colorOf(entry.language, index)} />{languageShort(entry.language)}</span>}
            </th>)}
          </tr></thead>
          <tbody>
            {tiers.map(tier => <tr key={tier.key} title={tier.hint}>
              <td className={`py-1 pr-2 ${tier.hit ? 'font-semibold text-textMain' : 'text-secondary'}`}>{tier.label}</td>
              {columns.map(entry => { const count = entry.tiers[tier.key]; const rated = tier.key !== 'unknown' && count > 0 && entry.known > 0; return <td key={entry.language}
                className={`rounded px-2 py-1 text-right tabular-nums ${entry === all ? 'font-semibold' : ''} ${count ? 'text-textMain' : 'text-secondary/50'}`}
                style={{ background: rated ? shade(count, entry.known) : undefined }}
                title={rated ? `${(count / entry.known * 100).toFixed(1)}% of ${entry === all ? 'all' : entry.language} cards with a known rarity` : undefined}>{count || '·'}</td>; })}
            </tr>)}
            {RATES.map(([label, key]) => <tr key={key} className="font-semibold">
              <td className="border-t border-border py-1.5 pr-2 text-textMain">{label}</td>
              {columns.map(entry => <td key={entry.language} className="border-t border-border px-2 py-1.5 text-right tabular-nums text-textMain">{percent(entry[key])}</td>)}
            </tr>)}
          </tbody>
        </table>
      </div>
      {unknown > 0 && <p className="mt-2 text-[11px] text-secondary">{unknown} {unknown === 1 ? 'card has' : 'cards have'} no rarity on record (usually entered by hand) and {unknown === 1 ? 'is' : 'are'} left out of the rates.</p>}
    </div>
  </div>;
};
