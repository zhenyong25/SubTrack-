// Keeps PokemonPriceTracker (PPT) usage inside its free tier.
//
// Free tier (pokemonpricetracker.com/pricing, checked 2026-12-01): 100 credits a day, 60 requests a
// minute. A card costs 1 credit, +1 with includeHistory, +1 with includeEbay, and a request is billed
// on the `limit` it asks for, not on how many cards come back.
//
// The ledger is global, not per user: every caller shares one API key. It lives in Supabase
// (supabase_pokemon_price_budget.sql) so all Worker isolates, tabs and devices see the same count,
// and the claim is one atomic statement so two requests can't both take the last credits.

export const PPT_DAILY_CREDITS = 100;
export const PPT_RESERVE = 10; // never spend these: covers drift and manual testing on the dashboard
export const PPT_DAILY_CAP = PPT_DAILY_CREDITS - PPT_RESERVE; // must match daily_cap in the SQL
export const PPT_PER_MINUTE = 60;
export const PPT_SEARCH_LIMIT = 5; // results asked for when matching a card on add; billed in full
export const PPT_REFRESH_BATCH = 10; // cards one refresh request may fetch - far below the per-minute limit

export interface CallShape { cards: number; history?: boolean; ebay?: boolean }
export const creditCost = ({ cards, history, ebay }: CallShape) => Math.max(0, Math.ceil(cards)) * (1 + (history ? 1 : 0) + (ebay ? 1 : 0));

// What each kind of call costs. History is never bought: the free tier keeps only 3 days of it,
// so the app records its own daily price points instead.
export const SEARCH_COST = creditCost({ cards: PPT_SEARCH_LIMIT });
export const REFRESH_COST = creditCost({ cards: 1, ebay: true });
export const ID_LOOKUP_COST = creditCost({ cards: 1 }); // matching by PPT's card ID: one card, no extras

// How many cards a full day's budget can refresh when there are also `searches` card searches.
export const dailyCardCapacity = (searches = 0) => Math.max(0, Math.floor((PPT_DAILY_CAP - searches * SEARCH_COST) / REFRESH_COST));

export interface RefreshCandidate { key: string; lastFetchedDay: string | null }
// Oldest first, at most once per UTC day, no more than the credits left allow.
export function planRefresh(candidates: RefreshCandidate[], creditsLeft: number, today: string, batch = PPT_REFRESH_BATCH) {
  const due = candidates.filter(card => card.lastFetchedDay !== today)
    .sort((a, b) => (a.lastFetchedDay || '').localeCompare(b.lastFetchedDay || '') || a.key.localeCompare(b.key));
  const affordable = Math.max(0, Math.min(batch, Math.floor(creditsLeft / REFRESH_COST)));
  return { refresh: due.slice(0, affordable).map(card => card.key), deferred: due.slice(affordable).map(card => card.key) };
}

export const utcDay = (date = new Date()) => date.toISOString().slice(0, 10);

export interface BudgetConfig { supabaseUrl?: string; supabaseKey?: string }
export interface Claim { granted: boolean; reason?: 'already_today' | 'over_budget' | 'signed_out' | 'unavailable'; used?: number; left?: number }

async function rpc(config: BudgetConfig, accessToken: string, fn: string, args: Record<string, unknown>) {
  if (!config.supabaseUrl || !config.supabaseKey) throw new Error('unavailable');
  return fetch(`${config.supabaseUrl.replace(/\/$/, '')}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: config.supabaseKey, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(8000),
  });
}

// Ask the ledger for credits before calling PPT. `sourceKey` makes a refresh claim once-per-day per
// card; searches pass null. Any failure to reach the ledger refuses the call - never spend blind.
export async function claimCredits(config: BudgetConfig, accessToken: string | null, kind: 'sets' | 'search' | 'refresh', sourceKey: string | null, credits: number): Promise<Claim> {
  if (!accessToken) return { granted: false, reason: 'signed_out' };
  try {
    const response = await rpc(config, accessToken, 'claim_pokemon_price_credits', { kind, source_key: sourceKey, credits });
    if (response.status === 401 || response.status === 403) return { granted: false, reason: 'signed_out' };
    if (!response.ok) return { granted: false, reason: 'unavailable' };
    const result = await response.json() as Claim;
    return typeof result?.granted === 'boolean' ? result : { granted: false, reason: 'unavailable' };
  } catch {
    return { granted: false, reason: 'unavailable' };
  }
}

// PPT reports what it has left; if that's lower than our count says, raise our count to match.
export async function syncRemaining(config: BudgetConfig, accessToken: string, headers: Headers) {
  const remaining = Number(headers.get('X-RateLimit-Daily-Remaining'));
  if (!headers.has('X-RateLimit-Daily-Remaining') || !Number.isFinite(remaining)) return;
  try { await rpc(config, accessToken, 'sync_pokemon_price_remaining', { remaining: Math.max(0, Math.floor(remaining)) }); } catch { /* best effort */ }
}

export const budgetMessage = (claim: Claim) => claim.reason === 'already_today' ? 'Prices for this card were already fetched today - showing the saved ones.'
  : claim.reason === 'over_budget' ? "Today's free price lookups are used up. Prices refresh again after midnight UTC."
  : claim.reason === 'signed_out' ? 'Sign in to fetch live prices.'
  : 'Price lookups are paused because the usage counter could not be reached.';
