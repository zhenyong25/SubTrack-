import { dailyRawPrice } from './pokemonSetPrices';
import { writeWithSpace } from './deviceStorage';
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
  return JSON.stringify([card.language, card.catalogSetId, card.catalogId, card.set, card.number, card.name, card.englishSpeciesName, card.rarity, ...(card.variant ? [card.variant] : [])]);
}
export const marketSnapshotKey = (card: PokemonTrackedCard) => `subtrack_pokemon_market_v1:${marketIdentityKey(card)}`;
// Free-source snapshots kept on this device: newest first, the latest one per day, up to 90 days.
// Quantity changes recalculate totals for the whole collection. Reuse parsed histories
// while the stored bytes match, including across the grid and chart in the same tab.
const histories = new WeakMap<PokemonTrackedCard, { raw: string; snapshots: PokemonMarketResult[] }>();
export function readMarketSnapshots(card: PokemonTrackedCard): PokemonMarketResult[] {
  try {
    const raw = localStorage.getItem(marketSnapshotKey(card)) || '[]';
    const previous = histories.get(card);
    if (previous?.raw === raw) return previous.snapshots;
    const parsed = JSON.parse(raw);
    const snapshots = Array.isArray(parsed) ? parsed.filter(p => p && typeof p.fetchedAt === 'string' && Array.isArray(p.quotes) && Array.isArray(p.messages)) : [];
    histories.set(card, { raw, snapshots });
    return snapshots;
  } catch { return []; }
}
// Adds a fetch to the history. A fetch with no quotes never replaces a day that had some. Throws if
// the device cannot store it.
export function saveMarketSnapshot(card: PokemonTrackedCard, result: PokemonMarketResult): PokemonMarketResult[] {
  const current = readMarketSnapshots(card);
  if (!result.quotes.length && current[0]?.quotes.length) return current;
  // A late bulk response must not overwrite a newer quote or erase a sibling grade.
  const day = result.fetchedAt.slice(0, 10);
  const sameDay = current.find(s => s.fetchedAt.slice(0, 10) === day);
  if (sameDay) {
    const [latest, earlier] = sameDay.fetchedAt > result.fetchedAt ? [sameDay, result] : [result, sameDay];
    const missing = earlier.quotes.filter(q => !latest.quotes.some(other => other.grade === q.grade));
    result = { ...latest, quotes: [...latest.quotes, ...missing] };
  }
  const next = [result, ...current.filter(s => s.fetchedAt.slice(0, 10) !== day)]
    .sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt)).slice(0, 90);
  writeWithSpace(() => localStorage.setItem(marketSnapshotKey(card), JSON.stringify(next)));
  return next;
}
export const freeMarketDue = (card: PokemonTrackedCard, maxAgeMs = 12 * 60 * 60 * 1000) => {
  const latest = readMarketSnapshots(card).find(snapshot => card.grade === 'Raw'
    || snapshot.quotes.length === 0 || snapshot.quotes.some(q => q.source !== 'TCGplayer via TCGCSV'));
  return !latest || Date.now() - Date.parse(latest.fetchedAt) > maxAgeMs;
};
const ownedQuote = (card: PokemonTrackedCard, quotes: PokemonMarketQuote[]) => quotes.find(quote => quote.grade === card.grade && quote.amount > 0) || null;
// The newest saved quote for the grade you own.
export function cachedOwnedQuote(card: PokemonTrackedCard): PokemonMarketQuote | null {
  for (const snapshot of readMarketSnapshots(card)) {
    const quote = ownedQuote(card, snapshot.quotes);
    if (quote) return quote;
  }
  return null;
}
// The owned grade's free-source price per day, oldest first, in the source's currency.
export function freeMarketPoints(card: PokemonTrackedCard) {
  return readMarketSnapshots(card).flatMap(snapshot => {
    const quote = ownedQuote(card, snapshot.quotes);
    return quote ? [{ day: snapshot.fetchedAt.slice(0, 10), amount: quote.amount, currency: quote.currency,
      source: quote.source, sourceId: quote.sourceId, variant: quote.variant }] : [];
  }).reverse();
}
export async function fetchPokemonMarket(card: PokemonTrackedCard, signal?: AbortSignal): Promise<PokemonMarketResult> {
  // The general endpoint can return a different finish under the same number.
  if (card.variant) {
    const match = await dailyRawPrice(card);
    return match || { fetchedAt: new Date().toISOString(), quotes: [], messages: [
      'No verified ' + card.grade + ' price for ' + card.variant + '. Other printings are excluded.'
    ] };
  }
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

