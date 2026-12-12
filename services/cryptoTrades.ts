import type { CryptoTransaction } from '../types';
import { STABLECOINS } from './cryptoChains';
import type { DailyPriceOf } from './cryptoDailyPrices';
import { isCashAsset, recordWorthUsd, usdPriceOn } from './cryptoPnl';

// Every trade an exchange account's history shows, closed or still open, for the Trades tab.
//
// SPOT, by average cost (the same rules as services/cryptoPnl.ts, so the two agree):
// - a coin's cost is what was paid for it (the exchange's own value, else the cash or stablecoin
//   side, else that day's market price); a trading fee on a buy adds to the cost;
// - selling, trading or converting it away closes that much of the position: proceeds minus its
//   average cost minus the trading fee is the trade's result. Stablecoins count as cash;
// - fills of one coin on one pair less than 30 minutes apart are one trade (one order, or one
//   session of scaling out);
// - crypto sent in starts at its value on arrival, rewards at their value when received; sending
//   it out takes it away at cost. What's left is an open position, valued at today's price.
//
// FUTURES (Binance, from each fill): a position opens when the size leaves zero and closes when it
// returns to zero; one closing past zero opens the other side. A trade's result is the exchange's
// realised profit, less commissions, plus the funding paid or received while it was open. A close
// with no opening in the records (opened before Binance's 3-month window) is still a trade, marked
// partial, with its entry worked out from the realised profit.
//
// All in US dollars. Pure, so it's testable: prices come in as lookups.

const GROUP_GAP_MS = 30 * 60_000;
const num = (value?: string) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.abs(n) : 0;
};
const dayOf = (time: string) => time.slice(0, 10);
const isMoney = (asset?: string) => !!asset && (isCashAsset(asset) || STABLECOINS.has(asset.toUpperCase()));
const byTime = (a: CryptoTransaction, b: CryptoTransaction) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id);

export type TradeMarket = 'spot' | 'futures';
export type TradeSide = 'long' | 'short';

export interface ClosedTrade {
  id: string;
  sourceId: string;
  market: TradeMarket;
  side: TradeSide;
  asset: string; // the coin (futures: the contract's base coin)
  pair: string; // BTC/USDT, BTCUSDT...
  openedAt?: string; // spot: average time the coins were acquired; futures: first fill (absent: before the records)
  closedAt: string;
  quantity: number;
  entryPrice?: number; // USD per coin
  exitPrice?: number;
  costUsd: number; // spot: cost of what was sold; futures: size at entry
  proceedsUsd: number; // spot: what it sold for; futures: size at exit
  feesUsd: number;
  fundingUsd: number; // futures: received (+) or paid (-) while open
  pnlUsd: number; // after fees and funding
  returnPct?: number; // pnl / cost (futures: on the position's size, not the margin)
  holdMs?: number;
  fills: number;
  partial: boolean; // opened before the records begin, or sold more than they show was held
}

export interface OpenPosition {
  id: string;
  sourceId: string;
  market: TradeMarket;
  side: TradeSide;
  asset: string;
  pair?: string;
  quantity: number;
  costUsd: number;
  avgPrice: number;
  openedAt?: string;
  priceNow?: number;
  valueNow?: number;
  unrealizedUsd?: number;
}

export interface TradeBook {
  trades: ClosedTrade[]; // oldest first
  open: OpenPosition[];
  rewardsUsd: number;
  unassignedFundingUsd: number; // funding with no position found open at the time
  unpriced: number; // records with no value or price found (left out)
  uncovered: string[]; // coins sold or sent beyond what the records show was ever held
}

export type LivePrice = (asset: string) => number | undefined;

// ------------------------------------------------------------------------------------------ spot

interface SpotFill { asset: string; pair: string; time: number; qty: number; cost: number; proceeds: number; fees: number; since: number; partial: boolean }

const pairOf = (item: CryptoTransaction) => {
  if (item.note && /^[A-Z0-9.]+[/-][A-Z0-9.]+$/i.test(item.note)) return item.note.replace('-', '/').toUpperCase();
  return `${(item.outAsset || '?').toUpperCase()}/${(item.inAsset || '?').toUpperCase()}`;
};

const OUT_TYPES = new Set(['sell', 'trade', 'convert', 'dust', 'withdrawal']);
const IN_TYPES = new Set(['buy', 'trade', 'convert', 'dust', 'deposit', 'reward']);

export const spotBook = (items: CryptoTransaction[], sourceId: string, priceOf: DailyPriceOf, today: string, livePrice: LivePrice = () => undefined) => {
  const positions = new Map<string, { qty: number; cost: number; since: number }>();
  const position = (asset: string) => {
    if (!positions.has(asset)) positions.set(asset, { qty: 0, cost: 0, since: 0 });
    return positions.get(asset)!;
  };
  const fills: SpotFill[] = [];
  const uncovered = new Set<string>();
  let unpriced = 0, rewardsUsd = 0;

  // Takes `qty` out of a position at average cost; returns what was there to take.
  const take = (asset: string, qty: number) => {
    const pos = position(asset);
    const matched = Math.min(qty, Math.max(0, pos.qty));
    const cost = pos.qty > 0 ? pos.cost * (matched / pos.qty) : 0;
    const since = pos.since;
    pos.qty -= matched;
    pos.cost -= cost;
    if (pos.qty < 1e-12) { pos.qty = 0; pos.cost = 0; }
    if (qty - matched > qty * 1e-6) uncovered.add(asset);
    return { matched, cost, since };
  };

  [...items].filter(item => item.type !== 'futures-trade' && item.type !== 'funding').sort(byTime).forEach(item => {
    const time = Date.parse(item.time);
    const value = recordWorthUsd(item, priceOf);
    const outCoin = OUT_TYPES.has(item.type) && item.outAsset && !isMoney(item.outAsset) ? item.outAsset.toUpperCase() : undefined;
    const inCoin = IN_TYPES.has(item.type) && item.inAsset && !isMoney(item.inAsset) ? item.inAsset.toUpperCase() : undefined;
    // Trading fees are charged on top of a spot trade (card buys and sells already include theirs).
    let feeUsd = 0;
    if (item.type === 'trade' && item.feeAsset && num(item.feeAmount)) {
      const price = usdPriceOn(priceOf, item.feeAsset, dayOf(item.time));
      if (price === undefined) unpriced += 1; else feeUsd = num(item.feeAmount) * price;
    }
    let feeCounted = false;

    if (outCoin && num(item.outAmount)) {
      const qty = num(item.outAmount);
      const { matched, cost, since } = take(outCoin, qty);
      if (matched > 0 && item.type !== 'withdrawal' && item.type !== 'dust') {
        if (value === undefined) unpriced += 1;
        else {
          const share = matched / qty;
          fills.push({ asset: outCoin, pair: pairOf(item), time, qty: matched, cost, proceeds: value * share, fees: feeUsd * share, since, partial: matched < qty * 0.999 });
          feeCounted = true;
        }
      }
    }
    if (inCoin && num(item.inAmount)) {
      const qty = num(item.inAmount);
      const pos = position(inCoin);
      if (value === undefined) unpriced += 1;
      const cost = (value ?? 0) + (feeCounted ? 0 : feeUsd);
      pos.since = pos.qty > 0 ? (pos.since * pos.qty + time * qty) / (pos.qty + qty) : time;
      pos.qty += qty;
      pos.cost += cost;
      if (item.type === 'reward' && value !== undefined) rewardsUsd += value;
    }
    // Fee coins leave. Paid in the coin just bought, the fee is already in that buy's cost, so only
    // the quantity shrinks: the cost stays on what's left (taking it away too would cancel the fee).
    // Paid in another coin (BNB), those coins leave at their own cost.
    if (item.type === 'trade' && item.feeAsset && num(item.feeAmount) && !isMoney(item.feeAsset)) {
      const feeCoin = item.feeAsset.toUpperCase();
      if (feeCoin === inCoin && !feeCounted) {
        const pos = position(feeCoin);
        const gone = Math.min(num(item.feeAmount), pos.qty);
        pos.qty -= gone;
        if (num(item.feeAmount) - gone > num(item.feeAmount) * 1e-6) uncovered.add(feeCoin);
      } else take(feeCoin, num(item.feeAmount));
    }
  });

  // Fills of one coin on one pair close together are one trade.
  const trades: ClosedTrade[] = [];
  const current = new Map<string, { trade: ClosedTrade; last: number; weighted: number }>();
  fills.sort((a, b) => a.time - b.time).forEach(fill => {
    const key = `${fill.asset}|${fill.pair}`;
    let group = current.get(key);
    if (!group || fill.time - group.last > GROUP_GAP_MS) {
      group = {
        trade: {
          id: `${sourceId}:spot:${fill.asset}:${fill.pair}:${fill.time}`, sourceId, market: 'spot', side: 'long', asset: fill.asset, pair: fill.pair,
          closedAt: '', quantity: 0, costUsd: 0, proceedsUsd: 0, feesUsd: 0, fundingUsd: 0, pnlUsd: 0, fills: 0, partial: false,
        },
        last: fill.time, weighted: 0,
      };
      current.set(key, group);
      trades.push(group.trade);
    }
    const t = group.trade;
    t.quantity += fill.qty;
    t.costUsd += fill.cost;
    t.proceedsUsd += fill.proceeds;
    t.feesUsd += fill.fees;
    t.fills += 1;
    t.partial ||= fill.partial;
    group.weighted += fill.since * fill.qty;
    group.last = fill.time;
    t.closedAt = new Date(fill.time).toISOString();
    const since = group.weighted / t.quantity;
    t.openedAt = new Date(since).toISOString();
    t.holdMs = Math.max(0, fill.time - since);
  });
  trades.forEach(t => {
    t.pnlUsd = t.proceedsUsd - t.costUsd - t.feesUsd;
    t.entryPrice = t.quantity ? t.costUsd / t.quantity : undefined;
    t.exitPrice = t.quantity ? t.proceedsUsd / t.quantity : undefined;
    t.returnPct = t.costUsd > 0 ? t.pnlUsd / t.costUsd : undefined;
  });

  const open: OpenPosition[] = [];
  positions.forEach((pos, asset) => {
    if (pos.qty <= 1e-12) return;
    const priceNow = livePrice(asset) ?? usdPriceOn(priceOf, asset, today);
    const valueNow = priceNow !== undefined ? pos.qty * priceNow : undefined;
    if ((valueNow ?? pos.cost) < 1) return; // dust
    open.push({
      id: `${sourceId}:spot:${asset}`, sourceId, market: 'spot', side: 'long', asset, quantity: pos.qty, costUsd: pos.cost, avgPrice: pos.cost / pos.qty,
      openedAt: pos.since ? new Date(pos.since).toISOString() : undefined, priceNow, valueNow, unrealizedUsd: valueNow !== undefined ? valueNow - pos.cost : undefined,
    });
  });
  return { trades, open, rewardsUsd, unpriced, uncovered: [...uncovered] };
};

// --------------------------------------------------------------------------------------- futures

export interface FuturesFill {
  market: 'um' | 'cm';
  symbol: string;
  side: 'BUY' | 'SELL';
  positionSide: 'BOTH' | 'LONG' | 'SHORT';
  qty: number;
  price: number;
  pnl: number; // realised, in pnlAsset
  pnlAsset?: string;
}

// Reads a stored futures fill (see server/cryptoHistory.ts futuresFill).
export const parseFuturesFill = (item: CryptoTransaction): FuturesFill | undefined => {
  if (item.type !== 'futures-trade' || !item.note) return undefined;
  const [symbol, sides, size] = item.note.split(' · ');
  const [side, positionSide = 'BOTH'] = (sides || '').split(' ');
  const [qty, price] = (size || '').split(' @ ').map(Number);
  if (!symbol || (side !== 'BUY' && side !== 'SELL') || !(qty > 0) || !(price > 0)) return undefined;
  return {
    market: item.id.includes(':futures-cm:') ? 'cm' : 'um', symbol, side, positionSide: (['LONG', 'SHORT'].includes(positionSide) ? positionSide : 'BOTH') as FuturesFill['positionSide'],
    qty, price, pnl: num(item.inAmount) - num(item.outAmount), pnlAsset: (item.inAsset || item.outAsset)?.toUpperCase(),
  };
};

// The coin a contract is on: BTCUSDT -> BTC, BTCUSD_PERP -> BTC, 1000PEPEUSDC -> 1000PEPE.
export const contractBase = (symbol: string) => symbol.replace(/_.*$/, '').replace(/(USDT|USDC|FDUSD|BUSD|USD)$/, '');

interface Building {
  trade: ClosedTrade;
  entryQty: number;
  entryNotional: number;
  exitNotional: number;
  pnl: number;
  first: number;
  last: number;
}

export const futuresBook = (items: CryptoTransaction[], sourceId: string, priceOf: DailyPriceOf, livePrice: LivePrice = () => undefined) => {
  const states = new Map<string, { pos: number; building?: Building; orphan?: Building }>();
  const built: Building[] = [];
  let unpriced = 0, unassignedFundingUsd = 0;
  const usd = (amount: number, asset: string | undefined, day: string) => {
    if (!amount || !asset) return 0;
    const price = usdPriceOn(priceOf, asset, day);
    if (price === undefined) { unpriced += 1; return 0; }
    return amount * price;
  };
  const start = (fill: FuturesFill, side: TradeSide, time: number, partial: boolean): Building => {
    const b: Building = {
      trade: {
        id: `${sourceId}:futures:${fill.symbol}:${time}`, sourceId, market: 'futures', side, asset: contractBase(fill.symbol), pair: fill.symbol,
        openedAt: partial ? undefined : new Date(time).toISOString(), closedAt: '', quantity: 0, costUsd: 0, proceedsUsd: 0, feesUsd: 0, fundingUsd: 0, pnlUsd: 0, fills: 0, partial,
      },
      entryQty: 0, entryNotional: 0, exitNotional: 0, pnl: 0, first: time, last: time,
    };
    built.push(b);
    return b;
  };

  const events = items.filter(item => item.type === 'futures-trade' || item.type === 'funding').sort(byTime);
  for (const item of events) {
    const time = Date.parse(item.time);
    const day = dayOf(item.time);
    if (item.type === 'funding') {
      const amount = usd(num(item.inAmount) - num(item.outAmount), item.inAsset || item.outAsset, day);
      const holder = [...states.entries()].find(([key, state]) => key.startsWith(`${item.note}|`) && state.building)?.[1].building;
      if (holder) holder.trade.fundingUsd += amount; else unassignedFundingUsd += amount;
      continue;
    }
    const fill = parseFuturesFill(item);
    if (!fill) continue;
    const notional = item.valueAmount ? usd(num(item.valueAmount), item.valueCurrency, day) : fill.qty * fill.price;
    const fee = usd(num(item.feeAmount), item.feeAsset, day);
    const pnl = usd(fill.pnl, fill.pnlAsset, day);
    const key = `${fill.symbol}|${fill.positionSide}`;
    if (!states.has(key)) states.set(key, { pos: 0 });
    const state = states.get(key)!;
    const delta = fill.side === 'BUY' ? fill.qty : -fill.qty;
    const eps = fill.qty * 1e-9;

    if (Math.abs(state.pos) <= eps) {
      state.pos = 0;
      // A close with nothing open in the records: the position opened before them.
      const closesLong = fill.positionSide === 'LONG' ? fill.side === 'SELL' : fill.positionSide === 'SHORT' ? false : fill.pnl !== 0 && fill.side === 'SELL';
      const closesShort = fill.positionSide === 'SHORT' ? fill.side === 'BUY' : fill.positionSide === 'LONG' ? false : fill.pnl !== 0 && fill.side === 'BUY';
      if (closesLong || closesShort) {
        let b = state.orphan && time - state.orphan.last <= GROUP_GAP_MS ? state.orphan : undefined;
        if (!b) { b = start(fill, closesLong ? 'long' : 'short', time, true); state.orphan = b; }
        b.trade.quantity += fill.qty;
        b.exitNotional += notional;
        b.pnl += pnl;
        b.trade.feesUsd += fee;
        b.trade.fills += 1;
        b.last = time;
        continue;
      }
      state.orphan = undefined;
      state.building = start(fill, delta > 0 ? 'long' : 'short', time, false);
    }
    const b = state.building!;
    b.last = time;
    b.trade.fills += 1;
    if (state.pos === 0 || Math.sign(delta) === Math.sign(state.pos)) {
      // Opening or adding.
      state.pos += delta;
      b.entryQty += fill.qty;
      b.entryNotional += notional;
      b.trade.feesUsd += fee;
      b.pnl += pnl;
      continue;
    }
    // Reducing or closing.
    const hedged = fill.positionSide !== 'BOTH';
    const closeQty = hedged ? fill.qty : Math.min(fill.qty, Math.abs(state.pos));
    const share = closeQty / fill.qty;
    if (hedged && fill.qty > Math.abs(state.pos) + eps) b.trade.partial = true; // closed more than the records opened
    b.trade.quantity += closeQty;
    b.exitNotional += notional * share;
    b.pnl += pnl;
    b.trade.feesUsd += fee * share;
    state.pos = hedged && Math.abs(delta) >= Math.abs(state.pos) ? 0 : state.pos + Math.sign(delta) * closeQty;
    if (Math.abs(state.pos) <= eps) {
      state.pos = 0;
      state.building = undefined;
      const rest = fill.qty - closeQty;
      if (rest > eps) {
        // Closed past zero: the rest opens the other side.
        const next = start(fill, delta > 0 ? 'long' : 'short', time, false);
        next.entryQty = rest;
        next.entryNotional = notional * (1 - share);
        next.trade.feesUsd = fee * (1 - share);
        next.trade.fills = 1;
        state.pos = Math.sign(delta) * rest;
        state.building = next;
      }
    }
  }

  const trades: ClosedTrade[] = [];
  const open: OpenPosition[] = [];
  const stillOpen = new Set([...states.values()].map(state => state.building).filter(Boolean) as Building[]);
  for (const b of built) {
    const t = b.trade;
    const entryPerCoin = b.entryQty ? b.entryNotional / b.entryQty : undefined;
    if (stillOpen.has(b)) {
      const qty = b.entryQty - t.quantity;
      if (qty <= 0 || entryPerCoin === undefined) continue;
      const priceNow = livePrice(t.asset);
      const direction = t.side === 'long' ? 1 : -1;
      open.push({
        id: t.id, sourceId, market: 'futures', side: t.side, asset: t.asset, pair: t.pair, quantity: qty, costUsd: entryPerCoin * qty, avgPrice: entryPerCoin, openedAt: t.openedAt,
        priceNow, valueNow: priceNow !== undefined ? priceNow * qty : undefined, unrealizedUsd: priceNow !== undefined ? direction * (priceNow - entryPerCoin) * qty : undefined,
      });
      continue;
    }
    if (t.quantity <= 0) continue;
    t.closedAt = new Date(b.last).toISOString();
    t.proceedsUsd = b.exitNotional;
    // Opened before the records: the entry follows from the exit and the realised profit.
    t.costUsd = entryPerCoin !== undefined ? entryPerCoin * t.quantity : t.side === 'long' ? b.exitNotional - b.pnl : b.exitNotional + b.pnl;
    t.entryPrice = t.costUsd / t.quantity;
    t.exitPrice = b.exitNotional / t.quantity;
    t.pnlUsd = b.pnl - t.feesUsd + t.fundingUsd;
    t.returnPct = t.costUsd > 0 ? t.pnlUsd / t.costUsd : undefined;
    t.holdMs = t.openedAt ? b.last - b.first : undefined;
    trades.push(t);
  }
  return { trades, open, unpriced, unassignedFundingUsd };
};

// ------------------------------------------------------------------------------------- together

export const buildTradeBook = (
  sources: Array<{ sourceId: string; items: CryptoTransaction[] }>,
  priceOf: DailyPriceOf, today: string, livePrice: LivePrice = () => undefined,
): TradeBook => {
  const book: TradeBook = { trades: [], open: [], rewardsUsd: 0, unassignedFundingUsd: 0, unpriced: 0, uncovered: [] };
  const uncovered = new Set<string>();
  for (const { sourceId, items } of sources) {
    const spot = spotBook(items, sourceId, priceOf, today, livePrice);
    const futures = futuresBook(items, sourceId, priceOf, livePrice);
    book.trades.push(...spot.trades, ...futures.trades);
    book.open.push(...spot.open, ...futures.open);
    book.rewardsUsd += spot.rewardsUsd;
    book.unassignedFundingUsd += futures.unassignedFundingUsd;
    book.unpriced += spot.unpriced + futures.unpriced;
    spot.uncovered.forEach(asset => uncovered.add(asset));
  }
  book.trades.sort((a, b) => a.closedAt.localeCompare(b.closedAt) || a.id.localeCompare(b.id));
  book.open.sort((a, b) => (b.valueNow ?? b.costUsd) - (a.valueNow ?? a.costUsd));
  book.uncovered = [...uncovered].sort();
  return book;
};
