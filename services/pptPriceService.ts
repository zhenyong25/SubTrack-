import { getSupabaseClient } from './appDataService';
import type { PokemonTrackedCard } from './pokemonCardService';

// Client side of server/pokemonPriceTracker.ts. Calls carry the signed-in user's token, which the
// server needs to draw on the shared free-tier budget.

export interface PptCandidate { tcgPlayerId: string; name: string; setName: string; cardNumber: string; rarity: string | null; imageUrl: string | null; rawPrice: number | null }
export interface PptPoint { day: string; grade: string; amount: number; currency: string; sales: number | null; lastSale: string | null; confidence: string | null }
export interface PptPrices { sourceKey: string; points: PptPoint[]; fetchedToday: boolean; message: string | null; url: string }

export const pptLanguage = (language: string) => language === 'Japanese' ? 'japanese' as const : language === 'English' ? 'english' as const : null;
const today = () => new Date().toISOString().slice(0, 10);

async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const session = await getSupabaseClient()?.auth.getSession();
  const token = session?.data.session?.access_token;
  if (!token) throw new Error('Sign in to fetch live prices.');
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body), signal });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || `Live prices are unavailable (${response.status}).`);
  return data as T;
}

export async function matchPptCard(card: PokemonTrackedCard, query?: { name: string; number: string }, signal?: AbortSignal) {
  return post<{ candidates: PptCandidate[]; setName: string | null }>('/api/pokemon/ppt/match', {
    language: card.language, setCode: card.catalogSetId, set: card.set,
    name: query?.name ?? (card.englishSpeciesName || card.name), number: query?.number ?? card.number,
  }, signal);
}
// The ID PokemonPriceTracker shows beside a card (e.g. 594625) - an exact lookup for 1 credit.
export async function matchPptCardById(card: PokemonTrackedCard, tcgPlayerId: string, signal?: AbortSignal) {
  return post<{ candidates: PptCandidate[]; setName: string | null }>('/api/pokemon/ppt/match', { language: card.language, tcgPlayerId: tcgPlayerId.trim() }, signal);
}
// "594625" or a pasted PPT/TCGplayer link -> the ID; anything else -> null.
export function parsePptId(text: string): string | null {
  const value = text.trim();
  if (/^\d{3,12}$/.test(value)) return value;
  return value.match(/(?:tcgplayer\.com\/product\/|[?&](?:id|tcgPlayerId)=)(\d{3,12})/i)?.[1] || null;
}

// One call per card per day at most: the device cache answers until the date changes.
const cacheKey = (card: Pick<PokemonTrackedCard, 'ppt'>) => card.ppt ? `subtrack_ppt_prices_v1:${card.ppt.language}:${card.ppt.tcgPlayerId}` : '';
export function cachedPptPrices(card: Pick<PokemonTrackedCard, 'ppt'>): (PptPrices & { cachedOn: string }) | null {
  if (!card.ppt) return null;
  try { const value = JSON.parse(localStorage.getItem(cacheKey(card)) || 'null'); return value && Array.isArray(value.points) ? value : null; } catch { return null; }
}
export async function fetchPptPrices(card: PokemonTrackedCard, { force = false, signal }: { force?: boolean; signal?: AbortSignal } = {}): Promise<PptPrices> {
  const cached = cachedPptPrices(card);
  if (!force && cached?.cachedOn === today() && cached.fetchedToday) return cached;
  const result = await post<PptPrices>('/api/pokemon/ppt/prices', { language: card.ppt!.language, tcgPlayerId: card.ppt!.tcgPlayerId }, signal);
  try { localStorage.setItem(cacheKey(card), JSON.stringify({ ...result, cachedOn: today() })); } catch { /* the server keeps the history */ }
  return result;
}

// The latest price for the grade you own, from what this device has cached.
export function latestOwnedPoint(card: PokemonTrackedCard): PptPoint | null {
  const points = cachedPptPrices(card)?.points.filter(point => point.grade === card.grade) || [];
  return points.length ? points[points.length - 1] : null;
}

// Each card's price for the grade you own, by day, from the prices this device has fetched.
// Today's cards at each day's price; before a card's first price it is held at that first price.
export function collectionHistory(cards: PokemonTrackedCard[]): Array<{ date: string; total: number; slabs: number; raw: number }> {
  const byCard = cards.map(card => ({ slab: card.grade !== 'Raw', points: (cachedPptPrices(card)?.points || []).filter(point => point.grade === card.grade).sort((a, b) => a.day.localeCompare(b.day)) }))
    .filter(card => card.points.length);
  const days = [...new Set(byCard.flatMap(card => card.points.map(point => point.day)))].sort();
  return days.map(date => {
    let slabs = 0, raw = 0;
    for (const card of byCard) {
      let amount = card.points[0].amount;
      for (const point of card.points) { if (point.day > date) break; amount = point.amount; }
      if (card.slab) slabs += amount; else raw += amount;
    }
    return { date, total: slabs + raw, slabs, raw };
  });
}
