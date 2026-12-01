// PokemonPriceTracker (PPT): card matching and daily prices, inside the free-tier budget.
// Every paid call first claims credits from the shared ledger (server/pokemonPriceBudget.ts).
//
// Matching: PPT's free-text search is fuzzy ("pikachu 001" returns promos from other sets), so the
// card's set is resolved first - PPT set names start with the same code the catalog uses
// ("S8a: 25th Anniversary Collection") - and the search runs inside that set.
//
// Prices: raw is TCGplayer's near-mint market price; PSA grades are PPT's "smart market" price
// from eBay/Fanatics sales of that grade, with the sale count. All USD.

import { ID_LOOKUP_COST, REFRESH_COST, SEARCH_COST, PPT_SEARCH_LIMIT, budgetMessage, claimCredits, syncRemaining, type BudgetConfig } from './pokemonPriceBudget';

const PPT_API = 'https://www.pokemonpricetracker.com/api/v2';
export type PptLanguage = 'english' | 'japanese';
// Accepts the app's names ("Japanese") and PPT's own ("japanese"), which a saved match carries.
export const pptLanguage = (language: string): PptLanguage | null => {
  const value = language.trim().toLowerCase();
  return value === 'japanese' || value === 'english' ? value : null;
};
export const pptSourceKey = (language: PptLanguage, tcgPlayerId: string) => `ppt:${language}:${tcgPlayerId}`;

export interface PptEnv extends BudgetConfig { apiKey?: string }
export interface PptCandidate { tcgPlayerId: string; name: string; setName: string; cardNumber: string; rarity: string | null; imageUrl: string | null; rawPrice: number | null }
export interface PptPoint { day: string; grade: string; amount: number; currency: string; sales: number | null; lastSale: string | null; confidence: string | null }
export interface PptPriceResult { sourceKey: string; points: PptPoint[]; fetchedToday: boolean; message: string | null; url: string }

interface PptSet { tcgPlayerNumericId?: number; name?: string }
interface PptGradeSales { count?: number; medianPrice?: number; averagePrice?: number; lastSaleDate?: string; smartMarketPrice?: { price?: number; confidence?: string } }
interface PptCard {
  tcgPlayerId?: string | number; name?: string; setName?: string; cardNumber?: string; rarity?: string | null;
  imageCdnUrl400?: string; imageUrl?: string; prices?: { market?: number | null };
  ebay?: { salesByGrade?: Record<string, PptGradeSales> };
}

const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
const cents = (value: number) => Math.round(value * 100) / 100;
const fail = (error: string, status: number) => Response.json({ error }, { status });
const bearer = (request: Request) => request.headers.get('Authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1] || null;

async function ppt(env: PptEnv, token: string, path: string, params: Record<string, string | number>) {
  const url = `${PPT_API}/${path}?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}`;
  const response = await fetch(url, { headers: { Authorization: `Bearer ${env.apiKey}`, Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
  void syncRemaining(env, token, response.headers);
  if (response.status === 429) throw new Error("PokemonPriceTracker's daily limit is used up. Prices refresh again after midnight UTC.");
  if (!response.ok) throw new Error(`PokemonPriceTracker answered ${response.status}.`);
  return response.json() as Promise<{ data?: unknown }>;
}

// PPT set name "S8a: 25th Anniversary Collection" -> code "s8a". Catalog codes are compared the same way.
export const setCode = (value: string) => value.split(':')[0].trim().toLowerCase();
export function findSet(sets: PptSet[], code?: string, name?: string): PptSet | null {
  const wanted = code?.trim().toLowerCase();
  if (wanted) { const hit = sets.find(set => set.name && setCode(set.name) === wanted); if (hit) return hit; }
  const plain = name?.trim().toLowerCase();
  return plain ? sets.find(set => set.name?.toLowerCase().includes(plain)) || null : null;
}

// Search text: the English name when known (PPT names are English), plus the number without leading
// zeros' ambiguity - "001/028" -> "001".
export function searchText(name: string, number: string) {
  const digits = number.split('/')[0].replace(/\s/g, '');
  return [name.replace(/[^\p{L}\p{N} '.-]/gu, ' ').replace(/\s+/g, ' ').trim(), digits].filter(Boolean).join(' ').slice(0, 80);
}

export const toCandidate = (card: PptCard): PptCandidate | null => card.tcgPlayerId ? {
  tcgPlayerId: String(card.tcgPlayerId), name: card.name || '', setName: card.setName || '', cardNumber: card.cardNumber || '',
  rarity: card.rarity && card.rarity !== 'None' ? card.rarity : null, imageUrl: card.imageCdnUrl400 || card.imageUrl || null,
  rawPrice: positive(card.prices?.market) ? card.prices!.market! : null,
} : null;

export function toPoints(card: PptCard, day: string): PptPoint[] {
  const points: PptPoint[] = [];
  if (positive(card.prices?.market)) points.push({ day, grade: 'Raw', amount: cents(card.prices!.market!), currency: 'USD', sales: null, lastSale: null, confidence: null });
  for (let grade = 1; grade <= 10; grade++) {
    const sales = card.ebay?.salesByGrade?.[`psa${grade}`];
    const amount = sales?.smartMarketPrice?.price ?? sales?.medianPrice ?? sales?.averagePrice;
    if (!sales || !positive(amount)) continue;
    points.push({ day, grade: `PSA ${grade}`, amount: cents(amount), currency: 'USD', sales: typeof sales.count === 'number' ? sales.count : null,
      lastSale: sales.lastSaleDate?.slice(0, 10) || null, confidence: sales.smartMarketPrice?.confidence || null });
  }
  return points;
}

// The set list costs 1 credit and barely changes, so each Worker isolate keeps it for a week.
const setCache = new Map<PptLanguage, { sets: PptSet[]; expires: number }>();
async function sets(env: PptEnv, token: string, language: PptLanguage) {
  const cached = setCache.get(language);
  if (cached && cached.expires > Date.now()) return cached.sets;
  const claim = await claimCredits(env, token, 'sets', null, 1);
  if (!claim.granted) throw new Error(budgetMessage(claim));
  const body = await ppt(env, token, 'sets', { language, limit: 500 });
  const list = Array.isArray(body.data) ? body.data as PptSet[] : [];
  if (list.length) setCache.set(language, { sets: list, expires: Date.now() + 7 * 24 * 60 * 60 * 1000 });
  return list;
}

// POST { language, setCode?, set?, name, number } -> up to 5 candidates to choose from.
export async function handlePptMatch(request: Request, env: PptEnv): Promise<Response> {
  if (request.method !== 'POST') return fail('Use POST.', 405);
  if (!env.apiKey) return fail('Live prices are not set up on this server (POKEMON_PRICE_TRACKER_API_KEY).', 503);
  const token = bearer(request);
  if (!token) return fail('Sign in to fetch live prices.', 401);
  const body = await request.json().catch(() => null) as { language?: string; setCode?: string; set?: string; name?: string; number?: string; tcgPlayerId?: string } | null;
  const language = pptLanguage(body?.language || '');
  if (!language) return fail('Live prices cover English and Japanese cards only.', 400);

  // By ID - the number PPT shows beside a card (its TCGplayer product ID). One card, 1 credit,
  // and it sidesteps search when the catalog files a card under a different set than PPT does.
  const id = String(body?.tcgPlayerId || '').trim();
  if (id) {
    if (!/^\d{3,12}$/.test(id)) return fail('The PokemonPriceTracker ID is the number shown beside the card, e.g. 594625.', 400);
    try {
      const claim = await claimCredits(env, token, 'search', null, ID_LOOKUP_COST);
      if (!claim.granted) return fail(budgetMessage(claim), 429);
      const found = await ppt(env, token, 'cards', { language, tcgPlayerId: id, limit: 1 });
      const rows = Array.isArray(found.data) ? found.data as PptCard[] : found.data ? [found.data as PptCard] : [];
      const candidates = rows.map(toCandidate).filter((c): c is PptCandidate => !!c && c.tcgPlayerId === id);
      return Response.json({ candidates, setName: null, byId: true, creditsLeft: claim.left ?? null });
    } catch (e) {
      return fail(e instanceof Error ? e.message : 'PokemonPriceTracker could not be reached.', 502);
    }
  }

  const text = searchText(String(body?.name || ''), String(body?.number || ''));
  if (!text) return fail('Enter the card name or number to search.', 400);
  try {
    const set = findSet(await sets(env, token, language), body?.setCode, body?.set);
    const claim = await claimCredits(env, token, 'search', null, SEARCH_COST);
    if (!claim.granted) return fail(budgetMessage(claim), 429);
    const found = await ppt(env, token, 'cards', { language, search: text, limit: PPT_SEARCH_LIMIT, ...(set?.tcgPlayerNumericId ? { setId: set.tcgPlayerNumericId } : {}) });
    const candidates = (Array.isArray(found.data) ? found.data as PptCard[] : []).map(toCandidate).filter((c): c is PptCandidate => !!c);
    return Response.json({ candidates, setName: set?.name || null, creditsLeft: claim.left ?? null });
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'PokemonPriceTracker could not be reached.', 502);
  }
}

async function storedPoints(env: PptEnv, token: string, sourceKey: string): Promise<PptPoint[]> {
  const url = `${env.supabaseUrl!.replace(/\/$/, '')}/rest/v1/pokemon_price_points?source_key=eq.${encodeURIComponent(sourceKey)}&order=day.asc&limit=1000&select=day,grade,amount,currency,sales,last_sale,confidence`;
  const response = await fetch(url, { headers: { apikey: env.supabaseKey!, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
  if (!response.ok) return [];
  const rows = await response.json() as Array<{ day: string; grade: string; amount: number | string; currency: string; sales: number | null; last_sale: string | null; confidence: string | null }>;
  return rows.map(row => ({ day: row.day, grade: row.grade, amount: Number(row.amount), currency: row.currency, sales: row.sales, lastSale: row.last_sale, confidence: row.confidence }));
}

// POST { language, tcgPlayerId } -> the card's stored history, fetching today's prices first if
// nobody has yet today and the budget allows it.
export async function handlePptPrices(request: Request, env: PptEnv): Promise<Response> {
  if (request.method !== 'POST') return fail('Use POST.', 405);
  if (!env.apiKey || !env.supabaseUrl || !env.supabaseKey) return fail('Live prices are not set up on this server.', 503);
  const token = bearer(request);
  if (!token) return fail('Sign in to fetch live prices.', 401);
  const body = await request.json().catch(() => null) as { language?: string; tcgPlayerId?: string } | null;
  const language = pptLanguage(body?.language || '');
  const id = String(body?.tcgPlayerId || '');
  if (!language) return fail('Live prices cover English and Japanese cards only.', 400);
  if (!/^\d{1,12}$/.test(id)) return fail('Match the card to a PokemonPriceTracker listing first.', 400);
  const sourceKey = pptSourceKey(language, id);
  const url = `https://www.tcgplayer.com/product/${id}`;
  const claim = await claimCredits(env, token, 'refresh', sourceKey, REFRESH_COST);
  let message: string | null = null;
  if (claim.granted) {
    try {
      const found = await ppt(env, token, 'cards', { language, tcgPlayerId: id, includeEbay: 'true', limit: 1 });
      const card = (Array.isArray(found.data) ? found.data[0] : found.data) as PptCard | undefined;
      const points = card ? toPoints(card, new Date().toISOString().slice(0, 10)) : [];
      if (points.length) {
        const saved = await fetch(`${env.supabaseUrl.replace(/\/$/, '')}/rest/v1/rpc/record_pokemon_price_points`, {
          method: 'POST', headers: { apikey: env.supabaseKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ source_key: sourceKey, points: points.map(p => ({ grade: p.grade, amount: p.amount, currency: p.currency, sales: p.sales, last_sale: p.lastSale, confidence: p.confidence })) }),
          signal: AbortSignal.timeout(8000),
        });
        if (!saved.ok) message = 'Prices fetched, but today\'s point could not be saved to the history.';
      } else message = 'PokemonPriceTracker has no prices for this card yet.';
    } catch (e) { message = e instanceof Error ? e.message : 'PokemonPriceTracker could not be reached.'; }
  } else if (claim.reason !== 'already_today') message = budgetMessage(claim);
  const points = await storedPoints(env, token, sourceKey);
  return Response.json({ sourceKey, points, fetchedToday: claim.granted || claim.reason === 'already_today', message, url } satisfies PptPriceResult);
}
