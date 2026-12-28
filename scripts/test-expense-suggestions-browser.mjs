import { build } from 'esbuild';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const executable = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium'].find(existsSync);
if (!executable) throw new Error('Chromium is required.');
const directory = mkdtempSync(path.join(tmpdir(), 'subtrack-expense-suggestions-'));
let browser, socket, server;
try {
  const bundle = await build({ entryPoints: ['tests/expense-suggestions-fixture.tsx'], bundle: true, write: false, format: 'iife', define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' }, plugins: [{ name: 'stub-import-model', setup(builder) { builder.onLoad({ filter: /[\\/]huggingFaceService\.ts$/ }, () => ({ loader: 'js', contents: 'export const extractPdfText = async () => ""; export const requestChatCompletion = async () => { throw new Error("Model not used in browser tests"); };' })); } }] });
  const css = readFileSync(path.join('dist/assets', readdirSync('dist/assets').find(f => f.startsWith('index-') && f.endsWith('.css'))));
  server = createServer((req, res) => {
    if (req.url === '/app.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(bundle.outputFiles[0].contents); }
    else if (req.url === '/styles.css') { res.setHeader('Content-Type', 'text/css'); res.end(css); }
    else { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>'); }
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
  // 1:30am on 29 Dec in Singapore is still 28 Dec in UTC.
  await send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Singapore' });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const now = Date.UTC(2026, 11, 28, 17, 30), Real = Date; window.Date = class extends Real { constructor(...a) { a.length ? super(...a) : super(now); } static now() { return now; } }; })()` });
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}` });
  await until(`!!document.querySelector('#expense-name')`, 'form loaded');
  const type = async (selector, text) => { await evaluate(`(() => { const el = document.querySelector('${selector}'); el.focus(); el.select(); })()`); await send('Input.insertText', { text }); await new Promise(r => setTimeout(r, 80)); };
  const press = async (key, code) => { for (const kind of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type: kind, key, code: key, windowsVirtualKeyCode: code }); await new Promise(r => setTimeout(r, 80)); };
  const options = () => evaluate(`[...document.querySelectorAll('[aria-label="Past expenses"] [role=option]')].map(o => o.innerText)`);
  const value = selector => evaluate(`document.querySelector('${selector}').value`);
  const shot = async name => { if (process.env.SHOTS) writeFileSync(`${process.env.SHOTS}/${name}.png`, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });

  assert.equal(await value('#expense-date'), '2026-12-29', 'defaults to the local date');

  await type('#expense-name', 'chi');
  assert.equal((await options()).length, 2);
  assert.match((await options())[0], /Chicken rice[\s\S]*2 times[\s\S]*6\.00 SGD/);
  await new Promise(r => setTimeout(r, 500)); await shot('expense-suggestions');
  await press('Escape', 27);
  assert.equal((await options()).length, 0, 'Escape closes');

  // Real tap: the option must survive the input losing focus.
  await type('#expense-name', 'netf');
  const box = await evaluate(`(() => { const r = document.querySelector('[aria-label="Past expenses"] [role=option]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  for (const kind of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type: kind, ...box, button: 'left', clickCount: 1 });
  await until(`document.activeElement?.id === 'expense-amount'`, 'amount focused');
  assert.deepEqual([await value('#expense-name'), await value('#expense-amount'), await value('#expense-currency'), await value('#expense-category')], ['Netflix', '15.98', 'USD', 'Entertainment']);
  await send('Input.insertText', { text: '17' });
  await until(`document.querySelector('#expense-amount').value === '17'`, 'typing replaces the amount');
  await shot('expense-suggestions-filled');

  // Picking another by keyboard keeps the typed amount and drops the old card.
  await type('#expense-name', 'chick'); await press('ArrowDown', 40); await press('Enter', 13);
  await evaluate(`document.querySelector('button[type=submit]').click()`);
  await until('!!window.saved', 'saved');
  const saved = await evaluate('window.saved');
  assert.deepEqual([saved.name, saved.amount, saved.currency, saved.category, saved.linkedCardId], ['Chicken rice', 17, 'USD', 'Food', undefined]);

  // Editing: only the name changes.
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?edit` });
  await until(`document.querySelector('#expense-name')?.value === 'Chips'`, 'edit form');
  await type('#expense-name', 'netf'); await press('ArrowDown', 40); await press('Enter', 13);
  assert.deepEqual([await value('#expense-name'), await value('#expense-amount'), await value('#expense-category')], ['Netflix', '3', 'Food']);

  // The other forms default to the local date too.
  for (const form of ['income', 'subscription']) {
    await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?${form}` });
    await until(`location.search === '?${form}' && !!document.querySelector('input[type=date]')`, form + ' form');
    assert.equal(await value('input[type=date]'), '2026-12-29', form + ' defaults to the local date');
  }
  assert.deepEqual(errors, []);
  console.log('PASS: suggestions, tap and keyboard pick, details filled, typed amount kept, edit changes name only, local default dates.');

} finally {
  socket?.close(); if (browser?.exitCode === null) { if (process.platform === 'win32') await new Promise(r => spawn('taskkill', ['/pid', String(browser.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('close', r)); else browser.kill(); }
  server?.close();
  if (path.dirname(path.resolve(directory)) !== path.resolve(tmpdir()) || !path.basename(directory).startsWith('subtrack-expense-suggestions-')) throw new Error('Unexpected test directory');
  rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
}
