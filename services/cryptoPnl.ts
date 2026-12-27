import type { CryptoTransaction } from '../types';
import { STABLECOINS } from './cryptoChains';
import { FIAT, type DailyPriceOf } from './cryptoDailyPrices';

// Profit and loss per coin from an exchange account's history, by AVERAGE COST:
// - a coin's cost is what was paid for it: the exchange's own value of the record when it gives one
//   (Coinbase), else the cash side (a card buy), else the market price that day;
// - selling or converting it realises proceeds minus its average cost; fees on top are a loss;
// - sending it out of the account removes it at cost (a move, not a sale); crypto sent in is
//   counted at its market value on arrival, and rewards at their value when received (also income);
// - what's still held is valued at today's price: that minus its cost is the unrealised gain.
// All in US dollars. Pure, so it's testable: prices come in as a lookup.

const num = (value?: string) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.abs(n) : 0;
};
const dayOf = (time: string) => time.slice(0, 10);

export interface CoinPnl {
  asset: string;
  quantity: number; // held, as rebuilt from the records
  cost: number; // what the held quantity cost
  avgCost?: number;
  realized: number;
  rewards: number; // value of rewards and airdrops when received (part of the cost too)
  priceNow?: number;
  valueNow?: number;
  unrealized?: number;
  unpriced: number; // records with no value or price found (their cost or proceeds are left out)
  uncovered: number; // amount sent or sold beyond what the records show was ever held
}

export interface Pnl {
  coins: CoinPnl[]; // largest value or result first
  realized: number;
  unrealized: number;
  rewards: number;
  cost: number;
  valueNow: number;
  unpriced: number;
  incomplete: boolean; // some coin was sold or sent beyond what the records show it held
}

// Every coin and currency the calculation needs prices for, with the first day it's needed.
export const pnlPriceAssets = (items: CryptoTransaction[]) => {
  const first = new Map<string, string>();
  const need = (asset: string | undefined, day: string) => {
    if (!asset) return;
    const key = asset.toUpperCase();
    if (!first.has(key) || day < first.get(key)!) first.set(key, day);
  };
  items.forEach(item => {
    const day = dayOf(item.time);
    need(item.inAsset, day); need(item.outAsset, day); need(item.feeAsset, day); need(item.valueCurrency, day);
  });
  return first;
};

const IN_TYPES = new Set(['buy', 'deposit', 'reward', 'trade', 'convert', 'dust']);
const OUT_TYPES = new Set(['sell', 'withdrawal', 'trade', 'convert', 'dust']);
const FEE_TYPES = new Set(['withdrawal', 'trade']);

export const isCashAsset = (asset?: string) => !!asset && (FIAT.has(asset.toUpperCase()) || asset.toUpperCase() === 'USD');
// A coin's or currency's USD price on a day (stablecoins are a dollar).
export const usdPriceOn = (priceOf: DailyPriceOf, asset: string, day: string) => {
  const key = asset.toUpperCase();
  if (key === 'USD' || STABLECOINS.has(key)) return 1;
  return priceOf(key, day);
};
// A record's worth in USD, from the best source available: the exchange's own value, else its
// cash or stablecoin side, else the market price of either side that day.
export const recordWorthUsd = (item: CryptoTransaction, priceOf: DailyPriceOf): number | undefined => {
  const day = dayOf(item.time);
  if (item.valueAmount && item.valueCurrency) {
    const rate = usdPriceOn(priceOf, item.valueCurrency, day);
    if (rate !== undefined) return num(item.valueAmount) * rate;
  }
  for (const [asset, amount] of [[item.outAsset, item.outAmount], [item.inAsset, item.inAmount]] as const) {
    if (asset && (isCashAsset(asset) || STABLECOINS.has(asset.toUpperCase()))) {
      const rate = usdPriceOn(priceOf, asset, day);
      if (rate !== undefined) return num(amount) * rate;
    }
  }
  for (const [asset, amount] of [[item.inAsset, item.inAmount], [item.outAsset, item.outAmount]] as const) {
    const rate = asset ? usdPriceOn(priceOf, asset, day) : undefined;
    if (asset && rate !== undefined) return num(amount) * rate;
  }
  return undefined;
};

export const averageCostPnl = (items: CryptoTransaction[], priceOf: DailyPriceOf, today: string): Pnl => {
  const isCash = isCashAsset;
  const usdPrice = (asset: string, day: string) => usdPriceOn(priceOf, asset, day);
  const worth = (item: CryptoTransaction) => recordWorthUsd(item, priceOf);

  const coins = new Map<string, CoinPnl>();
  const coin = (asset: string) => {
    const key = asset.toUpperCase();
    if (!coins.has(key)) coins.set(key, { asset: key, quantity: 0, cost: 0, realized: 0, rewards: 0, unpriced: 0, uncovered: 0 });
    return coins.get(key)!;
  };
  const acquire = (asset: string, quantity: number, cost: number | undefined) => {
    const position = coin(asset);
    position.quantity += quantity;
    if (cost === undefined) position.unpriced += 1; else position.cost += cost;
  };
  // Takes `quantity` out at average cost; `proceeds` realises a gain or loss (undefined: a move out).
  const dispose = (asset: string, quantity: number, proceeds: number | undefined, sale: boolean) => {
    const position = coin(asset);
    const take = Math.min(quantity, Math.max(0, position.quantity));
    const costOut = position.quantity > 0 ? position.cost * (take / position.quantity) : 0;
    position.quantity -= take;
    position.cost -= costOut;
    if (position.quantity < 1e-12) { position.quantity = 0; position.cost = 0; }
    if (quantity - take > quantity * 1e-6) position.uncovered += quantity - take;
    if (!sale) return;
    if (proceeds === undefined) { position.unpriced += 1; return; }
    // Only the part the records show was held can be matched with a cost.
    position.realized += proceeds * (quantity > 0 ? take / quantity : 0) - costOut;
  };

  [...items].sort((a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id)).forEach(item => {
    const value = worth(item);
    const inAsset = IN_TYPES.has(item.type) && item.inAsset && !isCash(item.inAsset) ? item.inAsset : undefined;
    const outAsset = OUT_TYPES.has(item.type) && item.outAsset && !isCash(item.outAsset) ? item.outAsset : undefined;
    if (outAsset && num(item.outAmount)) dispose(outAsset, num(item.outAmount), value, item.type !== 'withdrawal');
    if (inAsset && num(item.inAmount)) {
      acquire(inAsset, num(item.inAmount), value);
      if (item.type === 'reward' && value !== undefined) coin(inAsset).rewards += value;
    }
    if (FEE_TYPES.has(item.type) && item.feeAsset && num(item.feeAmount) && !isCash(item.feeAsset)) dispose(item.feeAsset, num(item.feeAmount), 0, true);
  });

  const result: Pnl = { coins: [], realized: 0, unrealized: 0, rewards: 0, cost: 0, valueNow: 0, unpriced: 0, incomplete: false };
  coins.forEach(position => {
    if (position.quantity > 0) {
      position.avgCost = position.cost / position.quantity;
      position.priceNow = usdPrice(position.asset, today);
      if (position.priceNow !== undefined) {
        position.valueNow = position.quantity * position.priceNow;
        position.unrealized = position.valueNow - position.cost;
        result.valueNow += position.valueNow;
        result.unrealized += position.unrealized;
      }
    }
    result.realized += position.realized;
    result.rewards += position.rewards;
    result.cost += position.cost;
    result.unpriced += position.unpriced;
    if (position.uncovered > 0) result.incomplete = true;
    if (position.quantity > 0 || Math.abs(position.realized) >= 0.005 || position.rewards > 0) result.coins.push(position);
  });
  const size = (position: CoinPnl) => Math.max(position.valueNow ?? 0, Math.abs(position.realized), position.cost);
  result.coins.sort((a, b) => size(b) - size(a));
  return result;
};
