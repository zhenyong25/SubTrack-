// Crypto deposits and withdrawals from KuCoin and HTX (Huobi), read with the same READ-ONLY key as
// their balances (server/cryptoExchanges.ts). Like Binance's history (server/cryptoHistory.ts),
// each request makes ONE call to the exchange, so the app can show progress and wait out limits.
//
// These are what a return needs from these exchanges: money in and out of the account as crypto,
// valued later at the price when it moved. Trades inside the account don't change that.

import { htxGet, kucoinGet, type ExchangeCredentials } from './cryptoExchanges';
import type { FoundTransaction, HistoryResult } from './cryptoHistory';

export type TransferHistoryStep =
  // KuCoin: a time window, paged.
  | { kind: 'kucoin-deposits' | 'kucoin-withdrawals'; start: number; end: number; page?: number }
  // HTX: newest first by record id; `from` continues below an id, `stopAt` is the newest id already read.
  | { kind: 'htx-deposits' | 'htx-withdrawals'; from?: number; stopAt?: number };

export type TransferExchange = 'kucoin' | 'htx';

// What the app walks for each exchange: windowed kinds (days per window, first day) and id-cursor kinds.
export const TRANSFER_PLANS: Record<TransferExchange, { windowed: { kind: 'kucoin-deposits' | 'kucoin-withdrawals'; days: number; start: number }[]; cursored: ('htx-deposits' | 'htx-withdrawals')[] }> = {
  // KuCoin opened in September 2017. Its docs give no window limit for these calls; 30 days is
  // asked first and the app splits a window KuCoin refuses into weeks.
  kucoin: { windowed: [
    { kind: 'kucoin-deposits', days: 30, start: Date.UTC(2017, 8, 1) },
    { kind: 'kucoin-withdrawals', days: 30, start: Date.UTC(2017, 8, 1) },
  ], cursored: [] },
  htx: { windowed: [], cursored: ['htx-deposits', 'htx-withdrawals'] },
};
export const TRANSFER_KIND_LABEL: Record<string, string> = {
  'kucoin-deposits': 'Crypto deposits', 'kucoin-withdrawals': 'Crypto withdrawals',
  'htx-deposits': 'Crypto deposits', 'htx-withdrawals': 'Crypto withdrawals',
};

const SEPARATOR = ' · '; // the same "<network> · <address>" note as Binance withdrawals
const iso = (ms: number | string) => new Date(Number(ms)).toISOString();
const num = (value: unknown) => (value === undefined || value === null || value === '' ? undefined : String(value));
const nonZero = (value?: string) => (value && Number(value) !== 0 ? value : undefined);
const note = (...parts: (string | undefined | false)[]) => parts.filter(Boolean).join(SEPARATOR) || undefined;

const KUCOIN_PAGE = 500;
const HTX_PAGE = 500;
// HTX: deposits count once the exchange calls them safe; withdrawals once confirmed on chain.
const HTX_DONE = { deposit: new Set(['safe', 'confirmed']), withdraw: new Set(['confirmed']) };

export const readTransferStep = async (exchange: TransferExchange, step: TransferHistoryStep, credentials: ExchangeCredentials): Promise<HistoryResult> => {
  if (exchange === 'kucoin' && (step.kind === 'kucoin-deposits' || step.kind === 'kucoin-withdrawals')) {
    const deposits = step.kind === 'kucoin-deposits';
    const page = step.page ?? 1;
    const data = await kucoinGet(credentials, deposits ? '/api/v1/deposits' : '/api/v1/withdrawals', { status: 'SUCCESS', startAt: step.start, endAt: step.end, currentPage: page, pageSize: KUCOIN_PAGE });
    const items: any[] = data?.items || [];
    return {
      more: page < Number(data?.totalPage || 0),
      transactions: items.filter(item => item.status === 'SUCCESS').map((item): FoundTransaction => {
        const chain = item.isInner ? 'Internal transfer' : item.chain ? String(item.chain).toUpperCase() : undefined;
        // Deposits carry no id of their own: the chain's transaction id, or what makes one unique.
        const id = deposits ? (item.walletTxId || `${item.createdAt}:${item.currency}:${item.amount}`) : (item.id || item.walletTxId || `${item.createdAt}:${item.currency}:${item.amount}`);
        return deposits
          ? { key: `deposit:${id}`, type: 'deposit', time: iso(item.createdAt), inAsset: item.currency, inAmount: num(item.amount), feeAsset: nonZero(num(item.fee)) ? item.currency : undefined, feeAmount: nonZero(num(item.fee)), note: chain }
          : { key: `withdrawal:${id}`, type: 'withdrawal', time: iso(item.createdAt), outAsset: item.currency, outAmount: num(item.amount), feeAsset: nonZero(num(item.fee)) ? item.currency : undefined, feeAmount: nonZero(num(item.fee)), note: note(chain, item.address) };
      }),
    };
  }
  if (exchange === 'htx' && (step.kind === 'htx-deposits' || step.kind === 'htx-withdrawals')) {
    const type = step.kind === 'htx-deposits' ? 'deposit' : 'withdraw';
    const params: Record<string, string | number> = { type, size: HTX_PAGE, direct: 'next' };
    if (step.from !== undefined) params.from = step.from;
    const rows: any[] = (await htxGet(credentials, '/v1/query/deposit-withdraw', params)) || [];
    const ids = rows.map(row => Number(row.id)).filter(Number.isFinite);
    const lowest = ids.length ? Math.min(...ids) : undefined;
    const stopAt = step.stopAt ?? 0;
    const fresh = rows.filter(row => Number(row.id) > stopAt && HTX_DONE[type].has(row.state));
    return {
      // Another page only while this one was full, went down, and hasn't reached what was read before.
      more: rows.length >= HTX_PAGE && lowest !== undefined && lowest > stopAt + 1 && (step.from === undefined || lowest < step.from + 1),
      nextFromId: lowest !== undefined ? lowest - 1 : undefined,
      lastId: ids.length ? Math.max(...ids) : undefined,
      transactions: fresh.map((row): FoundTransaction => {
        const asset = String(row.currency).toUpperCase();
        const chain = row.chain ? String(row.chain).toUpperCase() : undefined;
        return type === 'deposit'
          ? { key: `deposit:${row.id}`, type: 'deposit', time: iso(row['created-at']), inAsset: asset, inAmount: num(row.amount), note: chain }
          : { key: `withdrawal:${row.id}`, type: 'withdrawal', time: iso(row['created-at']), outAsset: asset, outAmount: num(row.amount), feeAsset: nonZero(num(row.fee)) ? asset : undefined, feeAmount: nonZero(num(row.fee)), note: note(chain, row.address) };
      }),
    };
  }
  throw new Error('That history step is not for this exchange');
};
