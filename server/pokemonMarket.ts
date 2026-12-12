import type { PokemonMarketResult, PokemonMarketQuote } from '../services/pokemonMarketService';
export interface MarketIdentity { name: string; englishName?: string; pokedexNumber?: number; language: string; set: string; setCode?: string; number: string; catalogId?: string }
interface GuardianCard {
  id: number; name: string; set: string; game: string; collectorNumber: string;
  currentPrice?: number; updatedAt?: string; cachedPsa8Price?: number; cachedPsa9Price?: number; cachedPsa10Price?: number;
}
const normalize = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const numberKey = (value: string) => value.split('/')[0].replace(/\s/g, '').toLowerCase().replace(/\d+/g, digits => String(Number(digits)));
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
// Guardian TCG's game for each printing language. Its card and set names are English.
const GUARDIAN_GAMES: Record<string, string> = { English: 'pokemon', 'Simplified Chinese': 'pokemon-chn', Korean: 'pokemon-kr' };
// Guardian lists many sets twice, from two feeds: "Pokemon Korean Dream League" and "Dream League",
// "Pokemon Chinese CSMPbC" and "CSMPbC". Both name the same set.
export const guardianSetFamily = (set: string) => normalize(set).replace(/^pokemon(simplified)?(chinese|korean)?/, '');
// The printed name, or the English species name with a card suffix: Charizard -> "Charizard GX".
const SUFFIX = /^(ex|gx|v|vmax|vstar|break|lvx|prime|legend|star)?$/;
function nameMatches(row: GuardianCard, identity: MarketIdentity) {
  const name = normalize(row.name);
  if (normalize(identity.name) === name) return true;
  const english = identity.englishName && normalize(identity.englishName);
  return !!english && name.startsWith(english) && SUFFIX.test(name.slice(english.length));
}
// The set by name, Gem Pack number, or code: Chinese CSM2aC is Guardian's "Csm2a C Shining Synergy Shower".
function setMatches(row: GuardianCard, identity: MarketIdentity) {
  const family = guardianSetFamily(row.set);
  const gem = identity.setCode?.match(/^CBB(\d+)C$/i);
  if (gem) return family === `gempack${Number(gem[1]) === 1 ? '' : Number(gem[1])}`;
  const code = identity.setCode ? normalize(identity.setCode) : '';
  return family === normalize(identity.set).replace(/^pokemon/, '') || (code.length >= 3 && family.startsWith(code));
}
const sameCard = (row: GuardianCard, identity: MarketIdentity) => row.game === GUARDIAN_GAMES[identity.language] && numberKey(row.collectorNumber) === numberKey(identity.number) && nameMatches(row, identity);
export function matchesGuardianCard(row: GuardianCard, identity: MarketIdentity): boolean {
  return sameCard(row, identity) && setMatches(row, identity);
}
async function json(url: string, missing?: null) {
  const response = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { Accept: 'application/json' } });
  if (response.status === 404 && missing === null) return null;
  if (!response.ok) throw new Error('Source unavailable');
  return response.json() as Promise<any>;
}
export function guardianQuotes(row: GuardianCard, variant = 'Provider default printing'): PokemonMarketQuote[] {
  const url = `https://guardiantcg.app/${row.game}/${encodeURIComponent(row.set.toLowerCase().replace(/\s+/g, '-'))}/${encodeURIComponent(row.name.toLowerCase().replace(/\s+/g, '-'))}-${encodeURIComponent(row.collectorNumber)}?id=${row.id}`;
  const quotes: PokemonMarketQuote[] = [];
  if (positive(row.currentPrice)) quotes.push({ source: 'Guardian TCG', sourceId: String(row.id), grade: 'Raw', amount: row.currentPrice, currency: 'USD', variant, updatedAt: validDate(row.updatedAt), url, basis: 'Published market quote; not an individual completed sale' });
  for (const grade of [8, 9, 10] as const) {
    const amount = row[`cachedPsa${grade}Price`];
    if (positive(amount)) quotes.push({ source: 'Guardian TCG', sourceId: String(row.id), grade: `PSA ${grade}`, amount, currency: 'USD', variant, updatedAt: null, url, basis: 'Cached PSA quote; provider does not supply its price date or sale sample' });
  }
  return quotes;
}
function validDate(value?: string): string | null { return value && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null; }
// Short shared cache limits load on the free endpoints. No caller-provided URLs,
// credentials, or private portfolio data are forwarded to a provider.
const cache = new Map<string, { expires: number; result: PokemonMarketResult }>();
export async function lookupPokemonMarket(identity: MarketIdentity): Promise<PokemonMarketResult> {
  const key = JSON.stringify(identity);
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) return cached.result;
  const result: PokemonMarketResult = { fetchedAt: new Date().toISOString(), quotes: [], messages: [] };
  const game = GUARDIAN_GAMES[identity.language];
  if (game) {
    try {
      if (!identity.englishName && identity.pokedexNumber) {
        const species = await json(`https://pokeapi.co/api/v2/pokemon-species/${identity.pokedexNumber}`);
        identity = { ...identity, englishName: species.names?.find((n: any) => n.language?.name === 'en')?.name };
      }
      // The number in the query narrows the search to this card's printings.
      const query = new URLSearchParams({ q: `${identity.englishName || identity.name} ${numberKey(identity.number)}`.trim(), scope: 'cards', game });
      const search = await json(`https://guardiantcg.app/api/search/typeahead?${query}`);
      const rows: GuardianCard[] = Array.isArray(search.data?.cards) ? search.data.cards : [];
      const cards = rows.filter(row => sameCard(row, identity));
      let picked = cards.filter(row => setMatches(row, identity)), confirmed = true;
      // Set names often can't be compared (a Korean set typed in Korean, a Chinese one without a code
      // Guardian uses). When every listing of this name and number is in one set, and the search
      // returned everything it found, that is the card; its price says the set wasn't confirmed.
      if (!picked.length && cards.length && rows.length < 25 && new Set(cards.map(row => guardianSetFamily(row.set))).size === 1) { picked = cards; confirmed = false; }
      // A set can be listed under several names ("Csm2a C Shining Synergy Shower", "CSM2aC"): each is a
      // quote. The same set listed twice under one name is two printings (a holo and a reverse): ambiguous.
      const variants = new Set(picked.map(row => row.set)).size !== picked.length;
      if (!picked.length) result.messages.push(cards.length ? `Guardian TCG lists this card in other sets (${[...new Set(cards.map(row => row.set))].slice(0, 3).join(', ')}), not this one.` : 'Guardian TCG has no exact set, number and name match.');
      else if (variants) result.messages.push('Multiple market printings matched; no price was selected automatically.');
      else {
        for (const row of picked.slice(0, 3)) {
          const detail = await json(`https://guardiantcg.app/api/cards/${row.id}`);
          // Search quotes and detail snapshots can differ. Use the detail response
          // consistently, and revalidate identity before accepting any amount.
          const card = detail.success && detail.data;
          if (!card || !sameCard(card, identity) || guardianSetFamily(card.set) !== guardianSetFamily(row.set)) { result.messages.push('Guardian TCG could not verify this exact printing.'); continue; }
          result.quotes.push(...guardianQuotes(card, [picked.length > 1 || !confirmed ? card.set : 'Provider default printing', confirmed ? '' : 'set not confirmed'].filter(Boolean).join(' · ')));
        }
        if (!result.quotes.length && !result.messages.length) result.messages.push('Guardian TCG lists this card but has no price for it yet.');
      }
    } catch { result.messages.push('Guardian TCG is temporarily unavailable.'); }
  }
  // TCGdex publishes real raw Cardmarket/TCGplayer fields for covered languages. Traditional Chinese
  // and Korean cards there carry the Japanese card's Cardmarket price (the same product), as no
  // market lists them separately: that price is shown, labelled as the Japanese printing's.
  if (identity.catalogId && !identity.catalogId.startsWith('chs-')) {
    const languages: Record<string, string> = { English: 'en', Japanese: 'ja', French: 'fr', German: 'de', Spanish: 'es', Italian: 'it', 'Traditional Chinese': 'ja', Korean: 'ja' };
    const language = languages[identity.language];
    const reference = language === 'ja' && identity.language !== 'Japanese';
    if (language) try {
      const card = await json(`https://api.tcgdex.net/v2/${language}/cards/${encodeURIComponent(identity.catalogId)}`, null);
      if (!card) result.messages.push(reference ? 'No Japanese printing price is available for this card.' : 'TCGdex has no marketplace price for this card.');
      else if (card.id === identity.catalogId && card.set?.id === identity.setCode && numberKey(card.localId) === numberKey(identity.number)) {
        const variants = card.variants_detailed?.length ? card.variants_detailed : [{ pricing: card.pricing, type: 'Unspecified finish' }];
        for (const variant of variants) {
          const label = [reference && 'Japanese printing (reference)', variant.type, variant.subtype, ...(variant.stamp || [])].filter(Boolean).join(' · ') || 'Unspecified finish';
          const cm = variant.pricing?.cardmarket;
          if (positive(cm?.trend)) result.quotes.push({ source: 'Cardmarket via TCGdex', sourceId: String(cm.idProduct), grade: 'Raw', amount: cm.trend, currency: 'EUR', variant: label, updatedAt: validDate(cm.updated), url: `https://www.cardmarket.com/en/Pokemon/Products?idProduct=${encodeURIComponent(cm.idProduct)}`, basis: reference ? `Cardmarket trend price of the Japanese printing; no market lists ${identity.language} copies separately` : 'Cardmarket trend price for the displayed variant' });
          const tcg = variant.pricing?.tcgplayer;
          if (tcg) {
            const prices: Array<[string, any]> = positive(tcg.marketPrice) ? [['', tcg]] : Object.entries(tcg).filter(([, value]: [string, any]) => value && typeof value === 'object' && positive(value.marketPrice));
            const productId = tcg.productId || tcg.idProduct || variant.thirdParty?.tcgplayer;
            for (const [printing, price] of prices) result.quotes.push({ source: 'TCGplayer via TCGdex', sourceId: String(productId || card.id), grade: 'Raw', amount: price.marketPrice, currency: 'USD', variant: [label, printing].filter(Boolean).join(' · '), updatedAt: validDate(tcg.updated), url: productId ? `https://www.tcgplayer.com/product/${encodeURIComponent(productId)}` : 'https://www.tcgplayer.com/categories/trading-and-collectible-card-games/pokemon', basis: reference ? `TCGplayer market price of the Japanese printing; no market lists ${identity.language} copies separately` : 'TCGplayer market price for the displayed variant' });
          }
        }
      }
    } catch { result.messages.push('TCGdex marketplace pricing is temporarily unavailable.'); }
  }
  if (!result.quotes.length && !result.messages.length) result.messages.push('No free market quote is available for this exact printing.');
  if (cache.size >= 200) cache.delete(cache.keys().next().value!);
  cache.set(key, { expires: Date.now() + (result.quotes.length ? 30 * 60000 : 60000), result });
  return result;
}
export async function handlePokemonMarket(request: Request): Promise<Response> {
  if (request.method !== 'POST') return Response.json({ error: 'Use POST' }, { status: 405 });
  try {
    const body = await request.text();
    if (body.length > 4000) return Response.json({ error: 'Request too large' }, { status: 413 });
    const identity = JSON.parse(body) as MarketIdentity;
    for (const field of ['name', 'language', 'set', 'number'] as const) if (typeof identity[field] !== 'string' || !identity[field].trim() || identity[field].length > 200) return Response.json({ error: 'Missing card identity' }, { status: 400 });
    for (const field of ['englishName', 'setCode', 'catalogId'] as const) if (identity[field] !== undefined && (typeof identity[field] !== 'string' || identity[field]!.length > 200)) return Response.json({ error: 'Invalid card identity' }, { status: 400 });
    if (identity.pokedexNumber !== undefined && (!Number.isInteger(identity.pokedexNumber) || identity.pokedexNumber < 1 || identity.pokedexNumber > 2000)) return Response.json({ error: 'Invalid Pokémon number' }, { status: 400 });
    return Response.json(await lookupPokemonMarket(identity));
  } catch { return Response.json({ error: 'Invalid market request' }, { status: 400 }); }
}
