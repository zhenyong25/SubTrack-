import test from 'node:test';
import assert from 'node:assert/strict';
import { binancePayHistoryStart, handleExchangeHistory, pairsFor, readHistoryStep } from '../server/cryptoHistory';
import { readTransferStep } from '../server/exchangeTransferHistory';
import { cryptoFlows, fiatFlows, withdrawalAddress } from '../services/cryptoHistorySummary';
import type { CryptoTransaction } from '../types';
import { dedupeSpotImports, parseBinanceSpotReport, spotReportOffset } from '../services/binanceSpotImport';

test('Binance Spot CSV keeps separate fills and can match them to later API results', () => {
  const header = 'Order No,Time,Pair,Side,Price,Executed,Amount,Fee';
  const fill = '123,2021-06-21 19:30:01,DOGEBUSD,SELL,0.2,100DOGE,20BUSD,0BNB';
  const offset = spotReportOffset('Spot-Trade-History(UTC+8).zip')!;
  const rows = parseBinanceSpotReport([[header, fill, fill].join('\n')], 'binance', offset);
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].id, rows[1].id);
  assert.equal(rows[0].time, '2021-06-21T11:30:01.000Z');
  assert.deepEqual([rows[0].inAmount, rows[0].inAsset, rows[0].outAmount, rows[0].outAsset], ['20', 'BUSD', '100', 'DOGE']);
  const api = { ...rows[0], id: 'binance:trade:DOGEBUSD:88', time: '2021-06-21T11:30:01.422Z', inAmount: '20.000' };
  assert.deepEqual(dedupeSpotImports([...rows, api]), [rows[1], api]);
  assert.throws(() => parseBinanceSpotReport(['Time,Account,Operation,Coin,Change\n2021-01-01,Spot,Buy,DOGE,1'], 'binance', offset), /Asset History/);
});

// Answers Binance calls from a table of path -> JSON, and records what was asked.
const fakeBinance = (routes: Record<string, unknown>, status = 200, headers: Record<string, string> = {}) => {
  const asked: URL[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    const url = new URL(String(input));
    asked.push(url);
    const body = routes[url.pathname];
    if (body === undefined) return new Response(JSON.stringify({ msg: 'not found' }), { status: 404 });
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
  }) as typeof fetch;
  return asked;
};
const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

test('Binance Pay history begins inside the rolling 18-month limit', () => {
  assert.equal(binancePayHistoryStart(Date.UTC(2026, 11, 12, 13)), Date.UTC(2025, 5, 13));
});

test('card buys: what was charged, the crypto received, and only completed orders', async () => {
  fakeBinance({
    '/sapi/v1/fiat/payments': {
      data: [
        { orderNo: 'A1', sourceAmount: '200.00', fiatCurrency: 'SGD', obtainAmount: '0.0041', cryptoCurrency: 'BTC', totalFee: '4.00', status: 'Completed', paymentMethod: 'Card', createTime: Date.UTC(2021, 4, 5) },
        { orderNo: 'A2', sourceAmount: '50.00', fiatCurrency: 'SGD', obtainAmount: '0.01', cryptoCurrency: 'ETH', totalFee: '1.00', status: 'Failed', createTime: Date.UTC(2021, 4, 6) },
      ],
    },
  });
  const result = await readHistoryStep({ kind: 'fiat-payments', direction: 'in', start: 0, end: 1, page: 1 }, 'key', 'secret');
  assert.deepEqual(result.transactions, [{
    key: 'buy:A1', type: 'buy', time: '2021-05-05T00:00:00.000Z', outAsset: 'SGD', outAmount: '200.00', inAsset: 'BTC', inAmount: '0.0041', feeAsset: 'SGD', feeAmount: '4.00', note: 'Card',
  }]);
  assert.equal(result.more, false);
});

test('converts, deposits and withdrawals read the right fields and skip unfinished ones', async () => {
  fakeBinance({
    '/sapi/v1/convert/tradeFlow': { list: [
      { orderId: 9, orderStatus: 'SUCCESS', fromAsset: 'USDT', fromAmount: '20', toAsset: 'BNB', toAmount: '0.05', createTime: Date.UTC(2021, 5, 21) },
      { orderId: 10, orderStatus: 'FAIL', fromAsset: 'USDT', fromAmount: '1', toAsset: 'BNB', toAmount: '0.01', createTime: Date.UTC(2021, 5, 22) },
    ] },
    '/sapi/v1/capital/deposit/hisrec': [
      { id: 'd1', coin: 'ETH', amount: '0.5', status: 1, network: 'ETH', insertTime: Date.UTC(2022, 0, 1) },
      { id: 'd2', coin: 'ETH', amount: '0.1', status: 0, insertTime: Date.UTC(2022, 0, 2) },
    ],
    '/sapi/v1/capital/withdraw/history': [
      { id: 'w1', coin: 'USDT', amount: '100', transactionFee: '1', status: 6, network: 'TRX', address: 'TAbc123', applyTime: '2022-03-04 05:06:07' },
      { id: 'w2', coin: 'USDT', amount: '5', transactionFee: '0', status: 3, applyTime: '2022-03-05 05:06:07' },
    ],
  });
  const convert = await readHistoryStep({ kind: 'convert', start: 0, end: 1 }, 'k', 's');
  assert.deepEqual(convert.transactions.map(t => [t.key, t.outAsset, t.outAmount, t.inAsset, t.inAmount]), [['convert:9', 'USDT', '20', 'BNB', '0.05']]);
  const deposits = await readHistoryStep({ kind: 'deposits', start: 0, end: 1 }, 'k', 's');
  assert.deepEqual(deposits.transactions.map(t => [t.key, t.inAsset, t.inAmount]), [['deposit:d1', 'ETH', '0.5']]);
  const withdrawals = await readHistoryStep({ kind: 'withdrawals', start: 0, end: 1 }, 'k', 's');
  assert.deepEqual(withdrawals.transactions.map(t => [t.key, t.time, t.outAmount, t.feeAmount, t.note]), [['withdrawal:w1', '2022-03-04T05:06:07.000Z', '100', '1', 'TRX · TAbc123']]);
  assert.equal(withdrawalAddress({ ...withdrawals.transactions[0], id: 'x', sourceId: 's' }), 'TAbc123');
});

test('spot trades: a buy receives the base coin, a sell receives the quote coin', async () => {
  fakeBinance({ '/api/v3/myTrades': [
    { id: 7, qty: '0.1', quoteQty: '3000', commission: '0.0001', commissionAsset: 'BTC', isBuyer: true, time: Date.UTC(2021, 1, 1) },
    { id: 8, qty: '0.05', quoteQty: '2000', commission: '2', commissionAsset: 'USDT', isBuyer: false, time: Date.UTC(2021, 2, 1) },
  ] });
  const result = await readHistoryStep({ kind: 'trades', symbol: 'BTCUSDT', base: 'BTC', quote: 'USDT', fromId: 0 }, 'k', 's');
  assert.deepEqual(result.transactions.map(t => [t.inAsset, t.inAmount, t.outAsset, t.outAmount]), [['BTC', '0.1', 'USDT', '3000'], ['USDT', '2000', 'BTC', '0.05']]);
  assert.equal(result.lastId, 8);
  assert.equal(result.more, false);
});

test('signed calls carry the key header, a timestamp and a signature', async () => {
  const asked = fakeBinance({ '/sapi/v1/asset/dribblet': { userAssetDribblets: [] } });
  await readHistoryStep({ kind: 'dust' }, 'my-key', 'my-secret');
  assert.ok(asked[0].searchParams.get('timestamp'));
  assert.match(asked[0].searchParams.get('signature') || '', /^[0-9a-f]{64}$/);
});

test('pairs: every pair with a held coin, plus pairs quoted in an unusual held coin', () => {
  const symbols = [
    { symbol: 'BTCUSDT', baseAsset: 'BTC', quoteAsset: 'USDT' },
    { symbol: 'ETHBTC', baseAsset: 'ETH', quoteAsset: 'BTC' },
    { symbol: 'SOLUSDT', baseAsset: 'SOL', quoteAsset: 'USDT' },
    { symbol: 'XYZSOL', baseAsset: 'XYZ', quoteAsset: 'SOL' },
  ];
  // Holding USDT/BTC says nothing about which coins were bought with them...
  assert.deepEqual(pairsFor(symbols, ['btc', 'USDT']).map(p => p.symbol), ['BTCUSDT']);
  // ...but holding SOL makes its own pairs worth asking about.
  assert.deepEqual(pairsFor(symbols, ['SOL']).map(p => p.symbol), ['SOLUSDT', 'XYZSOL']);
});

test('an unavailable market list or invalid historical pair is reported as a gap', async () => {
  fakeBinance({ '/api/v3/exchangeInfo': { msg: 'unavailable' } }, 503);
  await assert.rejects(readHistoryStep({ kind: 'pairs', assets: ['DOGE'] }, 'k', 's'), /market list unavailable/);
  fakeBinance({ '/api/v3/myTrades': { msg: 'Invalid symbol.' } }, 400);
  await assert.rejects(readHistoryStep({ kind: 'trades', symbol: 'DOGEBUSD', base: 'DOGE', quote: 'BUSD', fromId: 0 }, 'k', 's'), /Invalid symbol/);
});

test('route: a rate limit comes back as 429 with how long to wait, and other exchanges are refused', async () => {
  fakeBinance({ '/sapi/v1/fiat/orders': { msg: 'Too many requests' } }, 429, { 'Retry-After': '42' });
  const limited = await handleExchangeHistory(new Request('http://x/api/crypto/history', { method: 'POST', body: JSON.stringify({ exchange: 'binance', apiKey: 'k', apiSecret: 's', step: { kind: 'fiat-orders', direction: 'in', start: 0, end: 1, page: 1 } }) }));
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).retryAfter, 42);
  const other = await handleExchangeHistory(new Request('http://x/api/crypto/history', { method: 'POST', body: JSON.stringify({ exchange: 'okx', apiKey: 'k', apiSecret: 's', step: { kind: 'dust' } }) }));
  assert.equal(other.status, 400);
});

test('money put in: card buys and bank deposits in, sells and bank withdrawals out, per currency', () => {
  const tx = (type: CryptoTransaction['type'], time: string, fields: Partial<CryptoTransaction>): CryptoTransaction => ({ id: `s:${type}:${time}`, sourceId: 's', type, time, ...fields });
  const flows = fiatFlows([
    tx('buy', '2021-05-05T00:00:00Z', { outAsset: 'SGD', outAmount: '200', inAsset: 'BTC', inAmount: '0.004' }),
    tx('fiat-deposit', '2021-06-01T00:00:00Z', { inAsset: 'SGD', inAmount: '99', feeAsset: 'SGD', feeAmount: '1' }),
    tx('sell', '2022-01-01T00:00:00Z', { outAsset: 'BTC', outAmount: '0.001', inAsset: 'SGD', inAmount: '50' }),
    tx('fiat-withdrawal', '2022-01-02T00:00:00Z', { outAsset: 'SGD', outAmount: '12' }),
    tx('buy', '2021-04-01T00:00:00Z', { outAsset: 'USD', outAmount: '10', inAsset: 'ETH', inAmount: '0.01' }),
    tx('convert', '2021-06-21T00:00:00Z', { outAsset: 'USDT', outAmount: '20', inAsset: 'BNB', inAmount: '0.05' }),
  ]);
  assert.deepEqual(flows, [
    { currency: 'SGD', paidIn: 300, takenOut: 62, net: 238, first: '2021-05-05', cardAndP2pBuys: 200, bankDeposits: 100, cardAndP2pSells: 50, bankWithdrawals: 12 },
    { currency: 'USD', paidIn: 10, takenOut: 0, net: 10, first: '2021-04-01', cardAndP2pBuys: 10, bankDeposits: 0, cardAndP2pSells: 0, bankWithdrawals: 0 },
  ]);
});

test('P2P: a sell is crypto out and cash in, a buy the reverse, completed orders only, paged', async () => {
  const asked = fakeBinance({ '/sapi/v1/c2c/orderMatch/listUserOrderHistory': { code: '000000', data: [
    { orderNumber: 'p1', tradeType: 'SELL', asset: 'USDT', fiat: 'SGD', amount: '500', totalPrice: '675', commission: '0', orderStatus: 'COMPLETED', createTime: Date.UTC(2022, 1, 1) },
    { orderNumber: 'p2', tradeType: 'SELL', asset: 'USDT', fiat: 'SGD', amount: '10', totalPrice: '13', orderStatus: 'CANCELLED', createTime: Date.UTC(2022, 1, 2) },
  ] } });
  const sells = await readHistoryStep({ kind: 'p2p-sells', start: 1, end: 2, page: 2 }, 'k', 's');
  assert.equal(asked[0].searchParams.get('tradeType'), 'SELL');
  assert.equal(asked[0].searchParams.get('page'), '2');
  assert.deepEqual(sells.transactions, [{ key: 'p2p:p1', type: 'sell', time: '2022-02-01T00:00:00.000Z', outAsset: 'USDT', outAmount: '500', inAsset: 'SGD', inAmount: '675', feeAsset: undefined, feeAmount: undefined, note: 'P2P' }]);
  assert.equal(sells.more, false);
  const buys = await readHistoryStep({ kind: 'p2p-buys', start: 1, end: 2 }, 'k', 's');
  assert.deepEqual(buys.transactions.map(t => [t.type, t.outAsset, t.outAmount, t.inAsset]), [['buy', 'SGD', '675', 'USDT']]);
  // A P2P sell counts as money taken out.
  const flows = fiatFlows(sells.transactions.map(t => ({ ...t, id: t.key, sourceId: 's' })));
  assert.deepEqual(flows.map(f => [f.currency, f.takenOut]), [['SGD', 675]]);
});

test('Binance Pay: money sent is a withdrawal, money received a deposit', async () => {
  fakeBinance({ '/sapi/v1/pay/transactions': { code: '000000', data: [
    { transactionId: 't1', transactionTime: Date.UTC(2023, 0, 1), amount: '-25.5', currency: 'USDT' },
    { transactionId: 't2', transactionTime: Date.UTC(2023, 0, 2), amount: '3', currency: 'BNB' },
  ] } });
  const pay = await readHistoryStep({ kind: 'pay', start: 1, end: 2 }, 'k', 's');
  assert.deepEqual(pay.transactions.map(t => [t.key, t.type, t.outAsset ?? t.inAsset, t.outAmount ?? t.inAmount]), [['pay:t1', 'withdrawal', 'USDT', '25.5'], ['pay:t2', 'deposit', 'BNB', '3']]);
});

test('crypto sent in and out: valued at the time, own wallets apart, unpriced counted', () => {
  const tx = (id: string, type: CryptoTransaction['type'], time: string, fields: Partial<CryptoTransaction>): CryptoTransaction => ({ id, sourceId: 's', type, time, ...fields });
  const items = [
    tx('a', 'deposit', '2021-01-01T00:00:00.000Z', { inAsset: 'ETH', inAmount: '1' }),
    tx('b', 'withdrawal', '2022-01-01T00:00:00.000Z', { outAsset: 'ETH', outAmount: '0.5', note: 'ETH · 0xABCdef' }),
    tx('c', 'withdrawal', '2022-02-01T00:00:00.000Z', { outAsset: 'USDT', outAmount: '300', note: 'TRX · TOther' }),
    tx('d', 'withdrawal', '2022-03-01T00:00:00.000Z', { outAsset: 'OBSCURE', outAmount: '9' }),
    tx('e', 'convert', '2022-03-02T00:00:00.000Z', { outAsset: 'USDT', outAmount: '1', inAsset: 'BNB', inAmount: '0.002' }),
  ];
  const prices: Record<string, number> = { 'ETH@2021': 700, 'ETH@2022': 3000, 'USDT@2022': 1 };
  const flow = cryptoFlows(items, (asset, time) => prices[`${asset}@${time.slice(0, 4)}`], new Map([['0xabcdef', 'Ledger']]));
  assert.equal(flow.sentInUsd, 700);
  assert.equal(flow.toOwnUsd, 1500);
  assert.equal(flow.sentOutUsd, 300);
  assert.equal(flow.unpriced, 1);
  assert.equal(flow.moves.length, 4);
  assert.equal(flow.moves.find(m => m.item.id === 'b')?.ownWallet, 'Ledger');
});

// Answers calls by host + path, for exchanges other than Binance.
const fakeHosts = (routes: Record<string, unknown>) => {
  const asked: URL[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    const url = new URL(String(input));
    asked.push(url);
    const body = routes[url.hostname + url.pathname];
    return new Response(JSON.stringify(body ?? {}), { status: body === undefined ? 404 : 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return asked;
};
const kc = { apiKey: 'k', apiSecret: 's', passphrase: 'p' };

test('KuCoin transfers: successful deposits and withdrawals, address in the note, paged', async () => {
  const asked = fakeHosts({
    'api.kucoin.com/api/v1/deposits': { code: '200000', data: { totalPage: 2, items: [
      { currency: 'USDT', chain: 'trx', status: 'SUCCESS', amount: '500', fee: '0', walletTxId: 'tx1', isInner: false, createdAt: Date.UTC(2022, 0, 1) },
      { currency: 'USDT', status: 'FAILURE', amount: '9', walletTxId: 'tx2', createdAt: Date.UTC(2022, 0, 2) },
    ] } },
    'api.kucoin.com/api/v1/withdrawals': { code: '200000', data: { totalPage: 1, items: [
      { id: 'w9', currency: 'ETH', chain: 'eth', status: 'SUCCESS', address: '0xABC', amount: '0.5', fee: '0.001', isInner: false, createdAt: Date.UTC(2022, 1, 1) },
    ] } },
  });
  const deposits = await readTransferStep('kucoin', { kind: 'kucoin-deposits', start: 1, end: 2, page: 1 }, kc);
  assert.equal(asked[0].searchParams.get('status'), 'SUCCESS');
  assert.equal(asked[0].searchParams.get('startAt'), '1');
  assert.equal(deposits.more, true);
  assert.deepEqual(deposits.transactions, [{ key: 'deposit:tx1', type: 'deposit', time: '2022-01-01T00:00:00.000Z', inAsset: 'USDT', inAmount: '500', feeAsset: undefined, feeAmount: undefined, note: 'TRX' }]);
  const withdrawals = await readTransferStep('kucoin', { kind: 'kucoin-withdrawals', start: 1, end: 2 }, kc);
  assert.equal(withdrawals.more, false);
  assert.deepEqual(withdrawals.transactions.map(t => [t.key, t.outAsset, t.outAmount, t.feeAmount, t.note]), [['withdrawal:w9', 'ETH', '0.5', '0.001', 'ETH · 0xABC']]);
});

test('HTX transfers: newest first, finished ones only, stops at what was read before', async () => {
  const rows = Array.from({ length: 500 }, (_, i) => ({ id: 1000 - i, type: 'withdraw', currency: 'usdt', chain: 'trc20usdt', amount: '10', fee: '1', address: 'TAddr', state: i === 1 ? 'failed' : 'confirmed', 'created-at': Date.UTC(2023, 0, 1) }));
  const asked = fakeHosts({ 'api.huobi.pro/v1/query/deposit-withdraw': { status: 'ok', data: rows } });
  const first = await readTransferStep('htx', { kind: 'htx-withdrawals' }, { apiKey: 'k', apiSecret: 's' });
  assert.equal(asked[0].searchParams.get('type'), 'withdraw');
  assert.equal(asked[0].searchParams.get('direct'), 'next');
  assert.ok(asked[0].searchParams.get('Signature'));
  assert.equal(first.transactions.length, 499, 'the failed one is left out');
  assert.deepEqual([first.more, first.nextFromId, first.lastId], [true, 500, 1000]);
  assert.deepEqual(first.transactions.map(t => [t.key, t.outAsset, t.note])[0], ['withdrawal:1000', 'USDT', 'TRC20USDT · TAddr']);
  const again = await readTransferStep('htx', { kind: 'htx-withdrawals', stopAt: 990 }, { apiKey: 'k', apiSecret: 's' });
  assert.equal(again.transactions.length, 9, 'only finished records newer than the last sync');
  assert.equal(again.more, false);
});

test('route: KuCoin and HTX history are accepted', async () => {
  fakeHosts({ 'api.kucoin.com/api/v1/withdrawals': { code: '200000', data: { totalPage: 1, items: [] } } });
  const response = await handleExchangeHistory(new Request('http://x/api/crypto/history', { method: 'POST', body: JSON.stringify({ exchange: 'kucoin', ...kc, step: { kind: 'kucoin-withdrawals', start: 1, end: 2 } }) }));
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).transactions, []);
});

test('gain timeline replays spot trades and values each day', async () => {
  const { gainTimeline, timelineDays, balanceChanges } = await import('../services/cryptoHistoryTimeline');
  const tx = (id: string, time: string, extra: Partial<CryptoTransaction>): CryptoTransaction => ({ id: `b:${id}`, sourceId: 'b', time, type: 'trade', ...extra });
  const items: CryptoTransaction[] = [
    tx('1', '2024-01-01T10:00:00Z', { type: 'fiat-deposit', inAsset: 'USD', inAmount: '100' }),
    tx('2', '2024-01-02T10:00:00Z', { inAsset: 'BTC', inAmount: '0.002', outAsset: 'USD', outAmount: '100', feeAsset: 'BTC', feeAmount: '0.0001' }),
    tx('3', '2024-01-04T10:00:00Z', { inAsset: 'USDT', inAmount: '60', outAsset: 'BTC', outAmount: '0.001' }),
  ];
  assert.deepEqual(balanceChanges(items[1]), [['BTC', 0.002], ['USD', -100], ['BTC', -0.0001]]);
  const days = timelineDays(items, '2024-01-05');
  assert.deepEqual(days, ['2024-01-01', '2024-01-02', '2024-01-03', '2024-01-04', '2024-01-05']);
  const btc: Record<string, number> = { '2024-01-02': 50000, '2024-01-03': 40000, '2024-01-04': 60000, '2024-01-05': 60000 };
  const { points, negativeAssets } = gainTimeline({
    items, days, cash: [{ kind: 'bankDeposits', currency: 'USD', amount: 100, day: '2024-01-01' }], cashRate: () => 1,
    moves: [], countSentIn: true, priceOf: (asset, day) => (asset === 'BTC' ? btc[day] : 1),
  });
  assert.deepEqual(negativeAssets, []);
  assert.deepEqual(points.map(p => Math.round(p.gain * 100) / 100), [0, -5, -24, 14, 14]);
});
