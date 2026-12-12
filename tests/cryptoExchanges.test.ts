import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, verify } from 'node:crypto';
import { binanceSignature, bybitSignature, coinbaseJwt, htxSignedQuery, krakenAsset, krakenSignature, kucoinSignature, okxSignature, handleExchangeBalances } from '../server/cryptoExchanges';

test('Binance: matches the signed-request example in Binance\'s API docs', async () => {
  const secret = 'NhqPtmdSJYdKjVHjA7PZj4Mge3R5YNiP1e3UZjInClVN65XAbvqqM6A7H5fATj0j';
  const query = 'symbol=LTCBTC&side=BUY&type=LIMIT&timeInForce=GTC&quantity=1&price=0.1&recvWindow=5000&timestamp=1499827319559';
  assert.equal(await binanceSignature(query, secret), 'c8db56825ae71d6d79447849e617115f4a920fa2acdcab2b053c4b2838bd6b71');
});

test('Kraken: matches the API-Sign example in Kraken\'s docs', async () => {
  const secret = 'kQH5HW/8p1uGOVjbgWA7FunAmGO8lsSUXNsu3eow76sz84Q18fWxnyRzBHCd3pd5nE9qa99HAZtuZuj6F1huXg==';
  const body = 'nonce=1616492376594&ordertype=limit&pair=XBTUSD&price=37500&type=buy&volume=1.25';
  assert.equal(await krakenSignature('/0/private/AddOrder', '1616492376594', body, secret), '4/dpxb3iT4tp/ZCVEwSnEsLxx0bqyhLpdfOpc6fn7OR8+UClSV5n9E6aSS8MPtnRfp32bAb0nmbRn6H8ndwLUQ==');
});

test('Kraken asset codes read as the usual tickers', () => {
  assert.equal(krakenAsset('XXBT'), 'BTC');
  assert.equal(krakenAsset('XETH'), 'ETH');
  assert.equal(krakenAsset('XXDG'), 'DOGE');
  assert.equal(krakenAsset('ZUSD'), 'USD');
  assert.equal(krakenAsset('USDT'), 'USDT');
  assert.equal(krakenAsset('DOT.S'), 'DOT');
  assert.equal(krakenAsset('SOL.F'), 'SOL');
});

test('OKX and Bybit: same strings and HMACs as their documented formulas', async () => {
  const secret = 'test-secret';
  const okxExpected = createHmac('sha256', secret).update('2026-10-25T08:00:00.000ZGET/api/v5/account/balance').digest('base64');
  assert.equal(await okxSignature('2026-10-25T08:00:00.000Z', 'GET', '/api/v5/account/balance', '', secret), okxExpected);
  const bybitExpected = createHmac('sha256', secret).update('1700000000000my-key10000accountType=UNIFIED').digest('hex');
  assert.equal(await bybitSignature('1700000000000', 'my-key', '10000', 'accountType=UNIFIED', secret), bybitExpected);
});

const decodeJwt = (jwt: string) => {
  const [header, payload, signature] = jwt.split('.');
  const json = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  return { header: json(header), payload: json(payload), signed: `${header}.${payload}`, signature: Buffer.from(signature, 'base64url') };
};

test('Coinbase: ES256 JWT from an "EC PRIVATE KEY" verifies with the matching public key', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = privateKey.export({ type: 'sec1', format: 'pem' }).toString();
  const keyName = 'organizations/org-1/apiKeys/key-1';
  const jwt = decodeJwt(await coinbaseJwt(keyName, pem.replace(/\n/g, '\\n'), 'GET', 'api.coinbase.com', '/api/v3/brokerage/accounts?limit=250'));
  assert.equal(jwt.header.alg, 'ES256');
  assert.equal(jwt.header.kid, keyName);
  assert.equal(jwt.payload.sub, keyName);
  assert.equal(jwt.payload.iss, 'cdp');
  assert.equal(jwt.payload.uri, 'GET api.coinbase.com/api/v3/brokerage/accounts');
  assert.equal(jwt.payload.exp - jwt.payload.nbf, 120);
  assert.ok(verify('sha256', Buffer.from(jwt.signed), { key: publicKey, dsaEncoding: 'ieee-p1363' }, jwt.signature));
});

test('Coinbase: EdDSA JWT from an Ed25519 secret (seed + public key, base64) verifies', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const seed = privateKey.export({ type: 'pkcs8', format: 'der' }).subarray(-32);
  const pub = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
  const secret = Buffer.concat([seed, pub]).toString('base64');
  const jwt = decodeJwt(await coinbaseJwt('key-uuid', secret, 'GET', 'api.coinbase.com', '/api/v3/brokerage/accounts'));
  assert.equal(jwt.header.alg, 'EdDSA');
  assert.ok(verify(null, Buffer.from(jwt.signed), publicKey, jwt.signature));
});

test('route: rejects bad requests without calling out', async () => {
  const post = (body: unknown) => handleExchangeBalances(new Request('http://x/api/crypto/exchange', { method: 'POST', body: JSON.stringify(body) }));
  assert.equal((await handleExchangeBalances(new Request('http://x/api/crypto/exchange'))).status, 405);
  assert.equal((await post({ exchange: 'ftx', apiKey: 'a', apiSecret: 'b' })).status, 400);
  assert.equal((await post({ exchange: 'binance', apiKey: '', apiSecret: 'b' })).status, 400);
  const tooBig = await handleExchangeBalances(new Request('http://x', { method: 'POST', body: 'x'.repeat(9000) }));
  assert.equal(tooBig.status, 413);
});

test('KuCoin: base64 HMAC of timestamp + method + path-with-query, as its docs describe', async () => {
  const expected = createHmac('sha256', 'kc-secret').update('1700000000000GET/api/v1/deposits?status=SUCCESS&currentPage=1').digest('base64');
  assert.equal(await kucoinSignature('1700000000000', 'GET', '/api/v1/deposits?status=SUCCESS&currentPage=1', '', 'kc-secret'), expected);
});

test('HTX: sorted, encoded query and a base64 HMAC of the four-line text in its docs', async () => {
  const query = await htxSignedQuery('api.huobi.pro', '/v1/order/orders', { 'order-id': 1234567890 }, 'e2xxxxxx-99xxxxxx-84xxxxxx-7xxxx', 'b0xxxxxx-c6xxxxxx-94xxxxxx-dxxxx', new Date(Date.UTC(2017, 4, 11, 15, 19, 30)));
  const unsigned = 'AccessKeyId=e2xxxxxx-99xxxxxx-84xxxxxx-7xxxx&SignatureMethod=HmacSHA256&SignatureVersion=2&Timestamp=2017-05-11T15%3A19%3A30&order-id=1234567890';
  assert.ok(query.startsWith(`${unsigned}&Signature=`));
  const expected = createHmac('sha256', 'b0xxxxxx-c6xxxxxx-94xxxxxx-dxxxx').update(`GET\napi.huobi.pro\n/v1/order/orders\n${unsigned}`).digest('base64');
  assert.equal(decodeURIComponent(query.split('&Signature=')[1]), expected);
});

const fakeRoutes = (routes: Record<string, unknown>) => {
  const asked: { url: URL; headers: Record<string, string> }[] = [];
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    asked.push({ url, headers: Object.fromEntries(Object.entries((init?.headers || {}) as Record<string, string>)) });
    const body = routes[url.hostname + url.pathname];
    return new Response(JSON.stringify(body ?? { msg: 'not found' }), { status: body === undefined ? 404 : 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return asked;
};
const exchangeRequest = (body: unknown) => new Request('http://x/api/crypto/exchange', { method: 'POST', body: JSON.stringify(body) });

test('KuCoin balances: funding, trading and Earn, priced from its tickers, passphrase sent signed', async () => {
  const realFetch = globalThis.fetch;
  try {
    const asked = fakeRoutes({
      'api.kucoin.com/api/v1/market/allTickers': { code: '200000', data: { ticker: [{ symbol: 'BTC-USDT', last: '60000', changeRate: '0.02' }] } },
      'api.kucoin.com/api/v1/accounts': { code: '200000', data: [
        { currency: 'BTC', type: 'main', balance: '0.1' }, { currency: 'USDT', type: 'trade', balance: '50' }, { currency: 'ETH', type: 'trade', balance: '0' },
      ] },
      'api.kucoin.com/api/v1/earn/hold-assets': { code: '200000', data: { items: [{ currency: 'USDT', holdAmount: '25' }], totalPage: 1 } },
    });
    const response = await handleExchangeBalances(exchangeRequest({ exchange: 'kucoin', apiKey: 'k', apiSecret: 'secret', passphrase: 'my-pass' }));
    const result = await response.json();
    assert.deepEqual(result.balances.map((b: any) => [b.asset, b.amount, b.wallet, b.priceUsd]), [['BTC', '0.1', 'Funding', 60000], ['USDT', '50', 'Trading', 1], ['USDT', '25', 'Earn', 1]]);
    assert.equal(result.balances[0].change24h, 2);
    const signed = asked.find(a => a.url.pathname === '/api/v1/accounts')!;
    assert.equal(signed.headers['KC-API-PASSPHRASE'], createHmac('sha256', 'secret').update('my-pass').digest('base64'));
    assert.equal(signed.headers['KC-API-KEY-VERSION'], '3');
    const missing = await handleExchangeBalances(exchangeRequest({ exchange: 'kucoin', apiKey: 'k', apiSecret: 's' }));
    assert.match((await missing.json()).error.message, /passphrase/);
  } finally { globalThis.fetch = realFetch; }
});

test('HTX balances: every working account, available + on order + locked, not loans', async () => {
  const realFetch = globalThis.fetch;
  try {
    fakeRoutes({
      'api.huobi.pro/market/tickers': { status: 'ok', data: [{ symbol: 'ethusdt', close: 3000, open: 2940 }] },
      'api.huobi.pro/v1/account/accounts': { status: 'ok', data: [{ id: 1, type: 'spot', state: 'working' }, { id: 2, type: 'point', state: 'working' }, { id: 3, type: 'otc', state: 'working' }] },
      'api.huobi.pro/v1/account/accounts/1/balance': { status: 'ok', data: { list: [
        { currency: 'eth', type: 'trade', balance: '1.5' }, { currency: 'eth', type: 'frozen', balance: '0.5' }, { currency: 'eth', type: 'loan', balance: '-1' }, { currency: 'usdt', type: 'trade', balance: '0' },
      ] } },
      'api.huobi.pro/v1/account/accounts/3/balance': { status: 'ok', data: { list: [{ currency: 'usdt', type: 'trade', balance: '20' }] } },
    });
    const result = await (await handleExchangeBalances(exchangeRequest({ exchange: 'htx', apiKey: 'k', apiSecret: 's' }))).json();
    assert.deepEqual(result.balances.map((b: any) => [b.asset, b.amount, b.wallet, b.priceUsd]), [['ETH', '2', 'Spot', 3000], ['USDT', '20', 'P2P', 1]]);
    assert.ok(Math.abs(result.balances[0].change24h - 2.0408) < 0.001);
  } finally { globalThis.fetch = realFetch; }
});
