import type { PokemonTrackedCard } from './pokemonCardService';
import type { PokemonMarketResult } from './pokemonMarketService';
import { normalizeCardNumber } from './pokemonCatalogService';

type Row = [product: number, usd: number | null, finish: string | null, previousUsd?: number];
interface Products { rows: Record<string, Row>; variants?: Record<string, Row[]> }
export interface MarketGainer { id: number; name: string; set: string; number: string; finish: string; before: number; price: number }
interface Ranking { since: string; compared: number; count: number; amount: MarketGainer[]; percent: MarketGainer[] }
interface Feed { previousUpdated?: string; rising?: Record<number, Ranking>; updated: string; sets: Record<string, Products> }
export interface SetPrices extends Products { updated: string; previousUpdated?: string }
const cache = new Map<string, { expires: number; data: Promise<Feed> }>();

export async function loadPriceFeed(language: string): Promise<Feed | null> {
  const lang = language === 'English' ? 'en' : language === 'Japanese' ? 'ja' : null;
  if (!lang) return null;
  let entry = cache.get(lang);
  if (!entry || entry.expires < Date.now()) {
    const data = fetch('/pokemon-prices/' + lang + '.json', { cache: 'no-cache', signal: AbortSignal.timeout(12000) }).then(async res => {
      if (!res.ok) throw new Error('Price feed unavailable');
      const feed = await res.json();
      if (!Number.isFinite(Date.parse(feed.updated)) || !feed.sets) throw new Error('Invalid price feed');
      return feed as Feed;
    });
    entry = { data, expires: Date.now() + 3600000 };
    cache.set(lang, entry);
  }
  try {
    return await entry.data;
  } catch {
    if (cache.get(lang) === entry) cache.delete(lang);
    return null;
  }
}

export async function loadSetPrices(language: string, setId?: string): Promise<SetPrices | null> {
  if (!setId) return null;
  const feed = await loadPriceFeed(language);
  const set = feed?.sets[setId];
  return feed && set?.rows ? { updated: feed.updated, previousUpdated: feed.previousUpdated, rows: set.rows, variants: set.variants } : null;
}

export function listedVariants(feed: SetPrices | null, number: string): string[] {
  return feed?.variants?.[normalizeCardNumber(number)]?.flatMap(row => row[2] ? [row[2]] : []) || [];
}

export function setProduct(feed: SetPrices | null, number: string, variant?: string) {
  const idKey = normalizeCardNumber(number);
  const row = variant ? feed?.variants?.[idKey]?.find(item => item[2] === variant) : feed?.rows[idKey];
  if (!row || !Number.isSafeInteger(row[0])) return null;
  const [id, usd, finish, previousUsd] = row;
  return { id, previousUsd, usd: usd && usd > 0 && Number.isFinite(usd) ? usd : null, finish,
    image: 'https://tcgplayer-cdn.tcgplayer.com/product/' + id + '_200w.jpg',
    url: 'https://www.tcgplayer.com/product/' + id };
}

export async function dailyRawHistory(card: PokemonTrackedCard): Promise<PokemonMarketResult[]> {
  if (card.grade !== 'Raw' || !card.catalogId || card.ppt) return [];
  const feed = await loadSetPrices(card.language, card.catalogSetId);
  const product = setProduct(feed, card.number, card.variant);
  if (!feed || !product?.usd || Date.now() - Date.parse(feed.updated) > 72 * 3600000) return [];
  const snapshot = (date: string, amount: number): PokemonMarketResult => ({ fetchedAt: date, messages: [], quotes: [{
    source: 'TCGplayer via TCGCSV', sourceId: String(product.id), grade: 'Raw', amount, currency: 'USD',
    variant: product.finish || 'Standard', updatedAt: date, url: product.url,
    basis: card.variant ? 'Daily market price for the selected printing' : 'Daily market price for the standard printing'
  }] });
  const current = snapshot(feed.updated, product.usd);
  const { previousUpdated } = feed;
  if (previousUpdated && Date.parse(previousUpdated) < Date.parse(feed.updated)
      && previousUpdated.slice(0, 10) !== feed.updated.slice(0, 10)
      && product.previousUsd && product.previousUsd > 0 && Number.isFinite(product.previousUsd)) {
    return [current, snapshot(previousUpdated, product.previousUsd)];
  }
  return [current];
}

export async function dailyRawPrice(card: PokemonTrackedCard): Promise<PokemonMarketResult | null> {
  return (await dailyRawHistory(card))[0] ?? null;
}
