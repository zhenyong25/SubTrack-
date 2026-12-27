import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHtxTradeReport, splitPair } from '../services/htxTradeImport';

test('HTX pairs: joined, slashed or underscored', () => {
  assert.deepEqual(splitPair('btcusdt'), ['BTC', 'USDT']);
  assert.deepEqual(splitPair('DOGE/USDT'), ['DOGE', 'USDT']);
  assert.deepEqual(splitPair('shib_usdt'), ['SHIB', 'USDT']);
  assert.deepEqual(splitPair('ethbtc'), ['ETH', 'BTC']);
  assert.deepEqual(splitPair('trxht'), ['TRX', 'HT']);
  assert.equal(splitPair('???'), undefined);
});

test('HTX English export: buys and sells, fees, Beijing time', () => {
  const csv = [
    '\uFEFFTime,Pair,Side,Price,Amount,Total,Fee,Order ID',
    '2021-11-11 10:20:30,btcusdt,buy-limit,64000,0.01,640,0.00002,111',
    '2021/11/12 09:05,DOGE/USDT,Sell,0.25,"1,000",250,0.5,112',
    '2021-11-13 00:00:00,ethusdt,buy-limit,4000,0,0,0,113',
  ].join('\n');
  const rows = parseHtxTradeReport([csv], 'h1', '+08:00');
  assert.equal(rows.length, 2, 'the unfilled order is skipped');
  assert.deepEqual(rows[0], {
    id: rows[0].id, sourceId: 'h1', type: 'trade', time: '2021-11-11T02:20:30.000Z',
    inAsset: 'BTC', inAmount: '0.01', outAsset: 'USDT', outAmount: '640', feeAmount: '0.00002', feeAsset: 'BTC', note: 'BTC/USDT',
  });
  assert.equal(rows[1].inAsset, 'USDT');
  assert.equal(rows[1].inAmount, '250');
  assert.equal(rows[1].outAmount, '1000');
  assert.equal(rows[1].feeAsset, 'USDT', 'a sell pays its fee in the quote coin');
  assert.match(rows[0].id, /^h1:spot-csv:htx:111\|/);
  assert.deepEqual(parseHtxTradeReport([csv], 'h1', '+08:00').map(r => r.id), rows.map(r => r.id), 'the same file gives the same ids');
});

test('HTX Chinese export, units in the cells, zone in the time column, total worked out', () => {
  const csv = [
    '成交时间(UTC+8),交易对,方向,成交价格,成交数量,手续费',
    '2022-01-05 08:00:00,shibusdt,买入,0.00003,1000000 SHIB,2000 SHIB',
  ].join('\n');
  const [row] = parseHtxTradeReport([csv], 'h1', '+00:00');
  assert.equal(row.time, '2022-01-05T00:00:00.000Z');
  assert.equal(row.inAsset, 'SHIB');
  assert.equal(row.inAmount, '1000000');
  assert.equal(row.outAsset, 'USDT');
  assert.equal(row.outAmount, '30');
  assert.equal(row.feeAmount, '2000');
  assert.equal(row.feeAsset, 'SHIB');
});

test('HTX: a file that isn\'t a trade export is refused with its columns', () => {
  assert.throws(() => parseHtxTradeReport(['Coin,Network,Amount,Address\nUSDT,TRC20,10,T123'], 'h1', '+08:00'), /no time, pair, side column. Columns found: Coin, Network, Amount, Address/);
  assert.throws(() => parseHtxTradeReport(['Time,Pair,Side,Amount\nyesterday,btcusdt,buy,1'], 'h1', '+08:00'), /row 2/);
  assert.throws(() => parseHtxTradeReport(['Time,Pair,Side,Amount'], 'h1', '8'), /UTC offset/);
});
