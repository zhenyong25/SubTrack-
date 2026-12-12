// Exchange API keys kept in the user's account, so every device they sign into can sync.
//
// The browser sends a key here once; it's encrypted (AES-256-GCM) with a master secret only the
// server has - EXCHANGE_KEY_SECRET: `wrangler secret put` for the Worker, .env for `vite dev`, the
// same value in both - and stored in crypto_exchange_keys (supabase_crypto_schema.sql). A copy of
// the database alone reveals nothing. Reads and writes go to Supabase with the signed-in user's
// own token, so row-level security limits everyone to their own keys; each ciphertext is also
// bound to its source id, so it can't be copied onto another row and decrypted there.
//
// Keys are meant to be READ-ONLY: the server can decrypt them to sync, never to trade or withdraw.
// Only standard fetch + WebCrypto, so it runs in the Worker and under `vite dev` alike.

export interface ExchangeCredentials {
  apiKey: string;
  apiSecret: string;
  passphrase?: string; // OKX only
}

export interface VaultEnv {
  supabaseUrl?: string;
  supabaseKey?: string; // the publishable key (RLS does the guarding)
  secret?: string; // EXCHANGE_KEY_SECRET
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const toBase64 = (bytes: Uint8Array) => { let s = ''; bytes.forEach(b => { s += String.fromCharCode(b); }); return btoa(s); };
const fromBase64 = (value: string) => Uint8Array.from(atob(value), c => c.charCodeAt(0));

export class VaultError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

const masterKey = async (secret: string) => {
  if (!secret || secret.length < 32) throw new VaultError('Saving keys to your account isn\'t set up on the server (EXCHANGE_KEY_SECRET)', 503);
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(secret));
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
};

export const sealKeys = async (credentials: ExchangeCredentials, sourceId: string, secret: string) => {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = encoder.encode(JSON.stringify({ k: credentials.apiKey, s: credentials.apiSecret, p: credentials.passphrase || undefined }));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(sourceId) }, await masterKey(secret), plain);
  return `v1:${toBase64(iv)}:${toBase64(new Uint8Array(sealed))}`;
};

export const openKeys = async (blob: string, sourceId: string, secret: string): Promise<ExchangeCredentials> => {
  const [version, iv, data] = blob.split(':');
  if (version !== 'v1' || !iv || !data) throw new VaultError('The saved key is unreadable - edit the exchange and paste the key again', 422);
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(iv), additionalData: encoder.encode(sourceId) }, await masterKey(secret), fromBase64(data));
  } catch (error) {
    if (error instanceof VaultError) throw error;
    // Usually: the server's EXCHANGE_KEY_SECRET differs from the one that saved it.
    throw new VaultError('The saved key can\'t be decrypted on this server - check EXCHANGE_KEY_SECRET matches, or paste the key again', 422);
  }
  const parsed = JSON.parse(decoder.decode(plain));
  return { apiKey: parsed.k, apiSecret: parsed.s, passphrase: parsed.p || undefined };
};

export const bearer = (request: Request) => request.headers.get('Authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1] || null;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const rest = (env: VaultEnv, token: string, path: string, init: RequestInit = {}) => {
  if (!env.supabaseUrl || !env.supabaseKey) throw new VaultError('The server has no Supabase settings', 503);
  return fetch(`${env.supabaseUrl.replace(/\/$/, '')}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: env.supabaseKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
    signal: AbortSignal.timeout(8000),
  });
};
const restError = async (response: Response) => {
  const body = await response.json().catch(() => null);
  if (response.status === 401) return new VaultError('Your sign-in has expired - sign in again', 401);
  if (['42P01', 'PGRST205'].includes(body?.code)) return new VaultError('Run supabase_crypto_schema.sql in Supabase to save keys to your account', 503);
  if (body?.code === '23503') return new VaultError('That exchange isn\'t saved to your account yet - try again in a moment', 409);
  return new VaultError(body?.message || `Supabase refused (${response.status})`, 502);
};

// The decrypted key for one of the signed-in user's exchanges.
export const loadKeys = async (env: VaultEnv, token: string, sourceId: string): Promise<ExchangeCredentials> => {
  if (!UUID.test(sourceId)) throw new VaultError('Invalid source.');
  const response = await rest(env, token, `crypto_exchange_keys?source_id=eq.${sourceId}&select=ciphertext`);
  if (!response.ok) throw await restError(response);
  const rows: { ciphertext: string }[] = await response.json();
  if (!rows.length) throw new VaultError('No API key saved for this exchange - edit it and paste the key', 404);
  return openKeys(rows[0].ciphertext, sourceId, env.secret || '');
};

// Keys for a sync request: given in the body (a key kept on this device only), or looked up from
// the account by source id for a signed-in user.
export const credentialsFor = async (request: Request, body: Partial<ExchangeCredentials> & { sourceId?: string }, env?: VaultEnv): Promise<ExchangeCredentials> => {
  if (body.apiKey?.trim() && body.apiSecret?.trim()) return { apiKey: body.apiKey.trim(), apiSecret: body.apiSecret.trim(), passphrase: body.passphrase?.trim() || undefined };
  if (!body.sourceId) throw new VaultError('API key and secret are required.');
  const token = bearer(request);
  if (!token) throw new VaultError('Sign in to use the key saved in your account', 401);
  return loadKeys(env || {}, token, body.sourceId);
};

// ---------------------------------------------------------------------------------------- route
// POST {sourceId, apiKey, apiSecret, passphrase?} saves (or replaces) a key; DELETE ?sourceId= removes it.
export const handleExchangeKeys = async (request: Request, env: VaultEnv): Promise<Response> => {
  const headers = { 'Cache-Control': 'no-store' };
  try {
    const token = bearer(request);
    if (!token) throw new VaultError('Sign in to save keys to your account', 401);
    if (request.method === 'DELETE') {
      const sourceId = new URL(request.url).searchParams.get('sourceId') || '';
      if (!UUID.test(sourceId)) throw new VaultError('Invalid source.');
      const response = await rest(env, token, `crypto_exchange_keys?source_id=eq.${sourceId}`, { method: 'DELETE' });
      if (!response.ok) throw await restError(response);
      return Response.json({ removed: true }, { headers });
    }
    if (request.method !== 'POST') throw new VaultError('Use POST or DELETE.', 405);
    const text = await request.text();
    if (text.length > 8000) throw new VaultError('Request too large.', 413);
    let body: Partial<ExchangeCredentials> & { sourceId?: string };
    try { body = JSON.parse(text); } catch { throw new VaultError('Invalid JSON.'); }
    if (!body.sourceId || !UUID.test(body.sourceId)) throw new VaultError('Invalid source.');
    if (!body.apiKey?.trim() || !body.apiSecret?.trim()) throw new VaultError('API key and secret are required.');
    const ciphertext = await sealKeys({ apiKey: body.apiKey.trim(), apiSecret: body.apiSecret.trim(), passphrase: body.passphrase?.trim() || undefined }, body.sourceId, env.secret || '');
    const response = await rest(env, token, 'crypto_exchange_keys?on_conflict=source_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ source_id: body.sourceId, ciphertext, updated_at: new Date().toISOString() }),
    });
    if (!response.ok) throw await restError(response);
    return Response.json({ saved: true }, { headers });
  } catch (error) {
    const status = error instanceof VaultError ? error.status : 500;
    return Response.json({ error: { message: error instanceof Error ? error.message : 'Could not save the key.' } }, { status, headers });
  }
};
