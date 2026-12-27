// Paper trading: a pretend US-dollar account to practise what the Learn tab teaches, on today's
// market (live) or on real past charts replayed one day at a time (replay). Every buy is its own
// lot with an optional stop and target, tagged with the method and setup behind it, so the
// scorecard can show which skills work and whether you're ready to trade real money.
// Long only: shares (fractional allowed) or bought calls / puts. Pure functions.

export type Method = 'technical' | 'candles' | 'options' | 'fundamentals' | 'quant';
export const METHODS: Array<{ id: Method; label: string; setups: string[] }> = [
  { id: 'technical', label: 'Technical', setups: ['MACD bullish cross', 'RSI dip in uptrend', 'Bollinger lower-band bounce', 'Bollinger squeeze breakout', 'Moving-average trend', 'Support bounce', 'Resistance breakout', 'Fibonacci pullback'] },
  { id: 'candles', label: 'Candlesticks', setups: ['Hammer', 'Bullish engulfing', 'Morning star', 'Piercing line', 'Three white soldiers', 'Tweezer bottom', 'Other pattern'] },
  { id: 'options', label: 'Options', setups: ['Call on a bullish setup', 'Put on a bearish setup', 'Call before earnings', 'Put as a hedge'] },
  { id: 'fundamentals', label: 'Fundamentals', setups: ['Below DCF value', 'Cheap on P/E vs peers', 'Quality at fair price', 'Earnings beat', 'Dividend value'] },
  { id: 'quant', label: 'Quant', setups: ['SMA crossover rule', 'MACD rule', 'Momentum rule', 'Channel breakout rule', 'RSI pullback rule', 'Bollinger bounce rule', 'Coach plan'] },
];
export const methodLabel = (id?: Method) => METHODS.find(m => m.id === id)?.label ?? 'Untagged';

export type Instrument = 'stock' | 'call' | 'put';
export type Mode = 'live' | 'replay';
export type ExitReason = 'manual' | 'stop' | 'target' | 'expiry' | 'end';
export const multiplier = (kind: Instrument) => (kind === 'stock' ? 1 : 100);

interface TradeTags { method?: Method; setup?: string; note?: string; mode: Mode }
export interface PaperLot extends TradeTags {
  id: string; symbol: string; name?: string; kind: Instrument; strike?: number; expiry?: number;
  qty: number; entry: number; entryFee: number; openedAt: number;
  stop?: number; target?: number; riskPct?: number;
}
export interface PaperClosed extends TradeTags {
  id: string; symbol: string; name?: string; kind: Instrument; strike?: number; expiry?: number;
  qty: number; entry: number; exit: number; openedAt: number; closedAt: number;
  stop?: number; target?: number; riskPct?: number;
  pnl: number; returnPct: number; r?: number; reason: ExitReason;
}
export interface Snapshot { t: number; equity: number }
export interface PaperAccount { v: 1; startCash: number; cash: number; fee: number; createdAt: number; lots: PaperLot[]; closed: PaperClosed[]; snapshots: Snapshot[] }

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

export const newAccount = (startCash = 1_000, fee = 0, now = Date.now()): PaperAccount => {
  if (!(startCash > 0)) throw new Error('Starting cash must be above 0.');
  if (!(fee >= 0)) throw new Error('The fee can\'t be negative.');
  return { v: 1, startCash, cash: startCash, fee, createdAt: now, lots: [], closed: [], snapshots: [{ t: now, equity: startCash }] };
};

// The planned loss per unit: entry − stop, or for a bought option with no stop, the whole premium.
export const riskPerUnit = (lot: { kind: Instrument; entry: number; stop?: number }) =>
  lot.stop !== undefined && lot.stop < lot.entry ? lot.entry - lot.stop : lot.kind !== 'stock' ? lot.entry : undefined;

export interface BuyOrder {
  symbol: string; name?: string; kind?: Instrument; strike?: number; expiry?: number;
  qty: number; price: number; at?: number; stop?: number; target?: number;
  method?: Method; setup?: string; note?: string; mode?: Mode; equity?: number;
}

export function buy(account: PaperAccount, order: BuyOrder): PaperAccount {
  const kind = order.kind ?? 'stock';
  const { qty, price } = order;
  if (!(qty > 0) || !finite(qty)) throw new Error('Enter a quantity above 0.');
  if (kind !== 'stock' && !Number.isInteger(qty)) throw new Error('Options trade in whole contracts.');
  if (kind !== 'stock' && !(order.strike! > 0 && order.expiry! > 0)) throw new Error('An option needs a strike and an expiry.');
  if (!(price > 0)) throw new Error('No price to fill at.');
  if (order.stop !== undefined && !(order.stop >= 0 && order.stop < price)) throw new Error('A stop for a buy goes below the fill price.');
  if (order.target !== undefined && !(order.target > price)) throw new Error('A target for a buy goes above the fill price.');
  const mult = multiplier(kind);
  const cost = qty * price * mult + account.fee;
  if (cost > account.cash + 1e-6) throw new Error(`Not enough cash: this costs $${cost.toFixed(2)} and you have $${account.cash.toFixed(2)}.`);
  const perUnit = riskPerUnit({ kind, entry: price, stop: order.stop });
  const equity = order.equity ?? account.cash;
  const lot: PaperLot = {
    id: newId(), symbol: order.symbol.toUpperCase(), name: order.name, kind, strike: order.strike, expiry: order.expiry,
    qty, entry: price, entryFee: account.fee, openedAt: order.at ?? Date.now(), stop: order.stop, target: order.target,
    riskPct: perUnit !== undefined && equity > 0 ? (qty * mult * perUnit + account.fee) / equity : undefined,
    method: order.method, setup: order.setup, note: order.note?.trim() || undefined, mode: order.mode ?? 'live',
  };
  return { ...account, cash: account.cash - cost, lots: [...account.lots, lot] };
}

// Closes a lot (or part of it) at `price`, booking the trade. Works on a lot outside the account
// too (replay positions), via `closeLot`.
export function closeLot(lot: PaperLot, fee: number, fill: { price: number; qty?: number; at?: number; reason?: ExitReason }) {
  const qty = fill.qty ?? lot.qty;
  if (!(qty > 0) || qty > lot.qty + 1e-9) throw new Error(`You can sell up to ${lot.qty} of this position.`);
  if (!(fill.price >= 0)) throw new Error('No price to fill at.');
  const mult = multiplier(lot.kind);
  const share = qty / lot.qty;
  const entryFee = lot.entryFee * share;
  const pnl = qty * mult * (fill.price - lot.entry) - entryFee - fee;
  const perUnit = riskPerUnit(lot);
  const closed: PaperClosed = {
    id: newId(), symbol: lot.symbol, name: lot.name, kind: lot.kind, strike: lot.strike, expiry: lot.expiry,
    qty, entry: lot.entry, exit: fill.price, openedAt: lot.openedAt, closedAt: fill.at ?? Date.now(),
    stop: lot.stop, target: lot.target, riskPct: lot.riskPct, pnl, returnPct: pnl / (qty * mult * lot.entry + entryFee),
    r: perUnit ? (fill.price - lot.entry) / perUnit : undefined,
    reason: fill.reason ?? 'manual', method: lot.method, setup: lot.setup, note: lot.note, mode: lot.mode,
  };
  const rest = lot.qty - qty;
  return { closed, proceeds: qty * mult * fill.price - fee, rest: rest > 1e-9 ? { ...lot, qty: rest, entryFee: lot.entryFee - entryFee } : undefined };
}

export function sell(account: PaperAccount, lotId: string, fill: { price: number; qty?: number; at?: number; reason?: ExitReason }): PaperAccount {
  const lot = account.lots.find(l => l.id === lotId);
  if (!lot) throw new Error('That position is already closed.');
  const { closed, proceeds, rest } = closeLot(lot, account.fee, fill);
  const lots = rest ? account.lots.map(l => (l.id === lotId ? rest : l)) : account.lots.filter(l => l.id !== lotId);
  return { ...account, cash: account.cash + proceeds, lots, closed: [...account.closed, closed] };
}

// Did a stock lot's stop or target fill since it opened? Daily bars after the entry are checked in
// order; a gap through the level fills at the open. If one day touches both, the stop is assumed
// first (we can't see the order inside a day, and assuming the worse case keeps practice honest).
// The live price is checked last.
export interface Bar { timestamp: number; open: number; high: number; low: number; close: number }
export function exitHit(lot: Pick<PaperLot, 'openedAt' | 'stop' | 'target'>, bars: readonly Bar[], live?: { price: number; at: number }): { price: number; at: number; reason: ExitReason } | undefined {
  if (lot.stop === undefined && lot.target === undefined) return undefined;
  for (const bar of bars) {
    if (bar.timestamp <= lot.openedAt) continue;
    if (lot.stop !== undefined && bar.low <= lot.stop) return { price: Math.min(bar.open, lot.stop), at: bar.timestamp, reason: 'stop' };
    if (lot.target !== undefined && bar.high >= lot.target) return { price: Math.max(bar.open, lot.target), at: bar.timestamp, reason: 'target' };
  }
  if (live && live.at > lot.openedAt) {
    if (lot.stop !== undefined && live.price <= lot.stop) return { price: live.price, at: live.at, reason: 'stop' };
    if (lot.target !== undefined && live.price >= lot.target) return { price: live.price, at: live.at, reason: 'target' };
  }
  return undefined;
}

// Equity history for the chart: one point a day (the latest replaces that day's earlier one).
export function recordSnapshot(account: PaperAccount, equity: number, t = Date.now()): PaperAccount {
  const last = account.snapshots[account.snapshots.length - 1];
  const sameDay = last && new Date(last.t).toDateString() === new Date(t).toDateString();
  const snapshots = sameDay ? [...account.snapshots.slice(0, -1), { t, equity }] : [...account.snapshots, { t, equity }];
  return { ...account, snapshots: snapshots.slice(-2000) };
}

export const maxDrawdown = (values: readonly number[]) => {
  let peak = -Infinity, worst = 0;
  for (const v of values) { peak = Math.max(peak, v); if (peak > 0) worst = Math.min(worst, v / peak - 1); }
  return worst;
};

// value per unit of each open lot (share price or option premium); falls back to the entry.
export function accountValue(account: PaperAccount, unitValue: (lot: PaperLot) => number | undefined) {
  const live = account.lots.filter(l => l.mode === 'live');
  const value = (l: PaperLot) => l.qty * multiplier(l.kind) * (unitValue(l) ?? l.entry);
  const marketValue = live.reduce((s, l) => s + value(l), 0);
  const unrealised = live.reduce((s, l) => s + value(l) - l.qty * multiplier(l.kind) * l.entry - l.entryFee, 0);
  const equity = account.cash + marketValue;
  return { marketValue, unrealised, equity, totalReturn: equity / account.startCash - 1 };
}

export function tradeStats(closed: readonly PaperClosed[]) {
  const wins = closed.filter(c => c.pnl > 0), losses = closed.filter(c => c.pnl <= 0);
  const won = wins.reduce((s, c) => s + c.pnl, 0), lost = -losses.reduce((s, c) => s + c.pnl, 0);
  const net = won - lost;
  const withR = closed.filter(c => c.r !== undefined);
  const losingR = withR.filter(c => c.r! < 0);
  const sized = closed.filter(c => c.riskPct !== undefined);
  return {
    trades: closed.length, wins: wins.length, losses: losses.length, net,
    winRate: closed.length ? wins.length / closed.length : undefined,
    avgWin: wins.length ? won / wins.length : undefined,
    avgLoss: losses.length ? -lost / losses.length : undefined,
    profitFactor: lost > 0 ? won / lost : won > 0 ? Infinity : undefined,
    expectancy: closed.length ? net / closed.length : undefined,
    avgR: withR.length ? withR.reduce((s, c) => s + c.r!, 0) / withR.length : undefined,
    avgLossR: losingR.length ? losingR.reduce((s, c) => s + c.r!, 0) / losingR.length : undefined,
    worstR: withR.length ? Math.min(...withR.map(c => c.r!)) : undefined,
    planned: closed.length ? withR.length / closed.length : undefined,
    withinRisk: sized.length ? sized.filter(c => c.riskPct! <= 0.02 + 1e-9).length / closed.length : closed.length ? 0 : undefined,
    biggestWinShare: net > 0 && wins.length ? Math.max(...wins.map(c => c.pnl)) / net : undefined,
  };
}

export function methodBreakdown(closed: readonly PaperClosed[]) {
  const groups = [...METHODS.map(m => m.id as Method | undefined), undefined];
  return groups.map(method => {
    const list = closed.filter(c => c.method === method);
    const stats = tradeStats(list);
    const setups = new Map<string, PaperClosed[]>();
    list.forEach(c => { if (c.setup) setups.set(c.setup, [...(setups.get(c.setup) ?? []), c]); });
    const bestSetup = [...setups.entries()].map(([setup, l]) => ({ setup, trades: l.length, net: l.reduce((s, c) => s + c.pnl, 0) })).sort((a, b) => b.net - a.net)[0];
    return { method, label: methodLabel(method), live: list.filter(c => c.mode === 'live').length, replay: list.filter(c => c.mode === 'replay').length, ...stats, bestSetup };
  }).filter(row => row.trades > 0);
}

// ------------------------------------------------------------------------------------ readiness

export interface Knowledge { quizzesPassed: number; quizzesTotal: number; lessonsRead: number }
export interface Check { id: string; label: string; detail: string; pass: boolean; progress: number }

// Ten checks, all on live paper trades except practice volume. They follow common professional
// advice: enough trades to judge, a positive edge in R, stops always set and respected, small risk
// per trade, a survivable drawdown, and results that don't hang on one lucky trade.
const r2 = (r: number) => `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(2)}R`;

export function readiness(account: PaperAccount, knowledge: Knowledge): { checks: Check[]; passed: number; verdict: 'ready' | 'close' | 'not-yet' } {
  const live = account.closed.filter(c => c.mode === 'live').sort((a, b) => a.closedAt - b.closedAt);
  const replay = account.closed.filter(c => c.mode === 'replay');
  const s = tradeStats(live);
  const recent = tradeStats(live.slice(-10));
  const dd = maxDrawdown(account.snapshots.map(p => p.equity));
  const frac = (n: number, of: number) => Math.max(0, Math.min(1, of ? n / of : 0));
  const hasSample = live.length >= 10;
  const checks: Check[] = [
    { id: 'knowledge', label: 'Know the material', detail: `${knowledge.quizzesPassed} of ${knowledge.quizzesTotal} Learn quizzes passed with 80%+ · ${knowledge.lessonsRead} lessons learned`, pass: knowledge.quizzesPassed >= knowledge.quizzesTotal, progress: frac(knowledge.quizzesPassed, knowledge.quizzesTotal) },
    { id: 'practice', label: 'Practise on past charts', detail: `${replay.length} of 20 replay trades`, pass: replay.length >= 20, progress: frac(replay.length, 20) },
    { id: 'sample', label: 'Enough live paper trades to judge', detail: `${live.length} of 30 closed live trades`, pass: live.length >= 30, progress: frac(live.length, 30) },
    { id: 'edge', label: 'A positive edge', detail: s.avgR === undefined ? 'Average R appears once trades have stops' : `Average ${r2(s.avgR)} per trade (need +0.20R)`, pass: hasSample && (s.avgR ?? -1) >= 0.2 && (s.expectancy ?? -1) > 0, progress: s.avgR === undefined ? 0 : frac(s.avgR, 0.2) },
    { id: 'profit-factor', label: 'Wins outweigh losses', detail: s.profitFactor === undefined ? 'No closed trades yet' : `Profit factor ${Number.isFinite(s.profitFactor) ? s.profitFactor.toFixed(2) : '∞'} (need 1.30)`, pass: hasSample && (s.profitFactor ?? 0) >= 1.3, progress: frac(s.profitFactor ?? 0, 1.3) },
    { id: 'stops', label: 'Always set a stop', detail: s.planned === undefined ? 'No closed trades yet' : `${Math.round(s.planned * 100)}% of trades had a stop or defined risk (need 90%)`, pass: hasSample && (s.planned ?? 0) >= 0.9, progress: frac(s.planned ?? 0, 0.9) },
    { id: 'risk', label: 'Risk 2% or less per trade', detail: s.withinRisk === undefined ? 'No closed trades yet' : `${Math.round(s.withinRisk * 100)}% of trades risked 2% or less (need 90%)`, pass: hasSample && (s.withinRisk ?? 0) >= 0.9, progress: frac(s.withinRisk ?? 0, 0.9) },
    { id: 'discipline', label: 'Respect your stops', detail: s.worstR === undefined ? 'No losing trades with a stop yet' : `Average loss ${s.avgLossR === undefined ? '—' : r2(s.avgLossR)}, worst ${r2(s.worstR)} (need average no worse than −1.2R and none past −2R)`, pass: hasSample && (s.avgLossR ?? 0) >= -1.2 && (s.worstR ?? 0) >= -2, progress: hasSample ? ((s.avgLossR ?? 0) >= -1.2 ? 0.5 : 0) + ((s.worstR ?? 0) >= -2 ? 0.5 : 0) : 0 },
    { id: 'drawdown', label: 'Survivable drawdown', detail: `Worst fall in account value ${Math.round(-dd * 100)}% (need 20% or less)`, pass: hasSample && dd >= -0.2, progress: hasSample ? (dd >= -0.2 ? 1 : frac(0.2, -dd)) : 0 },
    { id: 'consistency', label: 'Consistent, not lucky', detail: live.length < 10 ? 'Needs 10 live trades' : `Last 10 trades ${(recent.expectancy ?? 0) >= 0 ? 'profitable' : 'losing'}${s.biggestWinShare !== undefined ? `; biggest win is ${Math.round(s.biggestWinShare * 100)}% of net profit (need under 50%)` : ''}`, pass: hasSample && (recent.expectancy ?? -1) > 0 && s.biggestWinShare !== undefined && s.biggestWinShare < 0.5, progress: hasSample ? ((recent.expectancy ?? -1) > 0 ? 0.5 : 0) + (s.biggestWinShare !== undefined && s.biggestWinShare < 0.5 ? 0.5 : 0) : 0 },
  ];
  const passed = checks.filter(c => c.pass).length;
  const core = ['sample', 'edge', 'stops', 'discipline'].every(id => checks.find(c => c.id === id)!.pass);
  return { checks, passed, verdict: passed === checks.length ? 'ready' : core && passed >= 7 ? 'close' : 'not-yet' };
}

// ----------------------------------------------------------------------------------------- sizing

// A plan sized by risk: stop `atrMult` ATRs under the entry, target `reward` × the risk above it,
// and as many shares as lose `riskPct` of equity at the stop (capped by cash). Small accounts get
// fractional shares (to 3 decimals) when whole shares can't fit the risk.
export function tradePlan(input: { price: number; atr: number; equity: number; cash: number; riskPct?: number; atrMult?: number; reward?: number; fee?: number }) {
  const { price, atr, equity, cash, riskPct = 1, atrMult = 2, reward = 2, fee = 0 } = input;
  if (!(price > 0 && atr > 0)) return undefined;
  const stop = Math.max(0.01, price - atrMult * atr);
  const perShare = price - stop;
  const target = price + reward * perShare;
  const budget = equity * (riskPct / 100);
  const byRisk = budget / perShare;
  const byCash = Math.max(0, cash - fee) / price;
  const raw = Math.min(byRisk, byCash);
  const shares = raw >= 10 ? Math.floor(raw) : Math.floor(raw * 1000) / 1000;
  return { entry: price, stop, target, perShare, shares, fractional: !Number.isInteger(shares), cappedByCash: byCash < byRisk, risk: shares * perShare, positionValue: shares * price };
}

// ---------------------------------------------------------------------------------------- storage

export const PAPER_KEY = 'subtrack.paper.v1';
export function parseAccount(raw: string | null): PaperAccount | undefined {
  try {
    const a = JSON.parse(raw || '');
    if (a?.v !== 1 || !finite(a.startCash) || !finite(a.cash) || !Array.isArray(a.lots) || !Array.isArray(a.closed)) return undefined;
    const kind = (k: unknown): Instrument => (k === 'call' || k === 'put' ? k : 'stock');
    const mode = (m: unknown): Mode => (m === 'replay' ? 'replay' : 'live');
    const lots = (a.lots as PaperLot[]).filter(l => typeof l.symbol === 'string' && finite(l.qty) && finite(l.entry) && finite(l.openedAt))
      .map(l => ({ ...l, kind: kind(l.kind), mode: mode(l.mode), entryFee: finite(l.entryFee) ? l.entryFee : 0 }));
    const closed = (a.closed as PaperClosed[]).filter(c => typeof c.symbol === 'string' && finite(c.pnl) && finite(c.closedAt))
      .map(c => ({ ...c, kind: kind(c.kind), mode: mode(c.mode) }));
    const snapshots = Array.isArray(a.snapshots) ? (a.snapshots as Snapshot[]).filter(p => finite(p.t) && finite(p.equity)) : [];
    return { v: 1, startCash: a.startCash, cash: a.cash, fee: finite(a.fee) ? a.fee : 0, createdAt: finite(a.createdAt) ? a.createdAt : Date.now(), lots, closed, snapshots };
  } catch { return undefined; }
}
