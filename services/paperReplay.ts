import { closeLot, type Bar, type Method, type PaperClosed, type PaperLot, type Snapshot } from './paperTrading';

// Replay: trade a real past chart one day at a time without seeing the future. You decide on a
// day's close; orders fill at the NEXT day's open (as the backtest lab does), and stops / targets
// are checked against each new day's range. One position at a time, shares only, its own cash.

export type ReplayOrder =
  | { type: 'buy'; qty: number; stop?: number; target?: number; method?: Method; setup?: string; note?: string }
  | { type: 'sell' };

export interface ReplayState {
  v: 1; symbol: string; name?: string;
  startT: number; cursorT: number;
  startCash: number; cash: number; fee: number;
  position?: PaperLot;
  equity: Snapshot[];
  hidden: boolean; // blind mode: no dates shown
  ended?: boolean;
}

export const cursorIndex = (state: Pick<ReplayState, 'cursorT'>, bars: readonly Bar[]) => {
  let index = -1;
  for (let i = 0; i < bars.length && bars[i].timestamp <= state.cursorT; i++) index = i;
  return index;
};

export function startReplay(input: { symbol: string; name?: string; bars: readonly Bar[]; startIndex: number; cash: number; fee?: number; hidden?: boolean }): ReplayState {
  const bar = input.bars[input.startIndex];
  if (!bar) throw new Error('That start date is outside the price history.');
  if (!(input.cash > 0)) throw new Error('Starting cash must be above 0.');
  return { v: 1, symbol: input.symbol, name: input.name, startT: bar.timestamp, cursorT: bar.timestamp, startCash: input.cash, cash: input.cash, fee: input.fee ?? 0, equity: [{ t: bar.timestamp, equity: input.cash }], hidden: input.hidden ?? true };
}

const lotId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const replayEquity = (state: ReplayState, bars: readonly Bar[]) => state.cash + (state.position ? state.position.qty * bars[cursorIndex(state, bars)].close : 0);

// Move one day forward, filling `order` at that day's open first.
export function step(state: ReplayState, bars: readonly Bar[], order?: ReplayOrder): { state: ReplayState; closed: PaperClosed[]; messages: string[] } {
  const i = cursorIndex(state, bars) + 1;
  if (state.ended || i >= bars.length) return { state: { ...state, ended: true }, closed: [], messages: ['No more history: the replay has reached today.'] };
  const bar = bars[i];
  let { cash, position } = state;
  const closed: PaperClosed[] = [];
  const messages: string[] = [];
  if (order?.type === 'sell' && position) {
    const done = closeLot(position, state.fee, { price: bar.open, at: bar.timestamp, reason: 'manual' });
    cash += done.proceeds; position = undefined; closed.push(done.closed);
  }
  if (order?.type === 'buy' && !position) {
    const price = bar.open;
    if (order.stop !== undefined && order.stop >= price) messages.push(`The price opened at ${price.toFixed(2)}, already at or below your stop: order cancelled.`);
    else if (order.target !== undefined && order.target <= price) messages.push(`The price opened at ${price.toFixed(2)}, already past your target: order cancelled.`);
    else {
      const affordable = Math.floor(((cash - state.fee) / price) * 1000) / 1000;
      const qty = Math.min(order.qty, affordable);
      if (!(qty > 0)) messages.push('Not enough cash for that order.');
      else {
        if (qty < order.qty) messages.push(`The open was higher than the last close, so only ${qty} shares fitted your cash.`);
        const perUnit = order.stop !== undefined ? price - order.stop : undefined;
        position = {
          id: lotId(), symbol: state.symbol, name: state.name, kind: 'stock', qty, entry: price, entryFee: state.fee, openedAt: bar.timestamp,
          stop: order.stop, target: order.target, method: order.method, setup: order.setup, note: order.note?.trim() || undefined, mode: 'replay',
          riskPct: perUnit !== undefined ? (qty * perUnit + state.fee) / cash : undefined,
        };
        cash -= qty * price + state.fee;
      }
    }
  }
  if (position) {
    // Gap through a level fills at the open; inside the day, the stop is assumed to come first.
    const hit = position.stop !== undefined && bar.low <= position.stop ? { price: Math.min(bar.open, position.stop), reason: 'stop' as const }
      : position.target !== undefined && bar.high >= position.target ? { price: Math.max(bar.open, position.target), reason: 'target' as const } : undefined;
    if (hit) {
      const done = closeLot(position, state.fee, { price: hit.price, at: bar.timestamp, reason: hit.reason });
      cash += done.proceeds; position = undefined; closed.push(done.closed);
      messages.push(`${hit.reason === 'stop' ? 'Stop' : 'Target'} hit at ${hit.price.toFixed(2)}.`);
    }
  }
  const equity = cash + (position ? position.qty * bar.close : 0);
  return { state: { ...state, cash, position, cursorT: bar.timestamp, equity: [...state.equity, { t: bar.timestamp, equity }] }, closed, messages };
}

// End the session: an open position is sold at the latest close.
export function endReplay(state: ReplayState, bars: readonly Bar[]): { state: ReplayState; closed: PaperClosed[] } {
  const bar = bars[cursorIndex(state, bars)];
  if (!state.position || !bar) return { state: { ...state, ended: true }, closed: [] };
  const done = closeLot(state.position, state.fee, { price: bar.close, at: bar.timestamp, reason: 'end' });
  return { state: { ...state, cash: state.cash + done.proceeds, position: undefined, ended: true }, closed: [done.closed] };
}

export function replaySummary(state: ReplayState, bars: readonly Bar[]) {
  const start = bars[cursorIndex({ cursorT: state.startT }, bars)];
  const now = bars[cursorIndex(state, bars)];
  const equity = state.equity[state.equity.length - 1]?.equity ?? state.startCash;
  return { days: state.equity.length - 1, equity, ret: equity / state.startCash - 1, buyHold: start && now ? now.close / start.close - 1 : undefined };
}

export const REPLAY_KEY = 'subtrack.paper.replay.v1';
export function parseReplay(raw: string | null): ReplayState | undefined {
  try {
    const s = JSON.parse(raw || '');
    if (s?.v !== 1 || typeof s.symbol !== 'string' || !Number.isFinite(s.cursorT) || !Number.isFinite(s.cash) || !Array.isArray(s.equity)) return undefined;
    return s as ReplayState;
  } catch { return undefined; }
}
