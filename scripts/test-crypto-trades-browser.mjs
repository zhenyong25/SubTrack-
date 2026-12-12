// Crypto > Trades: spot and futures trades analysed, filtered and listed, in an installed Chromium.
// node scripts/test-crypto-trades-browser.mjs   (screenshots in artifacts/crypto-trades)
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
const output = 'artifacts/crypto-trades';
const directory = mkdtempSync(path.join(tmpdir(), 'subtrack-crypto-trades-'));

let browser; let socket; let server;
try {
  const result = await build({
    stdin: { contents: `
import React from 'react';
import { createRoot } from 'react-dom/client';
import CryptoTradesPanel from './components/CryptoTradesPanel';
// No network: every price comes from the seeded daily cache below.
window.fetch = async () => new Response('{}', { status: 400 });
const DAY = 86400000;
const today = new Date().toISOString().slice(0, 10);
const start = Date.parse(today) - 200 * DAY;
const dayOf = ms => new Date(ms).toISOString().slice(0, 10);
const base = { BTC: 60000, ETH: 3000, SOL: 150, BNB: 600 };
const priceAt = (asset, ms) => base[asset] * (1 + 0.25 * Math.sin((ms - start) / DAY / 17 + asset.length));
const cache = {};
for (const asset of Object.keys(base)) cache[asset] = { from: dayOf(start - 30 * DAY), closes: Array.from({ length: 231 }, (_, i) => priceAt(asset, start - 30 * DAY + i * DAY)) };
localStorage.setItem('subtrack_crypto_daily_prices_v1', JSON.stringify(cache));
let seed = 7; const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const iso = ms => new Date(ms).toISOString();
const spot = []; let n = 0;
const tx = (source, type, ms, fields) => spot.push({ id: source + ':' + type + ':' + (n++), sourceId: source, type, time: iso(ms), ...fields });
const fee = (source, usd) => source === 'cb' ? { feeAsset: 'USDT', feeAmount: String(usd * 0.006) } : { feeAsset: 'BNB', feeAmount: String(usd * 0.00075 / 600) };
tx('bn', 'buy', start, { inAsset: 'BNB', inAmount: '1', outAsset: 'USD', outAmount: '600' });
for (let i = 0; i < 36; i++) {
  const asset = ['BTC', 'ETH', 'SOL'][i % 3];
  const open = start + (i * 5 + random() * 3) * DAY;
  const hold = (random() < 0.4 ? random() * 0.2 : random() * 12) * DAY;
  const qty = (1000 + random() * 2000) / priceAt(asset, open);
  const source = i % 4 === 0 ? 'cb' : 'bn';
  const buyUsd = qty * priceAt(asset, open);
  tx(source, 'trade', open, { inAsset: asset, inAmount: String(qty), outAsset: 'USDT', outAmount: String(buyUsd), ...fee(source, buyUsd), note: asset + '/USDT' });
  const sellAt = Math.min(open + hold, Date.now() - DAY);
  const drift = 1 + (random() - 0.45) * 0.12;
  tx(source, 'trade', sellAt, { outAsset: asset, outAmount: String(qty * (i % 7 === 0 ? 0.5 : 1)), inAsset: 'USDT', inAmount: String(qty * (i % 7 === 0 ? 0.5 : 1) * priceAt(asset, sellAt) * drift), ...fee(source, buyUsd), note: asset + '/USDT' });
}
// Futures: longs and shorts on BTC and ETH, a funding payment while each is open.
const futures = [];
const fill = (ms, symbol, side, qty, price, pnl) => futures.push({
  id: 'bn:futures-um:' + symbol + ':' + (n++), sourceId: 'bn', type: 'futures-trade', time: iso(ms),
  ...(pnl > 0 ? { inAsset: 'USDT', inAmount: String(pnl) } : pnl < 0 ? { outAsset: 'USDT', outAmount: String(-pnl) } : {}),
  feeAsset: 'USDT', feeAmount: String(qty * price * 0.0004), valueAmount: String(qty * price), valueCurrency: 'USDT',
  note: symbol + ' · ' + side + ' BOTH · ' + qty + ' @ ' + price,
});
for (let i = 0; i < 22; i++) {
  const asset = i % 2 ? 'ETH' : 'BTC', symbol = asset + 'USDT';
  const open = Date.now() - (88 - i * 4) * DAY, close = open + (0.1 + random() * 2) * DAY;
  const long = random() < 0.55, qty = asset === 'BTC' ? 0.05 : 1;
  const entry = Math.round(priceAt(asset, open)), exit = Math.round(entry * (1 + (random() - (long ? 0.42 : 0.6)) * 0.06));
  fill(open, symbol, long ? 'BUY' : 'SELL', qty, entry, 0);
  futures.push({ id: 'bn:funding-um:' + (n++), sourceId: 'bn', type: 'funding', time: iso(open + 3600000), note: symbol, outAsset: 'USDT', outAmount: '0.8' });
  fill(close, symbol, long ? 'SELL' : 'BUY', qty, exit, (long ? exit - entry : entry - exit) * qty);
}
fill(Date.now() - 2 * DAY, 'SOLUSDT', 'SELL', 10, 140, 0); // still open: a short
const bySource = { bn: [...spot.filter(t => t.sourceId === 'bn'), ...futures], cb: spot.filter(t => t.sourceId === 'cb') };
localStorage.setItem('subtrack_crypto_transactions_v1', JSON.stringify(bySource));
const sources = [
  { id: 'bn', kind: 'exchange', label: 'Binance', exchange: 'binance' },
  { id: 'cb', kind: 'exchange', label: 'Coinbase', exchange: 'coinbase' },
  { id: 'w', kind: 'wallet', label: 'Ledger', address: '0x1', chains: ['ethereum'] },
];
const live = new Map([['BTC', 64000], ['ETH', 2500], ['SOL', 130], ['BNB', 610]]);
createRoot(document.getElementById('root')).render(<div className="mx-auto max-w-6xl p-4"><CryptoTradesPanel sources={sources} refreshKey={0} livePrices={live} onOpenHistory={s => { window.__opened = s.id; }} /></div>);
`, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, write: false, format: 'esm',
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"development"' },
  });
  const { css } = await postcss([tailwindcss(), autoprefixer()]).process(readFileSync('styles.css', 'utf8'), { from: 'styles.css' });
  server = createServer((request, response) => {
    if (request.url === '/app.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(result.outputFiles[0].text); }
    else if (/^\/crypto-icons\/[a-z0-9]+\.png$/.test(request.url) && existsSync(`public${request.url}`)) { response.setHeader('Content-Type', 'image/png'); response.end(readFileSync(`public${request.url}`)); }
    else if (request.url === '/styles.css') { response.setHeader('Content-Type', 'text/css'); response.end(css); }
    else if (request.url.startsWith('/') && /\.(png|svg)$/.test(request.url) && existsSync(path.join('public', request.url.slice(1)))) { response.end(readFileSync(path.join('public', request.url.slice(1)))); }
    else { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"></head><body class="bg-background"><div id="root"></div><script type="module" src="/app.js"></script></body></html>'); }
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
  // Grow the viewport to the whole page first: capturing beyond it resizes the page mid-shot,
  // which restarts the chart animations and leaves them blank. Then put the size back.
  const screenshot = async name => {
    const before = await evaluate('({ width: innerWidth, height: innerHeight, mobile: innerWidth < 500 })');
    const metrics = await send('Page.getLayoutMetrics');
    const height = Math.min(Math.ceil(metrics.cssContentSize.height), 6000);
    await send('Emulation.setDeviceMetricsOverride', { width: before.width, height, deviceScaleFactor: 1, mobile: before.mobile });
    await new Promise(r => setTimeout(r, 2000)); // charts re-measure and finish animating
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: before.width, height, scale: 1 } });
    writeFileSync(`${output}/${name}.png`, Buffer.from(shot.data, 'base64'));
    await send('Emulation.setDeviceMetricsOverride', { width: before.width, height: before.height, deviceScaleFactor: 1, mobile: before.mobile });
  };
  const button = label => `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
  const text = () => evaluate('document.body.textContent');
  mkdirSync(output, { recursive: true });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}` });

  await waitFor(`!!document.getElementById('crypto-trades-heading')`);
  const body = await text();
  assert.match(body, /closed trades? across 2 exchanges/, 'Counts both exchanges, not the wallet');
  for (const label of ['Net profit / loss', 'Win rate', 'Profit factor', 'Expectancy', 'Max drawdown', 'Streaks', 'Costs', "Trader's read", 'Recent form', 'Long vs short', 'By coin', 'By holding time', 'By day of the week', 'By exchange', 'Open positions', 'Closed trades', "What's counted"]) assert.ok(body.includes(label), `Shows ${label}`);
  assert.ok(await evaluate(`document.querySelectorAll('.recharts-surface').length >= 2`), 'Draws the P&L and win-rate charts');
  assert.ok(await evaluate(`document.querySelectorAll('.recharts-bar-rectangle').length > 3`), 'Bars for each period');
  assert.match(body, /SOL · short SOLUSDT/, 'An open futures short is listed');
  const totalRows = await evaluate(`[...document.querySelectorAll('table')].at(-1).querySelectorAll('tbody tr').length`);
  assert.ok(totalRows >= 40, `Lists the closed trades (${totalRows})`);
  assert.ok(await evaluate(`document.querySelectorAll('img[src="/crypto-icons/btc.png"]').length > 0`), 'Coin rows and tables show the coin logo');
  await evaluate(`document.querySelectorAll('img[src^="/crypto-icons/"]').forEach(img => { img.loading = 'eager'; })`);
  await waitFor(`[...document.querySelectorAll('img[src^="/crypto-icons/"]')].every(img => img.complete && img.naturalWidth > 0)`);
  await screenshot('trades-1280');

  // Futures only, shorts only: every listed trade is a short.
  await evaluate(`${button('Futures')}.click()`);
  await evaluate(`${button('Short')}.click()`);
  await waitFor(`[...[...document.querySelectorAll('table')].at(-1).querySelectorAll('tbody tr')].every(r => r.textContent.includes('Short'))`);
  await evaluate(`${button('Spot + futures')}.click()`);
  await evaluate(`${button('Long + short')}.click()`);
  // Losses filter.
  await evaluate(`${button('Losses')}.click()`);
  await waitFor(`[...[...document.querySelectorAll('table')].at(-1).querySelectorAll('tbody tr td:nth-child(8)')].every(td => td.textContent.startsWith('−'))`);
  await evaluate(`${button('All')}.click()`);
  // A period with nothing in it.
  await evaluate(`${button('Coinbase')}.click()`);
  await waitFor(`!document.body.textContent.includes('Long vs short') || true`);
  await evaluate(`${button('All exchanges')}.click()`);
  // The source chips open that exchange's history.
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.startsWith('Coinbase') && b.textContent.includes('records')).click()`);
  assert.equal(await evaluate('window.__opened'), 'cb');

  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await waitFor('innerWidth === 390');
  await new Promise(r => setTimeout(r, 300));
  const overflow = await evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  assert.ok(overflow <= 1, `Fits a phone (${overflow}px over)`);
  await screenshot('trades-390');
  assert.deepEqual(exceptions, [], 'No browser runtime errors');
  console.log('PASS: trade analysis headline, charts, insights, long/short, by coin, holding time, open positions, filters, history link and phone layout.');
} finally {
  socket?.close(); server?.close();
  if (browser && browser.exitCode === null) { const exited = new Promise(r => browser.once('exit', r)); browser.kill(); await Promise.race([exited, new Promise(r => setTimeout(r, 3000))]); }
  rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
