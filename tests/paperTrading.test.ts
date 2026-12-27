import test from 'node:test';
import assert from 'node:assert/strict';
import { accountValue, buy, exitHit, maxDrawdown, methodBreakdown, newAccount, parseAccount, readiness, recordSnapshot, sell, tradePlan, tradeStats, type PaperAccount, type PaperClosed } from '../services/paperTrading';
import { endReplay, replaySummary, startReplay, step } from '../services/paperReplay';

const near = (actual: number | undefined, expected: number, tolerance = 1e-6, message = '') =>
  assert.ok(actual !== undefined && Math.abs(actual - expected) <= tolerance, `${message} expected ${expected}, got ${actual}`);
const DAY = 86_400_000;

test('paper account: $1,000 default, fractional shares, partial sell with fees, R and risk %', () => {
  assert.equal(newAccount().startCash, 1000);
  let acc = newAccount(10_000, 1, 0);
  acc = buy(acc, { symbol: 'aapl', qty: 10, price: 100, at: 1, stop: 95, target: 110, method: 'technical', setup: 'MACD bullish cross', equity: 10_000 });
  near(acc.cash, 10_000 - 1000 - 1);
  const lot = acc.lots[0];
  assert.equal(lot.symbol, 'AAPL'); assert.equal(lot.mode, 'live'); assert.equal(lot.kind, 'stock');
  near(lot.riskPct!, (10 * 5 + 1) / 10_000, 1e-12, 'risk includes the fee');
  assert.throws(() => buy(acc, { symbol: 'X', qty: 1000, price: 100 }), /Not enough cash/);
  assert.throws(() => buy(acc, { symbol: 'X', qty: 1, price: 100, stop: 101 }), /below the fill/);
  acc = buy(acc, { symbol: 'TSLA', qty: 0.25, price: 200 }); // fractional shares are fine
  assert.equal(acc.lots[1].riskPct, undefined, 'no stop, no defined risk');
  acc = sell(acc, lot.id, { price: 110, qty: 4, at: 2, reason: 'target' });
  near(acc.closed[0].pnl, 4 * 10 - 0.4 - 1); near(acc.closed[0].r!, 2);
  assert.equal(acc.closed[0].method, 'technical');
  acc = sell(acc, lot.id, { price: 95, at: 3, reason: 'stop' });
  near(acc.closed[1].pnl, 6 * -5 - 0.6 - 1); near(acc.closed[1].r!, -1);
  const v = accountValue(acc, l => (l.symbol === 'TSLA' ? 220 : undefined));
  near(v.marketValue, 55); near(v.unrealised, 5 - 1);
  assert.deepEqual(parseAccount(JSON.stringify(acc)), JSON.parse(JSON.stringify(acc)));
  assert.equal(parseAccount('{"v":2}'), undefined);
});

test('options: whole contracts × 100, the premium is the risk when there is no stop', () => {
  let acc = newAccount(1000, 0, 0);
  assert.throws(() => buy(acc, { symbol: 'SPY', kind: 'call', strike: 500, expiry: 9, qty: 1.5, price: 2 }), /whole contracts/);
  assert.throws(() => buy(acc, { symbol: 'SPY', kind: 'call', qty: 1, price: 2 }), /strike and an expiry/);
  acc = buy(acc, { symbol: 'SPY', kind: 'call', strike: 500, expiry: 9, qty: 2, price: 3, equity: 1000 });
  near(acc.cash, 400); near(acc.lots[0].riskPct!, 0.6, 1e-12, 'whole premium at risk');
  acc = sell(acc, acc.lots[0].id, { price: 4.5, reason: 'manual' });
  near(acc.closed[0].pnl, 300); near(acc.closed[0].r!, 0.5, 1e-12, '+1.5 on a 3.0 premium');
  near(acc.cash, 1300);
});

test('stops and targets: gaps fill at the open; a day touching both counts as the stop', () => {
  const lot = { openedAt: 10, stop: 95, target: 110 };
  const day = (t: number, open: number, high: number, low: number) => ({ timestamp: t, open, high, low, close: open });
  assert.equal(exitHit(lot, [day(5, 100, 100, 50), day(20, 100, 105, 96)]), undefined, 'bars before entry are ignored');
  assert.deepEqual(exitHit(lot, [day(20, 90, 92, 88)]), { price: 90, at: 20, reason: 'stop' });
  assert.deepEqual(exitHit(lot, [day(20, 112, 115, 111)]), { price: 112, at: 20, reason: 'target' });
  assert.equal(exitHit(lot, [day(20, 100, 111, 94)])?.reason, 'stop');
  assert.deepEqual(exitHit(lot, [], { price: 111, at: 30 }), { price: 111, at: 30, reason: 'target' });
});

test('trade plan: 2 ATR stop, 2R target, 1% risk; fractional shares for a small account', () => {
  const p = tradePlan({ price: 100, atr: 2.5, equity: 100_000, cash: 100_000 })!;
  near(p.stop, 95); near(p.target, 110); assert.equal(p.shares, 200); near(p.risk, 1000);
  const small = tradePlan({ price: 187.5, atr: 3, equity: 1000, cash: 1000 })!;
  assert.equal(small.shares, 1.666, '$10 risk ÷ $6 a share'); assert.equal(small.fractional, true);
  const capped = tradePlan({ price: 100, atr: 0.5, equity: 100_000, cash: 5_000 })!;
  assert.equal(capped.shares, 50); assert.equal(capped.cappedByCash, true);
});

test('snapshots keep one point a day; drawdown from the peak', () => {
  let acc = newAccount(1000, 0, Date.UTC(2026, 0, 1, 9));
  acc = recordSnapshot(acc, 1100, Date.UTC(2026, 0, 1, 15));
  acc = recordSnapshot(acc, 900, Date.UTC(2026, 0, 2, 15));
  assert.deepEqual(acc.snapshots.map(s => s.equity), [1100, 900]);
  near(maxDrawdown([1000, 1200, 900, 1300]), -0.25);
});

const trade = (i: number, r: number, extra: Partial<PaperClosed> = {}): PaperClosed => ({
  id: String(i), symbol: 'X', kind: 'stock', qty: 1, entry: 100, exit: 100 + r * 5, openedAt: i * DAY, closedAt: i * DAY + 1, stop: 95,
  pnl: r * 5, returnPct: r * 0.05, r, reason: r < 0 ? 'stop' : 'target', riskPct: 0.01, mode: 'live', method: 'technical', setup: 'MACD bullish cross', ...extra,
});

test('trade stats and the per-method breakdown', () => {
  const list = [trade(1, 2), trade(2, -1), trade(3, 1, { method: 'candles', setup: 'Hammer' }), trade(4, -1, { method: undefined, stop: undefined, r: undefined, riskPct: undefined })];
  const s = tradeStats(list);
  assert.equal(s.trades, 4); near(s.winRate!, 0.5); near(s.profitFactor!, 15 / 10); near(s.avgR!, 2 / 3);
  near(s.planned!, 0.75); near(s.withinRisk!, 0.75); near(s.avgLossR!, -1);
  const rows = methodBreakdown(list);
  assert.deepEqual(rows.map(r => r.label), ['Technical', 'Candlesticks', 'Untagged']);
  assert.equal(rows[0].bestSetup?.setup, 'MACD bullish cross');
});

test('readiness: not yet with nothing done; ready after a disciplined, profitable record', () => {
  const empty = readiness(newAccount(1000, 0, 0), { quizzesPassed: 0, quizzesTotal: 6, lessonsRead: 0 });
  assert.equal(empty.verdict, 'not-yet'); assert.equal(empty.passed, 0);
  // 30 live trades alternating +2R and −1R (avg +0.5R, PF 2), 20 replay trades, steady equity.
  const live = Array.from({ length: 30 }, (_, i) => trade(i, i % 2 ? -1 : 2));
  const replay = Array.from({ length: 20 }, (_, i) => trade(100 + i, 1, { mode: 'replay' }));
  let acc: PaperAccount = { ...newAccount(1000, 0, 0), closed: [...live, ...replay] };
  acc = { ...acc, snapshots: [1000, 1020, 1010, 1040, 1035, 1075].map((equity, i) => ({ t: i * DAY, equity })) };
  const ready = readiness(acc, { quizzesPassed: 6, quizzesTotal: 6, lessonsRead: 41 });
  assert.deepEqual(ready.checks.filter(c => !c.pass).map(c => c.id), []);
  assert.equal(ready.verdict, 'ready');
  // One loss of −2.5R breaks the discipline check, and a 30% drawdown breaks the drawdown check.
  const sloppy = readiness({ ...acc, closed: [...acc.closed, trade(60, -2.5)], snapshots: [...acc.snapshots, { t: 99 * DAY, equity: 700 }] }, { quizzesPassed: 6, quizzesTotal: 6, lessonsRead: 41 });
  assert.deepEqual(sloppy.checks.filter(c => !c.pass).map(c => c.id).sort(), ['discipline', 'drawdown']);
  assert.equal(sloppy.verdict, 'not-yet', 'respecting stops is a core check');
  const close = readiness({ ...acc, snapshots: [...acc.snapshots, { t: 99 * DAY, equity: 700 }] }, { quizzesPassed: 5, quizzesTotal: 6, lessonsRead: 30 });
  assert.equal(close.verdict, 'close', 'core checks pass; quizzes and drawdown still to fix');
});

test('replay: fills at the next open, stop checked the same day, gaps cancel the order', () => {
  const bars = [100, 102, 104, 96, 110, 108].map((close, i) => ({ timestamp: i * DAY, open: [100, 101, 103, 101, 109, 107][i], high: close + 1, low: [99, 100, 102, 94, 108, 100][i], close }));
  let s = startReplay({ symbol: 'X', bars, startIndex: 0, cash: 1000 });
  let r = step(s, bars, { type: 'buy', qty: 5, stop: 97, target: 120, method: 'technical' });
  assert.equal(r.state.position?.entry, 101, 'bought at the next day\'s open');
  near(r.state.position!.riskPct!, (5 * 4) / 1000);
  near(r.state.equity[1].equity, 1000 - 505 + 5 * 102);
  r = step(r.state, bars); // day 2: 102–105, nothing
  r = step(r.state, bars); // day 3 opens 101, low 94: stopped at 97
  assert.equal(r.closed.length, 1); assert.equal(r.closed[0].reason, 'stop'); assert.equal(r.closed[0].exit, 97); assert.equal(r.closed[0].mode, 'replay');
  near(r.closed[0].r!, -1);
  // A buy whose stop is above the next open is cancelled.
  r = step(r.state, bars, { type: 'buy', qty: 1, stop: 109.5 });
  assert.equal(r.state.position, undefined); assert.match(r.messages[0], /cancelled/);
  r = step(r.state, bars, { type: 'buy', qty: 1 });
  const end = endReplay(r.state, bars);
  assert.equal(end.closed[0].reason, 'end'); assert.equal(end.closed[0].exit, 108);
  const sum = replaySummary(end.state, bars);
  near(sum.buyHold!, 108 / 100 - 1); assert.equal(sum.days, 5);
  assert.equal(step(end.state, bars).state.ended, true);
  s = startReplay({ symbol: 'X', bars, startIndex: 5, cash: 1000 });
  assert.match(step(s, bars).messages[0], /reached today/);
});
