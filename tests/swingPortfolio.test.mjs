// node --experimental-strip-types --test tests/swingPortfolio.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, DEFAULT_PLAN, returnCorrelation } from '../services/swingPortfolio.ts';

const DAY = 86_400_000;
const start = Date.UTC(2026, 8, 1, 14, 30);
function series(seed, { days = 60, weekdaysOnly = false } = {}) {
  let x = seed, price = 100;
  const dates = [], prices = [];
  for (let d = 0; dates.length < days; d++) {
    const t = start + d * DAY;
    if (weekdaysOnly && [0, 6].includes(new Date(t).getUTCDay())) continue;
    x = (x * 1103515245 + 12345) % 2 ** 31;
    price *= 1 + (x / 2 ** 31 - 0.5) / 25;
    dates.push(t); prices.push(price);
  }
  return { dates, prices };
}
const input = (symbol, seed, extra = {}) => ({ symbol, kind: 'ETFs', price: 100, volatility: 1, ready: true, median: 1, ...series(seed), ...extra });
const plan = (inputs, settings = {}) => buildPlan(inputs, { ...DEFAULT_PLAN, ...settings });

test('a stop-out costs the risk budget, and large positions are capped', () => {
  const { lines, risk } = plan([input('SPY', 1)]);
  const [line] = lines;
  assert.equal(line.stopPct, 2.5);
  assert.equal(line.stopPrice, 97.5);
  // $10 risk / 2.5% stop = $400, above the 30% cap of $300.
  assert.equal(line.amount, 300);
  assert.equal(line.risk, 7.5);
  assert.deepEqual(line.limits, ['30% position cap']);
  assert.equal(risk, 7.5);
  const wide = plan([input('SPY', 1, { volatility: 2 })]).lines[0];
  assert.equal(wide.amount, 200); assert.equal(wide.risk, 10); assert.deepEqual(wide.limits, []);
});

test('assets that move together share one risk slot', () => {
  const a = input('SPY', 7, { volatility: 2 });
  const b = { ...a, symbol: 'VOO', prices: a.prices.map(p => p * 3.1) };
  const c = input('GLD', 99, { volatility: 2 });
  const { lines } = plan([a, b, c]);
  const voo = lines.find(l => l.symbol === 'VOO');
  assert.equal(voo.correlatedWith.symbol, 'SPY');
  assert.ok(voo.correlatedWith.r > 0.99);
  assert.equal(voo.risk, 5);
  assert.equal(lines.find(l => l.symbol === 'GLD').correlatedWith, undefined);
});

test('total open risk, cash reserve and crypto cap hold across many setups', () => {
  const inputs = Array.from({ length: 8 }, (_, i) => input('E' + i, 10 + i * 17, { volatility: 4 }));
  const result = plan(inputs);
  assert.ok(result.risk <= 50 + 1e-9);
  assert.ok(result.lines.some(l => l.skipped?.includes('Open-risk')));
  assert.ok(result.invested <= 900);
  const crypto = plan([input('BTC-USD', 3, { kind: 'Crypto', volatility: 2, price: 60000 })], { cryptoCapPct: 10 }).lines[0];
  assert.ok(crypto.amount <= 100 && crypto.amount > 99);
  assert.deepEqual(crypto.limits, ['10% crypto cap']);
  assert.equal(plan([input('BTC-USD', 3, { kind: 'Crypto' })], { cryptoCapPct: 0 }).lines[0].skipped, 'Crypto cap reached');
});

test('whole shares round down and skip assets one share too expensive', () => {
  const whole = plan([input('MSFT', 5, { price: 420, volatility: 2 })], { fractional: false }).lines[0];
  assert.match(whole.skipped, /One unit costs more/);
  const cheap = plan([input('F', 5, { price: 11, volatility: 2 })], { fractional: false }).lines[0];
  assert.equal(cheap.units, 18); assert.equal(cheap.amount, 198);
});

test('not-yet-triggered setups are sized but not counted', () => {
  const result = plan([input('QQQ', 4, { ready: false })]);
  assert.equal(result.lines.length, 0);
  assert.equal(result.watch[0].amount, 300);
  assert.equal(result.invested, 0); assert.equal(result.cash, 1000);
});

test('correlation lines up 7-day crypto against weekday stocks by calendar day', () => {
  const stock = series(11, { days: 50, weekdaysOnly: true });
  const byDay = new Map(stock.dates.map((t, i) => [Math.floor(t / DAY), stock.prices[i]]));
  // Crypto that copies the stock on trading days and drifts on weekends.
  const crypto = { dates: [], prices: [] };
  let last = 100;
  for (let t = start; t <= stock.dates.at(-1); t += DAY) { const day = Math.floor(t / DAY); last = byDay.get(day) ?? last * 1.01; crypto.dates.push(Date.UTC(2026, 0, 1) + (day - Math.floor(Date.UTC(2026, 0, 1) / DAY)) * DAY); crypto.prices.push(last); }
  assert.ok(returnCorrelation(stock, crypto) > 0.9);
  assert.equal(returnCorrelation(series(1, { days: 10 }), series(2, { days: 10 })), null);
});

test('uncorrelated setups get cash before look-alikes of a held position', () => {
  // Low volatility hits the 30% cap, so only three positions fit in the 90% deployable cash.
  const spy = input('SPY', 7, { volatility: 0.2, median: 3 });
  const qqq = { ...spy, symbol: 'QQQ', median: 2.9, prices: spy.prices.map(p => p * 2) };
  const gld = input('GLD', 99, { volatility: 0.2, median: 1 });
  const ief = input('IEF', 313, { volatility: 0.2, median: 0.5 });
  const { lines } = plan([spy, qqq, gld, ief]);
  assert.deepEqual(lines.filter(l => !l.skipped).map(l => l.symbol), ['SPY', 'GLD', 'IEF']);
  assert.equal(lines.find(l => l.symbol === 'QQQ').skipped, 'No cash left');
});
