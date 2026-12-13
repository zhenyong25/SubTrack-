import type { PokemonTrackedCard } from './pokemonCardService';
import type { PokemonMarketResult } from './pokemonMarketService';
import { normalizeCardNumber } from './pokemonCatalogService';

type Row = [product: number, usd: number | null, finish: string | null];
interface Products { rows: Record<string, Row>; variants?: Record<string, Row[]> }
interface Feed { updated: string; sets: Record<string, Products> }
export interface SetPrices extends Products { updated: string }
const cache = new Map<string, { expires: number; data: Promise<Feed> }>();

export async function loadSetPrices(language: string, setId?: string): Promise<SetPrices | null> {
  const lang = language === 'English' ? 'en' : language === 'Japanese' ? 'ja' : null;
  if (!lang || !setId) return null;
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
    const feed = await entry.data;
    const set = feed.sets[setId];
    return set?.rows ? { updated: feed.updated, rows: set.rows, variants: set.variants } : null;
  } catch {
    if (cache.get(lang) === entry) cache.delete(lang);
    return null;
  }
}

export function listedVariants(feed: SetPrices | null, number: string): string[] {
  return feed?.variants?.[normalizeCardNumber(number)]?.flatMap(row => row[2] ? [row[2]] : []) || [];
}

export function setProduct(feed: SetPrices | null, number: string, variant?: string) {
  const idKey = normalizeCardNumber(number);
  const row = variant ? feed?.variants?.[idKey]?.find(item => item[2] === variant) : feed?.rows[idKey];
  if (!row || !Number.isSafeInteger(row[0])) return null;
  const [id, usd, finish] = row;
  return { id, usd: usd && usd > 0 && Number.isFinite(usd) ? usd : null, finish,
    image: 'https://tcgplayer-cdn.tcgplayer.com/product/' + id + '_200w.jpg',
    url: 'https://www.tcgplayer.com/product/' + id };
}

export async function dailyRawPrice(card: PokemonTrackedCard): Promise<PokemonMarketResult | null> {
  if (card.grade !== 'Raw' || !card.catalogId || card.ppt) return null;
  const feed = await loadSetPrices(card.language, card.catalogSetId);
  const product = setProduct(feed, card.number, card.variant);
  if (!feed || !product?.usd || Date.now() - Date.parse(feed.updated) > 72 * 3600000) return null;
  return { fetchedAt: feed.updated, messages: [], quotes: [{
    source: 'TCGplayer via TCGCSV', sourceId: String(product.id), grade: 'Raw', amount: product.usd, currency: 'USD',
    variant: product.finish || 'Standard', updatedAt: feed.updated, url: product.url,
    basis: card.variant ? 'Daily market price for the selected printing' : 'Daily market price for the standard printing'
  }] };
}
