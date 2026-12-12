// Transaction history from Binance, read with the same READ-ONLY key as balances
// (server/cryptoExchanges.ts). Binance has no single "all transactions" call, and most of its history
// calls only take a short time window, so the app walks the history one step at a time: each request
// here makes ONE call to Binance and returns what it found, normalised. That keeps each request small
// (a Cloudflare Worker allows only so many outgoing calls per request), lets the app show progress,
// and lets it wait out Binance's rate limits, which are strict for some of these calls.
//
// Keys are never stored or logged here. Only standard fetch + WebCrypto, so it runs in the Worker
// (server/index.ts) and under `vite dev` (vite.config.ts) alike.

import type { CryptoTransaction } from '../types';
import { binanceSignature, ExchangeRateLimited } from './cryptoExchanges';
import { readTransferStep, type TransferHistoryStep } from './exchangeTransferHistory';
import { credentialsFor, VaultError, type VaultEnv } from './exchangeKeyVault';
import { readCoinbaseStep, type CoinbaseHistoryStep } from './coinbaseHistory';

// A transaction as found on the exchange; the app adds its source to make the stored id.
export type FoundTransaction = Omit<CryptoTransaction, 'id' | 'sourceId'> & { key: string };

export type HistoryStep =
  | { kind: 'deposits' | 'withdrawals' | 'convert' | 'dividends' | 'p2p-buys' | 'p2p-sells' | 'pay'; start: number; end: number; page?: number }
  | { kind: 'fiat-orders' | 'fiat-payments'; direction: 'in' | 'out'; start: number; end: number; page: number }
  | { kind: 'dust' }
  | { kind: 'pairs'; assets: string[] }
  | { kind: 'trades'; symbol: string; base: string; quote: string; fromId: number }
  // Futures (um: USDⓈ-M, cm: COIN-M). Binance keeps only the last 3 months of both, read by time.
  | { kind: 'futures-income'; market: FuturesMarket; start: number; end: number }
  | { kind: 'futures-trades'; market: FuturesMarket; symbol: string; start: number; end: number };

export type FuturesMarket = 'um' | 'cm';
// How far back Binance answers futures questions, and the longest window each call accepts.
export const FUTURES_LOOKBACK_DAYS = 89;
export const FUTURES_INCOME_WINDOW_DAYS = 30;
export const FUTURES_TRADES_WINDOW_DAYS = 7;
const FUTURES: Record<FuturesMarket, { hosts: string[]; prefix: string }> = {
  um: { hosts: ['fapi.binance.com'], prefix: '/fapi/v1' },
  cm: { hosts: ['dapi.binance.com'], prefix: '/dapi/v1' },
};

export interface SpotPair { symbol: string; base: string; quote: string }

export interface HistoryResult {
  transactions: FoundTransaction[];
  more?: boolean; // fiat and P2P: another page; trades: another 1000 from nextFromId
  nextFromId?: number; // trades: where the next page starts
  lastId?: number; // trades: the newest trade id seen (where the next sync picks up)
  pairs?: SpotPair[]; // pairs
  symbols?: string[]; // futures-income: every contract with activity in the window
  nextStart?: number; // futures: the window had more than one page; read again from here
}

// The longest window, in days, each windowed call accepts (a little under Binance's limit).
export const HISTORY_WINDOW_DAYS = { deposits: 89, withdrawals: 89, convert: 29, dividends: 89, 'p2p-buys': 29, 'p2p-sells': 29, pay: 89 } as const;
export const HISTORY_START = Date.UTC(2017, 6, 1); // Binance opened in July 2017
// Binance Pay rejects dates older than 18 months. Start just inside that
// boundary so a request planned in the browser stays valid when it is sent.
export function binancePayHistoryStart(now: number) {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 18, date.getUTCDate() + 1);
}
// Kinds that began later than the exchange: no point asking about the years before.
export const KIND_START: Partial<Record<keyof typeof HISTORY_WINDOW_DAYS, number>> = {
  'p2p-buys': Date.UTC(2019, 9, 1), // P2P trading opened in October 2019
  'p2p-sells': Date.UTC(2019, 9, 1),
  pay: Date.UTC(2021, 0, 1), // Binance Pay
};
// A withdrawal's note is "<network> · <address>", so a transfer to one of your own wallets can be told apart.
export const NOTE_SEPARATOR = ' · ';

const HOSTS = ['api.binance.com', 'api-gcp.binance.com', 'api1.binance.com', 'api2.binance.com'];
const TIMEOUT_MS = 20000;
// Quote assets so common that "held some USDT" says nothing about which coins were traded.
const MAJOR_QUOTES = new Set(['USDT', 'BUSD', 'USDC', 'FDUSD', 'TUSD', 'BTC', 'ETH', 'BNB', 'EUR', 'TRY', 'BRL']);

export class RateLimited extends Error {
  constructor(public retryAfter: number) { super(`Binance rate limit - retry in ${retryAfter}s`); }
}

const signedGet = async (path: string, params: Record<string, string | number>, apiKey: string, apiSecret: string, hosts = HOSTS) => {
  let blocked = false;
  for (const host of hosts) {
    const query = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), recvWindow: '10000', timestamp: String(Date.now()) }).toString();
    const signature = await binanceSignature(query, apiSecret);
    const response = await fetch(`https://${host}${path}?${query}&signature=${signature}`, { headers: { 'X-MBX-APIKEY': apiKey }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.status === 429 || response.status === 418) throw new RateLimited(Math.min(Number(response.headers.get('retry-after')) || 60, 600));
    const text = await response.text();
    let data: any = null;
    try { data = JSON.parse(text); } catch { /* an HTML block page */ }
    // Binance's CDN geo-blocks some server locations with an HTML page - try its other hosts.
    if ((response.status === 403 || response.status === 451) && !data) { blocked = true; continue; }
    if (!response.ok) throw new Error(`${response.status}: ${data?.msg || text.slice(0, 120)}`);
    return data;
  }
  throw new Error(blocked ? 'Binance refuses requests from this server\'s location - run the app locally to sync history' : 'Binance unavailable');
};

const iso = (ms: number | string) => new Date(Number(ms)).toISOString();
const num = (value: unknown) => (value === undefined || value === null || value === '' ? undefined : String(value));
const nonZero = (value?: string) => (value && Number(value) !== 0 ? value : undefined);
const STABLE_QUOTES = ['USDT', 'USDC', 'FDUSD', 'BUSD'];

// A signed amount as Binance gives it, split into what came in or went out (both positive), so
// the transaction list shows a loss in its "out" column.
const signedSides = (amount: unknown, asset: string) => {
  const value = Number(amount);
  if (!Number.isFinite(value) || value === 0 || !asset) return {};
  const size = String(amount).replace(/^-/, '');
  return value > 0 ? { inAsset: asset, inAmount: size } : { outAsset: asset, outAmount: size };
};

// One futures fill, in the shape the app stores (types.ts: futures-trade).
export const futuresFill = (market: FuturesMarket, t: any): FoundTransaction => {
  const symbol = String(t.symbol);
  const quote = market === 'um' ? STABLE_QUOTES.find(q => symbol.endsWith(q)) || 'USDT' : 'USD';
  const qty = market === 'cm' ? String(t.baseQty ?? t.qty) : String(t.qty);
  const pnlAsset = String(t.marginAsset || (market === 'um' ? quote : symbol.replace(/USD(_.*)?$/, '')));
  // Size of the fill in dollars: USDⓈ-M gives it in the quote coin; COIN-M contracts are priced in USD.
  const notional = market === 'um' ? Number(t.quoteQty) : Number(t.baseQty) * Number(t.price);
  const sized = Number.isFinite(notional) && notional > 0;
  return {
    key: `futures-${market}:${symbol}:${t.id}`, type: 'futures-trade', time: iso(t.time),
    ...signedSides(t.realizedPnl, pnlAsset),
    feeAsset: nonZero(num(t.commission)) ? t.commissionAsset : undefined, feeAmount: nonZero(num(t.commission)),
    valueAmount: sized ? String(notional) : undefined, valueCurrency: sized ? quote : undefined,
    note: [symbol, `${t.side} ${t.positionSide || 'BOTH'}`, `${qty} @ ${t.price}`].join(NOTE_SEPARATOR),
  };
};

// A page of 1000 may stop part-way through a window: the next read starts at its last record
// (records at that same moment come again; their stable ids keep them from doubling).
const nextPage = (rows: any[], start: number) => {
  if (rows.length < 1000) return undefined;
  const last = Number(rows[rows.length - 1]?.time);
  return Number.isFinite(last) && last > start ? last : start + 1;
};

// Spot pairs worth asking about: Binance can't list the pairs an account has traded, so check
// every pair with a coin the account has held, plus pairs quoted in an unusual coin it has held.
// Includes delisted pairs Binance still describes (status BREAK) - their old trades may still read.
export const pairsFor = (symbols: { symbol: string; baseAsset: string; quoteAsset: string }[], assets: string[]): SpotPair[] => {
  const held = new Set(assets.map(asset => asset.toUpperCase()));
  return symbols
    .filter(s => held.has(s.baseAsset) || (held.has(s.quoteAsset) && !MAJOR_QUOTES.has(s.quoteAsset)))
    .map(s => ({ symbol: s.symbol, base: s.baseAsset, quote: s.quoteAsset }))
    .sort((a, b) => a.symbol.localeCompare(b.symbol));
};

export const readHistoryStep = async (step: HistoryStep, apiKey: string, apiSecret: string): Promise<HistoryResult> => {
  const get = (path: string, params: Record<string, string | number> = {}) => signedGet(path, params, apiKey, apiSecret);
  switch (step.kind) {
    case 'deposits': {
      const rows: any[] = await get('/sapi/v1/capital/deposit/hisrec', { startTime: step.start, endTime: step.end, limit: 1000 });
      return {
        transactions: (rows || []).filter(d => d.status === 1 || d.status === 6).map(d => ({
          key: `deposit:${d.id || d.txId}`, type: 'deposit', time: iso(d.insertTime), inAsset: d.coin, inAmount: num(d.amount), note: d.network || undefined,
        })),
      };
    }
    case 'withdrawals': {
      const rows: any[] = await get('/sapi/v1/capital/withdraw/history', { startTime: step.start, endTime: step.end, limit: 1000 });
      return {
        transactions: (rows || []).filter(w => w.status === 6).map(w => ({
          key: `withdrawal:${w.id}`, type: 'withdrawal', time: iso(Date.parse(`${String(w.applyTime).replace(' ', 'T')}Z`)),
          outAsset: w.coin, outAmount: num(w.amount), feeAsset: nonZero(num(w.transactionFee)) ? w.coin : undefined, feeAmount: nonZero(num(w.transactionFee)),
          note: [w.transferType === 1 ? 'Internal transfer' : w.network, w.address].filter(Boolean).join(NOTE_SEPARATOR) || undefined,
        })),
      };
    }
    case 'convert': {
      const data = await get('/sapi/v1/convert/tradeFlow', { startTime: step.start, endTime: step.end, limit: 1000 });
      return {
        transactions: (data?.list || []).filter((c: any) => c.orderStatus === 'SUCCESS').map((c: any) => ({
          key: `convert:${c.orderId}`, type: 'convert', time: iso(c.createTime), outAsset: c.fromAsset, outAmount: num(c.fromAmount), inAsset: c.toAsset, inAmount: num(c.toAmount),
        })),
      };
    }
    case 'dividends': {
      const data = await get('/sapi/v1/asset/assetDividend', { startTime: step.start, endTime: step.end, limit: 500 });
      return {
        transactions: (data?.rows || []).map((d: any) => ({
          key: `reward:${d.id || d.tranId}`, type: 'reward', time: iso(d.divTime), inAsset: d.asset, inAmount: num(d.amount), note: d.enInfo || undefined,
        })),
      };
    }
    case 'p2p-buys':
    case 'p2p-sells': {
      // P2P: crypto bought from, or sold to, another person for cash or a bank transfer - how most
      // people cash out where Binance has no bank link of its own.
      const rows = 100;
      const sell = step.kind === 'p2p-sells';
      const data = await get('/sapi/v1/c2c/orderMatch/listUserOrderHistory', { tradeType: sell ? 'SELL' : 'BUY', startTimestamp: step.start, endTimestamp: step.end, page: step.page ?? 1, rows });
      const list: any[] = data?.data || [];
      return {
        more: list.length >= rows,
        transactions: list.filter(o => o.orderStatus === 'COMPLETED').map((o): FoundTransaction => sell
          ? { key: `p2p:${o.orderNumber}`, type: 'sell', time: iso(o.createTime), outAsset: o.asset, outAmount: num(o.amount), inAsset: o.fiat, inAmount: num(o.totalPrice), feeAsset: nonZero(num(o.commission)) ? o.asset : undefined, feeAmount: nonZero(num(o.commission)), note: 'P2P' }
          : { key: `p2p:${o.orderNumber}`, type: 'buy', time: iso(o.createTime), outAsset: o.fiat, outAmount: num(o.totalPrice), inAsset: o.asset, inAmount: num(o.amount), feeAsset: nonZero(num(o.commission)) ? o.asset : undefined, feeAmount: nonZero(num(o.commission)), note: 'P2P' }),
      };
    }
    case 'pay': {
      // Binance Pay: crypto sent to or received from another Binance user, or paid to a shop.
      const data = await get('/sapi/v1/pay/transactions', { startTime: step.start, endTime: step.end, limit: 100 });
      const list: any[] = data?.data || [];
      return {
        transactions: list.filter(p => Number(p.amount)).map((p): FoundTransaction => {
          const amount = String(p.amount).replace(/^-/, '');
          return Number(p.amount) < 0
            ? { key: `pay:${p.transactionId}`, type: 'withdrawal', time: iso(p.transactionTime), outAsset: p.currency, outAmount: amount, note: 'Binance Pay' }
            : { key: `pay:${p.transactionId}`, type: 'deposit', time: iso(p.transactionTime), inAsset: p.currency, inAmount: amount, note: 'Binance Pay' };
        }),
      };
    }
    case 'fiat-orders': {
      // Bank deposits and withdrawals of fiat money. Very expensive for Binance (a couple of calls a
      // minute), so the app asks for the whole range at once and pages.
      const rows = 500;
      const data = await get('/sapi/v1/fiat/orders', { transactionType: step.direction === 'in' ? 0 : 1, beginTime: step.start, endTime: step.end, page: step.page, rows });
      const list: any[] = data?.data || [];
      return {
        more: list.length >= rows,
        transactions: list.filter(o => o.status === 'Successful' || o.status === 'Finished').map(o => step.direction === 'in'
          ? { key: `fiat-deposit:${o.orderNo}`, type: 'fiat-deposit', time: iso(o.createTime), inAsset: o.fiatCurrency, inAmount: num(o.amount), feeAsset: nonZero(num(o.totalFee)) ? o.fiatCurrency : undefined, feeAmount: nonZero(num(o.totalFee)), note: o.method || undefined }
          : { key: `fiat-withdrawal:${o.orderNo}`, type: 'fiat-withdrawal', time: iso(o.createTime), outAsset: o.fiatCurrency, outAmount: num(o.amount), feeAsset: nonZero(num(o.totalFee)) ? o.fiatCurrency : undefined, feeAmount: nonZero(num(o.totalFee)), note: o.method || undefined }),
      };
    }
    case 'fiat-payments': {
      // Crypto bought or sold straight with a card or bank transfer.
      const rows = 500;
      const data = await get('/sapi/v1/fiat/payments', { transactionType: step.direction === 'in' ? 0 : 1, beginTime: step.start, endTime: step.end, page: step.page, rows });
      const list: any[] = data?.data || [];
      return {
        more: list.length >= rows,
        transactions: list.filter(p => p.status === 'Completed').map(p => step.direction === 'in'
          // sourceAmount is what was charged, fee included; obtainAmount is the crypto received.
          ? { key: `buy:${p.orderNo}`, type: 'buy', time: iso(p.createTime), outAsset: p.fiatCurrency, outAmount: num(p.sourceAmount), inAsset: p.cryptoCurrency, inAmount: num(p.obtainAmount), feeAsset: nonZero(num(p.totalFee)) ? p.fiatCurrency : undefined, feeAmount: nonZero(num(p.totalFee)), note: p.paymentMethod || undefined }
          : { key: `sell:${p.orderNo}`, type: 'sell', time: iso(p.createTime), outAsset: p.cryptoCurrency, outAmount: num(p.sourceAmount), inAsset: p.fiatCurrency, inAmount: num(p.obtainAmount), feeAsset: nonZero(num(p.totalFee)) ? p.fiatCurrency : undefined, feeAmount: nonZero(num(p.totalFee)), note: p.paymentMethod || undefined }),
      };
    }
    case 'dust': {
      // Small balances swapped for BNB. Binance returns these in one go.
      const data = await get('/sapi/v1/asset/dribblet');
      return {
        transactions: (data?.userAssetDribblets || []).flatMap((batch: any) => (batch.userAssetDribbletDetails || []).map((d: any) => ({
          key: `dust:${d.transId}:${d.fromAsset}`, type: 'dust', time: iso(d.operateTime ?? batch.operateTime), outAsset: d.fromAsset, outAmount: num(d.amount),
          inAsset: 'BNB', inAmount: num(d.transferedAmount), feeAsset: nonZero(num(d.serviceChargeAmount)) ? 'BNB' : undefined, feeAmount: nonZero(num(d.serviceChargeAmount)),
        }))),
      };
    }
    case 'pairs': {
      // Public market data; the full list includes pairs since delisted (status BREAK).
      const info = await fetch('https://data-api.binance.vision/api/v3/exchangeInfo', { signal: AbortSignal.timeout(TIMEOUT_MS) })
        .then(r => (r.ok ? r.json() : Promise.reject(new Error(`${r.status}`))))
        .catch(() => fetch('https://api.binance.com/api/v3/exchangeInfo', { signal: AbortSignal.timeout(TIMEOUT_MS) }).then(async r => {
          if (!r.ok) throw new Error(`Binance spot market list unavailable (${r.status}).`);
          return r.json();
        }));
      if (!Array.isArray(info?.symbols) || !info.symbols.length) throw new Error('Binance returned no spot market list.');
      return { transactions: [], pairs: pairsFor(info.symbols, step.assets) };
    }
    case 'futures-income': {
      // Every income record (funding, realised profit, commission...) in the window: funding is
      // kept, and the contracts it names say which ones to read fills for.
      const { hosts, prefix } = FUTURES[step.market];
      const rows = await signedGet(`${prefix}/income`, { startTime: step.start, endTime: step.end, limit: 1000 }, apiKey, apiSecret, hosts);
      if (!Array.isArray(rows)) throw new Error('Binance returned an unexpected futures income response.');
      const sorted = [...rows].sort((a, b) => Number(a.time) - Number(b.time));
      const symbols = [...new Set(sorted.filter(r => r.symbol && ['REALIZED_PNL', 'COMMISSION', 'FUNDING_FEE', 'INSURANCE_CLEAR'].includes(r.incomeType)).map(r => String(r.symbol)))].sort();
      const nextStart = nextPage(sorted, step.start);
      return {
        symbols, nextStart, more: nextStart !== undefined,
        transactions: sorted.filter(r => r.incomeType === 'FUNDING_FEE' && Number(r.income)).map((r): FoundTransaction => ({
          key: `funding-${step.market}:${r.tranId}:${r.symbol}`, type: 'funding', time: iso(r.time), ...signedSides(r.income, String(r.asset)), note: r.symbol || undefined,
        })),
      };
    }
    case 'futures-trades': {
      const { hosts, prefix } = FUTURES[step.market];
      const rows = await signedGet(`${prefix}/userTrades`, { symbol: step.symbol, startTime: step.start, endTime: step.end, limit: 1000 }, apiKey, apiSecret, hosts);
      if (!Array.isArray(rows)) throw new Error('Binance returned an unexpected futures trade response.');
      const sorted = [...rows].sort((a, b) => Number(a.time) - Number(b.time));
      const nextStart = nextPage(sorted, step.start);
      return { more: nextStart !== undefined, nextStart, transactions: sorted.map(t => futuresFill(step.market, t)) };
    }
    case 'trades': {
      const limit = 1000;
      const rows = await get('/api/v3/myTrades', { symbol: step.symbol, fromId: step.fromId, limit });
      if (!Array.isArray(rows)) throw new Error('Binance returned an unexpected spot trade response.');
      const last = rows.length ? Number(rows[rows.length - 1].id) : undefined;
      return {
        more: rows.length >= limit,
        nextFromId: last !== undefined ? last + 1 : undefined,
        lastId: last,
        transactions: rows.map((t): FoundTransaction => ({
          key: `trade:${step.symbol}:${t.id}`, type: 'trade', time: iso(t.time),
          inAsset: t.isBuyer ? step.base : step.quote, inAmount: num(t.isBuyer ? t.qty : t.quoteQty),
          outAsset: t.isBuyer ? step.quote : step.base, outAmount: num(t.isBuyer ? t.quoteQty : t.qty),
          feeAsset: nonZero(num(t.commission)) ? t.commissionAsset : undefined, feeAmount: nonZero(num(t.commission)), note: `${step.base}/${step.quote}`,
        })),
      };
    }
  }
};

// ---------------------------------------------------------------------------------------- route

export const handleExchangeHistory = async (request: Request, vault?: VaultEnv): Promise<Response> => {
  if (request.method !== 'POST') return Response.json({ error: { message: 'Use POST.' } }, { status: 405 });
  const text = await request.text();
  if (text.length > 20000) return Response.json({ error: { message: 'Request too large.' } }, { status: 413 });
  let body: { exchange?: string; apiKey?: string; apiSecret?: string; passphrase?: string; sourceId?: string; step?: HistoryStep | TransferHistoryStep | CoinbaseHistoryStep };
  try { body = JSON.parse(text); } catch { return Response.json({ error: { message: 'Invalid JSON.' } }, { status: 400 }); }
  if (!['binance', 'kucoin', 'htx', 'coinbase'].includes(String(body.exchange))) return Response.json({ error: { message: 'Transaction history is available for Binance, Coinbase, KuCoin and HTX only.' } }, { status: 400 });
  if (!body.step || typeof body.step !== 'object') return Response.json({ error: { message: 'Missing step.' } }, { status: 400 });
  const headers = { 'Cache-Control': 'no-store' };
  let keys;
  try { keys = await credentialsFor(request, body, vault); } catch (error) {
    return Response.json({ error: { message: error instanceof Error ? error.message : 'No key.' } }, { status: error instanceof VaultError ? error.status : 500, headers });
  }
  try {
    const result = body.exchange === 'binance'
      ? await readHistoryStep(body.step as HistoryStep, keys.apiKey, keys.apiSecret)
      : body.exchange === 'coinbase'
        ? await readCoinbaseStep(body.step as CoinbaseHistoryStep, keys)
        : await readTransferStep(body.exchange as 'kucoin' | 'htx', body.step as TransferHistoryStep, keys);
    return Response.json(result, { headers });
  } catch (error) {
    if (error instanceof RateLimited || error instanceof ExchangeRateLimited) return Response.json({ error: { message: error.message }, retryAfter: error.retryAfter }, { status: 429, headers });
    // The exchange's message (bad key, missing permission) - never the key itself.
    return Response.json({ error: { message: error instanceof Error ? error.message : 'The exchange could not be reached.' } }, { status: 502, headers });
  }
};
