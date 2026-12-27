import type { CryptoTransaction } from '../types';
import type { CryptoMove, FiatMovement } from './cryptoHistorySummary';

// An exchange account's estimated gain or loss across time. The records are replayed in order to
// rebuild what the account held on each day; that is valued at the day's prices and compared with
// the money put in and taken out up to then:
//   gain(t) = value held(t) + taken out so far(t) - put in so far(t)
// Pure, so it's testable: prices and exchange rates come in as lookups.

const DAY = 86_400_000;
export const dayOf = (time: string | number) => new Date(time).toISOString().slice(0, 10);

const num = (value?: string) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

// How each record changes the account's balances. Card/P2P buys and sells settle the fiat side
// outside the account; trade and withdrawal fees are charged on top, the rest are already netted.
export const balanceChanges = (item: CryptoTransaction): Array<[string, number]> => {
  const changes: Array<[string, number]> = [];
  const add = (asset: string | undefined, amount: number) => { if (asset && amount) changes.push([asset.toUpperCase(), amount]); };
  switch (item.type) {
    case 'buy': add(item.inAsset, num(item.inAmount)); break;
    case 'sell': add(item.outAsset, -num(item.outAmount)); break;
    case 'fiat-deposit': case 'deposit': case 'reward': add(item.inAsset, num(item.inAmount)); break;
    case 'fiat-withdrawal': add(item.outAsset, -num(item.outAmount)); break;
    case 'withdrawal': add(item.outAsset, -num(item.outAmount)); add(item.feeAsset, -num(item.feeAmount)); break;
    case 'trade': add(item.inAsset, num(item.inAmount)); add(item.outAsset, -num(item.outAmount)); add(item.feeAsset, -num(item.feeAmount)); break;
    case 'convert': case 'dust': add(item.inAsset, num(item.inAmount)); add(item.outAsset, -num(item.outAmount)); break;
  }
  return changes;
};

// Days to plot from the first record to today: at most ~maxPoints evenly spaced, plus every day
// something happened so each step shows where it happened.
export const timelineDays = (items: CryptoTransaction[], today: string, maxPoints = 600) => {
  if (!items.length) return [];
  const first = Date.parse(dayOf(items.reduce((min, item) => (item.time < min ? item.time : min), items[0].time)));
  const last = Date.parse(today);
  const span = Math.max(0, Math.round((last - first) / DAY));
  const step = Math.max(1, Math.ceil(span / maxPoints));
  const days = new Set<string>();
  for (let d = 0; d <= span; d += step) days.add(dayOf(first + d * DAY));
  items.forEach(item => days.add(dayOf(item.time)));
  days.add(today);
  return [...days].filter(day => day <= today).sort();
};

export interface TimelinePoint {
  day: string;
  time: number; // UTC midnight, for a time axis
  value: number; // what the account held, in USD (priced assets only)
  putIn: number; // money put in so far
  takenOut: number; // money taken out so far
  gain: number;
}

export interface Timeline {
  points: TimelinePoint[];
  unpricedAssets: string[]; // held at some point but with no price for at least one plotted day
  negativeAssets: string[]; // went below zero in the replay: some record is missing
}

export interface TimelineInput {
  items: CryptoTransaction[];
  days: string[];
  cash: FiatMovement[]; // card/bank money in and out
  cashRate: (currency: string, day: string) => number | undefined; // USD per unit
  moves: CryptoMove[]; // crypto sent in and out, valued when it moved
  countSentIn: boolean;
  priceOf: (asset: string, day: string) => number | undefined; // USD per unit at the day's close
}

const moneyIn = (kind: FiatMovement['kind']) => kind === 'cardAndP2pBuys' || kind === 'bankDeposits';

export const gainTimeline = ({ items, days, cash, cashRate, moves, countSentIn, priceOf }: TimelineInput): Timeline => {
  // Money in and out, as dated USD amounts.
  const flows: Array<{ day: string; putIn: number; takenOut: number }> = [];
  cash.forEach(move => {
    const rate = move.currency === 'USD' ? 1 : cashRate(move.currency, move.day);
    if (!rate) return;
    const usd = move.amount * rate;
    flows.push(moneyIn(move.kind) ? { day: move.day, putIn: usd, takenOut: 0 } : { day: move.day, putIn: 0, takenOut: usd });
  });
  moves.forEach(move => {
    if (move.usd === undefined || move.ownWallet) return;
    const day = dayOf(move.item.time);
    if (move.direction === 'in') { if (countSentIn) flows.push({ day, putIn: move.usd, takenOut: 0 }); }
    else flows.push({ day, putIn: 0, takenOut: move.usd });
  });
  flows.sort((a, b) => a.day.localeCompare(b.day));

  const sorted = [...items].sort((a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id));
  const balances = new Map<string, number>();
  const unpriced = new Set<string>();
  const negative = new Set<string>();
  const points: TimelinePoint[] = [];
  let next = 0, flow = 0, putIn = 0, takenOut = 0;
  for (const day of days) {
    // Everything up to the end of this day.
    while (next < sorted.length && dayOf(sorted[next].time) <= day) {
      for (const [asset, change] of balanceChanges(sorted[next])) balances.set(asset, (balances.get(asset) ?? 0) + change);
      next++;
    }
    while (flow < flows.length && flows[flow].day <= day) { putIn += flows[flow].putIn; takenOut += flows[flow].takenOut; flow++; }
    let value = 0;
    balances.forEach((amount, asset) => {
      if (Math.abs(amount) < 1e-9) return;
      if (amount < 0) { negative.add(asset); return; } // can't be held below zero: an earlier record is missing
      const price = priceOf(asset, day);
      if (price === undefined) { unpriced.add(asset); return; }
      value += amount * price;
    });
    points.push({ day, time: Date.parse(day), value, putIn, takenOut, gain: value + takenOut - putIn });
  }
  return { points, unpricedAssets: [...unpriced].sort(), negativeAssets: [...negative].sort() };
};

// The assets the account held on any plotted day, and from when, for the price lookup.
export const heldAssets = (items: CryptoTransaction[]) => {
  const since = new Map<string, string>();
  [...items].sort((a, b) => a.time.localeCompare(b.time)).forEach(item => {
    for (const [asset, change] of balanceChanges(item)) if (change > 0 && !since.has(asset)) since.set(asset, dayOf(item.time));
  });
  return since;
};
