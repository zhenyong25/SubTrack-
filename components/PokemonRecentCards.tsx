import React from 'react';
import { Layers } from 'lucide-react';
import type { PokemonTrackedCard } from '../services/pokemonCardService';

// The card tracker's additions, newest first, for Recent Entries. Cards are appended as they are
// added, so the stored order is the history even for older cards with no recorded date.
const LIMIT = 30;

export const PokemonRecentCards: React.FC<{ cards: PokemonTrackedCard[]; priceOf: (card: PokemonTrackedCard) => string | null }> = ({ cards, priceOf }) => (
  <div className="space-y-2">
    {cards.slice(-LIMIT).reverse().map(card => {
      const price = priceOf(card);
      return (
        <div key={card.id} className="flex items-center gap-3 rounded-2xl border border-border bg-background px-4 py-3">
          {card.imageUrl
            ? <img src={card.imageUrl} alt="" loading="lazy" className="h-14 w-10 shrink-0 rounded object-contain" />
            : <span className="flex h-14 w-10 shrink-0 items-center justify-center rounded border border-border text-secondary"><Layers size={16} /></span>}
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-textMain">{card.name}</p>
            <p className="truncate text-xs text-secondary">{[card.set, card.number && `#${card.number}`].filter(Boolean).join(' · ')}</p>
            <p className="mt-1 text-[10px] text-secondary">{card.addedAt ? `Added ${new Date(card.addedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}` : 'Date added not recorded'}</p>
          </div>
          <div className="shrink-0 text-right">
            {price && <p className="text-sm font-bold text-textMain">{price}</p>}
            <p className="text-[10px] text-secondary">{[card.variant, card.grade].filter(Boolean).join(' · ')}</p>
          </div>
        </div>
      );
    })}
    {cards.length > LIMIT && <p className="py-1 text-center text-xs text-secondary">Showing the latest {LIMIT}. All {cards.length} are in the card tracker.</p>}
  </div>
);
