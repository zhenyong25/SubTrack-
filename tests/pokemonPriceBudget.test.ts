import assert from 'node:assert/strict';
import test from 'node:test';
import { PPT_DAILY_CAP, PPT_DAILY_CREDITS, PPT_PER_MINUTE, PPT_REFRESH_BATCH, REFRESH_COST, SEARCH_COST, claimCredits, creditCost, dailyCardCapacity, planRefresh, syncRemaining } from '../server/pokemonPriceBudget';

test('credit costs follow the published per-card pricing', () => {
  assert.equal(creditCost({ cards: 1 }), 1);
  assert.equal(creditCost({ cards: 1, ebay: true }), 2);
  assert.equal(creditCost({ cards: 10, history: true, ebay: true }), 30); // PPT's own worked example
  assert.equal(SEARCH_COST, 5); // billed on the requested limit
  assert.equal(REFRESH_COST, 2); // no history add-on
});

test('the daily cap leaves a reserve under the free allowance', () => {
  assert.ok(PPT_DAILY_CAP < PPT_DAILY_CREDITS);
  assert.equal(dailyCardCapacity(), 45);
  assert.equal(dailyCardCapacity(4), 35);
  assert.equal(dailyCardCapacity(18), 0);
  // The most a day can spend is whole refreshes and searches inside the cap.
  for (let searches = 0; searches <= 18; searches++) assert.ok(searches * SEARCH_COST + dailyCardCapacity(searches) * REFRESH_COST <= PPT_DAILY_CAP);
  assert.ok(PPT_REFRESH_BATCH < PPT_PER_MINUTE);
});

test('refresh plan: oldest first, once a day, never beyond the credits left', () => {
  const today = '2026-12-01';
  const cards = [
    { key: 'a', lastFetchedDay: '2026-11-30' },
    { key: 'b', lastFetchedDay: today },
    { key: 'c', lastFetchedDay: null },
    { key: 'd', lastFetchedDay: '2026-11-20' },
  ];
  assert.deepEqual(planRefresh(cards, 90, today), { refresh: ['c', 'd', 'a'], deferred: [] });
  assert.deepEqual(planRefresh(cards, 5, today), { refresh: ['c', 'd'], deferred: ['a'] });
  assert.deepEqual(planRefresh(cards, 1, today), { refresh: [], deferred: ['c', 'd', 'a'] });
  assert.deepEqual(planRefresh(cards, 90, today, 1).refresh, ['c']);
});

test('claims are refused unless the ledger grants them', async () => {
  const config = { supabaseUrl: 'https://db.example', supabaseKey: 'publishable' };
  const original = globalThis.fetch;
  try {
    assert.deepEqual(await claimCredits(config, null, 'search', null, 5), { granted: false, reason: 'signed_out' });
    assert.equal((await claimCredits({}, 'jwt', 'search', null, 5)).reason, 'unavailable');

    let sent: { url: string; body: unknown; auth: string | null } | null = null;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      sent = { url, body: JSON.parse(String(init.body)), auth: new Headers(init.headers).get('Authorization') };
      return Response.json({ granted: true, used: 12, left: 78 });
    }) as typeof fetch;
    assert.deepEqual(await claimCredits(config, 'jwt', 'refresh', 'ppt:42', 2), { granted: true, used: 12, left: 78 });
    assert.equal(sent!.url, 'https://db.example/rest/v1/rpc/claim_pokemon_price_credits');
    assert.deepEqual(sent!.body, { kind: 'refresh', source_key: 'ppt:42', credits: 2 });
    assert.equal(sent!.auth, 'Bearer jwt');

    globalThis.fetch = (async () => Response.json({ granted: false, reason: 'over_budget', used: 90, left: 0 })) as typeof fetch;
    assert.equal((await claimCredits(config, 'jwt', 'search', null, 5)).reason, 'over_budget');
    globalThis.fetch = (async () => new Response('nope', { status: 500 })) as typeof fetch;
    assert.equal((await claimCredits(config, 'jwt', 'search', null, 5)).granted, false);
    globalThis.fetch = (async () => { throw new Error('offline'); }) as typeof fetch;
    assert.equal((await claimCredits(config, 'jwt', 'search', null, 5)).reason, 'unavailable');
    globalThis.fetch = (async () => Response.json({ weird: true })) as typeof fetch;
    assert.equal((await claimCredits(config, 'jwt', 'search', null, 5)).granted, false);
  } finally { globalThis.fetch = original; }
});

test('PPT remaining-credits header is passed to the ledger', async () => {
  const config = { supabaseUrl: 'https://db.example', supabaseKey: 'publishable' };
  const original = globalThis.fetch;
  const calls: unknown[] = [];
  try {
    globalThis.fetch = (async (_url: string, init: RequestInit) => { calls.push(JSON.parse(String(init.body))); return new Response(null, { status: 204 }); }) as typeof fetch;
    await syncRemaining(config, 'jwt', new Headers({ 'X-RateLimit-Daily-Remaining': '37' }));
    await syncRemaining(config, 'jwt', new Headers());
    await syncRemaining(config, 'jwt', new Headers({ 'X-RateLimit-Daily-Remaining': 'soon' }));
    assert.deepEqual(calls, [{ remaining: 37 }]);
  } finally { globalThis.fetch = original; }
});
