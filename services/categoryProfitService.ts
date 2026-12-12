import type { InvestmentHolding, InvestmentValuation, PokerCashSession, PokerMttBankrollTransaction, PokerMttTournament } from '../types';
import type { StockIntradayHistory } from './stockQuoteService';
import { getPositionMetrics } from './investmentService';
import { recordedHoldingValueAt } from './portfolioHistoryService';
import { sessionProfit, tournamentProfit } from './pokerService';

// Profit over time by asset category, in the base currency: for each holding, its value at that
// time less what it cost, from when it was first held; for poker, the running result. Values use
// the same history as the portfolio chart (saved valuations, then market closes, with today's
// units), and currencies convert at today's rates, so the line shows performance, not FX.

export type ProfitCategory = 'Stocks' | 'Crypto' | 'Pokemon Cards' | 'Poker';
export const PROFIT_CATEGORIES: ProfitCategory[] = ['Stocks', 'Crypto', 'Pokemon Cards', 'Poker'];
export type ProfitRange = '1M' | '3M' | '6M' | '1Y' | '5Y' | '10Y' | 'ALL';
// How far back each range reaches, in days (All starts at the first record).
export const PROFIT_RANGE_DAYS: Record<Exclude<ProfitRange, 'ALL'>, number> = { '1M': 30, '3M': 91, '6M': 182, '1Y': 365, '5Y': 1826, '10Y': 3652 };

export interface CategoryProfitInput {
  holdings: InvestmentHolding[];
  valuations: InvestmentValuation[];
  market: Record<string, StockIntradayHistory>;
  tournaments: PokerMttTournament[];
  sessions: PokerCashSession[];
  bankroll: PokerMttBankrollTransaction[];
  toBase: (amount: number, currency: string) => number;
  // Synced crypto wallets and exchanges with an amount invested: value over time (USD, today's
  // balances at past prices) less what went in.
  cryptoSources?: { id: string; investedAmount: number; investedCurrency: string; investedSince?: string; points: { timestamp: number; valueUsd: number }[] }[];
  range: ProfitRange;
  now: number;
}
export interface CategoryProfitRow { timestamp: number; total: number; [category: string]: number }
export interface CategoryProfitResult {
  rows: CategoryProfitRow[];
  categories: ProfitCategory[]; // those with something to show, in fixed order
  skipped: number; // holdings left out: no cost recorded
}

const DAY = 86400000;
const localDay = (time: number) => { const d = new Date(time); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const byDate = (a: InvestmentValuation, b: InvestmentValuation) => a.valuationDate.localeCompare(b.valuationDate);

export function categoryOf(kind: InvestmentHolding['kind']): ProfitCategory | null {
  return kind === 'Stocks' || kind === 'Crypto' || kind === 'Pokemon Cards' ? kind : null;
}

export function categoryProfitHistory(input: CategoryProfitInput): CategoryProfitResult {
  const { toBase, now } = input;
  const records = new Map<string, InvestmentValuation[]>();
  for (const v of input.valuations) { const list = records.get(v.investmentId) || []; list.push(v); records.set(v.investmentId, list); }
  records.forEach(list => list.sort(byDate));

  let skipped = 0;
  const tracked = input.holdings.flatMap(holding => {
    const category = categoryOf(holding.kind);
    if (!category) return [];
    const own = records.get(holding.id) || [];
    // Pokemon Cards: what it cost is the first value logged; others: units x average cost.
    const basis = holding.kind === 'Pokemon Cards' && own.length
      ? toBase(Number(own[0].marketValue), own[0].currency || holding.currency)
      : toBase(getPositionMetrics(holding).basis, holding.currency);
    if (!(basis > 0)) { skipped++; return []; }
    const start = own.length ? Date.parse(own[0].valuationDate) : holding.acquiredDate ? Date.parse(holding.acquiredDate) : -Infinity;
    return [{ holding, category, basis, start, own }];
  });

  // Poker: each result on its day, in USD.
  const pokerDays = new Map<string, number>();
  const addDay = (date: string, amount: number) => pokerDays.set(date.slice(0, 10), (pokerDays.get(date.slice(0, 10)) || 0) + amount);
  input.tournaments.forEach(t => addDay(t.tournamentDate, tournamentProfit(t)));
  input.sessions.forEach(s => addDay(s.sessionDate, sessionProfit(s)));
  input.bankroll.filter(e => e.eventType === 'Adjustment').forEach(e => addDay(e.eventDate, Number(e.amountUsd || 0)));
  const pokerSorted = [...pokerDays.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const usd = toBase(1, 'USD');
  const cryptoTracked = (input.cryptoSources || []).filter(c => c.points.length).map(c => ({
    ...c,
    basis: toBase(c.investedAmount, c.investedCurrency),
    start: c.investedSince ? Date.parse(`${c.investedSince}T00:00:00`) : -Infinity,
    points: c.points.slice().sort((a, b) => a.timestamp - b.timestamp),
  }));

  const starts = [...tracked.map(t => t.start).filter(Number.isFinite), ...cryptoTracked.map(c => c.start).filter(Number.isFinite), ...(pokerSorted.length ? [Date.parse(`${pokerSorted[0][0]}T00:00:00`)] : [])];
  const earliest = starts.length ? Math.min(...starts) : now - 365 * DAY;
  const rangeStart = input.range === 'ALL' ? Math.min(earliest, now - 30 * DAY) : now - PROFIT_RANGE_DAYS[input.range] * DAY;
  const count = Math.min(366, Math.max(2, Math.ceil((now - rangeStart) / DAY) + 1));
  const timestamps = Array.from({ length: count }, (_, i) => rangeStart + ((now - rangeStart) * i) / (count - 1));

  const present = new Set<ProfitCategory>();
  let pokerIndex = 0; let pokerRunning = 0;
  // Running poker total up to each point: walk the sorted days once.
  const rows = timestamps.map(timestamp => {
    const row: CategoryProfitRow = { timestamp, total: 0 };
    for (const t of tracked) {
      if (timestamp < t.start) continue;
      const result = recordedHoldingValueAt(t.holding, t.own, input.market[t.holding.id], timestamp);
      const profit = toBase(result.value, result.currency || t.holding.currency) - t.basis;
      row[t.category] = (row[t.category] || 0) + profit;
      present.add(t.category);
    }
    for (const c of cryptoTracked) {
      if (timestamp < c.start) continue;
      let value = c.points[0].valueUsd; // before the price history starts, the earliest value
      for (const point of c.points) { if (point.timestamp > timestamp) break; value = point.valueUsd; }
      row.Crypto = (row.Crypto || 0) + value * usd - c.basis;
      present.add('Crypto');
    }
    const day = localDay(timestamp);
    while (pokerIndex < pokerSorted.length && pokerSorted[pokerIndex][0] <= day) { pokerRunning += pokerSorted[pokerIndex][1]; pokerIndex++; }
    if (pokerSorted.length) { row.Poker = pokerRunning * usd; present.add('Poker'); }
    row.total = PROFIT_CATEGORIES.reduce((sum, c) => sum + (row[c] || 0), 0);
    return row;
  });
  const categories = PROFIT_CATEGORIES.filter(c => present.has(c));
  // Fill categories not yet held with zero, so every line spans the chart.
  rows.forEach(row => categories.forEach(c => { if (row[c] === undefined) row[c] = 0; }));
  return { rows, categories, skipped };
}
