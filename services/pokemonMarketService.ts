import type { PokemonTrackedCard, CardGrade } from './pokemonCardService';
export interface PokemonMarketQuote {
  source: string;
  sourceId: string;
  grade: CardGrade;
  amount: number;
  currency: string;
  variant: string;
  updatedAt: string | null;
  url: string;
  basis: string;
}
export interface PokemonMarketResult {
  fetchedAt: string;
  quotes: PokemonMarketQuote[];
  messages: string[];
}
export function marketIdentityKey(card: PokemonTrackedCard): string {
  return JSON.stringify([card.language, card.catalogSetId, card.catalogId, card.set, card.number, card.name, card.englishSpeciesName, card.rarity]);
}
export const marketSnapshotKey = (card: PokemonTrackedCard) => `subtrack_pokemon_market_v1:${marketIdentityKey(card)}`;
// The newest saved quote for the grade you own, from the snapshots PokemonMarketPanel keeps on this device.
export function cachedOwnedQuote(card: PokemonTrackedCard): PokemonMarketQuote | null {
  try {
    const snapshots = JSON.parse(localStorage.getItem(marketSnapshotKey(card)) || '[]');
    const quotes: PokemonMarketQuote[] = Array.isArray(snapshots) && Array.isArray(snapshots[0]?.quotes) ? snapshots[0].quotes : [];
    return quotes.find(quote => quote.grade === card.grade && quote.amount > 0) || null;
  } catch { return null; }
}
export async function fetchPokemonMarket(card: PokemonTrackedCard, signal?: AbortSignal): Promise<PokemonMarketResult> {
  const response = await fetch('/api/pokemon/market', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: card.name, englishName: card.englishSpeciesName, pokedexNumber: card.pokedexNumber, language: card.language, set: card.set, setCode: card.catalogSetId, number: card.number, catalogId: card.catalogId }),
    signal,
  });
  if (!response.ok) throw new Error('Market prices could not be fetched. Try again later.');
  const result = await response.json();
  if (!Array.isArray(result.quotes) || !Array.isArray(result.messages)) throw new Error('The market source returned an invalid response.');
  return result;
}

