import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, Loader2, Minus, Plus, Search } from 'lucide-react';
import type { PokemonTrackedCard } from '../services/pokemonCardService';
import { POKEMON_LANGUAGES, cardThumbnail, fetchPokemonSet, type CatalogCard, type CatalogSetDetail } from '../services/pokemonCatalogService';
import type { SetInfo } from '../services/pokemonSetInfo';
import { formatMoney, type Fx } from './PokemonPptPrices';
import { loadSetPrices, setProduct, type SetPrices } from '../services/pokemonSetPrices';
import { VariantSelect } from './PokemonVariant';
import { SetPicture } from './PokemonSetsView';

// One set's full card list from the catalog: what you have (and how many), what's missing, and a
// + and - on each card that add a raw copy to your collection or remove one.
export function catalogCardToTracked(match: CatalogCard, set: CatalogSetDetail, language: string): PokemonTrackedCard {
  return {
    id: crypto.randomUUID(), addedAt: new Date().toISOString(), name: match.name, set: set.name, number: match.localId, language, grade: 'Raw', certificate: '', notes: '', prices: [],
    catalogId: match.id, catalogSetId: set.id, imageUrl: cardThumbnail(match), rarity: match.rarity, catalogSourceUrl: match.sourceUrl || set.sourceUrl, pokedexNumber: match.pokedexNumber,
  };
}

// Your copies of one card grouped by grade, raw first, then slabs from the highest grade:
// "1 raw · PSA 10" on the tile, and a chip per grade that opens its newest copy.
export interface GradeGroup { grade: string; variant?: string; copies: PokemonTrackedCard[] }
const gradeRank = (grade: string) => grade === 'Raw' ? 100 : Number(grade.replace(/\D+/g, '')) || 0;
export function groupByGrade(copies: PokemonTrackedCard[]): GradeGroup[] {
  const groups = new Map<string, PokemonTrackedCard[]>();
  for (const copy of copies) {
    const key = JSON.stringify([copy.grade, copy.variant]);
    groups.set(key, [...(groups.get(key) || []), copy]);
  }
  return [...groups.values()].map(list => ({ grade: list[0].grade || 'Raw', variant: list[0].variant, copies: list })).sort((a, b) => gradeRank(b.grade) - gradeRank(a.grade));
}
export const gradeSummary = (groups: GradeGroup[]) => groups.map(({ grade, copies }) => grade === 'Raw' ? `${copies.length} raw` : `${grade}${copies.length > 1 ? ` ×${copies.length}` : ''}`).join(' · ');

const SHOW = [{ id: 'all', label: 'All' }, { id: 'owned', label: 'Have' }, { id: 'missing', label: 'Missing' }] as const;

export const PokemonSetDetail: React.FC<{
  language: string; info: SetInfo; cards: PokemonTrackedCard[]; values: Record<string, number | null>; fx: Fx;
  onBack: () => void; onQuickAdd: (card: PokemonTrackedCard) => void; onQuickRemove: (copyIds: string[]) => void; onOpenCard: (id: string) => void; onAddWithDetails: (card: PokemonTrackedCard) => void;
}> = ({ language, info, cards, values, fx, onBack, onQuickAdd, onQuickRemove, onOpenCard, onAddWithDetails }) => {
  const [detail, setDetail] = useState<CatalogSetDetail | null>(null);
  const [error, setError] = useState('');
  const [feed, setFeed] = useState<SetPrices | null>(null);
  const [byPrice, setByPrice] = useState(false);
  useEffect(() => {
    let active = true;
    setFeed(null);
    setByPrice(false);
    loadSetPrices(language, info.id).then(data => { if (active) setFeed(data); });
    return () => { active = false; };
  }, [language, info.id]);
  const [show, setShow] = useState<'all' | 'owned' | 'missing'>('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [added, setAdded] = useState<string | null>(null);
  useEffect(() => {
    const code = POKEMON_LANGUAGES.find(([, name]) => name === language)?.[0];
    if (!code) { setError('This language has no card catalog.'); return; }
    const controller = new AbortController();
    setDetail(null); setError('');
    fetchPokemonSet(code, info.id, controller.signal).then(setDetail).catch(e => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'The card list is unavailable.'); });
    return () => controller.abort();
  }, [language, info.id]);
  useEffect(() => { if (!added) return; const timer = setTimeout(() => setAdded(null), 1500); return () => clearTimeout(timer); }, [added]);

  // Your copies of each catalog card in this set.
  const mine = useMemo(() => {
    const map = new Map<string, PokemonTrackedCard[]>();
    cards.filter(card => card.language === language && card.catalogSetId?.toLowerCase() === info.id.toLowerCase() && card.catalogId)
      .forEach(card => map.set(card.catalogId!, [...(map.get(card.catalogId!) || []), card]));
    return map;
  }, [cards, language, info.id]);
  const list = detail?.cards || [];
  const products = useMemo(() => new Map(list.map(card => [card.id, setProduct(feed, card.localId)])), [list, feed]);
  const prices = [...products.values()].flatMap(product => product?.usd ? [product.usd] : []);
  const ownedCount = list.filter(card => mine.has(card.id)).length;
  const setValue = [...mine.values()].flat().reduce((sum, card) => sum + (values[card.id] ?? 0), 0);
  const shown = list.filter(card => (show === 'all' || (show === 'owned') === mine.has(card.id))
    && (!query.trim() || `${card.name} ${card.localId}`.toLowerCase().includes(query.trim().toLowerCase())));
  if (byPrice) shown.sort((a, b) => (products.get(b.id)?.usd || 0) - (products.get(a.id)?.usd || 0));
  const total = info.total || list.length;
  const share = total ? Math.min(1, ownedCount / total) : 0;
  const date = info.releaseDate ? new Date(`${info.releaseDate}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : null;

  return <div className="space-y-4">
    <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
      <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 self-start text-xs font-bold text-primary hover:underline sm:hidden"><ArrowLeft size={14} />All sets</button>
        <div className="relative aspect-[2/1] w-full shrink-0 overflow-hidden rounded-xl border border-border sm:w-56"><SetPicture info={info} /></div>
        <div className="min-w-0 flex-1 space-y-2">
          <button type="button" onClick={onBack} className="hidden items-center gap-1.5 text-xs font-bold text-primary hover:underline sm:inline-flex"><ArrowLeft size={14} />All sets</button>
          <h3 className="text-xl font-extrabold text-textMain">{info.name}</h3>
          <p className="text-xs text-secondary">{[language, info.id, date].filter(Boolean).join(' · ')}</p>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <div className="min-w-[180px] flex-1">
              <div className="flex justify-between text-xs"><span className="font-bold text-textMain">{ownedCount} / {total} collected</span><span className="text-secondary">{Math.round(share * 100)}%</span></div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-primary/15"><div className="h-full rounded-full bg-primary" style={{ width: `${share * 100}%` }} /></div>
            </div>
            <div><p className="text-[11px] font-bold uppercase tracking-wider text-secondary">Your value</p><p className="text-lg font-extrabold tabular-nums text-textMain">{ownedCount && !setValue ? '—' : formatMoney(setValue, fx)}</p></div>
          </div>
        </div>
      </div>
      {feed && list.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 text-xs text-secondary">
        <div>
          <p className="font-bold text-textMain">Raw market · {prices.length} of {list.length} priced{prices.length > 0 && ' · ' + formatMoney(prices.reduce((sum, price) => sum + price, 0), fx) + ' for priced cards'}</p>
          <p>TCGplayer via TCGCSV · {new Date(feed.updated).toLocaleDateString()} · One standard copy each</p>
        </div>
        {prices.length > 0 && <button type="button" aria-pressed={byPrice} onClick={() => setByPrice(!byPrice)}
          className="rounded-lg border border-border px-3 py-2 font-bold text-primary">{byPrice ? 'Sort by number' : 'Highest price first'}</button>}
      </div>}
      <div className="flex flex-wrap items-center gap-3 border-t border-border bg-background/50 px-4 py-3">
        <div className="relative min-w-[200px] flex-1">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-secondary" />
          <input className="w-full rounded-xl border border-border bg-background py-2 pl-8 pr-3 text-sm text-textMain" aria-label="Search this set" placeholder="Search name or number" value={query} onChange={e => setQuery(e.target.value)} />
        </div>
        <div className="flex gap-1 rounded-xl border border-border bg-background p-1" role="group" aria-label="Show">
          {SHOW.map(option => <button key={option.id} type="button" aria-pressed={show === option.id} onClick={() => setShow(option.id)}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold ${show === option.id ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}>
            {option.label}
            {(option.id === 'owned' || (option.id === 'missing' && list.length > 0)) && <span className={`inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${show === option.id ? 'bg-white/20 text-white' : 'bg-primary/10 text-primary'}`}>
              {option.id === 'owned' ? ownedCount : list.length - ownedCount}
            </span>}
          </button>)}
        </div>
      </div>
    </div>

    {error ? <p role="alert" className="rounded-2xl border border-border p-6 text-center text-sm text-red-500">{error}</p>
      : !detail ? <div className="flex items-center justify-center gap-2 rounded-2xl border border-border p-10 text-sm text-secondary"><Loader2 size={16} className="animate-spin" />{language === 'Simplified Chinese' ? 'Loading Chinese cards. The first download may take a minute…' : 'Loading cards…'}</div>
      : !list.length ? <p className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-secondary">The catalog has no card list for this set yet. Use Add card to enter cards by hand.</p>
      : <>
        <p className="text-xs text-secondary">{shown.length} of {list.length} cards · Choose a variant, then <b>+</b> adds a raw copy and <b>−</b> removes one of that printing. Tap the image for details.</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
          {shown.map(card => {
            const copies = mine.get(card.id) || [];
            const owned = copies.length > 0;
            const value = copies.reduce((sum, copy) => sum + (values[copy.id] ?? 0), 0);
            const priced = copies.some(copy => values[copy.id] !== null && values[copy.id] !== undefined);
            const variant = (selected[card.id] ?? copies.at(-1)?.variant) || undefined;
            const matching = copies.filter(copy => copy.variant === variant);
            const product = variant ? setProduct(feed, card.localId, variant) : products.get(card.id);
            const image = cardThumbnail(card) || product?.image;
            const tracked = () => ({ ...catalogCardToTracked(card, detail, language), variant });
            const grades = groupByGrade(copies);
            const mixed = grades.length > 1 || grades.some(group => group.grade !== 'Raw' || group.variant);
            return <div key={card.id} className={`flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-surface transition ${owned ? 'border-primary/60 ring-1 ring-primary/30' : 'border-border'}`}>
              <button type="button" onClick={() => matching.length ? onOpenCard(matching[matching.length - 1].id) : onAddWithDetails(tracked())} aria-label={matching.length ? `Open ${card.name} ${variant || ''}` : `Add ${card.name} ${variant || ''} with details`}
                className="group relative flex aspect-[5/7] items-center justify-center bg-gradient-to-b from-background to-border/40 p-2">
                {image ? <img src={image} alt="" loading="lazy" onError={event => {
                  const img = event.currentTarget;
                  if (product && img.src !== product.image) img.src = product.image;
                  else img.alt = card.name;
                }} className={`h-full w-full object-contain drop-shadow-md transition group-hover:scale-[1.03] ${owned ? '' : 'opacity-70 group-hover:opacity-100'}`} />
                  : <span className="px-2 text-center text-xs font-bold text-secondary">{card.name}</span>}
                {owned && <span className="absolute right-2 top-2 inline-flex items-center gap-0.5 rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold text-white"><Check size={10} />{grades.some(g => g.variant) ? copies.length + ' owned' : mixed ? gradeSummary(grades) : copies.length > 1 ? `×${copies.length}` : 'Have'}</span>}
              </button>
              <div className="flex flex-1 flex-col gap-0.5 border-t border-border p-3">
                <p className="truncate text-sm font-bold text-textMain" title={card.name}>{card.name}</p>
                <p className="truncate text-[11px] text-secondary">#{card.localId}{detail.cardCount?.official ? `/${detail.cardCount.official}` : ''}{card.rarity ? ` · ${card.rarity}` : ''}</p>
                <VariantSelect feed={feed} language={language} cardId={card.id} setId={info.id} number={card.localId} label={'Variant for ' + card.name + ' #' + card.localId}
                  value={variant} copies={copies} onChange={choice => {
                    setAdded(null);
                    setSelected(prev => ({ ...prev, [card.id]: choice || '' }));
                  }} />
                {matching.length > 0 && <button type="button" onClick={() => onAddWithDetails(tracked())} className="self-start py-1 text-[11px] font-bold text-primary hover:underline">Add with grade &amp; details</button>}
                {variant && !product?.usd && <span className="text-[11px] text-secondary">No matching raw price</span>}
                {product?.usd && <a href={product.url} target="_blank" rel="noopener noreferrer" className="mt-1 text-xs font-bold text-primary hover:underline" title={'TCGplayer · ' + product.finish}>Raw {formatMoney(product.usd, fx)} ↗</a>}
                {mixed && <div className="mt-1.5 flex flex-wrap gap-1" aria-label="Your copies by grade">
                  {grades.map(group => {
                    const groupValue = group.copies.reduce((sum, copy) => sum + (values[copy.id] ?? 0), 0);
                    const groupPriced = group.copies.some(copy => values[copy.id] !== null && values[copy.id] !== undefined);
                    const slab = group.grade !== 'Raw';
                    return <button key={JSON.stringify([group.grade, group.variant])} type="button" onClick={() => onOpenCard(group.copies[group.copies.length - 1].id)} title={`Open your ${slab ? group.grade : 'raw'} copy`}
                      className={`inline-flex max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold tabular-nums hover:border-primary ${slab ? 'border-amber-400/70 bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300' : 'border-border bg-background text-secondary'}`}>
                      <span className="break-words">{group.variant && group.variant + ' · '}{slab ? group.grade : 'Raw'}{group.copies.length > 1 ? ` ×${group.copies.length}` : ''}</span>
                      <span className="truncate font-semibold opacity-80">{groupPriced ? formatMoney(groupValue, fx) : '—'}</span>
                    </button>;
                  })}
                </div>}
                <div className="mt-auto flex items-end justify-between gap-2 pt-2">
                  <div className="min-w-0">
                    <p className={`truncate text-sm font-extrabold tabular-nums ${priced ? 'text-textMain' : 'text-secondary'}`}>{priced ? formatMoney(value, fx) : owned ? 'Unpriced' : product?.usd ? '' : '—'}</p>
                    <p className="text-[11px] text-secondary">Qty {copies.length}{mixed && grades.length > 1 ? ' · total' : ''}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                  {matching.length > 0 && <button type="button" onClick={() => { onQuickRemove(matching.map(copy => copy.id)); setAdded(null); }} aria-label={`Remove one ${card.name}`} title={'Remove one ' + (variant || 'unspecified') + ' copy'}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-full border-2 border-border text-secondary transition hover:border-red-500 hover:text-red-500">
                    <Minus size={15} />
                  </button>}
                  <button type="button" onClick={() => { onQuickAdd(tracked()); setAdded(card.id); }} aria-label={`Add a raw ${card.name}`} title={'Add a raw ' + (variant || 'unspecified') + ' copy'}
                    className={`grid h-8 w-8 shrink-0 place-items-center rounded-full border-2 transition ${added === card.id ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-primary text-primary hover:bg-primary hover:text-white'}`}>
                    {added === card.id ? <Check size={15} /> : <Plus size={15} />}
                  </button>
                  </div>
                </div>
              </div>
            </div>;
          })}
        </div>
      </>}
  </div>;
};
