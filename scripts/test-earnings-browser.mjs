import { build } from 'esbuild';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const executable = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium'].find(existsSync);
if (!executable) throw new Error('Chromium is required.');
const directory = mkdtempSync(path.join(tmpdir(), 'subtrack-earnings-browser-'));
let browser, socket, server;
try {
  const bundle = await build({ entryPoints: ['tests/earnings-browser-fixture.tsx'], bundle: true, write: false, format: 'iife', define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' } });
  const css = readFileSync(path.join('dist/assets', readdirSync('dist/assets').find(f => f.startsWith('index-') && f.endsWith('.css'))));
  server = createServer((req, res) => {
    if (req.url === '/app.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(bundle.outputFiles[0].contents); }
    else if (req.url === '/styles.css') { res.setHeader('Content-Type', 'text/css'); res.end(css); }
    else { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>'); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  browser = spawn(executable, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${directory}`, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  const url = await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error('Browser startup timed out')), 15000); browser.on('error', reject); browser.stderr.on('data', data => { const match = data.toString().match(/DevTools listening on (ws:\/\/\S+)/); if (match) { clearTimeout(timer); resolve(match[1]); } }); });
  const target = await (await fetch(`http://${new URL(url).host}/json/new?about:blank`, { method: 'PUT' })).json();
  socket = new WebSocket(target.webSocketDebuggerUrl); await new Promise(r => socket.addEventListener('open', r, { once: true }));
  let id = 0; const pending = new Map(), errors = [];
  socket.addEventListener('message', e => { const d = JSON.parse(e.data); if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text); if (pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.reject(d.error) : p.resolve(d.result); } });
  const send = (method, params = {}) => new Promise((resolve, reject) => { pending.set(++id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const until = async (expression, label) => { for (let i = 0; i < 180; i++) { assert.deepEqual(errors, []); if (await evaluate(expression)) return; await new Promise(r => setTimeout(r, 50)); } throw new Error('Timed out: ' + label); };
  await send('Runtime.enable'); await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1200, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}` });
  await until(`document.body.textContent.includes('Showing 4 of 4')`, 'all sizes shown by default');
  assert.ok(await evaluate(`document.body.textContent.includes('Exchange lookup is temporarily unavailable')`), 'Missing metadata explains why labels are unverified');
  await evaluate(`document.querySelector('button[aria-label="Next week"]').click()`);
  await until(`window.earningsRequests === 2 && document.body.textContent.includes('Showing 4 of 4')`, 'next week loads');
  await evaluate(`document.querySelector('button[aria-label="Previous week"]').click()`);
  await until(`window.earningsRequests === 3 && document.body.textContent.includes('Showing 4 of 4')`, 'incomplete calendar is fetched again');
  assert.equal(await evaluate(`document.body.textContent.includes('Exchange lookup is temporarily unavailable')`), false, 'Recovered labels replace the warning');
  await evaluate(`document.querySelector('button[aria-label="Refresh earnings"]').click()`);
  await until(`window.earningsRequests === 4 && document.body.textContent.includes('Showing 4 of 4')`, 'refresh bypasses cached calendar');
  const select = (label, value) => evaluate(`(() => { const element = document.querySelector('select[aria-label="${label}"]'); const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(element, '${value}'); element.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const click = text => evaluate(`Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === ${JSON.stringify(text)}).click()`);
  await select('Listing exchange', 'NYSE');
  await until(`document.body.textContent.includes('Showing 1 of 4')`, 'NYSE filter');
  assert.ok(await evaluate(`!!document.querySelector('button[title^="Home Depot"]')`));
  await click('Clear filters');
  await until(`document.body.textContent.includes('Showing 4 of 4')`, 'clear filters');
  await select('Minimum market cap', '10000000000');
  await until(`document.body.textContent.includes('Showing 2 of 4')`, 'large caps only');
  await click('My tickers (1)');
  await until(`document.body.textContent.includes('Showing 1 of 4') && !!document.querySelector('button[title^="Small company"]')`, 'watchlist ignores size filter');
  await click('Clear filters');
  await until(`document.body.textContent.includes('Showing 4 of 4')`, 'restore all reports');
  await evaluate(`document.querySelector('button[title^="Home Depot"]').click()`);
  await until(`document.body.textContent.includes('Close details') || !!document.querySelector('button[aria-label="Close details"]')`, 'company details');
  assert.ok(await evaluate(`document.body.textContent.includes('Exchange') && document.body.textContent.includes('NYSE')`));
  await select('Listing exchange', 'Nasdaq');
  await until(`document.body.textContent.includes('Showing 1 of 4') && !document.querySelector('button[aria-label="Close details"]')`, 'changing filter clears stale details');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  assert.ok(await evaluate('document.documentElement.scrollWidth <= 390'), 'Mobile calendar fits');
  assert.deepEqual(errors, []);
  console.log('PASS: metadata revalidation, failed lookup recovery, manual refresh, exchange filters, stale details, report counts, watchlist and mobile layout.');
} finally {
  socket?.close(); if (browser?.exitCode === null) { if (process.platform === 'win32') await new Promise(r => spawn('taskkill', ['/pid', String(browser.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('close', r)); else browser.kill(); }
  server?.close();
  if (path.dirname(path.resolve(directory)) !== path.resolve(tmpdir()) || !path.basename(directory).startsWith('subtrack-earnings-browser-')) throw new Error('Unexpected test directory');
  rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
}
