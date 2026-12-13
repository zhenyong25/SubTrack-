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
const output = 'artifacts/market-tracker';
const directory = mkdtempSync(path.join(tmpdir(), 'subtrack-market-tracker-'));

let browser; let socket; let server;
try {
  const app = await build({
    stdin: { contents: `
import React from 'react';
import { createRoot } from 'react-dom/client';
import InvestmentTab from './components/InvestmentTab';
const json = body => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
window.fetch = async url => {
  if (!String(url).startsWith('/api/stock-history')) return new Response('{}', {status:404});
  const symbol = new URL(url, location.href).searchParams.get('symbol');
  if (symbol === 'SOL-USD') return new Response('{}', {status:503});
  return json({symbol, currency:'USD', name:'Example', candles:Array.from({ length: 540 }, (_, i) => {
    const close = 100 + i * .1 + Math.sin(i / 4) * (symbol === 'BTC-USD' ? 24 : .25);
    return { timestamp: (Math.floor(Date.now()/86400000) - 540 + i) * 86400000, open:close, high:close + 1, low:close - 1, close };
  })});
};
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
  const click = (selector, text) => evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => ${text ? `${JSON.stringify(text)} === e.textContent.trim() || e.textContent.includes(${JSON.stringify(text)})` : 'true'}); if (!el) throw new Error('No ' + ${JSON.stringify(`${selector} ${text || ''}`)}); el.click(); return true; })()`);
  const topic = name => click('[role=tab]', name);
  const section = selector => evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent || ''`);
  const overflow = () => evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  const setValue = (selector, value) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('No ' + ${JSON.stringify(selector)}); const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(String(value))}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true; })()`);
  mkdirSync(output, { recursive: true });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/investments` });
  await waitFor("document.body.innerText.includes('Market tracker')");
  await click('button','Market tracker');
  await waitFor("document.body.innerText.includes('paper trade candidates')");
  assert.match(await section('section[aria-label="Market tracker"]'), /Past 10-session outcomes/);
  await screenshot('desktop');
  await click('section[aria-label="Market tracker"] button','Crypto');
  await click('section[aria-label="Market tracker"] button','BTC');
  await waitFor("document.body.innerText.includes('exceeds your limit')");
  await setValue('select[aria-label="Asset type"]','Crypto');
  await setValue('input[aria-label="Watchlist symbol"]','doge');
  await click('section[aria-label="Market tracker"] button','Add');
  await waitFor("document.querySelector('button[aria-label=\"Remove DOGE-USD\"]') !== null");
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  await screenshot('mobile');
  assert.equal(await overflow(), 0);
  await click('button[aria-label="Remove DOGE-USD"]');
  assert.ok(!(await evaluate("localStorage.getItem('subtrack.marketTracker.v1').includes('DOGE')")));
  await click('button','Refresh');
  await waitFor("document.body.innerText.includes('paper trade candidates')");
  assert.deepEqual(exceptions, []);
  console.log('Market tracker passed');
} finally {
  socket?.close(); server?.close();
  if (browser && browser.exitCode === null) { const exited = new Promise(r => browser.once('exit', r)); browser.kill(); await Promise.race([exited, new Promise(r => setTimeout(r, 3000))]); }
  rmSync(directory, { recursive: true, force: true });
}
