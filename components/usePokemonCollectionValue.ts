import { useEffect, useMemo, useState } from 'react';
import type { PokemonTrackedCard } from '../services/pokemonCardService';
import { openPokemonCardStore } from '../services/pokemonCardStorage';
import { freeMarketPoints } from '../services/pokemonMarketService';
import { ownedValuePoints, type PptPoint, type ValueSource } from '../services/pptPriceService';
import { loadPptPrices } from '../services/pptPriceStore';
import { fallbackRate, fetchUsdRate } from '../services/fxService';
import { quoteToUsd, useUsdRates, type Fx } from './PokemonPptPrices';

// How the card tracker values each card, shared by the tracker and the collection-value chart in
// Investments: PokemonPriceTracker for the owned grade, else the free sources, all in USD.
export function useCardValuation(cards: PokemonTrackedCard[], fx: Fx, priceTick: number) {
  const freeCurrencies = useMemo(() => cards.flatMap(card => freeMarketPoints(card).map(point => point.currency)), [cards, priceTick]);
  const rates = useUsdRates(freeCurrencies);
  const valued = useMemo<Record<string, { source: ValueSource | null; points: PptPoint[] }>>(
    () => Object.fromEntries(cards.map(card => [card.id, ownedValuePoints(card, (amount, currency) => quoteToUsd(amount, currency, fx, rates))])), [cards, priceTick, fx, rates]);
  const values = useMemo<Record<string, number | null>>(() => Object.fromEntries(cards.map(card => [card.id, valued[card.id]?.points.at(-1)?.amount ?? null])), [cards, valued]);
  return { valued, values };
}

export function useUsdFx(currency: string): Fx {
  const [fx, setFx] = useState<Fx>(() => ({ currency, ...fallbackRate(currency) }));
  useEffect(() => { let active = true; fetchUsdRate(currency).then(rate => { if (active) setFx({ currency, ...rate }); }); return () => { active = false; }; }, [currency]);
  return fx;
}

// The tracker announces every change to the collection or its prices, so other views stay current.
export const POKEMON_CARDS_EVENT = 'subtrack:pokemon-cards';
export const announcePokemonCards = (cards: PokemonTrackedCard[]) => window.dispatchEvent(new CustomEvent(POKEMON_CARDS_EVENT, { detail: cards }));

// Just how many cards the tracker holds, without pricing them: for labels shown on every tab.
export function usePokemonCardCount(): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    openPokemonCardStore().then(store => { if (active) setCount(current => current ?? store.cards.length); }).catch(() => { if (active) setCount(current => current ?? 0); });
    const listen = (event: Event) => { const next = (event as CustomEvent<PokemonTrackedCard[]>).detail; if (Array.isArray(next)) setCount(next.length); };
    window.addEventListener(POKEMON_CARDS_EVENT, listen);
    return () => { active = false; window.removeEventListener(POKEMON_CARDS_EVENT, listen); };
  }, []);
  return count;
}

export function usePokemonCollection(currency: string, enabled = true) {
  const [cards, setCards] = useState<PokemonTrackedCard[] | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    openPokemonCardStore().then(async store => {
      if (!active) return;
      setCards(current => current ?? store.cards);
      await loadPptPrices(store.cards);
      if (active) setTick(n => n + 1);
    }).catch(() => { if (active) setCards(current => current ?? []); });
    const listen = (event: Event) => { const next = (event as CustomEvent<PokemonTrackedCard[]>).detail; if (Array.isArray(next)) { setCards(next); setTick(n => n + 1); } };
    window.addEventListener(POKEMON_CARDS_EVENT, listen);
    return () => { active = false; window.removeEventListener(POKEMON_CARDS_EVENT, listen); };
  }, [enabled]);
  const fx = useUsdFx(currency);
  const { valued, values } = useCardValuation(cards || [], fx, tick);
  return { cards, fx, valued, values };
}
