import type { PokemonTrackedCard } from './pokemonCardService';
import { POKEMON_LANGUAGES, fetchBuiltSetIndex, fetchPokemonSet } from './pokemonCatalogService';
import { fetchChineseCatalog } from './chinesePokemonCatalog';

// Sets for the Sets view: every set in a language, with its logo or a cover card, release date
// and card count. TCGdex languages come from public/pokemon-sets/<code>.json (built by
// scripts/build-pokemon-set-index.mjs and build-pokemon-card-lists.mjs); Simplified Chinese from its dataset in the browser.
export interface SetInfo { id: string; name: string; logo?: string; banner?: string; cover?: string; releaseDate?: string; total?: number; cards?: number; sortDate?: string }
// No card list anywhere yet: cards of this set can only be entered by hand.
export const hasNoCardList = (info: Pick<SetInfo, 'cards'>) => info.cards === 0;

// Cards from the same printing language and set belong together. Catalog cards group by set code;
// manually entered ones by the set name they were given.
export const setGroupKey = (card: Pick<PokemonTrackedCard, 'language' | 'catalogSetId' | 'set'>) =>
  `${card.language}|${card.catalogSetId || `name:${card.set.trim().toLowerCase()}`}`;

const SHORT: Record<string, string> = { English: 'EN', Japanese: 'JP', 'Traditional Chinese': '繁中', 'Simplified Chinese': '简中', Korean: 'KR', French: 'FR', German: 'DE', Spanish: 'ES', Italian: 'IT', 'Portuguese (Brazilian)': 'PT', Indonesian: 'ID', Thai: 'TH' };
export const languageShort = (language: string) => SHORT[language] || language.slice(0, 2).toUpperCase();
export const SET_LANGUAGES = POKEMON_LANGUAGES.map(([, name]) => name as string);
const languageCode = (language: string) => POKEMON_LANGUAGES.find(([, name]) => name === language)?.[0];

const indexes = new Map<string, Promise<SetInfo[]>>();
export function fetchSetIndex(language: string): Promise<SetInfo[]> {
  const code = languageCode(language);
  if (!code) return Promise.resolve([]);
  if (!indexes.has(code)) {
    const load = code === 'zh-cn'
      ? fetchChineseCatalog().then(catalog => [...catalog.values()].map(set => ({ id: set.id, name: set.name, cover: set.cover, releaseDate: set.releaseDate, total: set.cardCount.total || undefined })))
      : fetchBuiltSetIndex(code) as Promise<SetInfo[]>;
    const sorted = load.then(sets => [...sets].sort((a, b) => (b.releaseDate || b.sortDate || '').localeCompare(a.releaseDate || a.sortDate || '') || a.name.localeCompare(b.name)));
    sorted.catch(() => indexes.delete(code)); // let a later visit retry
    indexes.set(code, sorted);
  }
  return indexes.get(code)!;
}

// A set the index doesn't have yet (released after it was built): read its own page once a week.
const CACHE_KEY = 'subtrack_pokemon_set_info_v2';
const WEEK = 7 * 24 * 60 * 60 * 1000;
const ENERGY = /energy|エネルギー|能量|에너지/i;
type Cached = Record<string, SetInfo & { savedAt: number }>;
const readCache = (): Cached => { try { const value = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); return value && typeof value === 'object' ? value : {}; } catch { return {}; } };
export async function fetchSetInfo(language: string, setId: string, signal?: AbortSignal): Promise<SetInfo | null> {
  const cached = readCache()[`${language}|${setId}`];
  if (cached && Date.now() - cached.savedAt < WEEK) return cached;
  const code = languageCode(language);
  if (!code) return null;
  const set = await fetchPokemonSet(code, setId, signal);
  const withImages = set.cards.filter(card => card.image?.startsWith('https://assets.tcgdex.net/') || card.imageUrl);
  const pick = withImages.slice(set.cardCount?.official || 0).find(card => !ENERGY.test(card.name)) || withImages[0];
  const info: SetInfo = {
    id: set.id, name: set.name,
    logo: typeof set.logo === 'string' && set.logo.startsWith('https://assets.tcgdex.net/') ? `${set.logo}.png` : undefined,
    cover: pick ? pick.imageUrl || `${pick.image}/low.webp` : undefined,
    releaseDate: typeof set.releaseDate === 'string' ? set.releaseDate : undefined,
    total: set.cardCount?.total || set.cards.length || undefined,
  };
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ ...readCache(), [`${language}|${setId}`]: { ...info, savedAt: Date.now() } })); } catch { /* fetched again next time */ }
  return info;
}
