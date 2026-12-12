// Coinbase transaction history, read with the same READ-ONLY (View) CDP key as its balances
// (server/cryptoExchanges.ts). Coinbase keeps a full history per coin account
// (GET /v2/accounts/:id/transactions): buys, sells, converts, Advanced Trade fills, sends and
// receives, bank deposits and withdrawals, staking and other rewards. Each record is one side of a
// movement on one account, and carries its value in the user's own currency at that moment
// (native_amount) - exactly the cost or proceeds profit and loss needs.
//
// Like the other exchanges, each request here makes ONE call to Coinbase, so the app can show
// progress and wait out rate limits. Pages are walked with Coinbase's cursors (record ids).

import { coinbaseJwt, ExchangeRateLimited, type ExchangeCredentials } from './cryptoExchanges';
import type { FoundTransaction } from './cryptoHistory';

const HOST = 'api.coinbase.com';
const TIMEOUT_MS = 20000;
const PAGE = 100;

export type CoinbaseHistoryStep =
  | { kind: 'coinbase-accounts'; after?: string }
  | { kind: 'coinbase-transactions'; account: string; currency: string; fiat: boolean; after?: string };

export interface CoinbaseAccount { id: string; currency: string; fiat: boolean; name?: string }

// One side of a movement. `link` ties a crypto account's buy/sell to the fiat wallet's side of the
// same order (the app merges the two, so money isn't counted twice); it isn't stored.
export type CoinbaseFound = FoundTransaction & { link?: string };

export interface CoinbaseHistoryResult {
  transactions: CoinbaseFound[];
  accounts?: CoinbaseAccount[];
  next?: string; // cursor for the next page, when there is one
  lastId?: string; // newest record id on this page (where the next sync picks up)
}

const coinbaseGet = async (credentials: ExchangeCredentials, path: string) => {
  const jwt = await coinbaseJwt(credentials.apiKey, credentials.apiSecret, 'GET', HOST, path);
  const response = await fetch(`https://${HOST}${path}`, { headers: { Authorization: `Bearer ${jwt}`, 'CB-VERSION': '2024-01-01' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (response.status === 429) throw new ExchangeRateLimited(Math.min(Number(response.headers.get('retry-after')) || 30, 600), 'Coinbase');
  const text = await response.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  if (!response.ok) throw new Error(`${response.status}: ${data?.errors?.[0]?.message || data?.message || data?.error || text.slice(0, 120)}`);
  return data;
};

const query = (params: Record<string, string | undefined>) => {
  const entries = Object.entries(params).filter((entry): entry is [string, string] => entry[1] !== undefined);
  return entries.length ? `?${new URLSearchParams(entries).toString()}` : '';
};
const abs = (value: unknown) => {
  const text = String(value ?? '').trim();
  return text.startsWith('-') ? text.slice(1) : text || undefined;
};
const code = (currency: unknown) => String((currency as { code?: string })?.code ?? currency ?? '').toUpperCase();

const REWARDS = new Set(['staking_reward', 'inflation_reward', 'interest', 'earn_payout', 'incentives_rewards_payout', 'coinbase_earn', 'reward', 'airdrop']);
// Moves between Coinbase's own products: still money in or out of THIS account.
const OUT_TO_EXCHANGE = new Set(['exchange_deposit', 'pro_deposit']);
const IN_FROM_EXCHANGE = new Set(['exchange_withdrawal', 'pro_withdrawal']);

// A Coinbase v2 transaction on one account, as a record of this app.
export const coinbaseRecord = (tx: any, account: { currency: string; fiat: boolean }): CoinbaseFound | null => {
  if (tx?.status && tx.status !== 'completed') return null;
  const raw = String(tx?.amount?.amount ?? '');
  const amount = abs(raw);
  if (!amount || Number(amount) === 0) return null;
  const incoming = !raw.trim().startsWith('-');
  const asset = code(tx.amount?.currency) || account.currency;
  const valueAmount = abs(tx.native_amount?.amount);
  const valueCurrency = code(tx.native_amount?.currency) || undefined;
  const value = valueAmount && valueCurrency ? { valueAmount, valueCurrency } : {};
  const type = String(tx.type || '');
  const base = { key: `${type || 'tx'}:${tx.id}`, time: new Date(tx.created_at).toISOString(), ...value };
  const side = incoming ? { inAsset: asset, inAmount: amount } : { outAsset: asset, outAmount: amount };
  const network = tx.network?.network_name ? String(tx.network.network_name).toUpperCase() : undefined;

  if (account.fiat) {
    if (type === 'fiat_deposit' || (incoming && type === 'deposit')) return { ...base, type: 'fiat-deposit', inAsset: asset, inAmount: amount, note: tx.description || undefined };
    if (type === 'fiat_withdrawal' || (!incoming && type === 'withdrawal')) return { ...base, type: 'fiat-withdrawal', outAsset: asset, outAmount: amount, note: tx.description || undefined };
    // The cash side of a buy, sell or trade: merged into the coin's side by the app.
    const link = tx.buy?.id || tx.sell?.id || tx.trade?.id || tx.advanced_trade_fill?.order_id;
    return { ...base, type: 'trade', ...side, link: link ? String(link) : undefined, note: tx.advanced_trade_fill?.product_id || undefined };
  }

  if (type === 'buy') {
    // Paid with card or bank unless the fiat wallet has the other side (then the app makes it a trade).
    return { ...base, type: 'buy', inAsset: asset, inAmount: amount, outAsset: valueCurrency, outAmount: valueAmount, link: tx.buy?.id ? String(tx.buy.id) : undefined };
  }
  if (type === 'sell') {
    return { ...base, type: 'sell', outAsset: asset, outAmount: amount, inAsset: valueCurrency, inAmount: valueAmount, link: tx.sell?.id ? String(tx.sell.id) : undefined };
  }
  if (type === 'advanced_trade_fill') return { ...base, type: 'trade', ...side, note: tx.advanced_trade_fill?.product_id || undefined };
  if (type === 'trade' || type === 'wrap_asset' || type === 'unwrap_asset' || type === 'staking_transfer' || type === 'unstaking_transfer') {
    return { ...base, type: 'convert', ...side };
  }
  if (type === 'retail_simple_dust') return { ...base, type: 'dust', ...side };
  if (REWARDS.has(type) && incoming) return { ...base, type: 'reward', inAsset: asset, inAmount: amount, note: tx.description || type.replace(/_/g, ' ') };
  if (OUT_TO_EXCHANGE.has(type)) return { ...base, type: 'withdrawal', outAsset: asset, outAmount: amount, note: 'Coinbase Exchange' };
  if (IN_FROM_EXCHANGE.has(type)) return { ...base, type: 'deposit', inAsset: asset, inAmount: amount, note: 'Coinbase Exchange' };
  // Sends and receives, and anything else: crypto into or out of the account.
  if (incoming) return { ...base, type: 'deposit', inAsset: asset, inAmount: amount, note: network };
  const fee = abs(tx.network?.transaction_fee?.amount);
  const address = tx.to?.address || tx.to?.email;
  return {
    ...base, type: 'withdrawal', outAsset: asset, outAmount: amount,
    feeAsset: fee && Number(fee) > 0 ? code(tx.network?.transaction_fee?.currency) || asset : undefined, feeAmount: fee && Number(fee) > 0 ? fee : undefined,
    note: [network, address].filter(Boolean).join(' · ') || undefined,
  };
};

export const readCoinbaseStep = async (step: CoinbaseHistoryStep, credentials: ExchangeCredentials): Promise<CoinbaseHistoryResult> => {
  if (step.kind === 'coinbase-accounts') {
    // Every account, including empty ones: coins sold long ago still have history.
    const data = await coinbaseGet(credentials, `/v2/accounts${query({ limit: String(PAGE), starting_after: step.after })}`);
    const accounts: CoinbaseAccount[] = (data?.data || []).map((account: any) => ({
      id: String(account.id),
      currency: code(account.currency),
      fiat: account.type === 'fiat' || account.currency?.type === 'fiat',
      name: account.name || undefined,
    })).filter((account: CoinbaseAccount) => account.id && account.currency);
    return { transactions: [], accounts, next: data?.pagination?.next_starting_after || undefined };
  }
  if (step.kind === 'coinbase-transactions') {
    if (!/^[\w-]{1,64}$/.test(step.account)) throw new Error('Invalid account.');
    const data = await coinbaseGet(credentials, `/v2/accounts/${step.account}/transactions${query({ limit: String(PAGE), order: 'asc', starting_after: step.after })}`);
    const rows: any[] = data?.data || [];
    return {
      transactions: rows.map(tx => coinbaseRecord(tx, step)).filter((item): item is CoinbaseFound => item !== null),
      next: data?.pagination?.next_starting_after || undefined,
      lastId: rows.length ? String(rows[rows.length - 1].id) : undefined,
    };
  }
  throw new Error('That history step is not for Coinbase');
};

// A buy or sell paid from (or into) the Coinbase cash wallet shows on both accounts. Joined into one
// trade - coin in, cash out - so the cash isn't counted as money put in twice (the bank deposit
// already was). A buy with no cash-wallet side was paid by card or bank directly: it stays a buy.
export const mergeCoinbaseLegs = (found: CoinbaseFound[]): FoundTransaction[] => {
  const cash = new Map<string, CoinbaseFound>();
  found.forEach(item => { if (item.type === 'trade' && item.link) cash.set(item.link, item); });
  const used = new Set<CoinbaseFound>();
  const merged = found.flatMap((item): FoundTransaction[] => {
    if (used.has(item)) return [];
    const partner = (item.type === 'buy' || item.type === 'sell') && item.link ? cash.get(item.link) : undefined;
    const { link: _link, ...record } = item;
    if (!partner) return [record];
    used.add(partner);
    return [item.type === 'buy'
      ? { ...record, type: 'trade', outAsset: partner.outAsset, outAmount: partner.outAmount }
      : { ...record, type: 'trade', inAsset: partner.inAsset, inAmount: partner.inAmount }];
  });
  // Drop cash sides that were merged (they may come before their coin side in the list).
  const usedKeys = new Set([...used].map(item => item.key));
  return merged.filter(item => !usedKeys.has(item.key));
};
