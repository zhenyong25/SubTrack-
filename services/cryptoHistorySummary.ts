import type { CryptoTransaction } from '../types';

// What an exchange account's history says about money put in and taken out (pure, so it's testable).

const byTime = (a: CryptoTransaction, b: CryptoTransaction) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id);

export interface FiatFlow {
  currency: string;
  paidIn: number; // card/bank buys + bank deposits (fees included)
  takenOut: number; // card/bank sells + bank withdrawals
  net: number;
  cardAndP2pBuys: number;
  bankDeposits: number;
  cardAndP2pSells: number;
  bankWithdrawals: number;
  first?: string; // YYYY-MM-DD of the first money in
}

type FiatFlowKind = 'cardAndP2pBuys' | 'bankDeposits' | 'cardAndP2pSells' | 'bankWithdrawals';
export interface FiatMovement { kind: FiatFlowKind; currency: string; amount: number; day: string }

export function fiatMovements(items: CryptoTransaction[]): FiatMovement[] {
  const moves: FiatMovement[] = [];
  for (const item of items) {
    const add = (kind: FiatFlowKind, asset?: string, amount?: string, fee = 0) => {
      const total = Number(amount ?? 0) + fee;
      if (asset && Number.isFinite(total) && total > 0) moves.push({ kind, currency: asset.toUpperCase(), amount: total, day: item.time.slice(0, 10) });
    };
    if (item.type === 'buy') add('cardAndP2pBuys', item.outAsset, item.outAmount);
    if (item.type === 'fiat-deposit') add('bankDeposits', item.inAsset, item.inAmount, item.feeAsset === item.inAsset ? Number(item.feeAmount) || 0 : 0);
    if (item.type === 'sell') add('cardAndP2pSells', item.inAsset, item.inAmount);
    if (item.type === 'fiat-withdrawal') add('bankWithdrawals', item.outAsset, item.outAmount);
  }
  return moves;
}

const moneyIn = (kind: FiatFlowKind) => kind === 'cardAndP2pBuys' || kind === 'bankDeposits';

export function fiatCashInUsd(moves: FiatMovement[], rateAt: (currency: string, day: string) => number | undefined) {
  let paidIn = 0, takenOut = 0, missing = 0;
  for (const move of moves) {
    const rate = move.currency === 'USD' ? 1 : rateAt(move.currency, move.day);
    if (rate === undefined || !Number.isFinite(rate) || rate <= 0) { missing++; continue; }
    if (moneyIn(move.kind)) paidIn += move.amount * rate;
    else takenOut += move.amount * rate;
  }
  return { paidIn, takenOut, missing };
}

// Money put in and taken out, per currency, from the records that involve fiat. Crypto that
// arrived as a deposit from elsewhere has no price in the history, so it isn't counted here.
export const fiatFlows = (items: CryptoTransaction[]): FiatFlow[] => {
  const flows = new Map<string, FiatFlow>();
  const flow = (currency: string) => {
    if (!flows.has(currency)) flows.set(currency, {
      currency, paidIn: 0, takenOut: 0, net: 0,
      cardAndP2pBuys: 0, bankDeposits: 0, cardAndP2pSells: 0, bankWithdrawals: 0,
    });
    return flows.get(currency)!;
  };
  for (const move of fiatMovements([...items].sort(byTime))) {
    const f = flow(move.currency);
    f[move.kind] += move.amount;
    if (moneyIn(move.kind)) f.first ??= move.day;
  }
  return [...flows.values()].map(f => {
    const paidIn = f.cardAndP2pBuys + f.bankDeposits;
    const takenOut = f.cardAndP2pSells + f.bankWithdrawals;
    return { ...f, paidIn, takenOut, net: paidIn - takenOut };
  }).sort((a, b) => b.paidIn - a.paidIn);
};

// ------------------------------------------------------------------ crypto sent in and out

export interface CryptoMove {
  item: CryptoTransaction;
  direction: 'in' | 'out';
  asset: string;
  amount: number;
  usd?: number; // value when it moved; undefined when no price was found
  ownWallet?: string; // label of your own tracked wallet it went to
}

export interface CryptoFlow {
  sentInUsd: number; // deposits from elsewhere, at the price when they arrived
  sentOutUsd: number; // withdrawals and Pay transfers to anyone but your own wallets
  toOwnUsd: number; // withdrawals to wallets you track here - a move, not money out
  moves: CryptoMove[];
  unpriced: number; // moves with no price found (left out of the totals)
}

// A withdrawal's note is "<network> · <address>" (server/cryptoHistory.ts).
export const withdrawalAddress = (item: CryptoTransaction) => {
  if (item.type !== 'withdrawal' || !item.note) return undefined;
  const parts = item.note.split(' · ');
  return parts.length > 1 ? parts[parts.length - 1] : undefined;
};

// priceOf: a coin's USD price at a moment (undefined if unknown); ownWallets: lower-cased address -> label.
export const cryptoFlows = (
  items: CryptoTransaction[],
  priceOf: (asset: string, time: string) => number | undefined,
  ownWallets: Map<string, string>,
): CryptoFlow => {
  const flow: CryptoFlow = { sentInUsd: 0, sentOutUsd: 0, toOwnUsd: 0, moves: [], unpriced: 0 };
  [...items].sort(byTime).forEach(item => {
    const direction = item.type === 'deposit' ? 'in' : item.type === 'withdrawal' ? 'out' : undefined;
    if (!direction) return;
    const asset = ((direction === 'in' ? item.inAsset : item.outAsset) || '').toUpperCase();
    const amount = Number(direction === 'in' ? item.inAmount : item.outAmount) || 0;
    if (!asset || !amount) return;
    const price = priceOf(asset, item.time);
    const usd = price !== undefined ? amount * price : undefined;
    const address = withdrawalAddress(item);
    const ownWallet = address ? ownWallets.get(address.toLowerCase()) : undefined;
    flow.moves.push({ item, direction, asset, amount, usd, ownWallet });
    if (usd === undefined) { flow.unpriced += 1; return; }
    if (direction === 'in') flow.sentInUsd += usd;
    else if (ownWallet) flow.toOwnUsd += usd;
    else flow.sentOutUsd += usd;
  });
  return flow;
};
