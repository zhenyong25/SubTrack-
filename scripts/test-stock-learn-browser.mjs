// Investments → Stocks → Learn: lessons, labs and quizzes for technical analysis, candlesticks,
// options, fundamentals, risk and quant, in an installed Chromium with mocked price data.
// node scripts/test-stock-learn-browser.mjs
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const executable = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(existsSync);
if (!executable) throw new Error('Set CHROME_PATH to an installed Chromium browser.');
const output = 'artifacts/stock-learn';
const directory = mkdtempSync(path.join(tmpdir(), 'subtrack-stock-learn-'));

let browser; let socket; let server;
try {
  const result = await build({
    stdin: { contents: `
import React from 'react';
import { createRoot } from 'react-dom/client';
import StockLearn from './components/learn/StockLearn';
const DAY = 86400000;
const start = Date.UTC(2025, 11, 1);
// A year of made-up daily candles: a fall, a rally, then a sideways stretch.
const candles = Array.from({ length: 250 }, (_, i) => {
  const close = i < 80 ? 150 - i * 0.6 : i < 170 ? 102 + (i - 80) * 0.9 : 183 + Math.sin(i / 3) * 4;
  return { timestamp: start + i * DAY, open: close - 0.5, high: close + 1, low: close - 1.5, close, volume: 1e6 };
});
// Longer ranges: ten years of a wavy uptrend, for Bollinger, patterns, backtests and the coach.
const longStart = Date.UTC(2014, 0, 1);
let prev = 100;
const long = Array.from({ length: 2520 }, (_, i) => {
  const close = 100 + i * 0.03 + 15 * Math.sin(i / 20) + 4 * Math.sin(i / 3.3);
  const open = prev; prev = close;
  return { timestamp: longStart + i * DAY, open, high: Math.max(open, close) + 0.8 + (i % 5) * 0.2, low: Math.min(open, close) - 0.8 - (i % 7) * 0.2, close, volume: 1e6 };
});
const sized = { '2y': 500, '5y': 1260, '10y': 2520 };
window.__long = long;
const json = body => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
window.__requests = [];
window.fetch = async url => {
  window.__requests.push(String(url));
  const range = new URL(String(url), location.href).searchParams.get('range');
  if (String(url).startsWith('/api/stock-history')) return json({ symbol: 'MSFT', currency: 'USD', name: 'Example Corp', candles: sized[range] ? long.slice(-sized[range]) : candles });
  if (String(url).startsWith('/api/stock-quote')) return json({ symbol: 'MSFT', price: 187.5, currency: 'USD', name: 'Example Corp' });
  return new Response('{}', { status: 404 });
};
window.confirm = () => true;
createRoot(document.getElementById('root')).render(<div className="mx-auto max-w-5xl p-3 sm:p-6"><StockLearn holdingSymbols={['MSFT']} /></div>);
`, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, write: false, format: 'esm',
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"development"' },
  });
  // The whole Investments tab, to reach Learn through the Stocks switcher (it loads lazily).
  const app = await build({
    stdin: { contents: `
import React from 'react';
import { createRoot } from 'react-dom/client';
import InvestmentTab from './components/InvestmentTab';
const json = body => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
window.fetch = async url => String(url).startsWith('/api/stock-history') ? json({ symbol: 'SPY', currency: 'USD', name: 'Index', candles: Array.from({ length: 120 }, (_, i) => ({ timestamp: Date.UTC(2026, 0, 1) + i * 86400000, open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i })) }) : new Response('{}', { status: 404 });
const noop = () => {};
createRoot(document.getElementById('root')).render(<InvestmentTab baseCurrency="USD" investments={[]} accounts={[]} valuations={[]} transactions={[]}
  onSaveAccount={noop} onDeleteAccount={noop} onAddTransaction={noop} onDeleteTransaction={async () => {}}
  onCreateHolding={noop} onUpdateHolding={noop} onDeleteHolding={noop} onSaveValuation={noop} onDeleteValuation={noop} onNotify={noop}
  poker={{ tournaments: [], sessions: [], bankroll: [], onSaveTournament: noop, onDeleteTournament: noop, onSaveSession: noop, onDeleteSession: noop, onSaveBankrollEvent: noop, onDeleteBankrollEvent: noop }}
  crypto={{ sources: [], onSaveSource: noop, onDeleteSource: noop }} />);
`, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, write: false, format: 'esm',
    loader: { '.css': 'empty', '.png': 'empty' },
    plugins: [{ name: 'fixture-worker-url', setup(builder) {
      builder.onResolve({ filter: /\?url$/ }, args => ({ path: args.path, namespace: 'fixture-url' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture-url' }, () => ({ contents: 'export default "/unused-worker.js";', loader: 'js' }));
    } }],
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"development"' },
  });
  const { css } = await postcss([tailwindcss(), autoprefixer()]).process(readFileSync('styles.css', 'utf8'), { from: 'styles.css' });
  server = createServer((request, response) => {
    if (request.url === '/investments.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(app.outputFiles[0].text); }
    else if (request.url === '/app.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(result.outputFiles[0].text); }
    else if (request.url === '/styles.css') { response.setHeader('Content-Type', 'text/css'); response.end(css); }
    else { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"></head><body class="bg-background"><div id="root"></div><script type="module" src="' + (request.url === '/investments' ? '/investments.js' : '/app.js') + '"></script></body></html>'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  browser = spawn(executable, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${path.join(directory, 'profile')}`, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  const browserUrl = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Browser startup timed out')), 15000);
    browser.on('error', reject);
    browser.stderr.on('data', data => { const match = data.toString().match(/DevTools listening on (ws:\/\/\S+)/); if (match) { clearTimeout(timeout); resolve(match[1]); } });
  });
  const target = await (await fetch(`http://${new URL(browserUrl).host}/json/new?about:blank`, { method: 'PUT' })).json();
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  let nextId = 0; const pending = new Map(); const exceptions = [];
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    const callback = pending.get(message.id);
    if (callback) { pending.delete(message.id); message.error ? callback.reject(new Error(message.error.message)) : callback.resolve(message.result); }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => {
    const value = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (value.exceptionDetails) throw new Error(value.exceptionDetails.exception?.description || value.exceptionDetails.text);
    return value.result.value;
  };
  const waitFor = async (expression, tries = 100) => { for (let i = 0; i < tries; i++) { if (await evaluate(expression)) return; await new Promise(r => setTimeout(r, 100)); } throw new Error(`Timed out: ${expression}`); };
  const screenshot = async name => {
    const metrics = await send('Page.getLayoutMetrics');
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: metrics.cssContentSize.width, height: Math.min(metrics.cssContentSize.height, 6000), scale: 1 }, captureBeyondViewport: true });
    writeFileSync(`${output}/${name}.png`, Buffer.from(shot.data, 'base64'));
  };
  // One section on its own, for reviewing layout.
  const shotOf = async (selector, name) => {
    await new Promise(r => setTimeout(r, 600)); // let charts re-measure after a full-page capture
    const box = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el.getBoundingClientRect().height <= innerHeight) el.scrollIntoView({ block: 'start' }); const r = el.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: Math.min(r.height, 2400) }; })()`);
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 1 }, captureBeyondViewport: box.height > 900 });
    writeFileSync(`${output}/${name}.png`, Buffer.from(shot.data, 'base64'));
  };
  const click = (selector, text) => evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => ${text ? `${JSON.stringify(text)} === e.textContent.trim() || e.textContent.includes(${JSON.stringify(text)})` : 'true'}); if (!el) throw new Error('No ' + ${JSON.stringify(`${selector} ${text || ''}`)}); el.click(); return true; })()`);
  const topic = name => click('[role=tab]', name);
  const section = selector => evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent || ''`);
  const overflow = () => evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  mkdirSync(output, { recursive: true });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}` });

  // ------------------------------------------------------------------------------- technical
  await waitFor(`/Learn to analyse stocks/.test(document.body.textContent)`);
  await waitFor(`/Reading today/.test(document.querySelector('[data-macd-lab]')?.textContent || '')`);
  assert.ok((await evaluate('window.__requests')).some(url => /stock-history\?symbol=MSFT&interval=1d&range=1y/.test(url)), 'the lab loads a year of daily prices for the first holding');
  let lab = await section('[data-macd-lab]');
  assert.match(lab, /MSFT · Example Corp/);
  assert.match(lab, /MACD \(12, 26, 9\)/);
  assert.match(lab, /Bullish crosses/);
  assert.equal(await evaluate(`document.querySelectorAll('[data-macd-lab] .recharts-surface').length`), 4, 'price, MACD and RSI charts, plus the crossover outcomes');
  await click('[data-macd-lab] button', '5/35/5 fast');
  await waitFor(`/MACD \\(5, 35, 5\\)/.test(document.querySelector('[data-macd-lab]').textContent)`);
  // A lesson, ticked off.
  await click('[data-lesson=ta-macd] summary');
  await click('[data-lesson=ta-macd] button', 'Mark as learned');
  await waitFor(`/1 of 41/.test(document.body.textContent)`);
  // A quiz answer, explained.
  await click('[data-quiz=technical] button', 'EMA(12) − EMA(26)');
  await waitFor(`/Correct\\. MACD = 12-day EMA/.test(document.querySelector('[data-quiz=technical]').textContent)`);
  await click('[data-quiz=technical] button', 'The price is falling');
  await waitFor(`/Not quite\\./.test(document.querySelector('[data-quiz=technical]').textContent)`);
  // Bollinger Bands & ATR on two years of prices.
  await waitFor(`/Reading today/.test(document.querySelector('[data-bollinger-lab]')?.textContent || '')`);
  assert.ok((await evaluate('window.__requests')).some(url => /range=2y/.test(url)), 'two years for the band baseline');
  const bb = await section('[data-bollinger-lab]');
  assert.match(bb, /%B is -?\d/); assert.match(bb, /ATR\(14\) is \$/); assert.match(bb, /After a close below the lower band, the price was higher 10 days later \d+ of \d+ times/); assert.equal(await evaluate(`document.querySelectorAll("[data-bollinger-lab] [data-outcome-dots] .recharts-scatter-symbol").length > 0`), true, "outcome dots drawn");
  assert.equal(await evaluate(`document.querySelectorAll('[data-bollinger-lab] .recharts-surface').length`), 4, 'bands, %B, bandwidth and outcomes');
  assert.ok(await evaluate(`!!document.querySelector('[data-lesson=ta-bollinger]') && !!document.querySelector('[data-lesson=ta-atr]')`));
  await screenshot('technical-1280');
  await shotOf('[data-bollinger-lab]', 'section-bollinger');

  // ----------------------------------------------------------------------------- candlesticks
  await topic('Candlesticks');
  await waitFor(`!!document.querySelector('[data-pattern-trainer]')`);
  await evaluate(`document.querySelector('[data-pattern-trainer] [role=group] button').click()`);
  await waitFor(`/[01] \\/ 1/.test(document.querySelector('[data-pattern-trainer]').textContent)`);
  assert.match(await section('[data-pattern-trainer]'), /Means:.*Confirm:/, 'the answer is explained');
  await click('[data-pattern-trainer] button', 'Next pattern');
  await waitFor(`!/Means:/.test(document.querySelector('[data-pattern-trainer]').textContent)`);
  await waitFor(`/Base rate/.test(document.querySelector('[data-pattern-test]')?.textContent || '')`);
  const ptest = await section('[data-pattern-test]');
  assert.match(ptest, /Edge vs base/, 'patterns found and compared with the base rate');
  assert.ok(await evaluate(`document.querySelectorAll('[data-lesson=cs-single] svg[role=img]').length`) >= 4, 'lessons draw the patterns');
  await screenshot('candles-1280');
  await shotOf('[data-pattern-trainer]', 'section-trainer');
  await shotOf('[data-pattern-test]', 'section-pattern-test');

  // --------------------------------------------------------------------------------- options
  await topic('Options');
  await waitFor(`!!document.querySelector('[data-option-pricer]')`);
  let pricer = await section('[data-option-pricer]');
  assert.match(pricer, /Price per share/);
  assert.match(pricer, /Delta/);
  await click('button', 'Use its price');
  await waitFor(`/Using MSFT at \\$187\\.50/.test(document.body.textContent)`);
  pricer = await section('[data-option-pricer]');
  assert.match(pricer, /at the money/, 'the strike re-centres on the loaded price');
  await evaluate(`(() => { const s = document.querySelector('[data-strategy-lab] select'); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, 'iron-condor'); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await waitFor(`/Credit received/.test(document.querySelector('[data-strategy-lab]').textContent)`);
  const condor = await section('[data-strategy-lab]');
  assert.match(condor, /Sell 180 put/);
  assert.match(condor, /Breakeven\$[\d,.]+ \/ \$[\d,.]+/, 'two breakevens');
  assert.doesNotMatch(condor, /Unlimited/, 'an iron condor has capped risk');
  await screenshot('options-1280');

  // ----------------------------------------------------------------------------- fundamentals
  await topic('Fundamentals');
  await waitFor(`!!document.querySelector('[data-ratio-lab]')`);
  const ratiosText = await section('[data-ratio-lab]');
  assert.match(ratiosText, /P\/E16\.0×/, '48 ÷ (1500 ÷ 500)');
  assert.match(ratiosText, /ROE20\.0%/);
  const dcfText = await section('[data-dcf-lab]');
  assert.match(dcfText, /Value per share\$\d/);
  assert.match(dcfText, /Sensitivity/);
  // One topic selected, and once the colour transition settles only it looks selected.
  await new Promise(r => setTimeout(r, 400));
  const tabs = await evaluate(`[...document.querySelectorAll('[role=tab]')].map(t => ({ name: t.textContent, selected: t.getAttribute('aria-selected'), border: getComputedStyle(t).borderColor }))`);
  assert.deepEqual(tabs.filter(t => t.selected === 'true').map(t => t.name.slice(0, 12)), ['Fundamentals']);
  assert.equal(new Set(tabs.filter(t => t.selected !== 'true').map(t => t.border)).size, 1, 'the other topics all look unselected');
  await screenshot('fundamentals-1280');

  // ------------------------------------------------------------------------------------ risk
  await topic('Risk & sizing');
  await waitFor(`!!document.querySelector('[data-sizing-lab]')`);
  const sizing = await section('[data-sizing-lab]');
  assert.match(sizing, /Shares66/, '$200 at risk ÷ $3 a share');
  assert.match(sizing, /3\.00 : 1/);
  await screenshot('risk-1280');

  // ----------------------------------------------------------------------------------- quant
  await topic('Quant');
  await waitFor(`!!document.querySelector('[data-backtest-stats]')`);
  assert.ok((await evaluate('window.__requests')).some(url => /range=10y/.test(url)), 'ten years for the backtest');
  let bt = await section('[data-backtest-lab]');
  assert.match(bt, /Buy the [a-z ]*50-day SMA closes above the 200-day SMA|Buy when the 50-day SMA closes above the 200-day SMA/);
  assert.match(bt, /Result: The strategy grew/);
  assert.match(await section('[data-oos-table]'), /out-of-sample/i);
  assert.match(await section('[data-sweep-table]'), /In-sample.*Out-of-sample/);
  assert.equal(await evaluate(`document.querySelectorAll('[data-backtest-lab] .recharts-surface').length`), 7, 'equity, drawdown, metrics x2, trade histogram, out-of-sample, sweep');
  for (const id of ['bt-pct', 'bt-ratio', 'bt-oos']) assert.ok(await evaluate(`document.querySelectorAll('[data-hbars="${id}"] .recharts-bar-rectangle').length >= ${id === 'bt-oos' ? 4 : 6}`), `${id} bars drawn`);
  assert.ok(await evaluate(`!!document.querySelector('[data-sweep-chart] .recharts-line')`), 'sweep chart drawn');
  assert.match(await section('[data-trade-summary]'), /\d+ trades.*won \d+%/);
  await click('[data-backtest-lab] [role=radio]', 'RSI pullback');
  await waitFor(`/RSI\\(2\\) closes below 10/.test(document.querySelector('[data-backtest-lab]').textContent)`);
  await waitFor(`!!document.querySelector('[data-backtest-stats]')`);
  await click('[data-backtest-lab] button', '2 years');
  await waitFor(`!!document.querySelector('[data-backtest-stats]') && /\\$10,000 from/.test(document.querySelector('[data-backtest-lab]').textContent)`);
  await screenshot('quant-1280');
  await shotOf('[data-backtest-lab]', 'section-backtest');


  // ----------------------------------------------------------------------------------- phone
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  for (const name of ['Technical', 'Candlesticks', 'Options', 'Fundamentals', 'Risk & sizing', 'Quant']) {
    await topic(name);
    await new Promise(r => setTimeout(r, 400));
    assert.ok(await overflow() <= 1, `${name} fits a phone (overflow ${await overflow()}px)`);
  }
  await topic('Options');
  await new Promise(r => setTimeout(r, 300));
  await screenshot('options-390');
  await topic('Quant');
  await waitFor(`!!document.querySelector('[data-backtest-stats]')`);
  await screenshot('quant-390');
  await topic('Technical');
  await waitFor(`/Reading today/.test(document.querySelector('[data-macd-lab]')?.textContent || '')`);
  await screenshot('technical-390');
  assert.match(await evaluate('document.body.textContent'), /1 of 41/, 'progress is kept');
  // ------------------------------------------------------------ inside the Investments tab
  for (const width of [1280, 390]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
    await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/investments` });
    await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent.trim().startsWith('Stocks'))`);
    await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('Stocks')).click()`);
    await waitFor(`!!document.querySelector('[role=tablist][aria-label=Stocks]')`);
    const bar = await evaluate(`(() => { const list = document.querySelector('[role=tablist][aria-label=Stocks]'); return { names: [...list.querySelectorAll('[role=tab]')].map(t => t.textContent.trim()), clipped: [...list.querySelectorAll('[role=tab]')].some(t => t.scrollWidth > t.clientWidth + 1 || t.getBoundingClientRect().right > list.getBoundingClientRect().right + 1) }; })()`);
    assert.deepEqual(bar.names.map(n => n.replace('Beta', '').trim()), ['Portfolio', 'Statements', 'Trade', 'Learn', 'Paper trade']);
    assert.equal(bar.clipped, false, `the Stocks switcher fits at ${width}px`);
    await evaluate(`[...document.querySelectorAll('[role=tablist][aria-label=Stocks] [role=tab]')].find(t => t.textContent.includes('Learn')).click()`);
    await waitFor(`/Learn to analyse stocks/.test(document.body.textContent)`);
    assert.ok(await overflow() <= 1, `Learn inside Investments fits at ${width}px`);
    await screenshot(`investments-learn-${width}`);
  }
  assert.deepEqual(exceptions, [], 'No runtime errors');
  console.log(`PASS: Stock Learn tab (MACD and Bollinger labs, candlestick trainer and test, option pricer and strategies, ratios and DCF, sizing, backtest lab, quizzes, progress, phone). Screenshots: ${output}/`);
} finally {
  socket?.close(); server?.close();
  if (browser && browser.exitCode === null) { const exited = new Promise(r => browser.once('exit', r)); browser.kill(); await Promise.race([exited, new Promise(r => setTimeout(r, 3000))]); }
  rmSync(directory, { recursive: true, force: true });
}
