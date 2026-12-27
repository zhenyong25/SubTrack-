// Turns Market tracker setups into a small-account swing portfolio: how much to put in each
// position so that hitting its stop loses a fixed slice of the account, while capping total
// open risk, single-position size, crypto exposure and pairs of assets that move together.
import type { MarketKind } from './marketTracker';

export interface PlanSettings {
  /** Account size in USD. */
  account: number;
  /** Loss per position if its stop is hit, as % of the account. */
  riskPct: number;
  /** Combined loss if every open stop is hit at once, as % of the account. */
  heatPct: number;
  /** Stop distance as a multiple of daily volatility. */
  stopMult: number;
  /** Largest single position, as % of the account. */
  maxPositionPct: number;
  /** Most of the account that can sit in crypto at once. */
  cryptoCapPct: number;
  /** Cash that always stays uninvested. */
  reservePct: number;
  /** Whether the broker allows fractional shares/coins. */
  fractional: boolean;
  /** Above this 60-session return correlation, two assets share one risk slot. */
  correlationLimit: number;
}

export const DEFAULT_PLAN: PlanSettings = {
  account: 1000, riskPct: 1, heatPct: 5, stopMult: 2.5, maxPositionPct: 30, cryptoCapPct: 20, reservePct: 10, fractional: true, correlationLimit: 0.7,
};

export interface PlanInput {
  symbol: string;
  kind: MarketKind;
  price: number;
  /** Daily volatility in %. */
  volatility: number;
  /** True when every tracker check passed (an entry today). */
  ready: boolean;
  dates: number[];
  prices: number[];
  /** Median past 10-session outcome after costs, in %. */
  median?: number;
}

export interface PlanLine {
  symbol: string;
  kind: MarketKind;
  ready: boolean;
  price: number;
  stopPct: number;
  stopPrice: number;
  amount: number;
  units: number;
  risk: number;
  weightPct: number;
  /** Rules that made the position smaller than its risk budget alone would allow. */
  limits: string[];
  correlatedWith?: { symbol: string; r: number };
  skipped?: string;
}

export interface Plan {
  lines: PlanLine[];
  watch: PlanLine[];
  invested: number;
  cash: number;
  risk: number;
  riskPct: number;
  byKind: Record<MarketKind, number>;
}

const MIN_STOP_PCT = 1;
const MIN_OVERLAP = 20;
const DAY_MS = 86_400_000;

/** Pearson correlation of daily returns over the calendar days both series traded. */
export function returnCorrelation(a: Pick<PlanInput, 'dates' | 'prices'>, b: Pick<PlanInput, 'dates' | 'prices'>): number | null {
  const byDay = (series: Pick<PlanInput, 'dates' | 'prices'>) => new Map(series.dates.map((t, i) => [Math.floor(t / DAY_MS), series.prices[i]]));
  const left = byDay(a), right = byDay(b);
  const days = [...left.keys()].filter(day => right.has(day)).sort((x, y) => x - y);
  const xs: number[] = [], ys: number[] = [];
  for (let i = 1; i < days.length; i++) {
    xs.push(Math.log(left.get(days[i])! / left.get(days[i - 1])!));
    ys.push(Math.log(right.get(days[i])! / right.get(days[i - 1])!));
  }
  if (xs.length < MIN_OVERLAP) return null;
  const mx = xs.reduce((s, x) => s + x, 0) / xs.length, my = ys.reduce((s, y) => s + y, 0) / ys.length;
  let sxy = 0, sxx = 0, syy = 0;
  xs.forEach((x, i) => { sxy += (x - mx) * (ys[i] - my); sxx += (x - mx) ** 2; syy += (ys[i] - my) ** 2; });
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
}

const floorTo = (value: number, digits: number) => Math.floor(value * 10 ** digits + 1e-9) / 10 ** digits;
const cents = (value: number) => Math.round(value * 100) / 100;

/** Stronger past results per unit of volatility go first, so they get risk budget first. */
const quality = (input: PlanInput) => (input.median ?? 0) / Math.max(input.volatility, 0.1);

export function buildPlan(inputs: PlanInput[], settings: PlanSettings): Plan {
  const s = settings;
  const account = Math.max(0, s.account);
  const baseRisk = account * s.riskPct / 100;
  const heatBudget = account * s.heatPct / 100;
  const deployable = account * (1 - s.reservePct / 100);
  const maxPosition = account * s.maxPositionPct / 100;
  const cryptoCap = account * s.cryptoCapPct / 100;
  const byKind: Record<MarketKind, number> = { ETFs: 0, Stocks: 0, Crypto: 0 };
  let invested = 0, risk = 0;
  const lines: PlanLine[] = [];
  const held: PlanInput[] = [];

  const size = (input: PlanInput, budget: number, room: { cash: number; crypto: number }) => {
    const stopPct = Math.max(MIN_STOP_PCT, s.stopMult * input.volatility);
    const limits: string[] = [];
    let amount = budget / (stopPct / 100);
    const cap = (limit: number, label: string) => { if (limit < amount - 0.005) { amount = Math.max(0, limit); limits.push(label); } };
    cap(maxPosition, `${s.maxPositionPct}% position cap`);
    if (input.kind === 'Crypto') cap(room.crypto, `${s.cryptoCapPct}% crypto cap`);
    cap(room.cash, 'cash left');
    const units = s.fractional ? floorTo(amount / input.price, input.kind === 'Crypto' ? 6 : 4) : Math.floor(amount / input.price);
    amount = cents(units * input.price);
    return { stopPct, stopPrice: input.price * (1 - stopPct / 100), amount, units, risk: cents(amount * stopPct / 100), limits };
  };

  const ordered = [...inputs].sort((a, b) => quality(b) - quality(a) || a.volatility - b.volatility);
  const closest = (input: PlanInput) => {
    let found: PlanLine['correlatedWith'];
    for (const other of held) {
      const r = returnCorrelation(input, other);
      if (r !== null && r > s.correlationLimit && (!found || r > found.r)) found = { symbol: other.symbol, r };
    }
    return found;
  };
  // Fill setups that move differently from what is already held first, then the look-alikes.
  const queue = ordered.filter(item => item.ready);
  const firstPassLength = queue.length;
  for (let i = 0; i < queue.length; i++) {
    const input = queue[i];
    const correlatedWith = closest(input);
    if (correlatedWith && i < firstPassLength) { queue.push(input); continue; }
    // A highly correlated pair behaves like one bigger position, so the second gets half a slot.
    const budget = Math.min(correlatedWith ? baseRisk / 2 : baseRisk, heatBudget - risk);
    const base = { symbol: input.symbol, kind: input.kind, ready: true, price: input.price, correlatedWith };
    if (budget < 0.01) { lines.push({ ...base, stopPct: 0, stopPrice: 0, amount: 0, units: 0, risk: 0, weightPct: 0, limits: [], skipped: `Open-risk limit of ${s.heatPct}% is used up` }); continue; }
    const sized = size(input, budget, { cash: deployable - invested, crypto: cryptoCap - byKind.Crypto });
    if (budget < baseRisk && !correlatedWith) sized.limits.push(`${s.heatPct}% open-risk limit`);
    if (sized.units <= 0 || sized.amount < 1) {
      lines.push({ ...base, ...sized, amount: 0, units: 0, risk: 0, weightPct: 0, skipped: sized.limits.includes('cash left') ? 'No cash left' : sized.limits.some(l => l.includes('crypto')) ? 'Crypto cap reached' : 'One unit costs more than this position allows. Turn on fractional shares or skip it' });
      continue;
    }
    invested += sized.amount; risk += sized.risk; byKind[input.kind] += sized.amount;
    held.push(input);
    lines.push({ ...base, ...sized, weightPct: account ? sized.amount / account * 100 : 0 });
  }

  // Sizing for setups that have not triggered, as if each were the only new trade.
  const watch = ordered.filter(item => !item.ready).map(input => {
    const sized = size(input, baseRisk, { cash: deployable, crypto: cryptoCap });
    return { symbol: input.symbol, kind: input.kind, ready: false, price: input.price, ...sized, weightPct: account ? sized.amount / account * 100 : 0 };
  });

  return { lines, watch, invested: cents(invested), cash: cents(account - invested), risk: cents(risk), riskPct: account ? risk / account * 100 : 0, byKind };
}
