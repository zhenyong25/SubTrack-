import type { PokemonTrackedCard } from './pokemonCardService';
import type { PokemonMarketResult } from './pokemonMarketService';
import { normalizeCardNumber } from './pokemonCatalogService';

type Row = [product: number, usd: number | null, finish: string | null];
interface Feed { updated: string; sets: Record<string, { groupId: number; rows: Record<string, Row> }> }
export interface SetPrices { updated: string; rows: Record<string, Row> }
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
    return set?.rows ? { updated: feed.updated, rows: set.rows } : null;
  } catch {
    if (cache.get(lang) === entry) cache.delete(lang);
    return null;
  }
}

export function setProduct(feed: SetPrices | null, number: string) {
  const row = feed?.rows[normalizeCardNumber(number)];
  if (!row || !Number.isSafeInteger(row[0])) return null;
  const [id, usd, finish] = row;
  return { id, usd: usd && usd > 0 && Number.isFinite(usd) ? usd : null, finish,
    image: 'https://tcgplayer-cdn.tcgplayer.com/product/' + id + '_200w.jpg',
    url: 'https://www.tcgplayer.com/product/' + id };
}

export async function dailyRawPrice(card: PokemonTrackedCard): Promise<PokemonMarketResult | null> {
  if (card.grade !== 'Raw' || !card.catalogId || card.ppt) return null;
  const feed = await loadSetPrices(card.language, card.catalogSetId);
  const product = setProduct(feed, card.number);
  if (!feed || !product?.usd || Date.now() - Date.parse(feed.updated) > 72 * 3600000) return null;
  return { fetchedAt: feed.updated, messages: [], quotes: [{
    source: 'TCGplayer via TCGCSV', sourceId: String(product.id), grade: 'Raw', amount: product.usd, currency: 'USD',
    variant: product.finish || 'Standard', updatedAt: feed.updated, url: product.url,
    basis: 'Daily market price for the standard printing'
  }] };
}
