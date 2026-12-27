import { fetchChineseCatalog } from './chinesePokemonCatalog';
export const POKEMON_LANGUAGES = [
  ['en', 'English'], ['ja', 'Japanese'], ['zh-tw', 'Traditional Chinese'],
  ['zh-cn', 'Simplified Chinese'], ['ko', 'Korean'], ['fr', 'French'],
  ['de', 'German'], ['es', 'Spanish'], ['it', 'Italian'],
  ['pt-br', 'Portuguese (Brazilian)'], ['id', 'Indonesian'], ['th', 'Thai'],
] as const;
export interface CatalogCard { id: string; localId: string; name: string; image?: string; imageUrl?: string; rarity?: string; pokedexNumber?: number; sourceUrl?: string }
export interface CatalogSet {
  id: string; name: string; cardCount: { total: number; official: number };
  logo?: string; releaseDate?: string; // TCGdex only
  verifiedPrintings?: number;
  cardListUnavailable?: boolean;
  available?: number; // cards actually listed; unknown when absent
  referenceUrl?: string;
  sourceUrl?: string;
}
export interface CatalogSetDetail extends CatalogSet { cards: CatalogCard[] }
const cache = new Map<string, unknown>();
async function request<T>(path: string, signal?: AbortSignal): Promise<T> {
  if (cache.has(path)) return cache.get(path) as T;
  const response = await fetch(`https://api.tcgdex.net/v2/${path}`, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('The card catalog is unavailable. Retry or use manual entry.');
  const data = await response.json();
  cache.set(path, data);
  return data;
}
// The built set index (scripts/build-pokemon-set-index.mjs, then build-pokemon-card-lists.mjs):
// `cards` is how many cards the set's list holds, `local` marks a list saved in public/pokemon-cards
// because TCGdex has none (or only part of it).
export interface SetIndexEntry { id: string; name: string; logo?: string; banner?: string; cover?: string; releaseDate?: string; sortDate?: string; total?: number; cards?: number; local?: boolean; images?: boolean }
const indexes = new Map<string, Promise<SetIndexEntry[]>>();
export function fetchBuiltSetIndex(code: string): Promise<SetIndexEntry[]> {
  if (!indexes.has(code)) {
    const load = fetch(`/pokemon-sets/${encodeURIComponent(code)}.json`).then(response => { if (!response.ok) throw new Error('The set list is unavailable.'); return response.json(); })
      .then(data => Array.isArray(data?.sets) ? data.sets as SetIndexEntry[] : []);
    load.catch(() => indexes.delete(code)); // let a later visit retry
    indexes.set(code, load);
  }
  return indexes.get(code)!;
}
// TCGdex's sets with what the index knows: how many cards each really lists, and the sets only the
// index has. TCGdex also files empty Simplified Chinese products (CS…) under Japanese and
// Traditional Chinese; those are left out.
export function mergeSetIndex(sets: CatalogSet[], index: SetIndexEntry[], language: string): CatalogSet[] {
  const byId = new Map(index.map(entry => [entry.id, entry]));
  const listed = sets.filter(set => !((language === 'ja' || language === 'zh-tw') && index.length && /^CS[\dA]/.test(set.id) && !byId.has(set.id)));
  const ids = new Set(listed.map(set => set.id));
  const added = index.filter(entry => entry.local && !ids.has(entry.id)).map(entry => ({ id: entry.id, name: entry.name, cardCount: { total: entry.cards || 0, official: 0 }, available: entry.cards }));
  return [...listed.map(set => {
    const entry = byId.get(set.id);
    if (!entry) return set;
    return { ...set, name: entry.name || set.name, available: entry.cards, cardCount: entry.local ? { ...set.cardCount, total: entry.cards || 0 } : set.cardCount };
  }), ...added];
}
// Pictures for the cards TCGdex has no image of (official databases, or the English card), by card ID.
async function fetchCardPictures(language: string, setId: string, signal?: AbortSignal): Promise<Record<string, string>> {
  const path = `/pokemon-cards/${encodeURIComponent(language)}/images/${encodeURIComponent(setId.replace(/\+/g, 'p'))}.json`;
  if (cache.has(path)) return cache.get(path) as Record<string, string>;
  const response = await fetch(path, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000) });
  const data = response.ok ? await response.json().catch(() => null) : null;
  const pictures = data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, string> : {};
  cache.set(path, pictures);
  return pictures;
}
async function fetchLocalSet(language: string, setId: string, signal?: AbortSignal): Promise<CatalogSetDetail> {
  const path = `/pokemon-cards/${encodeURIComponent(language)}/${encodeURIComponent(setId.replace(/\+/g, 'p'))}.json`;
  if (cache.has(path)) return cache.get(path) as CatalogSetDetail;
  const response = await fetch(path, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('This set\'s card list is unavailable. Retry or use manual entry.');
  const data = await response.json();
  if (!Array.isArray(data?.cards)) throw new Error('This set has no card list available. Try manual entry.');
  cache.set(path, data);
  return data;
}
export async function fetchPokemonSets(language: string, signal?: AbortSignal): Promise<CatalogSet[]> {
  if (language === 'zh-cn') {
    const catalog = await fetchChineseCatalog(signal);
    return [...catalog.values()].map(({ cards, ...set }) => set);
  }
  const data = await request<CatalogSet[]>(`${encodeURIComponent(language)}/sets`, signal);
  if (!Array.isArray(data)) throw new Error('The catalog returned an invalid set list.');
  // The index only adds to the list, so the picker works without it.
  return mergeSetIndex(data, await fetchBuiltSetIndex(language).catch(() => []), language);
}
export async function fetchPokemonSet(language: string, setId: string, signal?: AbortSignal): Promise<CatalogSetDetail> {
  if (language === 'zh-cn') {
    const set = (await fetchChineseCatalog(signal)).get(setId.toUpperCase());
    if (!set) throw new Error('This set is not in the Chinese catalog. Check the printed product code.');
    return set;
  }
  const entry = (await fetchBuiltSetIndex(language).catch(() => [])).find(set => set.id === setId);
  if (entry?.local) return fetchLocalSet(language, setId, signal);
  const data = await request<CatalogSetDetail>(`${encodeURIComponent(language)}/sets/${encodeURIComponent(setId)}`, signal);
  if (!Array.isArray(data.cards)) throw new Error('This set has no card list available. Try manual entry.');
  if (!entry?.images) return data;
  const pictures = await fetchCardPictures(language, setId, signal).catch(() => ({} as Record<string, string>));
  return { ...data, cards: data.cards.map(card => card.image || !pictures[card.id] ? card : { ...card, imageUrl: pictures[card.id] }) };
}
interface CatalogFinish { type?: string; foil?: string; subtype?: string; stamp?: string[] }
export function catalogFinishLabel(finish: CatalogFinish) {
  const type = finish.type?.toLowerCase();
  const base = type === 'reverse' ? 'Reverse Holo' : type === 'normal' ? 'Normal' : type === 'holo' ? 'Holo' : finish.type;
  const foil = finish.foil?.toLowerCase().replace(/\s/g, '');
  const name = foil === 'masterball' ? 'Master Ball' : foil === 'pokeball' || foil === 'pokéball' ? 'Poké Ball'
    : [finish.foil, base].filter(Boolean).join(' ');
  return [name, finish.subtype, ...(finish.stamp || [])].filter(Boolean).join(' · ');
}

// Card details include foil and stamp data omitted from the summary list.
// Fetch only for a card the user interacts with, never the entire grid.
export async function catalogFinishes(language: string, setId: string, cardId: string) {
  const code = POKEMON_LANGUAGES.find(([, name]) => name === language)?.[0];
  if (!code || code === 'zh-cn' || !cardId || !setId) return [];
  const data = await request<{ id: string; set?: { id: string }; variants_detailed?: CatalogFinish[] }>(
    code + '/cards/' + encodeURIComponent(cardId));
  if (data.id !== cardId || data.set?.id !== setId) return [];
  return [...new Set((data.variants_detailed || []).map(catalogFinishLabel).filter(Boolean))];
}

export function normalizeCardNumber(value: string): string {
  return value.trim().split('/')[0].replace(/\s/g, '').toLowerCase().replace(/\d+/g, digits => String(Number(digits)));
}
export function exactCardNumberMatches(cards: CatalogCard[], query: string): CatalogCard[] {
  const term = query.trim();
  if (!term) return [];
  const [number, denominator] = term.replace(/\s/g, '').split('/');
  return cards.filter(card => {
    const [printedNumber, printedTotal] = card.localId.replace(/\s/g, '').split('/');
    return normalizeCardNumber(printedNumber) === normalizeCardNumber(number) &&
      (denominator === undefined || (denominator !== '' && (printedTotal === undefined || Number(denominator) === Number(printedTotal))));
  });
}
export function searchCatalogCards(cards: CatalogCard[], query: string): CatalogCard[] {
  const term = query.trim().toLowerCase();
  if (!term) return cards;
  const number = normalizeCardNumber(term);
  const exact = exactCardNumberMatches(cards, term);
  // A full fraction must match its denominator too. Ordinary TCGdex local IDs
  // don't include a denominator, so allow their usual number/total input form.
  const simpleExact = !cards.some(c => c.localId.includes('/')) ? cards.filter(c => normalizeCardNumber(c.localId) === number) : [];
  if (simpleExact.length) return simpleExact;
  if (term.includes('/')) return exact;
  return exact.length ? exact : cards.filter(card => card.name.toLowerCase().includes(term) || normalizeCardNumber(card.localId).includes(number));
}
export function catalogImageUrl(image?: string): string | undefined {
  return image?.startsWith('https://assets.tcgdex.net/') ? `${image}/low.webp` : undefined;
}
const CARD_IMAGE_SOURCES = ['https://raw.githubusercontent.com/duanxr/PTCG-CHS-Datasets/main/img/', 'https://www.pokemon-card.com/assets/images/card_images/', 'https://asia.pokemon-card.com/tw/card-img/', 'https://asia.pokemon-card.com/th/card-img/', 'https://asia.pokemon-card.com/id/card-img/', 'https://assets.tcgdex.net/'];
export function cardThumbnail(card: CatalogCard): string | undefined {
  return CARD_IMAGE_SOURCES.some(source => card.imageUrl?.startsWith(source)) ? card.imageUrl : catalogImageUrl(card.image);
}
// Catalog pictures for saved cards that have none (added before the set had pictures): card ID -> URL.
// Simplified Chinese is left out: its catalog is a large download, and its cards keep their images.
export async function findCardPictures(cards: Array<{ id: string; language: string; catalogId?: string; catalogSetId?: string }>): Promise<Record<string, string>> {
  const bySet = new Map<string, typeof cards>();
  for (const card of cards) {
    const code = POKEMON_LANGUAGES.find(([, name]) => name === card.language)?.[0];
    if (!code || code === 'zh-cn' || !card.catalogId || !card.catalogSetId) continue;
    const key = `${code}|${card.catalogSetId}`;
    bySet.set(key, [...(bySet.get(key) || []), card]);
  }
  const found: Record<string, string> = {};
  for (const [key, list] of bySet) {
    const [code, setId] = key.split('|');
    try {
      const set = await fetchPokemonSet(code, setId);
      for (const card of list) {
        const match = set.cards.find(entry => entry.id === card.catalogId);
        const url = match && cardThumbnail(match);
        if (url) found[card.id] = url;
      }
    } catch { /* this set stays without pictures for now */ }
  }
  return found;
}
const speciesNames = new Map<number, string>();
export async function fetchEnglishSpeciesName(number: number, signal?: AbortSignal): Promise<string | undefined> {
  if (!Number.isInteger(number) || number <= 0) return undefined;
  if (speciesNames.has(number)) return speciesNames.get(number);
  const response = await fetch(`https://pokeapi.co/api/v2/pokemon-species/${number}`, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000) });
  if (!response.ok) return undefined;
  const data = await response.json();
  const name = data.names?.find((item: { language: { name: string } }) => item.language.name === 'en')?.name;
  if (typeof name === 'string') speciesNames.set(number, name);
  return name;
}
