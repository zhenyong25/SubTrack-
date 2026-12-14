import React, { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Layers } from 'lucide-react';
import type { PokemonTrackedCard } from '../services/pokemonCardService';
import { loadPriceFeed } from '../services/pokemonSetPrices';
import { freeMarketPoints } from '../services/pokemonMarketService';
import { priceTrend, type PptPoint, type ValueSource } from '../services/pptPriceService';
import { formatMoney, type Fx } from './PokemonPptPrices';

const scopes = ['My cards', 'English market', 'Japanese market'] as const;
type Scope = typeof scopes[number];
type Feed = Awaited<ReturnType<typeof loadPriceFeed>>;
type Props = {
  cards: PokemonTrackedCard[];
  valued: Record<string, { source: ValueSource | null; points: PptPoint[] }>;
  fx: Fx;
  onOpen: (id: string) => void;
};

function Change({ price, gain, fx }: { price: number; gain: number; fx: Fx }) {
  return <span className="shrink-0 text-right text-xs font-bold tabular-nums">
    <span className="block text-[11px] font-medium text-secondary">From {formatMoney(price - gain, fx)}</span>
    <span className="block">{formatMoney(price, fx)}</span>
    <span className="text-emerald-600 dark:text-emerald-400">+{formatMoney(gain, fx)} · +{(100 * gain / (price - gain)).toFixed(1)}%</span>
  </span>;
}

export default function PokemonRising({ cards, valued, fx, onOpen }: Props) {
  const [scope, setScope] = useState<Scope>('My cards');
  const [period, setPeriod] = useState(7);
  const [sort, setSort] = useState('amount');
  const [feeds, setFeeds] = useState<Partial<Record<Scope, Feed>>>({});
  const feed = feeds[scope];
  useEffect(() => {
    if (scope === 'My cards') return;
    let active = true;
    loadPriceFeed(scope.split(' ')[0]).then(data => {
      if (active) setFeeds(current => ({ ...current, [scope]: data }));
    });
    return () => { active = false; };
  }, [scope]);

  const compared = useMemo(() => cards.flatMap(card => {
    const { source, points } = valued[card.id];
    // Switching providers can look like a sudden increase.
    const quotes = source === 'free' ? freeMarketPoints(card) : [];
    const latest = quotes.at(-1);
    const days = latest && new Set(quotes.filter(q => q.source === latest.source && q.currency === latest.currency
      && q.sourceId === latest.sourceId && q.variant === latest.variant).map(q => q.day));
    const last = points.at(-1);
    if (!last) return [];
    const cutoff = Date.parse(last.day) - period * 86400000;
    const history = points.filter(p => (!days || days.has(p.day)) && Date.parse(p.day) >= cutoff);
    const trend = priceTrend(history, card.grade, period);
    return trend ? [{ card, trend, last }] : [];
  }), [cards, valued, period]);
  const rising = compared.filter(row => row.trend.change > 0).sort((a, b) =>
    sort === 'amount' ? b.trend.change - a.trend.change : b.trend.pct - a.trend.pct);
  const ranking = feed?.rising?.[period];
  const market = ranking ? (sort === 'percent' ? ranking.percent : ranking.amount) : [];
  const rowStyle = 'flex w-full items-center gap-3 border-t border-border py-3 text-left hover:bg-background';
  return <section className="space-y-3">
    <div className="flex flex-wrap gap-2">
      {scopes.map(label => <button key={label} type="button" aria-pressed={scope === label} onClick={() => setScope(label)}
        className={`rounded-full px-3 py-2 text-xs font-bold ${scope === label ? 'bg-primary text-white' : 'bg-background text-secondary'}`}>{label}</button>)}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold">Biggest price gains</h3>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Comparison period" className="flex rounded-lg bg-background p-1">
          {[1, 7, 30].map(days => <button type="button" key={days} aria-pressed={period === days} onClick={() => setPeriod(days)}
            className={`rounded-md px-3 py-1.5 text-xs font-bold ${period === days ? 'bg-surface text-primary shadow-sm' : 'text-secondary'}`}>{days}D</button>)}
        </div>
        <select aria-label="Sort gains" value={sort} onChange={event => setSort(event.target.value)}
          className="rounded-lg border border-border bg-surface px-2 py-2 text-xs font-semibold">
          <option value="amount">Gain ({fx.currency})</option>
          <option value="percent">Gain (%)</option>
        </select>
      </div>
    </div>
    {scope === 'My cards' ? <>
      <p className="text-xs text-secondary">{rising.length} rising · {compared.length} of {cards.length} cards compared at their owned grade. Each comparison ends at the latest quote and covers up to {period} {period === 1 ? 'day' : 'days'}.</p>
      {rising.map(({ card, trend, last }) => <button type="button" className={rowStyle} key={card.id} onClick={() => onOpen(card.id)}>
        {card.imageUrl ? <img src={card.imageUrl} alt="" loading="lazy" className="h-12 w-9 rounded object-contain" /> : <Layers className="w-9 shrink-0 text-secondary" />}
        <span className="min-w-0 flex-1 text-xs text-secondary">
          <span className="block truncate text-sm font-bold text-textMain">{card.name}</span>
          <span className="block truncate">{card.set} #{card.number} · {card.variant} {card.grade}</span>
          {trend.since} → {last.day}
        </span>
        <Change price={last.amount} gain={trend.change} fx={fx} />
      </button>)}
      {!rising.length && <p className="rounded-xl bg-background p-4 text-sm text-secondary">{!cards.length ? 'Add cards to track their prices, or browse either market above.' : !compared.length ? 'Each card needs two dates from the same source within this period. Try a longer period or check after the next price update.' : 'No gains among the cards with comparable prices.'}</p>}
    </> : feed === undefined ? <p role="status">Loading prices…</p>
      : !feed ? <p role="alert">Market prices are unavailable. Select another market and return to retry.</p>
      : !ranking ? <p className="rounded-xl bg-background p-4 text-sm text-secondary">No matching market prices for this period. Try another comparison period.</p> : <>
        <div className="space-y-1 text-xs text-secondary">
          <p><strong className="text-textMain">{ranking.count.toLocaleString()} rising</strong> ? {ranking.compared.toLocaleString()} raw cards compared
            {market.length > 0 && <> ? Top {market.length} by {sort === 'percent' ? 'percentage' : 'price increase'}</>}</p>
          <p>TCGplayer via TCGCSV ? {ranking.since} ? {feed.updated.slice(0, 10)} UTC</p>
        </div>
        {!market.length && <p>No increases in this period.</p>}
        {market.map(card => <a key={card.id} href={`https://www.tcgplayer.com/product/${card.id}`} target="_blank" rel="noreferrer" className={rowStyle}>
          <img src={`https://tcgplayer-cdn.tcgplayer.com/product/${card.id}_200w.jpg`} alt="" loading="lazy" className="h-12 w-9 rounded object-contain" />
          <span className="min-w-0 flex-1 text-xs text-secondary">
            <span className="block truncate text-sm font-bold text-textMain">{card.name}</span>
            {card.set} #{card.number} · {card.finish}
          </span>
          <Change price={card.price} gain={card.price - card.before} fx={fx} />
          <ExternalLink size={14} className="hidden text-secondary sm:block" />
        </a>)}
      </>}
  </section>;
}
