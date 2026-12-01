import assert from 'node:assert/strict';
import test from 'node:test';
import { findSet, handlePptMatch, handlePptPrices, pptLanguage, pptSourceKey, searchText, setCode, toCandidate, toPoints } from '../server/pokemonPriceTracker';

// Shapes copied from real PPT responses (2026-12-01), trimmed.
const SETS = [
  { tcgPlayerNumericId: 23838, name: 's8a-G: 25th Anniversary Golden Box' },
  { tcgPlayerNumericId: 23638, name: 'S8a: 25th Anniversary Collection' },
  { tcgPlayerNumericId: 23847, name: 's8a-P: Promo Card Pack 25th Anniversary Edition' },
];
const PIKACHU = {
  tcgPlayerId: '571793', name: 'Pikachu', setName: 'S8a: 25th Anniversary Collection', cardNumber: '001/028', rarity: 'None',
  imageCdnUrl400: 'https://tcgplayer-cdn.tcgplayer.com/product/571793_in_400x400.jpg', prices: { market: 5.08 },
  ebay: { salesByGrade: {
    psa10: { count: 814, medianPrice: 41, averagePrice: 43.2, lastSaleDate: '2026-11-29T00:00:00.000Z', smartMarketPrice: { price: 40, confidence: 'high' } },
    psa9: { count: 83, medianPrice: 18.12, smartMarketPrice: { price: 18.12, confidence: 'medium' } },
    psa9_5: { count: 1, medianPrice: 30 },
    cgc10: { count: 4, medianPrice: 30, smartMarketPrice: { price: 30 } },
    psa8: { count: 0, medianPrice: 0 },
  } },
};

test('set codes match PPT set names exactly, not by prefix', () => {
  assert.equal(setCode('S8a: 25th Anniversary Collection'), 's8a');
  assert.equal(findSet(SETS, 'S8a')?.tcgPlayerNumericId, 23638);
  assert.equal(findSet(SETS, 's8a-G')?.tcgPlayerNumericId, 23838);
  assert.equal(findSet(SETS, 'zz', 'Promo Card Pack')?.tcgPlayerNumericId, 23847);
  assert.equal(findSet(SETS, 'zz', 'nothing'), null);
});

test('search text keeps name and the number before the slash', () => {
  assert.equal(searchText('Pikachu', '001/028'), 'Pikachu 001');
  assert.equal(searchText('#001 FA/PIKACHU', ''), '001 FA PIKACHU');
  assert.equal(searchText('', ''), '');
});

test('prices: raw from TCGplayer market, whole PSA grades from sales, nothing else', () => {
  const points = toPoints(PIKACHU, '2026-12-01');
  assert.deepEqual(points.map(p => [p.grade, p.amount, p.sales]), [['Raw', 5.08, null], ['PSA 9', 18.12, 83], ['PSA 10', 40, 814]]);
  assert.equal(points[2].lastSale, '2026-11-29');
  assert.equal(points[2].confidence, 'high');
  assert.ok(points.every(p => p.currency === 'USD'));
  assert.deepEqual(toPoints({ tcgPlayerId: 1, prices: { market: null } }, '2026-12-01'), []);
});

test('candidates drop the "None" rarity and need an id', () => {
  assert.deepEqual(toCandidate(PIKACHU), { tcgPlayerId: '571793', name: 'Pikachu', setName: 'S8a: 25th Anniversary Collection', cardNumber: '001/028', rarity: null, imageUrl: PIKACHU.imageCdnUrl400, rawPrice: 5.08 });
  assert.equal(toCandidate({ name: 'x' }), null);
  assert.equal(pptLanguage('Japanese'), 'japanese');
  assert.equal(pptLanguage('Korean'), null);
  assert.equal(pptSourceKey('japanese', '571793'), 'ppt:japanese:571793');
});

const env = { apiKey: 'ppt-key', supabaseUrl: 'https://db.example', supabaseKey: 'publishable' };
const post = (path: string, body: unknown, token: string | null = 'jwt') => new Request(`http://x${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });

// A fake PPT + Supabase that records every call.
function fakeUpstream(ledger: (fn: string, body: any) => unknown) {
  const calls: Array<{ url: string; body?: any }> = [];
  const fetcher = async (input: string, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    if (url.includes('/rest/v1/rpc/')) return Response.json(ledger(url.split('/rpc/')[1], body) ?? null);
    if (url.includes('/rest/v1/pokemon_price_points')) return Response.json([{ day: '2026-12-01', grade: 'PSA 10', amount: '40.00', currency: 'USD', sales: 814, last_sale: '2026-11-29', confidence: 'high' }]);
    if (url.includes('/api/v2/sets')) return Response.json({ data: SETS }, { headers: { 'X-RateLimit-Daily-Remaining': '80' } });
    if (url.includes('/api/v2/cards')) return Response.json({ data: [PIKACHU] }, { headers: { 'X-RateLimit-Daily-Remaining': '78' } });
    return new Response('unexpected', { status: 500 });
  };
  return { calls, fetcher };
}

test('match: needs sign-in, resolves the set, then searches inside it within budget', async () => {
  const original = globalThis.fetch;
  try {
    assert.equal((await handlePptMatch(post('/match', { language: 'Japanese', name: 'Pikachu' }, null), env)).status, 401);
    assert.equal((await handlePptMatch(post('/match', { language: 'Korean', name: 'Pikachu' }), env)).status, 400);
    assert.equal((await handlePptMatch(post('/match', { language: 'Japanese', name: 'Pikachu' }), { ...env, apiKey: undefined })).status, 503);

    const upstream = fakeUpstream(() => ({ granted: true, used: 6, left: 84 }));
    globalThis.fetch = upstream.fetcher as typeof fetch;
    const response = await handlePptMatch(post('/match', { language: 'Japanese', setCode: 'S8a', name: 'Pikachu', number: '001' }), env);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.setName, 'S8a: 25th Anniversary Collection');
    assert.equal(body.candidates[0].tcgPlayerId, '571793');
    const search = upstream.calls.find(c => c.url.includes('/api/v2/cards'))!;
    assert.match(search.url, /setId=23638/);
    assert.match(search.url, /limit=5/);
    assert.match(search.url, /search=Pikachu\+001/);
    const claims = upstream.calls.filter(c => c.url.endsWith('/claim_pokemon_price_credits')).map(c => c.body);
    assert.deepEqual(claims, [{ kind: 'sets', source_key: null, credits: 1 }, { kind: 'search', source_key: null, credits: 5 }]);
    assert.ok(upstream.calls.some(c => c.url.endsWith('/sync_pokemon_price_remaining')), 'PPT remaining count is synced');

    // A refused claim means PPT is never called.
    const refused = fakeUpstream(() => ({ granted: false, reason: 'over_budget' }));
    globalThis.fetch = refused.fetcher as typeof fetch;
    const blocked = await handlePptMatch(post('/match', { language: 'Japanese', setCode: 'S8a', name: 'Pikachu' }), env); // set list already cached
    assert.equal(blocked.status, 429);
    assert.ok(!refused.calls.some(c => c.url.includes('pokemonpricetracker.com')));
  } finally { globalThis.fetch = original; }
});

test('prices: a granted refresh fetches and records; a repeat or over-budget call only reads history', async () => {
  const original = globalThis.fetch;
  try {
    const upstream = fakeUpstream(fn => fn === 'claim_pokemon_price_credits' ? { granted: true, used: 10, left: 80 } : null);
    globalThis.fetch = upstream.fetcher as typeof fetch;
    const response = await handlePptPrices(post('/prices', { language: 'Japanese', tcgPlayerId: '571793' }), env);
    const body = await response.json();
    assert.equal(body.sourceKey, 'ppt:japanese:571793');
    assert.equal(body.fetchedToday, true);
    assert.equal(body.message, null);
    assert.deepEqual(body.points[0], { day: '2026-12-01', grade: 'PSA 10', amount: 40, currency: 'USD', sales: 814, lastSale: '2026-11-29', confidence: 'high' });
    assert.match(upstream.calls.find(c => c.url.includes('/api/v2/cards'))!.url, /tcgPlayerId=571793.*includeEbay=true.*limit=1/);
    const recorded = upstream.calls.find(c => c.url.endsWith('/record_pokemon_price_points'))!.body;
    assert.equal(recorded.source_key, 'ppt:japanese:571793');
    assert.deepEqual(recorded.points.map((p: any) => p.grade), ['Raw', 'PSA 9', 'PSA 10']);
    assert.deepEqual(upstream.calls.find(c => c.url.endsWith('/claim_pokemon_price_credits'))!.body, { kind: 'refresh', source_key: 'ppt:japanese:571793', credits: 2 });

    for (const reason of ['already_today', 'over_budget']) {
      const quiet = fakeUpstream(fn => fn === 'claim_pokemon_price_credits' ? { granted: false, reason } : null);
      globalThis.fetch = quiet.fetcher as typeof fetch;
      const result = await (await handlePptPrices(post('/prices', { language: 'Japanese', tcgPlayerId: '571793' }), env)).json();
      assert.ok(!quiet.calls.some(c => c.url.includes('pokemonpricetracker.com')), `${reason}: PPT not called`);
      assert.equal(result.points.length, 1, `${reason}: stored history still returned`);
      assert.equal(result.fetchedToday, reason === 'already_today');
      assert.equal(result.message === null, reason === 'already_today');
    }
    assert.equal((await handlePptPrices(post('/prices', { language: 'Japanese', tcgPlayerId: 'abc' }), env)).status, 400);

    // The client sends the saved match's language, which is PPT's lower-case form.
    const fromClient = fakeUpstream(fn => fn === 'claim_pokemon_price_credits' ? { granted: true, used: 12, left: 78 } : null);
    globalThis.fetch = fromClient.fetcher as typeof fetch;
    const saved = { tcgPlayerId: '571793', language: 'japanese' as const, name: 'Pikachu', setName: 'S8a: 25th Anniversary Collection', cardNumber: '001/028' };
    const clientResponse = await handlePptPrices(post('/prices', { language: saved.language, tcgPlayerId: saved.tcgPlayerId }), env);
    assert.equal(clientResponse.status, 200);
    assert.equal((await clientResponse.json()).sourceKey, 'ppt:japanese:571793');
  } finally { globalThis.fetch = original; }
});

test('match by PPT ID: one card, 1 credit, no set list or search', async () => {
  const original = globalThis.fetch;
  try {
    const upstream = fakeUpstream(() => ({ granted: true, used: 3, left: 87 }));
    globalThis.fetch = upstream.fetcher as typeof fetch;
    const response = await handlePptMatch(post('/match', { language: 'Japanese', tcgPlayerId: '571793' }), env);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.byId, true);
    assert.deepEqual(body.candidates.map((c: { tcgPlayerId: string }) => c.tcgPlayerId), ['571793']);
    const ppt = upstream.calls.filter(c => c.url.includes('pokemonpricetracker.com'));
    assert.equal(ppt.length, 1);
    assert.match(ppt[0].url, /cards\?language=japanese&tcgPlayerId=571793&limit=1/);
    assert.ok(!ppt[0].url.includes('includeEbay'));
    assert.deepEqual(upstream.calls.filter(c => c.url.endsWith('/claim_pokemon_price_credits')).map(c => c.body), [{ kind: 'search', source_key: null, credits: 1 }]);

    // PPT answering with a different card (or none) is not a match.
    const other = await handlePptMatch(post('/match', { language: 'Japanese', tcgPlayerId: '594625' }), env);
    assert.deepEqual((await other.json()).candidates, []);
    assert.equal((await handlePptMatch(post('/match', { language: 'Japanese', tcgPlayerId: '59a' }), env)).status, 400);
  } finally { globalThis.fetch = original; }
});
