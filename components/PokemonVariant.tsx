import React, { useEffect, useState } from 'react';
import type { PokemonTrackedCard } from '../services/pokemonCardService';
import { catalogFinishes } from '../services/pokemonCatalogService';
import { listedVariants, loadSetPrices, setProduct, type SetPrices } from '../services/pokemonSetPrices';
import { formatMoney, type Fx } from './PokemonPptPrices';

const manual = ['Normal', 'Holo', 'Reverse Holo', 'Poké Ball', 'Master Ball', 'Mirror Holo', 'Cosmos Holo',
  'Cracked Ice Holo', 'Stamped', '1st Edition', '1st Edition Holo', 'Unlimited', 'Unlimited Holo', 'Shadowless'];
const custom = '__custom__';

export function VariantSelect({ feed, number, value, label, onChange, onCustom, copies = [], language, setId, cardId }: {
  language: string; setId?: string; cardId?: string;
  feed: SetPrices | null; number: string; value?: string; label: string;
  onChange: (value?: string) => void; onCustom?: () => void; copies?: PokemonTrackedCard[];
}) {
  const [focused, setFocused] = useState(false);
  const [extra, setExtra] = useState<string[]>([]);
  const variants = listedVariants(feed, number);
  const lookup = (focused || !!onCustom) && !variants.length && !!setId && !!cardId;
  useEffect(() => {
    if (!lookup) return;
    let active = true;
    catalogFinishes(language, setId!, cardId!).then(items => { if (active) setExtra(items); }).catch(() => {});
    return () => { active = false; };
  }, [lookup, language, setId, cardId]);
  const listed = variants.length ? variants : extra;
  const other = [...new Set([...copies.map(c => c.variant), value, ...manual])]
    .filter((v): v is string => !!v && !listed.includes(v));
  const count = (v?: string) => {
    const n = copies.filter(c => c.variant === v).length;
    return n ? ' ×' + n : '';
  };
  const option = (v: string) => <option key={v} value={v}>{v}{count(v)}</option>;
  return <select onFocus={() => setFocused(true)} aria-label={label} className="w-full min-w-0 rounded-lg border border-border bg-background px-1.5 py-2 text-xs font-semibold text-textMain"
    value={value || ''} onChange={e => e.target.value === custom ? onCustom?.() : onChange(e.target.value || undefined)}>
    <option value="">Unspecified{count()}</option>
    {listed.length > 0 && <optgroup label="Listed for this card">{listed.map(option)}</optgroup>}
    <optgroup label="Manual · check your card">{other.map(option)}</optgroup>
    {onCustom && <option value={custom}>Other finish…</option>}
  </select>;
}

export const VariantField: React.FC<{ card: PokemonTrackedCard; fx: Fx; onChange: (value?: string) => void }> = ({ card, fx, onChange }) => {
  const [feed, setFeed] = useState<SetPrices | null>(null);
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    let active = true;
    setFeed(null);
    loadSetPrices(card.language, card.catalogSetId).then(data => { if (active) setFeed(data); });
    return () => { active = false; };
  }, [card.language, card.catalogSetId]);
  const product = card.variant && setProduct(feed, card.number, card.variant);
  return <div className="space-y-1 rounded-xl border border-border p-3 text-xs">
    <div className="flex items-center justify-between gap-2"><b>Printing variant</b>
      {typing && <button type="button" className="font-bold text-primary" onClick={() => setTyping(false)}>Show list</button>}
    </div>
    {typing ? <input autoFocus required maxLength={60} aria-label="Custom variant" placeholder="Enter the finish or stamp"
      className="w-full rounded-lg border border-border bg-background p-2" value={card.variant || ''} onChange={e => onChange(e.target.value)}/>
      : <VariantSelect feed={feed} language={card.language} setId={card.catalogSetId} cardId={card.catalogId} number={card.number} value={card.variant} label="Printing variant" onChange={onChange} onCustom={() => { onChange(undefined); setTyping(true); }}/>}
    <p className="text-secondary">{!card.variant ? 'Raw means ungraded. Pick the finish separately, or leave it unspecified.'
      : product && product.usd ? 'Raw market · ' + formatMoney(product.usd, fx) + (card.grade === 'Raw' ? '' : ' · Excluded from graded value')
      : 'No matching raw quote. You can still save this printing.'}</p>
  </div>;
}
