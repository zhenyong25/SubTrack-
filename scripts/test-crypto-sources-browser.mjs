// Crypto > Wallets & exchanges: filter by kind, hide empty ones, sort, in an installed Chromium.
// node scripts/test-crypto-sources-browser.mjs   (run `npm run build` first for current CSS)
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const executable = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(existsSync);
if (!executable) throw new Error('Set CHROME_PATH to an installed Chromium browser.');
const output = 'artifacts/crypto-sources';
const directory = mkdtempSync(path.join(tmpdir(), 'subtrack-crypto-sources-'));

let browser; let socket; let server;
try {
  const result = await build({
    stdin: { contents: `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import CryptoPanel from './components/CryptoPanel';
import { summarize } from './services/cryptoPortfolio';
const sources = [
  { id: 'w1', kind: 'wallet', label: 'EVM wallet 0x5D2b', address: '0x5D2b000000000000000000000000000000004b23', chains: ['ethereum'], createdAt: '2026-01-01' },
  { id: 'w2', kind: 'wallet', label: 'Big wallet', address: '0xdBb2000000000000000000000000000000006E73', chains: ['ethereum'], createdAt: '2026-02-01' },
  { id: 'w3', kind: 'wallet', label: 'Another wallet', address: '0x03B8000000000000000000000000000000001c52', chains: ['base'], createdAt: '2026-03-01' },
  { id: 'e1', kind: 'exchange', label: 'Coinbase', exchange: 'coinbase', createdAt: '2026-04-01' },
  { id: 'e2', kind: 'exchange', label: 'Binance', exchange: 'binance', createdAt: '2026-05-01' },
];
const priced = [
  { sourceId: 'w2', symbol: 'ETH', amount: 0.01, priceUsd: 4810, valueUsd: 48.1 },
  { sourceId: 'w3', symbol: 'ETH', amount: 0.0033, priceUsd: 4810, valueUsd: 15.85 },
  { sourceId: 'e1', symbol: 'USDC', amount: 0.98, priceUsd: 1, valueUsd: 0.98 },
  { sourceId: 'e2', symbol: 'USDT', amount: 0.07, priceUsd: 1, valueUsd: 0.07 },
];
const scans = Object.fromEntries(sources.map(s => [s.id, { scanning: false, scannedAt: Date.now() - 120000, balances: [], errors: [] }]));
const portfolio = { scans, priced, summary: summarize(priced), pricedAt: Date.now(), pricing: false, scanning: false, priceError: undefined, rescan: () => {}, refreshPrices: () => {} };
const App = () => { const [selected, setSelected] = useState('all'); return <CryptoPanel sources={sources} selectedSource={selected} onSelectSource={setSelected} portfolio={portfolio} allPortfolio={portfolio} baseCurrency="SGD" onSaveSource={() => {}} onSaveSources={list => { window.__saved = list; }} onDeleteSource={() => {}} />; };
createRoot(document.getElementById('root')).render(<div style={{ maxWidth: 1200, margin: '0 auto', padding: 16 }}><App /></div>);
`, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, write: false, format: 'esm',
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"development"' },
  });
  const cssFile = readdirSync('dist/assets').find(file => file.startsWith('index-') && file.endsWith('.css'));
  const css = cssFile ? readFileSync(path.join('dist/assets', cssFile)) : '';
  server = createServer((request, response) => {
    if (request.url === '/app.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(result.outputFiles[0].text); }
    else if (request.url === '/styles.css') { response.setHeader('Content-Type', 'text/css'); response.end(css); }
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
  const filterButton = text => `[...document.querySelectorAll('[data-source-filter] button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)}))`;
  const cards = () => evaluate(`[...document.querySelectorAll('button[aria-label^="Holdings for "]')].map(b => b.getAttribute('aria-label').slice(13))`);
  const screenshot = async name => {
    const metrics = await send('Page.getLayoutMetrics');
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: metrics.cssContentSize.width, height: Math.min(metrics.cssContentSize.height, 5000), scale: 1 }, captureBeyondViewport: true });
    writeFileSync(`${output}/${name}.png`, Buffer.from(shot.data, 'base64'));
  };
  mkdirSync(output, { recursive: true });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}` });
  await waitFor(`!!document.querySelector('[data-source-filter]')`);

  assert.deepEqual(await cards(), ['Big wallet', 'Another wallet', 'Coinbase', 'Binance', 'EVM wallet 0x5D2b'], 'Largest first by default');
  assert.ok(await evaluate(`${filterButton('All')}.textContent.includes('5') && ${filterButton('Wallets')}.textContent.includes('3') && ${filterButton('Exchanges')}.textContent.includes('2')`), 'Counts per kind');
  await evaluate(`${filterButton('Exchanges')}.click()`);
  await waitFor(`document.querySelectorAll('button[aria-label^="Holdings for "]').length === 2`);
  assert.deepEqual(await cards(), ['Coinbase', 'Binance'], 'Exchanges only');
  await evaluate(`${filterButton('Wallets')}.click()`);
  await waitFor(`document.querySelectorAll('button[aria-label^="Holdings for "]').length === 3`);
  await evaluate(`${filterButton('Hide empty')}.click()`);
  await waitFor(`document.querySelectorAll('button[aria-label^="Holdings for "]').length === 2`);
  assert.deepEqual(await cards(), ['Big wallet', 'Another wallet'], 'Empty wallet hidden');
  await screenshot('sources-1280');
  await evaluate(`(() => { const s = document.querySelector('select[aria-label="Sort wallets and exchanges"]'); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, 'name'); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await waitFor(`document.querySelector('button[aria-label^="Holdings for "]').getAttribute('aria-label').endsWith('Another wallet')`);
  await evaluate(`${filterButton('All')}.click()`);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await new Promise(r => setTimeout(r, 300));
  const overflow = await evaluate(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  assert.ok(overflow <= 1, `Fits a phone (${overflow}px)`);
  await screenshot('sources-390');
  // Amounts invested for every wallet and exchange, saved in one go.
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  assert.ok(await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.startsWith('Amounts invested')); if (!b) return false; const missing = /5 missing/.test(b.textContent); b.click(); return missing; })()`), 'Amounts invested shows how many are missing');
  await waitFor(`!!document.querySelector('[role="dialog"][aria-label="Amounts invested"]')`);
  const type = (label, value) => evaluate(`(() => { const input = document.querySelector('[aria-label="${label}"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await type('Amount invested in Big wallet', '60');
  await type('Amount invested in Coinbase', '1.5');
  await waitFor(`/Save 2 changes/.test(document.querySelector('[role="dialog"][aria-label="Amounts invested"]').textContent) && /Total in SGD: 61.50/.test(document.querySelector('[role="dialog"][aria-label="Amounts invested"]').textContent)`);
  await screenshot('amounts-invested');
  await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.startsWith('Save 2')).click()`);
  await waitFor(`Array.isArray(window.__saved)`);
  const saved = await evaluate(`window.__saved.map(s => [s.id, s.investedAmount, s.investedCurrency])`);
  assert.deepEqual(saved, [['w2', 60, 'SGD'], ['e1', 1.5, 'SGD']], 'Only the changed sources are saved, together');
  assert.deepEqual(exceptions, [], 'No runtime errors');
  console.log(`PASS: wallets and exchanges filter by kind, hide empty ones and sort; amounts invested save together. Screenshots: ${output}/`);
} finally {
  socket?.close(); server?.close();
  if (browser && browser.exitCode === null) { const exited = new Promise(r => browser.once('exit', r)); browser.kill(); await Promise.race([exited, new Promise(r => setTimeout(r, 3000))]); }
  rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
