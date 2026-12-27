// Shared series chart: the headline (Total) is a wide band under its thinner parts, so where it equals
// one of them both stay visible; the tooltip lists it first. node scripts/test-series-chart-browser.mjs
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
const output = 'artifacts/series-chart';
const directory = mkdtempSync(path.join(tmpdir(), 'subtrack-series-chart-'));

let browser; let socket; let server;
try {
  const result = await build({
    stdin: { contents: `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { SeriesChart, slotColor } from './components/SeriesChart';
// Total equals Poker for the first half (the other parts at zero), then the parts move apart.
const rows = Array.from({ length: 40 }, (_, i) => { const poker = -i * 100; const stocks = i < 20 ? 0 : -(i - 20) * 400; return { i, total: poker + stocks, Stocks: stocks, Poker: poker }; });
const series = [{ key: 'total', label: 'Total', color: slotColor(0, false) }, { key: 'Stocks', label: 'Stocks', color: slotColor(1, false) }, { key: 'Poker', label: 'Poker', color: slotColor(4, false) }];
createRoot(document.getElementById('root')).render(<div style={{ width: 900, height: 320, margin: 16, padding: 16, background: '#fff' }}><SeriesChart id="t" data={rows} xKey="i" series={series} dark={false} format={v => String(v)} axisFormat={v => String(v)} tickFormat={v => String(v)} labelFormat={v => 'Point ' + v} zeroLine /></div>);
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
  await waitFor(`document.querySelectorAll('.recharts-line-curve').length >= 3`);
  // Drawing order: the Total as a wide band first, then the thinner parts on top of it.
  const strokes = await evaluate(`[...document.querySelectorAll('.recharts-line-curve')].map(p => [p.getAttribute('stroke'), p.getAttribute('stroke-width')])`);
  assert.equal(strokes.length, 3, 'Total, Stocks, Poker');
  assert.equal(strokes[0][1], '4.5', 'Total first, as a wide band');
  assert.ok(strokes.slice(1).every(s => Number(s[1]) < 2), 'Parts thinner, on top: visible inside the band where equal');
  // Hover in the first half, where Total equals Poker: the tooltip lists Total first.
  const box = await evaluate(`(() => { const r = document.querySelector('.recharts-cartesian-grid').getBoundingClientRect(); return { x: r.left + r.width * 0.25, y: r.top + r.height / 2 }; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
  await waitFor(`/Total/.test(document.querySelector('.recharts-tooltip-wrapper')?.textContent || '')`);
  const tip = await evaluate(`[...document.querySelectorAll('.recharts-tooltip-wrapper p')].map(p => p.textContent)`);
  assert.ok(/^Total/.test(tip[1]), 'Tooltip lists Total first: ' + tip.join(' | '));
  assert.equal(tip.filter(t => t.startsWith('Total')).length, 1, 'Total listed once');
  await screenshot('total-over-parts');
  assert.deepEqual(exceptions, [], 'No runtime errors');
  console.log(`PASS: Total is a band under its parts, both visible where equal, and leads the tooltip once. Screenshot: ${output}/`);
} finally {
  socket?.close(); server?.close();
  if (browser && browser.exitCode === null) { const exited = new Promise(r => browser.once('exit', r)); browser.kill(); await Promise.race([exited, new Promise(r => setTimeout(r, 3000))]); }
  rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
