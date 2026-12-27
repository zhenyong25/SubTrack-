import test from 'node:test';
import assert from 'node:assert/strict';
import { coinbaseRecord, mergeCoinbaseLegs, readCoinbaseStep, type CoinbaseFound } from '../server/coinbaseHistory';
import { averageCostPnl, pnlPriceAssets } from '../services/cryptoPnl';
import type { CryptoTransaction } from '../types';

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

const cbTx = (fields: Record<string, unknown>) => ({ id: 't1', status: 'completed', created_at: '2021-05-05T10:00:00Z', ...fields });
const BTC = { currency: 'BTC', fiat: false };
const USD = { currency: 'USD', fiat: true };

test('Coinbase: a card buy keeps what it cost in your currency', () => {
  const record = coinbaseRecord(cbTx({ type: 'buy', amount: { amount: '0.005', currency: 'BTC' }, native_amount: { amount: '67.50', currency: 'SGD' }, buy: { id: 'b1' } }), BTC);
  assert.deepEqual(record, {
    key: 'buy:t1', time: '2021-05-05T10:00:00.000Z', valueAmount: '67.50', valueCurrency: 'SGD',
    type: 'buy', inAsset: 'BTC', inAmount: '0.005', outAsset: 'SGD', outAmount: '67.50', link: 'b1',
  });
});

test('Coinbase: sends, receives, rewards and converts become the matching kinds; pending ones are skipped', () => {
  const send = coinbaseRecord(cbTx({ type: 'send', amount: { amount: '-0.1', currency: 'ETH' }, native_amount: { amount: '-300', currency: 'USD' }, network: { network_name: 'ethereum', transaction_fee: { amount: '0.001', currency: 'ETH' } }, to: { address: '0xabc' } }), { currency: 'ETH', fiat: false });
  assert.equal(send?.type, 'withdrawal');
  assert.equal(send?.outAmount, '0.1');
  assert.equal(send?.valueAmount, '300');
  assert.equal(send?.feeAmount, '0.001');
  assert.equal(send?.note, 'ETHEREUM · 0xabc');
  assert.equal(coinbaseRecord(cbTx({ type: 'send', amount: { amount: '0.2', currency: 'ETH' } }), { currency: 'ETH', fiat: false })?.type, 'deposit');
  assert.equal(coinbaseRecord(cbTx({ type: 'staking_reward', amount: { amount: '0.01', currency: 'ETH' } }), { currency: 'ETH', fiat: false })?.type, 'reward');
  const convert = coinbaseRecord(cbTx({ type: 'trade', amount: { amount: '-1', currency: 'ETH' }, native_amount: { amount: '-2000', currency: 'USD' } }), { currency: 'ETH', fiat: false });
  assert.equal(convert?.type, 'convert');
  assert.equal(convert?.outAsset, 'ETH');
  assert.equal(coinbaseRecord(cbTx({ type: 'buy', status: 'pending', amount: { amount: '1', currency: 'BTC' } }), BTC), null);
  assert.equal(coinbaseRecord(cbTx({ type: 'fiat_deposit', amount: { amount: '500', currency: 'USD' } }), USD)?.type, 'fiat-deposit');
});

test('Coinbase: a buy paid from the cash wallet becomes one trade, so the cash isn\'t counted twice', () => {
  const coinSide = coinbaseRecord(cbTx({ id: 'c1', type: 'buy', amount: { amount: '0.01', currency: 'BTC' }, native_amount: { amount: '500', currency: 'USD' }, buy: { id: 'order-1' } }), BTC)!;
  const cashSide = coinbaseRecord(cbTx({ id: 'f1', type: 'buy', amount: { amount: '-505', currency: 'USD' }, native_amount: { amount: '-505', currency: 'USD' }, buy: { id: 'order-1' } }), USD)!;
  const cardBuy = coinbaseRecord(cbTx({ id: 'c2', type: 'buy', amount: { amount: '0.02', currency: 'BTC' }, native_amount: { amount: '1000', currency: 'USD' }, buy: { id: 'order-2' } }), BTC)!;
  const merged = mergeCoinbaseLegs([cashSide, coinSide, cardBuy] as CoinbaseFound[]);
  assert.deepEqual(merged.map(item => [item.key, item.type, item.inAsset, item.outAsset, item.outAmount]), [
    ['buy:c1', 'trade', 'BTC', 'USD', '505'],
    ['buy:c2', 'buy', 'BTC', 'USD', '1000'],
  ]);
  assert.ok(merged.every(item => !('link' in item)));
});

test('Coinbase: accounts include empty ones and pages follow its cursor', async () => {
  const asked: string[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    const url = new URL(String(input));
    asked.push(url.pathname + url.search);
    if (url.pathname === '/v2/accounts') return Response.json({ data: [{ id: 'a1', currency: { code: 'BTC', type: 'crypto' }, type: 'wallet' }, { id: 'a2', currency: { code: 'USD', type: 'fiat' }, type: 'fiat' }], pagination: { next_starting_after: null } });
    return Response.json({ data: [cbTx({ id: 'x9', type: 'buy', amount: { amount: '1', currency: 'BTC' } })], pagination: { next_starting_after: 'x9' } });
  }) as typeof fetch;
  // A real-format EC key so the JWT can be signed.
  const { generateKeyPairSync } = await import('node:crypto');
  const pem = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'sec1', format: 'pem' }).toString();
  const keys = { apiKey: 'organizations/o/apiKeys/k', apiSecret: pem };
  const accounts = await readCoinbaseStep({ kind: 'coinbase-accounts' }, keys);
  assert.deepEqual(accounts.accounts, [{ id: 'a1', currency: 'BTC', fiat: false, name: undefined }, { id: 'a2', currency: 'USD', fiat: true, name: undefined }]);
  const page = await readCoinbaseStep({ kind: 'coinbase-transactions', account: 'a1', currency: 'BTC', fiat: false, after: 'x1' }, keys);
  assert.equal(page.next, 'x9');
  assert.equal(page.lastId, 'x9');
  assert.match(asked[1], /^\/v2\/accounts\/a1\/transactions\?limit=100&order=asc&starting_after=x1$/);
});

// --------------------------------------------------------------------------------- P&L

const tx = (type: CryptoTransaction['type'], time: string, fields: Partial<CryptoTransaction>): CryptoTransaction => ({ id: `${type}:${time}`, sourceId: 's', type, time, ...fields });
const prices: Record<string, Record<string, number>> = {
  BTC: { '2021-01-01': 30000, '2021-06-01': 40000, '2022-01-01': 50000, '2026-12-12': 90000 },
  ETH: { '2021-06-01': 2000, '2026-12-12': 3000 },
  SGD: { '2021-01-01': 0.75 },
};
const priceOf = (asset: string, day: string) => prices[asset]?.[day];

test('average cost: two buys, a part sale, and the rest valued today', () => {
  const pnl = averageCostPnl([
    tx('buy', '2021-01-01T00:00:00Z', { inAsset: 'BTC', inAmount: '1', outAsset: 'SGD', outAmount: '40000' }), // S$40,000 = $30,000
    tx('deposit', '2021-05-01T00:00:00Z', { inAsset: 'USDT', inAmount: '40000' }),
    tx('trade', '2021-06-01T00:00:00Z', { inAsset: 'BTC', inAmount: '1', outAsset: 'USDT', outAmount: '40000' }),
    tx('sell', '2022-01-01T00:00:00Z', { outAsset: 'BTC', outAmount: '1', inAsset: 'USD', inAmount: '50000' }),
  ], priceOf, '2026-12-12');
  const btc = pnl.coins.find(c => c.asset === 'BTC')!;
  // Average cost (30,000 + 40,000) / 2 = 35,000; sold 1 for 50,000.
  assert.equal(btc.realized, 15000);
  assert.equal(btc.quantity, 1);
  assert.equal(btc.cost, 35000);
  assert.equal(btc.unrealized, 90000 - 35000);
  assert.equal(pnl.incomplete, false);
});

test('average cost: the exchange\'s own value wins; sending out isn\'t a sale; rewards are income', () => {
  const pnl = averageCostPnl([
    tx('buy', '2021-06-01T00:00:00Z', { inAsset: 'ETH', inAmount: '2', outAsset: 'USD', outAmount: '4100', valueAmount: '4100', valueCurrency: 'USD' }),
    tx('reward', '2021-06-01T00:00:01Z', { inAsset: 'ETH', inAmount: '0.1' }),
    tx('withdrawal', '2021-06-01T00:00:02Z', { outAsset: 'ETH', outAmount: '1.05' }),
  ], priceOf, '2026-12-12');
  const eth = pnl.coins.find(c => c.asset === 'ETH')!;
  assert.equal(eth.rewards, 200); // 0.1 ETH at $2,000
  assert.equal(eth.realized, 0);
  assert.ok(Math.abs(eth.quantity - 1.05) < 1e-9);
  assert.ok(Math.abs(eth.cost - 4300 / 2.1 * 1.05) < 1e-6);
});

test('average cost: a convert realises the coin given up and sets the cost of the one received', () => {
  const pnl = averageCostPnl([
    tx('buy', '2021-01-01T00:00:00Z', { inAsset: 'BTC', inAmount: '1', outAsset: 'USD', outAmount: '30000' }),
    tx('convert', '2021-06-01T00:00:00Z', { outAsset: 'BTC', outAmount: '0.5', inAsset: 'ETH', inAmount: '10' }),
  ], priceOf, '2026-12-12');
  assert.equal(pnl.coins.find(c => c.asset === 'BTC')!.realized, 0.5 * 40000 * 0 + 20000 - 15000);
  assert.equal(pnl.coins.find(c => c.asset === 'ETH')!.cost, 20000);
});

test('average cost: selling more than the records show is flagged, not invented', () => {
  const pnl = averageCostPnl([tx('sell', '2022-01-01T00:00:00Z', { outAsset: 'BTC', outAmount: '1', inAsset: 'USD', inAmount: '50000' })], priceOf, '2026-12-12');
  assert.equal(pnl.incomplete, true);
  assert.equal(pnl.realized, 0);
});

test('price lookups cover every coin, cash side and value currency, from first use', () => {
  const assets = pnlPriceAssets([
    tx('buy', '2021-05-05T00:00:00Z', { inAsset: 'btc', outAsset: 'SGD', valueCurrency: 'SGD' }),
    tx('convert', '2021-04-01T00:00:00Z', { inAsset: 'BTC', outAsset: 'ETH' }),
  ]);
  assert.deepEqual([...assets].sort(), [['BTC', '2021-04-01'], ['ETH', '2021-04-01'], ['SGD', '2021-05-05']]);
});
