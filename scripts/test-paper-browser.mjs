// Investments → Stocks → Paper trade: account setup, replay of a real (mocked) chart with a tagged
// trade, live shares from the coach's plan, a model-priced call, the journal, the readiness
// scorecard and phone layouts, in an installed Chromium with mocked prices.
// node scripts/test-paper-browser.mjs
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
const output = 'artifacts/paper';
const directory = mkdtempSync(path.join(tmpdir(), 'subtrack-paper-'));

let browser; let socket; let server;
try {
  const result = await build({
    stdin: { contents: `
import React from 'react';
import { createRoot } from 'react-dom/client';
import PaperTradingTab from './components/paper/PaperTradingTab';
const DAY = 86400000;
// Five years of a wavy uptrend ending yesterday, with enough swing for stops and targets to fill.
const end = Date.now() - DAY;
let prev = 150;
const long = Array.from({ length: 1260 }, (_, i) => {
  const close = 150 + i * 0.03 + 12 * Math.sin(i / 18) + 3 * Math.sin(i / 3.3);
  const open = prev; prev = close;
  return { timestamp: end - (1259 - i) * DAY, open, high: Math.max(open, close) + 0.9, low: Math.min(open, close) - 0.9, close, volume: 1e6 };
});
window.__long = long;
const sized = { '3mo': 63, '1y': 252, '2y': 504 };
const json = body => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
window.__requests = [];
window.fetch = async url => {
  window.__requests.push(String(url));
  const range = new URL(String(url), location.href).searchParams.get('range');
  if (String(url).startsWith('/api/stock-history')) return json({ symbol: 'MSFT', currency: 'USD', name: 'Example Corp', candles: sized[range] ? long.slice(-sized[range]) : long });
  if (String(url).startsWith('/api/stock-quote')) return json({ symbol: 'MSFT', price: +long[long.length - 1].close.toFixed(2), currency: 'USD', name: 'Example Corp' });
  return new Response('{}', { status: 404 });
};
window.confirm = () => true;
// Every Learn quiz passed, so the knowledge check is green.
if (!localStorage.getItem('subtrack.stockLearn.v1')) localStorage.setItem('subtrack.stockLearn.v1', JSON.stringify({ read: ['ta-macd'], quiz: Object.fromEntries(['technical', 'candles', 'options', 'fundamentals', 'risk', 'quant'].map(id => [id, { best: 5, total: 5 }])) }));
createRoot(document.getElementById('root')).render(<div className="mx-auto max-w-5xl p-3 sm:p-6"><PaperTradingTab holdingSymbols={['MSFT']} /></div>);
`, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, write: false, format: 'esm',
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"development"' },
  });
  // The whole Investments tab, to reach Paper trade from Learn (both load lazily).
  const app = await build({
    stdin: { contents: `
import React from 'react';
import { createRoot } from 'react-dom/client';
import InvestmentTab from './components/InvestmentTab';
const json = body => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
localStorage.removeItem('subtrack.paper.v1');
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
    const box = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: Math.min(r.height, 2400) }; })()`);
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 1 }, captureBeyondViewport: true });
    writeFileSync(`${output}/${name}.png`, Buffer.from(shot.data, 'base64'));
  };
  const click = (selector, text) => evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => ${text ? `${JSON.stringify(text)} === e.textContent.trim() || e.textContent.includes(${JSON.stringify(text)})` : 'true'}); if (!el) throw new Error('No ' + ${JSON.stringify(`${selector} ${text || ''}`)}); el.click(); return true; })()`);
  const topic = name => click('[role=tab]', name);
  const section = selector => evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent || ''`);
  const overflow = () => evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  const setValue = (selector, value) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('No ' + ${JSON.stringify(selector)}); const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(String(value))}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true; })()`);
  const view = name => click('[role=tablist][aria-label="Paper trading"] [role=tab]', name);
  const account = () => evaluate(`JSON.parse(localStorage.getItem('subtrack.paper.v1'))`);
  mkdirSync(output, { recursive: true });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}` });
  await evaluate(`localStorage.removeItem('subtrack.paper.v1'); localStorage.removeItem('subtrack.paper.replay.v1'); localStorage.removeItem('subtrack.paper.view'); true`);
  await send('Page.reload');

  // ----------------------------------------------------------------------------------- setup
  await waitFor(`!!document.querySelector('[data-paper-setup]')`);
  assert.match(await section('[data-paper-setup]'), /Starting fund/);
  assert.equal(await evaluate(`document.querySelector('[data-paper-setup] input').value`), '1000', 'starts with $1,000');
  await click('[data-paper-setup] button', 'Open paper account');
  await waitFor(`!!document.querySelector('[data-readiness]')`);
  assert.equal(await evaluate(`document.querySelector('[data-verdict]').dataset.verdict`), 'not-yet');
  assert.equal(await evaluate(`document.querySelectorAll('[data-check]').length`), 10);
  assert.equal(await evaluate(`document.querySelector('[data-check=knowledge]').dataset.pass`), 'true', 'Learn quizzes count');
  await screenshot('scorecard-empty-1280');

  // ---------------------------------------------------------------------------------- replay
  await view('Replay');
  await waitFor(`!!document.querySelector('[data-replay-setup]')`);
  await click('[data-replay-setup] button', '1 year ago');
  await click('[data-replay-setup] button', 'Start replay');
  await waitFor(`!!document.querySelector('[data-replay-chart] svg')`);
  assert.match(await section('[data-replay-session]'), /Dates hidden/, 'blind by default');
  assert.ok(await evaluate(`document.querySelectorAll('[data-replay-chart] svg rect').length`) >= 80, 'ninety candles drawn');
  await click('[data-replay-session] button', 'Show hints');
  await waitFor(`/quant rules are invested/.test(document.querySelector('[data-replay-hints]')?.textContent || '')`);
  await click('[data-replay-session] button', 'MACD');
  await waitFor(`/MACD \\(12, 26, 9\\)/.test(document.querySelector('[data-replay-chart]').textContent)`);
  // A tagged trade with a stop 4 below the close, sized to 1% risk.
  const close = await evaluate(`Number(document.querySelector('[data-replay-stats]').textContent.match(/Last close\\$([\\d,.]+)/)[1].replace(/,/g, ''))`);
  await setValue('[data-replay-order] input[placeholder]:not([placeholder=optional])', (close - 4).toFixed(2));
  await click('[data-replay-order] button', 'Size to 1% risk');
  await waitFor(`/risking \\$10\\.0\\d|risking \\$9\\.9\\d/.test(document.querySelector('[data-replay-order]').textContent)`);
  await setValue('[data-replay-order] [data-trade-tags] select', 'technical');
  await setValue('[data-replay-order] [data-trade-tags] select:nth-of-type(1)', 'technical');
  await evaluate(`(() => { const s = document.querySelectorAll('[data-replay-order] [data-trade-tags] select')[1]; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'MACD bullish cross'); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await click('[data-replay-order] button', 'Buy at the next open');
  await waitFor(`/Your position/.test(document.querySelector('[data-replay-order]')?.textContent || '') || /order cancelled/.test(document.body.textContent)`);
  if (/Your position/.test(await section('[data-replay-order]'))) {
    assert.ok(await evaluate(`[...document.querySelectorAll('[data-replay-chart] text')].some(t => /^Stop /.test(t.textContent))`), 'stop level drawn');
    // Fast-forward (it stops early if the stop fills), then sell at the next open.
    await click('[data-replay-session] button', '20 days');
    if (/Your position/.test(await section('[data-replay-order]'))) {
      await click('[data-replay-order] button', 'Sell at the next open');
      await waitFor(`/Place a trade/.test(document.querySelector('[data-replay-order]').textContent)`);
    }
  }
  let acc = await account();
  const replayTrades = acc.closed.filter(c => c.mode === 'replay');
  assert.ok(replayTrades.length >= 1, 'the replay trade is booked: ' + (await section('[data-replay-session]')).slice(-900));
  assert.equal(replayTrades[0].method, 'technical'); assert.equal(replayTrades[0].setup, 'MACD bullish cross');
  assert.ok(replayTrades[0].riskPct > 0.009 && replayTrades[0].riskPct < 0.0105, `about 1% risk (${replayTrades[0].riskPct})`);
  assert.equal(acc.cash, 1000, 'replay never touches the live cash');
  await screenshot('replay-1280');
  await shotOf('[data-replay-session]', 'section-replay');
  await click('[data-replay-session] button', 'End session');
  await waitFor(`/Session over \\(it started/.test(document.querySelector('[data-replay-summary]')?.textContent || '')`);

  // ------------------------------------------------------------------------------------ live
  await view('Live market');
  await click('[data-order-ticket] button', 'Get price');
  await waitFor(`!!document.querySelector('[data-coach-table]')`);
  assert.match(await section('[data-order-ticket]'), /Tag the method/);
  await click('[data-strategy-coach] button', 'Put this plan on the ticket');
  await waitFor(`document.querySelectorAll('[data-order-ticket] [data-trade-tags] select')[0].value === 'quant'`);
  const ticket = await section('[data-order-ticket]');
  assert.doesNotMatch(ticket, /No stop|Tag the method/);
  assert.match(ticket, /Risk−\$(9\.\d\d|10\.\d\d)/, '1% of $1,000 at risk');
  await click('[data-order-ticket] [data-buy]');
  await waitFor(`!!document.querySelector('[data-paper-positions] table')`);
  acc = await account();
  assert.ok(acc.lots[0].qty > 0 && !Number.isInteger(acc.lots[0].qty), 'fractional shares for a $1,000 account');
  await click('[data-paper-positions] button', 'Sell');
  await waitFor(`!document.querySelector('[data-paper-positions] table')`);
  // A bought call, priced by the model.
  await click('[data-order-ticket] button', 'Buy a call');
  await waitFor(`/Model premium \\$\\d/.test(document.querySelector('[data-order-ticket]').textContent)`);
  const strikeNow = Number(await evaluate(`document.querySelector('[data-order-ticket] input[type=number]').value`));
  // Far out of the money the model premium is about zero: the ticket says so and won't buy.
  await setValue('[data-order-ticket] input[type=number]', strikeNow + 60);
  await waitFor(`/almost nothing/.test(document.querySelector('[data-order-ticket]').textContent)`);
  await setValue('[data-order-ticket] input[type=number]', strikeNow);
  await waitFor(`!/almost nothing/.test(document.querySelector('[data-order-ticket]').textContent)`);
  await setValue('[data-order-ticket] [data-trade-tags] select', 'options');
  assert.equal(await evaluate(`document.querySelector('[data-order-ticket] [data-buy]').disabled`), false, await section('[data-order-ticket]'));
  await click('[data-order-ticket] [data-buy]');
  await waitFor(`/C ·/.test(document.querySelector('[data-paper-positions]').textContent)`);
  acc = await account();
  const call = acc.lots.find(l => l.kind === 'call');
  assert.ok(call && call.riskPct > 0, 'the premium is the risk');
  await screenshot('live-1280');
  await click('[data-paper-positions] button', 'Sell');
  await waitFor(`!document.querySelector('[data-paper-positions] table')`);

  // --------------------------------------------------------------------------------- journal
  await view('Journal');
  await waitFor(`!!document.querySelector('[data-paper-journal] table')`);
  assert.ok(await evaluate(`document.querySelectorAll('[data-paper-journal] tbody tr').length`) >= 3);
  await click('[data-paper-journal] button', 'Replay');
  await waitFor(`[...document.querySelectorAll('[data-paper-journal] tbody tr')].every(r => /replay/.test(r.textContent))`);
  await screenshot('journal-1280');

  // ------------------------------------------------------------------------------- scorecard
  await view('Scorecard');
  await waitFor(`!!document.querySelector('[data-method-table] table')`);
  const methods = await section('[data-method-table]');
  assert.match(methods, /Technical/); assert.match(methods, /Quant/); assert.match(methods, /Options/);
  assert.match(await section('[data-results-table]'), /Closed trades\s*2\s*1|Closed trades2\d/);
  // A disciplined, profitable record: 30 live trades at +2R / −1R, 20 replay trades, steady equity.
  await evaluate(`(() => { const a = JSON.parse(localStorage.getItem('subtrack.paper.v1')); const DAY = 86400000; const t0 = Date.now() - 60 * DAY;
    const mk = (i, r, mode) => ({ id: 'x' + mode + i, symbol: 'MSFT', kind: 'stock', qty: 1, entry: 100, exit: 100 + r * 5, openedAt: t0 + i * DAY, closedAt: t0 + i * DAY + 1000, stop: 95, pnl: r * 5, returnPct: r * 0.05, r, reason: r < 0 ? 'stop' : 'target', riskPct: 0.005, mode, method: i % 3 ? 'technical' : 'candles', setup: i % 3 ? 'MACD bullish cross' : 'Hammer' });
    a.closed = [...Array.from({ length: 30 }, (_, i) => mk(i, i % 2 ? -1 : 2, 'live')), ...Array.from({ length: 20 }, (_, i) => mk(i, 1, 'replay'))];
    a.snapshots = Array.from({ length: 30 }, (_, i) => ({ t: t0 + i * DAY, equity: 1000 + i * 2.5 + (i % 2 ? -5 : 0) }));
    localStorage.setItem('subtrack.paper.v1', JSON.stringify(a)); })()`);
  await send('Page.reload');
  await waitFor(`!!document.querySelector('[data-verdict]')`);
  assert.equal(await evaluate(`document.querySelector('[data-verdict]').dataset.verdict`), 'ready', await section('[data-readiness]'));
  assert.ok(await evaluate(`document.querySelectorAll('[data-equity-chart] .recharts-surface').length`) === 1, 'equity chart');
  assert.match(await section('[data-method-table]'), /Strongest so far: (Technical|Candlesticks)/);
  await screenshot('scorecard-ready-1280');
  await shotOf('[data-readiness]', 'section-readiness');

  // ----------------------------------------------------------------------------------- phone
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  for (const name of ['Scorecard', 'Replay', 'Live market', 'Journal']) {
    await view(name);
    await new Promise(r => setTimeout(r, 500));
    assert.ok(await overflow() <= 1, `${name} fits a phone (overflow ${await overflow()}px)`);
    await screenshot(`${name.toLowerCase().replace(' ', '-')}-390`);
  }

  // ------------------------------------------------- inside Investments, reached from Learn
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/investments` });
  await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent.trim().startsWith('Stocks'))`);
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('Stocks')).click()`);
  await waitFor(`!!document.querySelector('[role=tablist][aria-label=Stocks]')`);
  await evaluate(`[...document.querySelectorAll('[role=tablist][aria-label=Stocks] [role=tab]')].find(t => t.textContent.includes('Learn')).click()`);
  await waitFor(`!!document.querySelector('[data-practice-link]')`);
  await click('[data-practice-link]');
  await waitFor(`!!document.querySelector('[data-paper-tab]')`);
  assert.equal(await evaluate(`document.querySelector('[role=tablist][aria-label=Stocks] [aria-selected=true]').textContent.trim()`), 'Paper trade');
  await screenshot('investments-paper-1280');
  assert.deepEqual(exceptions, [], 'No runtime errors');
  console.log(`PASS: Paper trading tab ($1,000 setup, blind replay with a tagged 1%-risk trade, coach plan with fractional shares, model-priced call, journal filter, readiness verdict, phone, Learn → practise link). Screenshots: ${output}/`);
} finally {
  socket?.close(); server?.close();
  if (browser && browser.exitCode === null) { const exited = new Promise(r => browser.once('exit', r)); browser.kill(); await Promise.race([exited, new Promise(r => setTimeout(r, 3000))]); }
  rmSync(directory, { recursive: true, force: true });
}
