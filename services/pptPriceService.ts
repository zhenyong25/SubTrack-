import { getSupabaseClient } from './appDataService';
import type { PokemonTrackedCard } from './pokemonCardService';
import { freeMarketPoints } from './pokemonMarketService';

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

// How the owned grade's price moved over about a week: latest price against the last price on or
// before 7 days earlier, or the oldest price if the history is shorter. Null with fewer than two days.
export interface PriceTrend { direction: 'up' | 'down' | 'flat'; change: number; pct: number; since: string; days: number }
export function priceTrend(points: PptPoint[], grade: string, windowDays = 7): PriceTrend | null {
  const owned = points.filter(point => point.grade === grade && point.amount > 0).sort((a, b) => a.day.localeCompare(b.day));
  if (owned.length < 2) return null;
  const latest = owned[owned.length - 1];
  const cutoff = new Date(`${latest.day}T00:00:00Z`); cutoff.setUTCDate(cutoff.getUTCDate() - windowDays);
  const before = owned.filter(point => point.day <= cutoff.toISOString().slice(0, 10));
  const base = before.length ? before[before.length - 1] : owned[0];
  if (base.day === latest.day) return null;
  const change = latest.amount - base.amount, pct = change / base.amount;
  const days = Math.round((Date.parse(latest.day) - Date.parse(base.day)) / 86400000);
  return { direction: Math.abs(pct) < 0.005 ? 'flat' : change > 0 ? 'up' : 'down', change, pct, since: base.day, days };
}
export const ownedPriceTrend = (card: PokemonTrackedCard) => priceTrend(cachedPptPrices(card)?.points || [], card.grade);

// The price history a card is valued by, in USD: PokemonPriceTracker for the grade you own when it
// has any, otherwise the free sources (e.g. Cardmarket via TCGdex), converted with `toUsd`.
export type ValueSource = 'ppt' | 'free';
export function ownedValuePoints(card: PokemonTrackedCard, toUsd: (amount: number, currency: string) => number): { source: ValueSource | null; points: PptPoint[] } {
  const ppt = (cachedPptPrices(card)?.points || []).filter(point => point.grade === card.grade && point.amount > 0);
  if (ppt.length) return { source: 'ppt', points: ppt };
  const free = freeMarketPoints(card).map(point => ({ day: point.day, grade: card.grade, amount: toUsd(point.amount, point.currency), currency: 'USD', sales: null, lastSale: null, confidence: null }))
    .filter(point => Number.isFinite(point.amount) && point.amount > 0);
  return { source: free.length ? 'free' : null, points: free };
}

// What you held on each day, at that day's prices: each card's price for the grade you own, from
// the prices this device has fetched. A card counts from the day it was added (cards saved before
// that was recorded count throughout), so adding one shows as a step up. Before a card's first
// price it is held at that first price. Days before you held any priced card are left out.
export function collectionHistory(cards: PokemonTrackedCard[], pointsFor: (card: PokemonTrackedCard) => PptPoint[] = card => cachedPptPrices(card)?.points || []): Array<{ date: string; total: number; slabs: number; raw: number }> {
  const byCard = cards.map(card => ({ slab: card.grade !== 'Raw', since: card.addedAt?.slice(0, 10) || '', points: pointsFor(card).filter(point => point.grade === card.grade).sort((a, b) => a.day.localeCompare(b.day)) }))
    .filter(card => card.points.length);
  const days = [...new Set([...byCard.flatMap(card => card.points.map(point => point.day)), ...byCard.map(card => card.since).filter(Boolean)])].sort();
  const rows = days.map(date => {
    let slabs = 0, raw = 0;
    for (const card of byCard) {
      if (card.since && date < card.since) continue;
      let amount = card.points[0].amount;
      for (const point of card.points) { if (point.day > date) break; amount = point.amount; }
      if (card.slab) slabs += amount; else raw += amount;
    }
    return { date, total: slabs + raw, slabs, raw };
  });
  const first = rows.findIndex(row => row.total > 0);
  return first < 0 ? [] : rows.slice(first);
}
