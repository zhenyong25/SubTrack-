export type CardGrade = 'Raw' | `PSA ${number}`;
export interface PokemonPrice {
  id: string;
  source: string;
  grade: CardGrade;
  amount: number;
  currency: string;
  date: string;
  kind: 'Market estimate' | 'Asking price' | 'Completed sale';
  url: string;
}
export interface PokemonTrackedCard {
  id: string;
  name: string;
  set: string;
  number: string;
  language: string;
  grade: CardGrade;
  variant?: string; // printing finish, independent of the grade. Older copies are unspecified.
  certificate: string;
  notes: string;
  prices: PokemonPrice[];
  addedAt?: string; // ISO time; absent on cards saved before this was recorded
  catalogId?: string;
  catalogSetId?: string;
  imageUrl?: string;
  rarity?: string;
  catalogSourceUrl?: string;
  pokedexNumber?: number;
  englishSpeciesName?: string;
  photos?: SlabPhoto[];
  ppt?: PptMatch; // the PokemonPriceTracker listing this card's live prices come from
}
// Combines the account's collection with this device's unsynced one, so neither side replaces the
// other wholesale. Cards are matched by id; when both have a card the device's copy wins (it holds
// the newer, unsynced edits) but price history from both is kept. Ids deleted on this device and not
// yet synced stay deleted. Account order comes first, then cards that exist only on the device.
export function mergePokemonCards(account: PokemonTrackedCard[], device: PokemonTrackedCard[], deletedOnDevice: Iterable<string> = []): PokemonTrackedCard[] {
  const deleted = new Set(deletedOnDevice);
  const local = new Map(device.map(card => [card.id, card]));
  const merged = account.filter(card => !deleted.has(card.id)).map(card => {
    const mine = local.get(card.id);
    if (!mine) return card;
    local.delete(card.id);
    const prices = new Map(card.prices.map(p => [p.id, p]));
    mine.prices.forEach(p => prices.set(p.id, p));
    return { ...mine, prices: [...prices.values()] };
  });
  return [...merged, ...local.values()];
}
// Which copy a set page's - button takes: the newest plain raw copy, so a slab or a copy carrying
// your own photos, notes or prices only goes when nothing plainer is left (and then needs a confirm).
export const isPlainCopy = (card: PokemonTrackedCard) => card.grade === 'Raw' && !card.certificate && !card.notes.trim() && !card.prices.length && !card.photos?.length;
export function copyToRemove(copies: PokemonTrackedCard[]): PokemonTrackedCard | undefined {
  const newest = [...copies].reverse();
  return newest.find(isPlainCopy) ?? newest.find(card => card.grade === 'Raw') ?? newest[0];
}
export interface PptMatch { tcgPlayerId: string; language: 'english' | 'japanese'; name: string; setName: string; cardNumber: string; imageUrl?: string | null }
// Your own photos of the card, in the private Supabase bucket (services/pokemonPhotoService.ts).
export type SlabPhotoSlot = 'front' | 'back' | 'beforeFront' | 'beforeBack';
export interface SlabPhoto { slot: SlabPhotoSlot; path: string; type: string; size: number; uploadedAt: string }
export const SLAB_PHOTO_SLOTS: Array<{ slot: SlabPhotoSlot; label: string }> = [
  { slot: 'front', label: 'Graded front' }, { slot: 'back', label: 'Graded back' },
  { slot: 'beforeFront', label: 'Before grading - front' }, { slot: 'beforeBack', label: 'Before grading - back' },
];
export const slabPhoto = (card: Pick<PokemonTrackedCard, 'photos'>, slot: SlabPhotoSlot) => card.photos?.find(photo => photo.slot === slot);
export const CARD_GRADES: CardGrade[] = ['Raw', ...Array.from({ length: 10 }, (_, i) => `PSA ${i + 1}` as CardGrade)];
export function safeMarketUrl(value: string): string | undefined {
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) ? url.href : undefined; } catch { return undefined; }
}
// Compare only matching grades, currencies and price types. Each source contributes
// its newest observation; older observations remain available in the history.
export function latestPokemonPrices(prices: PokemonPrice[]): PokemonPrice[] {
  const latest = new Map<string, PokemonPrice>();
  for (const price of prices) {
    const key = JSON.stringify([price.source.trim().toLowerCase(), price.grade, price.currency, price.kind]);
    const existing = latest.get(key);
    if (!existing || price.date >= existing.date) latest.set(key, price);
  }
  return [...latest.values()];
}
