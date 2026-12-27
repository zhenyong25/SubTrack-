import { build } from 'esbuild';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const executable = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium'].find(existsSync);
if (!executable) throw new Error('Chromium is required.');
const directory = mkdtempSync(path.join(tmpdir(), 'subtrack-battle-browser-'));
let browser, socket, server;
try {
  const bundle = await build({ entryPoints: ['tests/battle-browser-fixture.tsx'], bundle: true, write: false, format: 'iife', define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' }, plugins: [{ name: 'stub-import-model', setup(builder) { builder.onLoad({ filter: /[\\/]huggingFaceService\.ts$/ }, () => ({ loader: 'js', contents: 'export const extractPdfText = async () => ""; export const requestChatCompletion = async () => { throw new Error("Model not used in browser tests"); };' })); } }] });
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
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}` });
  await until(`document.body.textContent.includes('Creature Clash')`, 'battle lobby loaded');
  const fill = async (label, value) => {
    await evaluate(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.trim().startsWith(${JSON.stringify(label)})); const el = l?.querySelector('input,select,textarea'); if (!el) throw new Error('Missing field: ' + ${JSON.stringify(label)}); const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto,'value').set.call(el, ${JSON.stringify(String(value))}); el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); })()`);
    await new Promise(r => setTimeout(r, 50));
  };
  const button = label => `[...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(label)}))`;
  const press = async label => { assert.ok(await evaluate(`!!${button(label)}`), 'button: ' + label); await evaluate(`${button(label)}.click()`); await new Promise(r => setTimeout(r, 120)); };
  const shot = async name => { if (process.env.SHOTS) writeFileSync(`${process.env.SHOTS}/${name}.png`, Buffer.from((await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })).data, 'base64')); };


  // 1. The deck simulator compares two decks over many computer games.
  await fill('Games', 50);
  await press('Run');
  await until(`document.body.innerText.includes('50 games ·')`, 'simulation finished');
  await shot('battle-lobby');

  // 2. Play a whole game against the easy rival by clicking: set up, attach energy, attack, promote.
  await fill('Rival skill', 'easy');
  await press('Start battle');
  await until(`!!document.querySelector('[data-hand-card]')`, 'hand dealt');
  await evaluate(`[...document.querySelectorAll('[data-hand-card="creature"]')].find(b => b.textContent.includes('Basic')).click()`);
  await until(`document.body.innerText.includes('then start')`, 'active chosen');
  for (let i = 0; i < 5; i++) {
    const benched = await evaluate(`(() => { const b = [...document.querySelectorAll('[data-hand-card="creature"]')].find(b => b.textContent.includes('Basic')); if (!b) return false; b.click(); return true; })()`);
    if (!benched) break;
    await new Promise(r => setTimeout(r, 60));
  }
  await press('Start battle');
  let moves = 0, attacks = 0, energy = 0;
  for (let step = 0; step < 4000; step++) {
    const status = await evaluate(`document.querySelector('[role=status]')?.textContent || ''`);
    if (/You won|Rival won|draw/.test(status)) break;
    if (status.startsWith('Your creature was knocked out')) { await evaluate(`document.querySelector('[data-target]').click()`); moves++; await new Promise(r => setTimeout(r, 80)); continue; }
    if (!status.startsWith('Your turn')) { await new Promise(r => setTimeout(r, 100)); continue; }
    // Attach the first energy that has a target, preferring the active creature.
    const attached = await evaluate(`(async () => {
      for (const card of document.querySelectorAll('[data-hand-card="energy"]')) {
        card.click(); await new Promise(r => setTimeout(r, 40));
        const target = document.querySelector('[data-target]');
        if (target) { target.click(); await new Promise(r => setTimeout(r, 40)); return true; }
        card.click(); await new Promise(r => setTimeout(r, 40));
      }
      return false; })()`);
    if (attached) energy++;
    const attack = await evaluate(`(() => { const list = [...document.querySelectorAll('[data-attack]:not([disabled])')]; const b = list[list.length - 1]; if (!b) return false; b.click(); return true; })()`);
    if (attack) attacks++;
    else await press('End turn');
    moves++;
    await new Promise(r => setTimeout(r, 120));
  }
  const final = await evaluate(`document.querySelector('[role=status]').textContent`);
  assert.match(final, /You won|Rival won|draw/);
  assert.ok(energy > 0 && attacks > 0, `played ${energy} energy and ${attacks} attacks`);
  assert.deepEqual(errors, []);
  const record = await evaluate(`JSON.parse(localStorage.getItem('subtrack_battle_record'))`);
  assert.equal(record.wins + record.losses + record.draws, 1);
  await shot('battle-over');
  console.log(`Battle browser test passed: "${final}" after ${moves} moves, ${attacks} attacks.`);
} finally {
  socket?.close(); if (browser?.exitCode === null) { if (process.platform === 'win32') await new Promise(r => spawn('taskkill', ['/pid', String(browser.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('close', r)); else browser.kill(); }
  server?.close();
  if (path.dirname(path.resolve(directory)) !== path.resolve(tmpdir()) || !path.basename(directory).startsWith('subtrack-battle-browser-')) throw new Error('Unexpected test directory');
  rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
}
