// Options maths for the Learn tab: Black-Scholes prices and Greeks for European options, and
// profit / loss of multi-leg strategies at expiry and today. Pure, so it's testable.
// Units: rates and volatility as decimals a year (0.05 = 5%), time in years, prices per share.

const SQRT2PI = Math.sqrt(2 * Math.PI);
export const normPdf = (x: number) => Math.exp(-0.5 * x * x) / SQRT2PI;
// Standard normal CDF (Abramowitz & Stegun 7.1.26 via erf; error under 1.5e-7).
export const normCdf = (x: number) => {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
};

export type OptionType = 'call' | 'put';
export interface OptionInput { spot: number; strike: number; years: number; vol: number; rate: number; dividend?: number }
export interface OptionQuote {
  price: number;
  intrinsic: number;
  timeValue: number;
  delta: number; // per $1 move in the stock
  gamma: number; // change in delta per $1
  theta: number; // per calendar day
  vega: number; // per 1 volatility point (1%)
  rho: number; // per 1 rate point (1%)
  probItm: number; // risk-neutral chance of finishing in the money, N(d2)
}

export function blackScholes(type: OptionType, { spot: S, strike: K, years: T, vol: v, rate: r, dividend: q = 0 }: OptionInput): OptionQuote {
  const intrinsic = Math.max(type === 'call' ? S - K : K - S, 0);
  if (T <= 0 || v <= 0) {
    // At expiry (or with no volatility) an option is worth what it pays.
    const itm = type === 'call' ? S > K : S < K;
    return { price: intrinsic, intrinsic, timeValue: 0, delta: itm ? (type === 'call' ? 1 : -1) : 0, gamma: 0, theta: 0, vega: 0, rho: 0, probItm: itm ? 1 : 0 };
  }
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r - q + v * v / 2) * T) / (v * sqrtT);
  const d2 = d1 - v * sqrtT;
  const dq = Math.exp(-q * T), dr = Math.exp(-r * T);
  const pdf = normPdf(d1);
  const call = type === 'call';
  const price = call ? S * dq * normCdf(d1) - K * dr * normCdf(d2) : K * dr * normCdf(-d2) - S * dq * normCdf(-d1);
  const thetaYear = call
    ? -S * dq * pdf * v / (2 * sqrtT) - r * K * dr * normCdf(d2) + q * S * dq * normCdf(d1)
    : -S * dq * pdf * v / (2 * sqrtT) + r * K * dr * normCdf(-d2) - q * S * dq * normCdf(-d1);
  return {
    price, intrinsic, timeValue: Math.max(0, price - intrinsic),
    delta: call ? dq * normCdf(d1) : dq * (normCdf(d1) - 1),
    gamma: dq * pdf / (S * v * sqrtT),
    theta: thetaYear / 365,
    vega: S * dq * pdf * sqrtT / 100,
    rho: (call ? K * T * dr * normCdf(d2) : -K * T * dr * normCdf(-d2)) / 100,
    probItm: call ? normCdf(d2) : normCdf(-d2),
  };
}

// ------------------------------------------------------------------------------------ strategies

export interface Leg { kind: 'call' | 'put' | 'stock'; side: 'long' | 'short'; strike?: number; qty: number }
export interface Market { spot: number; years: number; vol: number; rate: number }
export const CONTRACT = 100; // shares per US equity option contract

const sign = (leg: Leg) => (leg.side === 'long' ? 1 : -1);
// What a leg costs to open today, per share (negative: money received).
export const legCost = (leg: Leg, m: Market) => sign(leg) * leg.qty * (leg.kind === 'stock' ? m.spot : blackScholes(leg.kind, { spot: m.spot, strike: leg.strike!, years: m.years, vol: m.vol, rate: m.rate }).price);
// What a leg is worth at a stock price `at`, `years` before expiry (0: at expiry), per share.
const legValue = (leg: Leg, at: number, years: number, m: Market) => sign(leg) * leg.qty * (leg.kind === 'stock' ? at : blackScholes(leg.kind, { spot: at, strike: leg.strike!, years, vol: m.vol, rate: m.rate }).price);

export const strategyCost = (legs: readonly Leg[], m: Market) => legs.reduce((sum, leg) => sum + legCost(leg, m), 0);
// Profit or loss per share at stock price `at`: at expiry, or `yearsLeft` before it.
export const strategyPnl = (legs: readonly Leg[], m: Market, at: number, yearsLeft = 0) =>
  legs.reduce((sum, leg) => sum + legValue(leg, at, yearsLeft, m), 0) - strategyCost(legs, m);

export interface StrategySummary {
  cost: number; // per share; negative = a credit received
  maxProfit: number | 'unlimited';
  maxLoss: number | 'unlimited'; // a positive number: the most that can be lost
  breakevens: number[];
}

// Max profit / loss and breakevens at expiry, from a fine grid of prices (payoffs are straight
// lines between strikes, so the grid's ends and kinks hold the extremes).
export function summarizeStrategy(legs: readonly Leg[], m: Market): StrategySummary {
  const strikes = legs.filter(l => l.strike).map(l => l.strike!);
  const top = Math.max(m.spot, ...strikes) * 3;
  const prices = [...new Set([0, ...strikes, m.spot, top, ...Array.from({ length: 601 }, (_, i) => (top * i) / 600)])].sort((a, b) => a - b);
  const pnl = prices.map(p => strategyPnl(legs, m, p));
  // The slope past the highest strike says whether gains or losses keep growing.
  const slopeUp = strategyPnl(legs, m, top + 1) - strategyPnl(legs, m, top);
  const breakevens: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    const a = pnl[i - 1], b = pnl[i];
    if (a === 0 && (i === 1 || pnl[i - 2] !== 0)) breakevens.push(prices[i - 1]);
    else if ((a < 0 && b > 0) || (a > 0 && b < 0)) breakevens.push(prices[i - 1] + (prices[i] - prices[i - 1]) * (-a / (b - a)));
  }
  const max = Math.max(...pnl), min = Math.min(...pnl);
  return {
    cost: strategyCost(legs, m),
    maxProfit: slopeUp > 1e-9 ? 'unlimited' : max,
    maxLoss: slopeUp < -1e-9 ? 'unlimited' : Math.max(0, -min),
    breakevens: breakevens.map(b => Math.round(b * 100) / 100).filter((b, i, all) => b > 0 && all.indexOf(b) === i),
  };
}

// Common strategies around a stock price, with strikes on a sensible step.
export const strikeStep = (spot: number) => (spot < 25 ? 0.5 : spot < 100 ? 1 : spot < 250 ? 5 : 10);
export type StrategyId = 'long-call' | 'long-put' | 'covered-call' | 'cash-secured-put' | 'protective-put' | 'bull-call-spread' | 'bear-put-spread' | 'long-straddle' | 'iron-condor';
export function strategyLegs(id: StrategyId, spot: number): Leg[] {
  const step = strikeStep(spot);
  const atm = Math.round(spot / step) * step;
  const up = (n: number) => atm + n * step * 2, down = (n: number) => atm - n * step * 2;
  switch (id) {
    case 'long-call': return [{ kind: 'call', side: 'long', strike: atm, qty: 1 }];
    case 'long-put': return [{ kind: 'put', side: 'long', strike: atm, qty: 1 }];
    case 'covered-call': return [{ kind: 'stock', side: 'long', qty: 1 }, { kind: 'call', side: 'short', strike: up(1), qty: 1 }];
    case 'cash-secured-put': return [{ kind: 'put', side: 'short', strike: down(1), qty: 1 }];
    case 'protective-put': return [{ kind: 'stock', side: 'long', qty: 1 }, { kind: 'put', side: 'long', strike: down(1), qty: 1 }];
    case 'bull-call-spread': return [{ kind: 'call', side: 'long', strike: atm, qty: 1 }, { kind: 'call', side: 'short', strike: up(1), qty: 1 }];
    case 'bear-put-spread': return [{ kind: 'put', side: 'long', strike: atm, qty: 1 }, { kind: 'put', side: 'short', strike: down(1), qty: 1 }];
    case 'long-straddle': return [{ kind: 'call', side: 'long', strike: atm, qty: 1 }, { kind: 'put', side: 'long', strike: atm, qty: 1 }];
    case 'iron-condor': return [
      { kind: 'put', side: 'long', strike: down(2), qty: 1 }, { kind: 'put', side: 'short', strike: down(1), qty: 1 },
      { kind: 'call', side: 'short', strike: up(1), qty: 1 }, { kind: 'call', side: 'long', strike: up(2), qty: 1 },
    ];
  }
}
