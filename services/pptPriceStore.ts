import { openDB, type DBSchema } from 'idb';
import { getSupabaseClient } from './appDataService';
import type { PokemonTrackedCard } from './pokemonCardService';
import type { PptPoint, PptPrices } from './pptPriceService';

// PokemonPriceTracker prices on this device. They live in IndexedDB, not localStorage, so a full
// localStorage can neither block nor evict them. Reads come from memory, which loadPptPrices fills.
// Supabase keeps the full history, so anything missing here is restored without spending credits.
export type StoredPptPrices = PptPrices & { cachedOn: string };
type Matched = Pick<PokemonTrackedCard, 'ppt'>;
interface PriceDatabase extends DBSchema { prices: { key: string; value: StoredPptPrices } }

const LEGACY_PREFIX = 'subtrack_ppt_prices_v1:';
const PAGE = 1000; // Supabase returns at most this many rows per request
const KEYS_PER_QUERY = 50;
const memory = new Map<string, StoredPptPrices>();
const priceKey = (card: Matched) => card.ppt ? `${card.ppt.language}:${card.ppt.tcgPlayerId}` : '';

let connection: ReturnType<typeof openDB<PriceDatabase>> | undefined;
function open() {
  if (typeof indexedDB === 'undefined') return null;
  connection ??= openDB<PriceDatabase>('subtrack-ppt-prices', 1, {
    upgrade(db) { db.createObjectStore('prices'); },
    terminated() { connection = undefined; },
  }).catch(error => { connection = undefined; throw error; });
  return connection;
}

// Prices saved by earlier versions of the app.
function readLegacy(key: string): StoredPptPrices | null {
  try { const value = JSON.parse(localStorage.getItem(LEGACY_PREFIX + key) || 'null'); return value && Array.isArray(value.points) ? value : null; } catch { return null; }
}

export function readPptPrices(card: Matched): StoredPptPrices | null {
  const key = priceKey(card);
  return key ? memory.get(key) ?? readLegacy(key) : null;
}

// Returns false when the prices are only held until the page closes.
async function put(key: string, value: StoredPptPrices) {
  memory.set(key, value);
  try {
    const db = await open();
    if (!db) return false;
    await db.put('prices', value, key);
    localStorage.removeItem(LEGACY_PREFIX + key);
    return true;
  } catch { return false; }
}
export const savePptPrices = (card: Matched, value: StoredPptPrices) => put(priceKey(card), value);

async function fetchHistory(sourceKeys: string[]) {
  const found = new Map<string, PptPoint[]>();
  const client = getSupabaseClient();
  if (!client || !(await client.auth.getSession()).data.session) return found;
  for (let start = 0; start < sourceKeys.length; start += KEYS_PER_QUERY) {
    const keys = sourceKeys.slice(start, start + KEYS_PER_QUERY);
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await client.from('pokemon_price_points')
        .select('source_key,day,grade,amount,currency,sales,last_sale,confidence').in('source_key', keys)
        .order('source_key').order('day').order('grade').range(from, from + PAGE - 1);
      if (error) throw error;
      for (const row of data) {
        const points = found.get(row.source_key) || [];
        points.push({ day: row.day, grade: row.grade, amount: Number(row.amount), currency: row.currency, sales: row.sales, lastSale: row.last_sale, confidence: row.confidence });
        found.set(row.source_key, points);
      }
      if (data.length < PAGE) break;
    }
  }
  return found;
}

// Makes the saved prices of these cards readable: from IndexedDB, then from localStorage (moving
// them over), then from the account's price history. Never throws: a card just stays unpriced.
export async function loadPptPrices(cards: Matched[]): Promise<void> {
  const keys = [...new Set(cards.map(priceKey).filter(Boolean))];
  await Promise.all(keys.map(async key => {
    const saved = await (async () => (await open())?.get('prices', key))().catch(() => undefined);
    const current = memory.get(key);
    if (saved && (!current || saved.cachedOn > current.cachedOn)) memory.set(key, saved);
    const legacy = readLegacy(key);
    if (!legacy) return;
    const newest = memory.get(key);
    await put(key, newest?.points.length && newest.cachedOn >= legacy.cachedOn ? newest : legacy);
  }));

  const missing = keys.filter(key => !memory.get(key)?.points.length);
  if (!missing.length) return;
  try {
    const history = await fetchHistory(missing.map(key => `ppt:${key}`));
    await Promise.all(missing.map(async key => {
      const sourceKey = `ppt:${key}`, points = history.get(sourceKey);
      // A live fetch may have finished meanwhile. No cachedOn, so today's refresh still runs.
      if (!points || memory.get(key)?.points.length) return;
      await put(key, { sourceKey, points, fetchedToday: false, message: null, url: `https://www.tcgplayer.com/product/${key.split(':')[1]}`, cachedOn: '' });
    }));
  } catch { /* offline or signed out: retried the next time the collection opens */ }
}
