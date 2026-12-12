// KuCoin and HTX history: the sync's paging, its week-by-week fallback and HTX's id cursor, in an installed Chromium.
// node scripts/test-exchange-history-browser.mjs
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
const output = 'artifacts/crypto-history-exchanges';
const directory = mkdtempSync(path.join(tmpdir(), 'subtrack-crypto-history-exchanges-'));

let browser; let socket; let server;
try {
  const result = await build({
    stdin: { contents: `
import React from 'react';
import { createRoot } from 'react-dom/client';
import CryptoHistoryDialog from './components/CryptoHistoryDialog';
const DAY = 86400000;
// The sync's pauses between requests run at once here.
const realTimeout = window.setTimeout.bind(window);
window.setTimeout = (fn, ms, ...rest) => realTimeout(fn, ms >= 150 ? 0 : ms, ...rest);
localStorage.setItem('subtrack_crypto_exchange_keys_v1', JSON.stringify({ k1: { apiKey: 'k', apiSecret: 's', passphrase: 'p' }, h1: { apiKey: 'k', apiSecret: 's' } }));
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const within = (step, time) => step.start <= time && step.end >= time;
window.__steps = [];
window.fetch = async (url, init) => {
  if (String(url) !== '/api/crypto/history') return new Response('{}', { status: 400 }); // no past prices: stablecoins only
  const body = JSON.parse(init.body);
  const step = body.step;
  window.__steps.push({ exchange: body.exchange, ...step });
  if (body.exchange === 'kucoin') {
    // KuCoin refuses long windows from November 2026 on, so the sync must fall back to weeks.
    if (step.end - step.start > 8 * DAY && step.end >= Date.UTC(2026, 10, 1)) return json({ error: { message: '400100: The time range cannot exceed 7 days' } }, 502);
    const march = Date.UTC(2022, 2, 10);
    if (step.kind === 'kucoin-deposits' && within(step, march)) {
      return json(step.page === 1
        ? { more: true, transactions: [{ key: 'deposit:a', type: 'deposit', time: new Date(march).toISOString(), inAsset: 'USDT', inAmount: '500', note: 'TRX' }] }
        : { more: false, transactions: [{ key: 'deposit:b', type: 'deposit', time: new Date(march + 3600000).toISOString(), inAsset: 'USDC', inAmount: '250', note: 'ETH' }] });
    }
    const late = Date.UTC(2026, 10, 15);
    if (step.kind === 'kucoin-withdrawals' && within(step, late)) {
      return json({ more: false, transactions: [{ key: 'withdrawal:w', type: 'withdrawal', time: new Date(late).toISOString(), outAsset: 'USDT', outAmount: '100', note: 'TRX · TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE' }] });
    }
    return json({ more: false, transactions: [] });
  }
  // HTX: newest first by id.
  if (step.kind === 'htx-deposits' && step.from === undefined) return json({ more: true, nextFromId: 2, lastId: 3, transactions: step.stopAt >= 3 ? [] : [{ key: 'deposit:3', type: 'deposit', time: '2024-02-01T00:00:00.000Z', inAsset: 'USDT', inAmount: '300', note: 'TRC20USDT' }] });
  if (step.kind === 'htx-deposits') return json({ more: false, lastId: 2, transactions: [{ key: 'deposit:2', type: 'deposit', time: '2024-01-01T00:00:00.000Z', inAsset: 'USDT', inAmount: '200', note: 'TRC20USDT' }] });
  return json({ more: false, transactions: [] });
};
const which = location.hash.slice(1);
const source = which === 'htx' ? { id: 'h1', kind: 'exchange', label: 'HTX', exchange: 'htx' } : { id: 'k1', kind: 'exchange', label: 'KuCoin', exchange: 'kucoin' };
createRoot(document.getElementById('root')).render(<CryptoHistoryDialog source={source} heldAssets={[]} valueUsd={which === 'htx' ? 480 : 700} ownWallets={new Map()} onUseInvested={() => {}} onClose={() => {}} />);
`, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, write: false, format: 'esm',
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"development"' },
  });
  const { css } = await postcss([tailwindcss(), autoprefixer()]).process(readFileSync('styles.css', 'utf8'), { from: 'styles.css' });
  server = createServer((request, response) => {
    if (request.url === '/app.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(result.outputFiles[0].text); }
    else if (request.url === '/styles.css') { response.setHeader('Content-Type', 'text/css'); response.end(css); }
    else if (/^\/crypto-icons\/[a-z0-9]+\.png$/.test(request.url)) {
      response.setHeader('Content-Type', 'image/png');
      response.end(readFileSync(path.join('public', request.url.slice(1))));
    }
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
  const screenshot = async name => {
    const metrics = await send('Page.getLayoutMetrics');
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: metrics.cssContentSize.width, height: Math.min(metrics.cssContentSize.height, 5000), scale: 1 }, captureBeyondViewport: true });
    writeFileSync(`${output}/${name}.png`, Buffer.from(shot.data, 'base64'));
  };
  mkdirSync(output, { recursive: true });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}` });
  const text = () => evaluate('document.body.textContent');
  const clickSync = () => evaluate(`[...document.querySelectorAll('button')].find(b => /Sync (full history|new activity)/.test(b.textContent)).click()`);
  await waitFor(`/Sync full history/.test(document.body.textContent)`);
  assert.ok(!/Import Binance Spot/.test(await text()), 'Binance-only sections are hidden');
  assert.match(await text(), /KuCoin shares crypto deposits and withdrawals/);
  await clickSync();
  await waitFor(`/Found 3 new records/.test(document.body.textContent)`, 1500);
  const steps = await evaluate('window.__steps');
  const refused = steps.filter(s => s.kind === 'kucoin-withdrawals' && s.end - s.start > 8 * 86400000 && s.end >= Date.UTC(2026, 10, 1));
  const weeks = steps.filter(s => s.kind === 'kucoin-withdrawals' && s.end - s.start <= 7 * 86400000);
  assert.equal(refused.length, 1, 'Only the first refused window is asked for in full');
  assert.ok(weeks.length >= 4, `The rest is read a week at a time (${weeks.length})`);
  assert.deepEqual(steps.filter(s => s.kind === 'kucoin-deposits' && s.page === 2).length, 1, 'A second page is read');
  assert.ok(await evaluate(`JSON.parse(localStorage.getItem('subtrack_crypto_history_sync_v1')).k1.cursors['kucoin-withdrawals:weekly'] === 1`), 'Remembered for later syncs');
  await waitFor(`/\\$50\\.00 estimated gain/.test(document.querySelector('[data-crypto-flows]')?.textContent || '')`);
  const flows = await evaluate(`document.querySelector('[data-crypto-flows]').textContent`);
  assert.match(flows, /Sent in from elsewhere · 2.*\$750\.00/, 'Deposits valued');
  assert.match(flows, /Sent out \(withdrawals\) · 1\$100\.00/, 'Withdrawal valued, no Binance Pay wording');
  assert.match(flows, /\$700\.00 held here \+ \$100\.00 out − \$750\.00 in/, 'Return adds up');
  assert.match(flows, /Net put in\$650\.00/);
  await screenshot('kucoin-1280');
  // Again: only what's new, a week at a time where KuCoin refused before.
  await evaluate('window.__steps = []');
  await clickSync();
  await waitFor(`/No new records/.test(document.body.textContent)`, 1500);
  assert.ok((await evaluate('window.__steps')).every(s => s.end - s.start <= 7 * 86400000 || s.kind === 'kucoin-deposits'), 'Later syncs read the refused kind by week');

  // HTX: by record id, newest first, then only newer than what was read.
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?exchange=htx#htx` });
  await new Promise(r => setTimeout(r, 500));
  await waitFor(`/Sync full history/.test(document.body.textContent) && /HTX \\(Huobi\\)|HTX/.test(document.body.textContent)`);
  await clickSync();
  await waitFor(`/Found 2 new records/.test(document.body.textContent)`, 300);
  const htx = (await evaluate('window.__steps')).filter(s => s.exchange === 'htx' && s.kind === 'htx-deposits');
  assert.deepEqual(htx.map(s => [s.from ?? null, s.stopAt ?? null]), [[null, null], [2, null]], 'Pages down by id');
  await evaluate('window.__steps = []');
  await clickSync();
  await waitFor(`/No new records/.test(document.body.textContent)`, 300);
  const again = (await evaluate('window.__steps')).filter(s => s.kind === 'htx-deposits');
  assert.equal(again[0].stopAt, 3, 'Later syncs stop at the newest record already read');
  await waitFor(`/\\$480\\.00 held here \\+ \\$0\\.00 out − \\$500\\.00 in/.test(document.querySelector('[data-crypto-flows]')?.textContent || '')`);
  await screenshot('htx-1280');
  await evaluate(`(() => {
    const details = document.querySelector('[data-htx-import]');
    details.open = true;
    const input = details.querySelector('input[type=file]');
    const csv = 'Time,Pair,Side,Price,Amount,Total,Fee,Order ID\\n2021-11-11 10:20:30,btcusdt,buy-limit,64000,0.01,640,0.00002,111\\n2021/11/12 09:05,BTC/USDT,Sell,66000,0.01,660,0.5,112\\n';
    const transfer = new DataTransfer();
    transfer.items.add(new File([csv], 'htx-trades.csv', { type: 'text/csv' }));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor(`![...document.querySelectorAll('[data-htx-import] button')].find(b => /Import HTX trades/.test(b.textContent))?.disabled`);
  await evaluate(`[...document.querySelectorAll('[data-htx-import] button')].find(b => /Import HTX trades/.test(b.textContent)).click()`);
  await waitFor(`/Imported 2 spot fills/.test(document.body.textContent)`);
  await screenshot('htx-import-1280');
  // Trading performance: the imported 2021 trades show under All, not in the last 30 days.
  await waitFor(`!!document.querySelector('[data-exchange-performance]')`);
  await waitFor(`/No trades closed in this period/.test(document.querySelector('[data-exchange-performance]').textContent)`);
  await evaluate(`[...document.querySelectorAll('[data-exchange-performance] [aria-label=Period] button')].find(b => b.textContent === 'All').click()`);
  await waitFor(`/Trading preference/.test(document.querySelector('[data-exchange-performance]').textContent)`);
  const performance = await evaluate(`(() => { const s = document.querySelector('[data-exchange-performance]'); s.scrollIntoView(); return { text: s.textContent, bars: s.querySelectorAll('.recharts-bar-rectangle').length, ring: s.querySelectorAll('.recharts-pie-sector').length }; })()`);
  assert.match(performance.text, /Win rate/);
  assert.match(performance.text, /Last traded/);
  assert.match(performance.text, /BTC\s*100%/, 'the coin traded shows in the preference ring');
  assert.match(performance.text, /Winning \/ losing\s*1\s*\/\s*0/, 'the round trip won');
  assert.ok(performance.ring >= 1, 'the preference ring is drawn');
  await screenshot('htx-performance-1280');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await new Promise(r => setTimeout(r, 400));
  const overflow = await evaluate(`(() => { const s = document.querySelector('[data-exchange-performance]'); s.scrollIntoView(); return s.scrollWidth - s.clientWidth; })()`);
  assert.ok(overflow <= 1, `The performance section fits a phone (overflow ${overflow}px)`);
  await screenshot('htx-performance-390');
  assert.deepEqual(exceptions, [], 'No runtime errors');
  console.log(`PASS: KuCoin and HTX history sync (paging, week fallback, id cursor) and their return. Screenshots: ${output}/`);
} finally {
  socket?.close(); server?.close();
  if (browser && browser.exitCode === null) { const exited = new Promise(r => browser.once('exit', r)); browser.kill(); await Promise.race([exited, new Promise(r => setTimeout(r, 3000))]); }
  rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
