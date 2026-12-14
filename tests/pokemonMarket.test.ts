import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesGuardianCard, guardianQuotes, lookupPokemonMarket, handlePokemonMarket, type MarketIdentity } from '../server/pokemonMarket';

test('bulk quotes use one download per language for 200 cards and never substitute raw for PSA', async () => {
  const { dailyRawPrice, dailyRawHistory } = await import('../services/pokemonSetPrices');
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = async url => {
    calls.push(String(url));
    const rows = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [i + 1, [101 + i, 2, 'Normal', 1.5]]));
    return Response.json({ previousUpdated: new Date(Date.now() - 86400000).toISOString(), updated: new Date().toISOString(), sets: { fixture: { rows, variants: { 1: [[101, 1, 'Normal'], [101, 4, 'Reverse Holo'], [501, 60, 'Master Ball']] } } } });
  };
  try {
    const card = { id: 'test', language: 'English', catalogId: 'fixture-001', catalogSetId: 'fixture', name: 'Test', number: '001/100', grade: 'Raw' as const, notes: '', certificate: '', prices: [], set: 'Test' };
    const requests = ['English', 'Japanese'].flatMap(language => Array.from({ length: 100 }, (_, i) =>
      dailyRawPrice({ ...card, language, catalogId: 'fixture-' + (i + 1), number: String(i + 1) })));
    const prices = await Promise.all(requests);
    assert.equal(prices.filter(result => result?.quotes[0].amount === 2).length, 200);
    assert.deepEqual((await dailyRawHistory(card)).map(day => day.quotes[0].amount), [2, 1.5]);
    assert.equal((await dailyRawHistory({ ...card, variant: 'Reverse Holo' })).length, 1);
    assert.equal((await dailyRawPrice(card))?.quotes[0].sourceId, '101');
    assert.equal(await dailyRawPrice({ ...card, grade: 'PSA 10' }), null);
    const { marketIdentityKey, fetchPokemonMarket } = await import('../services/pokemonMarketService');
    assert.equal((await dailyRawPrice({ ...card, variant: 'Reverse Holo' }))?.quotes[0].amount, 4);
    assert.equal((await fetchPokemonMarket({ ...card, variant: 'Master Ball' })).quotes[0].amount, 60);
    assert.equal((await fetchPokemonMarket({ ...card, variant: 'Master Ball', grade: 'PSA 10' })).quotes.length, 0);
    assert.equal((await fetchPokemonMarket({ ...card, variant: 'Poké Ball' })).quotes.length, 0);
    assert.notEqual(marketIdentityKey(card), marketIdentityKey({ ...card, variant: 'Normal' }));
    assert.notEqual(marketIdentityKey({ ...card, variant: 'Reverse Holo' }), marketIdentityKey({ ...card, variant: 'Normal' }));
    assert.equal(await dailyRawPrice({ ...card, language: 'Korean' }), null);
    assert.equal(await dailyRawPrice({ ...card, catalogSetId: 'other' }), null);
    assert.deepEqual(calls, ['/pokemon-prices/en.json', '/pokemon-prices/ja.json']);
  } finally { globalThis.fetch = original; }
});

const identity: MarketIdentity = { name: '变隐龙', englishName: 'Kecleon', language: 'Simplified Chinese', set: '宝石包 VOL.6', setCode: 'CBB6C', number: '11 07/07', catalogId: 'chs-511-21375' };
const row = { id: 2929059, name: 'Kecleon', set: 'Gem Pack 6', collectorNumber: '1107', game: 'pokemon-chn', currentPrice: 6.48, cachedPsa10Price: 87, updatedAt: '2026-10-19T08:42:30.255Z' };
test('market matching requires exact language, name, set and printed number', () => {
  assert.ok(matchesGuardianCard(row, identity));
  assert.equal(matchesGuardianCard({ ...row, collectorNumber: '1106' }, identity), false);
  assert.equal(matchesGuardianCard({ ...row, set: 'Gem Pack 5' }, identity), false);
  assert.equal(matchesGuardianCard({ ...row, game: 'pokemon-jp' }, identity), false);
  assert.equal(matchesGuardianCard({ ...row, name: 'Another Pokémon' }, identity), false);
  assert.equal(matchesGuardianCard({ ...row, collectorNumber: 'TG04' }, { ...identity, number: 'TG05' }), false);
});
test('prices are published source values, never grade multiples; missing and zero prices stay absent', () => {
  const quotes = guardianQuotes(row);
  assert.deepEqual(quotes.map(q => [q.grade, q.amount]), [['Raw', 6.48], ['PSA 10', 87]]);
  assert.equal(quotes[0].updatedAt, row.updatedAt);
  assert.equal(quotes[1].updatedAt, null);
  assert.match(quotes[1].basis, /Cached PSA quote/);
  assert.deepEqual(guardianQuotes({ ...row, currentPrice: 0, cachedPsa10Price: undefined }), []);
});
test('automatic lookup fetches detail rather than trusting an inconsistent search snippet', async () => {
  const original = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async url => {
    urls.push(String(url));
    return Response.json(String(url).includes('typeahead') ? { data: { cards: [{ ...row, currentPrice: 11.64 }] } } : { success: true, data: row });
  }) as typeof fetch;
  try {
    const result = await lookupPokemonMarket(identity);
    assert.equal(result.quotes[0].amount, 6.48);
    assert.equal(urls.length, 2);
    await lookupPokemonMarket(identity);
    assert.equal(urls.length, 2, 'source responses are cached');
  } finally { globalThis.fetch = original; }
});
test('ambiguous printings are rejected instead of using the first search result', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ data: { cards: [row, { ...row, id: 1234 }] } })) as typeof fetch;
  try {
    const result = await lookupPokemonMarket({ ...identity, name: ' Kecleon ' });
    assert.equal(result.quotes.length, 0);
    assert.match(result.messages.join(' '), /Multiple/);
  } finally { globalThis.fetch = original; }
});
test('Korean and Chinese cards match Guardian by set code, or by name and number with the set marked unconfirmed', async () => {
  const original = globalThis.fetch;
  const listings = [
    { id: 1, name: 'Pikachu', set: 'Pokemon Korean Dream League', collectorNumber: '54', game: 'pokemon-kr', currentPrice: 103.35 },
    { id: 2, name: 'Pikachu', set: 'Dream League', collectorNumber: '54', game: 'pokemon-kr', currentPrice: 90 },
    { id: 3, name: 'Charizard GX', set: 'Csm2a C Shining Synergy Shower', collectorNumber: '004', game: 'pokemon-chn', currentPrice: 12 },
    { id: 4, name: 'Charizard GX', set: 'Csm2c C Shining Synergy Summon', collectorNumber: '4', game: 'pokemon-chn', currentPrice: 9 },
  ];
  globalThis.fetch = (async url => {
    const path = String(url);
    if (path.includes('typeahead')) return Response.json({ data: { cards: listings.filter(row => row.game === new URL(path).searchParams.get('game')) } });
    return Response.json({ success: true, data: listings.find(row => path.endsWith(`/${row.id}`)) });
  }) as typeof fetch;
  try {
    const korean = await lookupPokemonMarket({ name: '피카츄', englishName: 'Pikachu', language: 'Korean', set: '드림리그', number: '054' });
    assert.deepEqual(korean.quotes.map(q => [q.amount, q.variant]), [[103.35, 'Pokemon Korean Dream League · set not confirmed'], [90, 'Dream League · set not confirmed']]);
    const chinese = await lookupPokemonMarket({ name: '喷火龙GX', englishName: 'Charizard', language: 'Simplified Chinese', set: '补充包 闪耀之雨', setCode: 'CSM2aC', number: '004/180' });
    assert.deepEqual(chinese.quotes.map(q => [q.amount, q.variant]), [[12, 'Provider default printing']]);
    const unknownSet = await lookupPokemonMarket({ name: '喷火龙GX', englishName: 'Charizard', language: 'Simplified Chinese', set: '其他', number: '4' });
    assert.equal(unknownSet.quotes.length, 0, 'two sets hold this card: no guess');
  } finally { globalThis.fetch = original; }
});
test('Traditional Chinese cards show the Japanese printing price, labelled as such', async () => {
  const original = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async url => { urls.push(String(url)); return Response.json({ id: 'SV5K-001', localId: '001', set: { id: 'SV5K' }, pricing: { cardmarket: { idProduct: 752743, trend: 0.5, updated: '2026-12-11T12:33:28.955Z' } } }); }) as typeof fetch;
  try {
    const result = await lookupPokemonMarket({ name: '毒薔薇', language: 'Traditional Chinese', set: '狂野之力', setCode: 'SV5K', number: '001', catalogId: 'SV5K-001' });
    assert.deepEqual(urls, ['https://api.tcgdex.net/v2/ja/cards/SV5K-001']);
    assert.match(result.quotes[0].variant, /^Japanese printing \(reference\)/);
    assert.match(result.quotes[0].basis, /Japanese printing/);
  } finally { globalThis.fetch = original; }
});
test('market proxy rejects invalid identities and unsupported methods', async () => {
  assert.equal((await handlePokemonMarket(new Request('https://local/api/pokemon/market'))).status, 405);
  assert.equal((await handlePokemonMarket(new Request('https://local/api/pokemon/market', { method: 'POST', body: '{}' }))).status, 400);
  assert.equal((await handlePokemonMarket(new Request('https://local/api/pokemon/market', { method: 'POST', body: JSON.stringify({ ...identity, pokedexNumber: 'https://example.com/' }) }))).status, 400);
});
test('live free market feed returns the exact reported Chinese card', { skip: !process.env.POKEMON_LIVE_MARKET }, async () => {
  const result = await lookupPokemonMarket({ ...identity, englishName: 'Kecleon ' });
  assert.ok(result.quotes.some(q => q.grade === 'Raw' && q.amount > 0));
  assert.ok(result.quotes.every(q => q.sourceId === '2929059' && q.source === 'Guardian TCG'));
});
