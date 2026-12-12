import type { ClosedTrade, OpenPosition, TradeSide } from './cryptoTrades';

// What a trader would want to know from a list of closed trades: edge, consistency, risk, where
// the profit comes from and whether it's getting better. Pure, so it's testable.

export const FLAT_USD = 0.01; // a result smaller than a cent is "even"
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const isWin = (trade: ClosedTrade) => trade.pnlUsd > FLAT_USD;
export const isLoss = (trade: ClosedTrade) => trade.pnlUsd < -FLAT_USD;
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const mean = (values: number[]) => (values.length ? sum(values) / values.length : undefined);

export interface Drawdown { amount: number; peakAt?: string; troughAt?: string }

export interface TradeStats {
  count: number;
  wins: number;
  losses: number;
  flat: number;
  winRate?: number; // of trades that won or lost
  grossWin: number;
  grossLoss: number; // positive
  net: number;
  profitFactor?: number; // grossWin / grossLoss (undefined with no losses)
  avgWin?: number;
  avgLoss?: number; // negative
  payoff?: number; // avg win / |avg loss|
  breakEvenWinRate?: number; // the win rate this payoff needs to break even
  expectancy?: number; // per trade
  avgReturn?: number;
  best?: ClosedTrade;
  worst?: ClosedTrade;
  maxWinStreak: number;
  maxLossStreak: number;
  streak: { kind: 'win' | 'loss' | 'none'; count: number }; // the current one
  maxDrawdown: Drawdown;
  currentDrawdown: number; // below the best running total so far
  fees: number;
  funding: number;
  volume: number; // size traded (cost of what was closed)
  avgHoldWin?: number; // ms
  avgHoldLoss?: number;
  sqn?: number; // system quality: √n × mean ÷ spread of results (10+ trades)
}

export const tradeStats = (list: ClosedTrade[]): TradeStats => {
  const trades = [...list].sort((a, b) => a.closedAt.localeCompare(b.closedAt));
  const winners = trades.filter(isWin);
  const losers = trades.filter(isLoss);
  const grossWin = sum(winners.map(t => t.pnlUsd));
  const grossLoss = -sum(losers.map(t => t.pnlUsd));
  const net = sum(trades.map(t => t.pnlUsd));
  const decided = winners.length + losers.length;
  const avgWin = mean(winners.map(t => t.pnlUsd));
  const avgLoss = mean(losers.map(t => t.pnlUsd));
  const payoff = avgWin !== undefined && avgLoss ? avgWin / -avgLoss : undefined;

  let maxWinStreak = 0, maxLossStreak = 0, run = 0, runKind: 'win' | 'loss' | 'none' = 'none';
  let running = 0, peak = 0, peakAt: string | undefined, maxDrawdown: Drawdown = { amount: 0 };
  for (const trade of trades) {
    const kind = isWin(trade) ? 'win' : isLoss(trade) ? 'loss' : 'none';
    if (kind !== 'none') {
      run = kind === runKind ? run + 1 : 1;
      runKind = kind;
      if (kind === 'win') maxWinStreak = Math.max(maxWinStreak, run); else maxLossStreak = Math.max(maxLossStreak, run);
    }
    running += trade.pnlUsd;
    if (running > peak) { peak = running; peakAt = trade.closedAt; }
    if (peak - running > maxDrawdown.amount) maxDrawdown = { amount: peak - running, peakAt, troughAt: trade.closedAt };
  }
  const pnls = trades.map(t => t.pnlUsd);
  const average = mean(pnls);
  const spread = average !== undefined && pnls.length > 1 ? Math.sqrt(sum(pnls.map(p => (p - average) ** 2)) / (pnls.length - 1)) : undefined;
  const holds = (group: ClosedTrade[]) => mean(group.map(t => t.holdMs).filter((ms): ms is number => ms !== undefined));
  const returns = trades.map(t => t.returnPct).filter((r): r is number => r !== undefined);
  const byPnl = [...trades].sort((a, b) => b.pnlUsd - a.pnlUsd);
  return {
    count: trades.length, wins: winners.length, losses: losers.length, flat: trades.length - decided,
    winRate: decided ? winners.length / decided : undefined,
    grossWin, grossLoss, net,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : undefined,
    avgWin, avgLoss, payoff,
    breakEvenWinRate: payoff !== undefined ? 1 / (1 + payoff) : undefined,
    expectancy: trades.length ? net / trades.length : undefined,
    avgReturn: mean(returns),
    best: byPnl[0], worst: byPnl[byPnl.length - 1],
    maxWinStreak, maxLossStreak, streak: { kind: runKind, count: run },
    maxDrawdown, currentDrawdown: peak - running,
    fees: sum(trades.map(t => t.feesUsd)), funding: sum(trades.map(t => t.fundingUsd)), volume: sum(trades.map(t => t.costUsd)),
    avgHoldWin: holds(winners), avgHoldLoss: holds(losers),
    sqn: spread && trades.length >= 10 ? (Math.sqrt(trades.length) * average!) / spread : undefined,
  };
};

// ------------------------------------------------------------------------------------ groupings

export interface PeriodRow { key: string; pnl: number; trades: number; wins: number; losses: number; fees: number; cumulative: number }

const pad = (n: number) => String(n).padStart(2, '0');
const localDay = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
// Month "YYYY-MM", or the Monday a week starts on, "YYYY-MM-DD" (local time).
export const periodKey = (iso: string, period: 'week' | 'month') => {
  const date = new Date(iso);
  if (period === 'month') return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate() - ((date.getDay() + 6) % 7));
  return localDay(monday);
};

export const byPeriod = (trades: ClosedTrade[], period: 'week' | 'month'): PeriodRow[] => {
  const rows = new Map<string, PeriodRow>();
  for (const trade of trades) {
    const key = periodKey(trade.closedAt, period);
    const row = rows.get(key) ?? { key, pnl: 0, trades: 0, wins: 0, losses: 0, fees: 0, cumulative: 0 };
    row.pnl += trade.pnlUsd;
    row.trades += 1;
    row.wins += isWin(trade) ? 1 : 0;
    row.losses += isLoss(trade) ? 1 : 0;
    row.fees += trade.feesUsd;
    rows.set(key, row);
  }
  let running = 0;
  return [...rows.values()].sort((a, b) => a.key.localeCompare(b.key)).map(row => ({ ...row, cumulative: (running += row.pnl) }));
};

export interface EquityPoint { time: number; cumulative: number; drawdown: number; pnl: number }
export const equityCurve = (trades: ClosedTrade[]): EquityPoint[] => {
  let running = 0, peak = 0;
  return [...trades].sort((a, b) => a.closedAt.localeCompare(b.closedAt)).map(trade => {
    running += trade.pnlUsd;
    peak = Math.max(peak, running);
    return { time: Date.parse(trade.closedAt), cumulative: running, drawdown: running - peak, pnl: trade.pnlUsd };
  });
};

export interface GroupRow { key: string; label: string; trades: number; wins: number; losses: number; pnl: number; fees: number; volume: number; winRate?: number; avgReturn?: number }
const group = (trades: ClosedTrade[], keyOf: (trade: ClosedTrade) => string | undefined, labelOf: (key: string) => string = key => key): GroupRow[] => {
  const rows = new Map<string, ClosedTrade[]>();
  for (const trade of trades) {
    const key = keyOf(trade);
    if (key === undefined) continue;
    rows.set(key, [...(rows.get(key) || []), trade]);
  }
  return [...rows.entries()].map(([key, list]) => {
    const wins = list.filter(isWin).length, losses = list.filter(isLoss).length;
    return {
      key, label: labelOf(key), trades: list.length, wins, losses, pnl: sum(list.map(t => t.pnlUsd)), fees: sum(list.map(t => t.feesUsd)), volume: sum(list.map(t => t.costUsd)),
      winRate: wins + losses ? wins / (wins + losses) : undefined, avgReturn: mean(list.map(t => t.returnPct).filter((r): r is number => r !== undefined)),
    };
  });
};

export const byAsset = (trades: ClosedTrade[]) => group(trades, t => t.asset).sort((a, b) => b.pnl - a.pnl);
export const bySide = (trades: ClosedTrade[]) => group(trades, t => t.side, key => (key === 'long' ? 'Long' : 'Short'));
export const bySource = (trades: ClosedTrade[], labelOf: (id: string) => string) => group(trades, t => t.sourceId, labelOf).sort((a, b) => b.pnl - a.pnl);

export const HOLD_BUCKETS = [
  { key: 'scalp', label: 'Under 1 hour', max: HOUR },
  { key: 'day', label: '1 – 24 hours', max: DAY },
  { key: 'swing', label: '1 – 7 days', max: 7 * DAY },
  { key: 'weeks', label: '1 – 4 weeks', max: 28 * DAY },
  { key: 'months', label: '1 – 6 months', max: 182 * DAY },
  { key: 'long', label: 'Over 6 months', max: Infinity },
] as const;
export const byHold = (trades: ClosedTrade[]) => {
  const rows = group(trades, t => (t.holdMs === undefined ? undefined : HOLD_BUCKETS.find(b => t.holdMs! < b.max)!.key), key => HOLD_BUCKETS.find(b => b.key === key)!.label);
  return HOLD_BUCKETS.map(b => rows.find(r => r.key === b.key)).filter((r): r is GroupRow => !!r);
};

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const byWeekday = (trades: ClosedTrade[]) => {
  const rows = group(trades, t => String((new Date(t.closedAt).getDay() + 6) % 7), key => WEEKDAYS[Number(key)]);
  return WEEKDAYS.map((label, i) => rows.find(r => r.key === String(i)) ?? { key: String(i), label, trades: 0, wins: 0, losses: 0, pnl: 0, fees: 0, volume: 0 });
};

// Win rate and average result over the last `window` trades, at each trade.
export const rollingWinRate = (trades: ClosedTrade[], window = 20) => {
  const sorted = [...trades].sort((a, b) => a.closedAt.localeCompare(b.closedAt));
  const size = Math.min(window, Math.max(5, Math.floor(sorted.length / 2)));
  const points: Array<{ time: number; winRate: number; avgPnl: number }> = [];
  for (let i = size - 1; i < sorted.length; i++) {
    const slice = sorted.slice(i - size + 1, i + 1);
    const wins = slice.filter(isWin).length, decided = wins + slice.filter(isLoss).length;
    points.push({ time: Date.parse(sorted[i].closedAt), winRate: decided ? wins / decided : 0, avgPnl: sum(slice.map(t => t.pnlUsd)) / slice.length });
  }
  return { size, points };
};

// The last `days` against the `days` before them.
export const compareWindows = (trades: ClosedTrade[], now: number, days: number) => {
  const recent = trades.filter(t => Date.parse(t.closedAt) > now - days * DAY);
  const previous = trades.filter(t => { const at = Date.parse(t.closedAt); return at <= now - days * DAY && at > now - 2 * days * DAY; });
  return { days, recent: tradeStats(recent), previous: tradeStats(previous) };
};

// ------------------------------------------------------------------------------------- insights

export interface Insight { tone: 'good' | 'bad' | 'neutral'; title: string; detail: string }

const money = (value: number) => `${value < 0 ? '−' : ''}$${Math.abs(value).toLocaleString(undefined, { maximumFractionDigits: Math.abs(value) >= 100 ? 0 : 2 })}`;
const signed = (value: number) => `${value > 0 ? '+' : ''}${money(value)}`;
const percent = (value: number) => `${value < 0 ? '−' : ''}${Math.abs(Math.round(value * 100))}%`;
export const duration = (ms: number) => {
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / 60_000))} min`;
  if (ms < DAY) return `${(ms / HOUR).toFixed(ms < 10 * HOUR ? 1 : 0)} h`;
  if (ms < 60 * DAY) return `${(ms / DAY).toFixed(ms < 10 * DAY ? 1 : 0)} d`;
  return `${(ms / (30.4 * DAY)).toFixed(1)} mo`;
};

// A trader's read of the numbers: what's working, what isn't, and what changed lately.
export const tradeInsights = (trades: ClosedTrade[], open: OpenPosition[], now: number): Insight[] => {
  const s = tradeStats(trades);
  const out: Insight[] = [];
  if (s.count < 3) return out;

  // Edge.
  if (s.profitFactor !== undefined && s.expectancy !== undefined) {
    if (s.net > 0 && s.profitFactor >= 1.5) out.push({ tone: 'good', title: `A real edge: profit factor ${s.profitFactor.toFixed(2)}`, detail: `Every $1 lost has come back as $${s.profitFactor.toFixed(2)} won - ${signed(s.expectancy)} per trade on average over ${s.count} trades.` });
    else if (s.net > 0) out.push({ tone: 'neutral', title: `Profitable, but thin: profit factor ${s.profitFactor.toFixed(2)}`, detail: `${signed(s.expectancy)} per trade. Below 1.5 a few bad trades or higher fees can wipe it out.` });
    else out.push({ tone: 'bad', title: `Losing overall: profit factor ${s.profitFactor.toFixed(2)}`, detail: `${signed(s.expectancy)} per trade on average. Losses (${money(s.grossLoss)}) outweigh wins (${money(s.grossWin)}).` });
  } else if (s.losses === 0 && s.wins > 0) out.push({ tone: 'good', title: 'No losing trades yet', detail: `${s.wins} wins for ${signed(s.net)}. A stop-loss plan matters most before the first big loss, not after.` });

  // Win rate against what the payoff needs.
  if (s.winRate !== undefined && s.breakEvenWinRate !== undefined && s.payoff !== undefined) {
    const margin = s.winRate - s.breakEvenWinRate;
    out.push({
      tone: margin > 0.05 ? 'good' : margin < 0 ? 'bad' : 'neutral',
      title: `Win rate ${percent(s.winRate)} vs ${percent(s.breakEvenWinRate)} needed`,
      detail: `An average win is ${s.payoff.toFixed(2)}× an average loss, so you break even winning ${percent(s.breakEvenWinRate)} of trades. ${margin >= 0 ? `You're ${Math.round(margin * 100)} points above that.` : `You're ${Math.round(-margin * 100)} points short - win more often, or let winners grow bigger than losers.`}`,
    });
  }

  // Holding losers longer than winners (the disposition effect).
  if (s.avgHoldWin && s.avgHoldLoss && s.wins >= 3 && s.losses >= 3) {
    const ratio = s.avgHoldLoss / s.avgHoldWin;
    if (ratio >= 1.5) out.push({ tone: 'bad', title: `Losers held ${ratio.toFixed(1)}× longer than winners`, detail: `Winners are closed after ${duration(s.avgHoldWin)}, losers after ${duration(s.avgHoldLoss)}: quick to take profit, slow to cut a loss. A stop set before entering takes the decision out of the moment.` });
    else if (ratio <= 0.67) out.push({ tone: 'good', title: 'You cut losers fast and let winners run', detail: `Losers are closed after ${duration(s.avgHoldLoss)}, winners held ${duration(s.avgHoldWin)}.` });
  }

  // One trade doing the damage.
  if (s.worst && isLoss(s.worst) && s.grossWin > 0 && -s.worst.pnlUsd >= 0.3 * s.grossWin) {
    out.push({ tone: 'bad', title: `One trade erased ${percent(-s.worst.pnlUsd / s.grossWin)} of your gains`, detail: `${s.worst.asset} ${s.worst.market === 'futures' ? `${s.worst.side} ` : ''}closed ${new Date(s.worst.closedAt).toLocaleDateString()} for ${signed(s.worst.pnlUsd)}. Capping the loss on any one trade keeps a single mistake from costing the month.` });
  }
  if (s.best && isWin(s.best) && s.net > 0 && s.best.pnlUsd >= 0.5 * s.net && s.count >= 8) {
    out.push({ tone: 'neutral', title: `${percent(s.best.pnlUsd / s.net)} of the profit came from one trade`, detail: `${s.best.asset} for ${signed(s.best.pnlUsd)}. Without it the result is ${signed(s.net - s.best.pnlUsd)} - worth knowing before sizing up.` });
  }

  // Long vs short.
  const sides = bySide(trades);
  const long = sides.find(r => r.key === 'long'), short = sides.find(r => r.key === 'short');
  if (long && short && long.trades >= 3 && short.trades >= 3) {
    const [better, worse] = long.pnl >= short.pnl ? [long, short] : [short, long];
    out.push({
      tone: worse.pnl < 0 ? 'bad' : 'neutral',
      title: `${better.label}s ${signed(better.pnl)}, ${worse.label.toLowerCase()}s ${signed(worse.pnl)}`,
      detail: `${better.label}: ${better.trades} trades, ${percent(better.winRate ?? 0)} won. ${worse.label}: ${worse.trades} trades, ${percent(worse.winRate ?? 0)} won.${worse.pnl < 0 ? ` Your edge is on the ${better.label.toLowerCase()} side.` : ''}`,
    });
  }

  // Coins.
  const assets = byAsset(trades);
  const topWinner = assets[0], topLoser = assets[assets.length - 1];
  if (assets.length >= 2 && topWinner.pnl > 0 && s.grossWin > 0) out.push({ tone: 'good', title: `Best coin: ${topWinner.label} ${signed(topWinner.pnl)}`, detail: `${topWinner.trades} trades, ${percent(topWinner.winRate ?? 0)} won.` });
  if (assets.length >= 2 && topLoser.pnl < 0) out.push({ tone: 'bad', title: `Worst coin: ${topLoser.label} ${signed(topLoser.pnl)}`, detail: `${topLoser.trades} trades, ${percent(topLoser.winRate ?? 0)} won.${topLoser.trades >= 3 ? ' Consider leaving it alone, or trading it smaller.' : ''}` });

  // Holding time.
  const holds = byHold(trades).filter(r => r.trades >= 3);
  if (holds.length >= 2) {
    const best = [...holds].sort((a, b) => b.pnl - a.pnl)[0], worst = [...holds].sort((a, b) => a.pnl - b.pnl)[0];
    if (best.pnl > 0 && worst.pnl < 0) out.push({ tone: 'neutral', title: `Best held ${best.label.toLowerCase()}, worst ${worst.label.toLowerCase()}`, detail: `${best.label}: ${signed(best.pnl)} over ${best.trades} trades. ${worst.label}: ${signed(worst.pnl)} over ${worst.trades}. Trade the timeframe that pays.` });
  }

  // Costs.
  const costs = s.fees - Math.min(0, s.funding);
  if (s.grossWin > 0 && costs >= 0.2 * s.grossWin) out.push({ tone: 'bad', title: `Costs take ${percent(costs / s.grossWin)} of your gross wins`, detail: `${money(s.fees)} in fees${s.funding ? ` and ${signed(s.funding)} in funding` : ''}. Fewer, larger trades, maker orders or a fee discount (BNB) would keep more of it.` });

  // Recent form.
  const month = compareWindows(trades, now, 30);
  if (month.recent.count >= 3 && month.previous.count >= 3) {
    const { recent, previous } = month;
    const better = (recent.expectancy ?? 0) > (previous.expectancy ?? 0);
    out.push({
      tone: better ? 'good' : recent.net < 0 ? 'bad' : 'neutral',
      title: `Last 30 days ${better ? 'better' : 'worse'} than the 30 before`,
      detail: `${recent.count} trades for ${signed(recent.net)} (${percent(recent.winRate ?? 0)} won) against ${previous.count} for ${signed(previous.net)} (${percent(previous.winRate ?? 0)} won).${recent.count >= 1.5 * previous.count && !better ? ' More trades with worse results can be a sign of overtrading.' : ''}`,
    });
  }
  if (s.streak.kind === 'loss' && s.streak.count >= 3) out.push({ tone: 'bad', title: `${s.streak.count} losses in a row`, detail: `Your longest losing run is ${s.maxLossStreak}. Many traders halve their size after three straight losses until a win resets it.` });
  if (s.currentDrawdown > 0 && s.maxDrawdown.amount > 0 && s.currentDrawdown >= 0.5 * s.maxDrawdown.amount) out.push({ tone: 'bad', title: `${money(s.currentDrawdown)} below your best`, detail: `Your running total peaked ${s.maxDrawdown.peakAt ? `on ${new Date(s.maxDrawdown.peakAt).toLocaleDateString()}` : 'earlier'}; the deepest drop so far was ${money(s.maxDrawdown.amount)}.` });

  // Positions still open.
  const bags = open.filter(p => p.unrealizedUsd !== undefined && p.costUsd > 0 && p.unrealizedUsd / p.costUsd <= -0.3).sort((a, b) => a.unrealizedUsd! - b.unrealizedUsd!);
  if (bags.length) out.push({ tone: 'bad', title: `${bags.length} open position${bags.length === 1 ? '' : 's'} down 30% or more`, detail: `${bags.slice(0, 3).map(p => `${p.asset} ${percent(p.unrealizedUsd! / p.costUsd)} (${signed(p.unrealizedUsd!)})`).join(', ')}. An unrealised loss is still a loss - decide whether you'd buy it again today.` });
  return out;
};
