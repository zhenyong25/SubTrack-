import test from 'node:test';
import assert from 'node:assert/strict';
import { credentialsFor, handleExchangeKeys, openKeys, sealKeys } from '../server/exchangeKeyVault';

const SECRET = 'a'.repeat(48);
const SOURCE = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const env = { supabaseUrl: 'https://db.example', supabaseKey: 'publishable', secret: SECRET };
const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

test('a sealed key opens again only for the same exchange and the same server secret', async () => {
  const sealed = await sealKeys({ apiKey: 'key', apiSecret: 'shh', passphrase: 'pp' }, SOURCE, SECRET);
  assert.ok(!sealed.includes('shh'), 'the secret is not in the stored text');
  assert.deepEqual(await openKeys(sealed, SOURCE, SECRET), { apiKey: 'key', apiSecret: 'shh', passphrase: 'pp' });
  await assert.rejects(openKeys(sealed, OTHER, SECRET), /can't be decrypted/); // copied onto another row
  await assert.rejects(openKeys(sealed, SOURCE, 'b'.repeat(48)), /can't be decrypted/); // a different server secret
});

test('without a proper server secret nothing is saved', async () => {
  await assert.rejects(sealKeys({ apiKey: 'k', apiSecret: 's' }, SOURCE, 'short'), /EXCHANGE_KEY_SECRET/);
});

test('a sync can use a key from the request, or the account\'s key for a signed-in user', async () => {
  const plain = await credentialsFor(new Request('http://x'), { apiKey: ' k ', apiSecret: ' s ' }, env);
  assert.deepEqual(plain, { apiKey: 'k', apiSecret: 's', passphrase: undefined });

  await assert.rejects(credentialsFor(new Request('http://x'), { sourceId: SOURCE }, env), /Sign in/);

  const sealed = await sealKeys({ apiKey: 'acct-key', apiSecret: 'acct-secret' }, SOURCE, SECRET);
  let asked: Request | undefined;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    asked = new Request(String(input), init);
    return Response.json([{ ciphertext: sealed }]);
  }) as typeof fetch;
  const fromAccount = await credentialsFor(new Request('http://x', { headers: { Authorization: 'Bearer user-token' } }), { sourceId: SOURCE }, env);
  assert.deepEqual(fromAccount, { apiKey: 'acct-key', apiSecret: 'acct-secret', passphrase: undefined });
  // Read with the user's own token, so row-level security decides what they can see.
  assert.equal(asked?.headers.get('Authorization'), 'Bearer user-token');
  assert.match(asked?.url || '', new RegExp(`crypto_exchange_keys\\?source_id=eq\\.${SOURCE}`));
});

test('saving: needs a sign-in, stores only ciphertext, and says when the table is missing', async () => {
  const post = (headers: Record<string, string> = {}) => new Request('http://x/api/crypto/keys', { method: 'POST', headers, body: JSON.stringify({ sourceId: SOURCE, apiKey: 'k', apiSecret: 'plain-secret' }) });
  assert.equal((await handleExchangeKeys(post(), env)).status, 401);

  let stored = '';
  globalThis.fetch = (async (_input: string | URL, init?: RequestInit) => { stored = String(init?.body); return new Response(null, { status: 201 }); }) as typeof fetch;
  const saved = await handleExchangeKeys(post({ Authorization: 'Bearer t' }), env);
  assert.equal(saved.status, 200);
  assert.ok(!stored.includes('plain-secret'));
  assert.deepEqual(await openKeys(JSON.parse(stored).ciphertext, SOURCE, SECRET), { apiKey: 'k', apiSecret: 'plain-secret', passphrase: undefined });

  globalThis.fetch = (async () => Response.json({ code: 'PGRST205', message: 'missing' }, { status: 404 })) as typeof fetch;
  const missing = await handleExchangeKeys(post({ Authorization: 'Bearer t' }), env);
  assert.equal(missing.status, 503);
  assert.match((await missing.json()).error.message, /supabase_crypto_schema\.sql/);
});
