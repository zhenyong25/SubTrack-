// Poker > import GG tournament summaries, then the Analysis view, in an installed Chromium.
// node scripts/test-poker-import-browser.mjs [--files=<folder of GG .txt summaries>]
// Without --files it imports generated summaries. Screenshots go to artifacts/poker-import/.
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
const output = 'artifacts/poker-import';
const directory = mkdtempSync(path.join(tmpdir(), 'subtrack-poker-import-'));
const filesArgument = process.argv.find(value => value.startsWith('--files='))?.slice(8);

// Generated summaries: a spread of finishes, bounty and regular, one re-entry, one yuan event.
const generated = Array.from({ length: 24 }, (_, i) => {
  const bounty = i % 3 === 0;
  const players = 1000 + i * 50;
  const place = [40, 120, 300, 600, 900][i % 5];
  const won = place <= 150 ? 12.5 : bounty && i % 2 ? 2 : 0;
  const yuan = i === 23;
  const c = yuan ? '¥' : '$';
  return [`Tournament #9000${i}, ${bounty ? 'Bounty Hunters Special' : i % 4 === 1 ? 'Mini Superstack Turbo' : 'Daily Special'} ${c}${yuan ? 22 : 5}, Hold'em No Limit`,
    `Buy-in: ${bounty ? `${c}2.2+${c}0.3+${c}2.5` : `${c}4.6+${c}0.4`}`, `${players} Players`, `Tournament started 2026/11/${String(1 + (i % 28)).padStart(2, '0')} ${String(12 + (i % 11)).padStart(2, '0')}:05:00 `,
    `${place}th : Hero, ${c}${won}`, `You finished the tournament in ${place}th place.`, `You ${i % 7 === 0 ? 'made 1 re-entries and ' : ''}received a total of ${c}${won}.`].join('\n');
});
const fixtureDir = filesArgument || path.join(directory, 'summaries');
if (!filesArgument) { mkdirSync(fixtureDir); generated.forEach((text, i) => writeFileSync(path.join(fixtureDir, `GG summary ${i}.txt`), text)); }
// With generated summaries, one tournament is already logged by hand (summary 1): the import links it.
const handLogged = filesArgument ? [] : [{ id: 'hand-logged', investmentId: 'poker', tournamentDate: '2026-11-02', tournamentName: 'Mini Superstack Turbo', entries: 1, buyInUsd: 5, cashoutUsd: 12.5, bountyUsd: 0, notes: 'logged by hand' }];
const fixtureFiles = readdirSync(fixtureDir).filter(name => name.endsWith('.txt')).map(name => path.resolve(fixtureDir, name));

let browser; let socket; let server;
try {
  const result = await build({
    stdin: { contents: `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import PokerPanel from './components/PokerPanel';
function Harness() {
  const [tournaments, setTournaments] = useState(${JSON.stringify(handLogged)});
  window.__tournaments = tournaments;
  return <div style={{ maxWidth: 1200, margin: '0 auto', padding: 16 }}><PokerPanel tournaments={tournaments} sessions={[]} bankroll={[]}
    onSaveTournament={t => setTournaments(current => [...current, t])} onImportTournaments={list => setTournaments(current => [...current.map(t => list.find(l => l.id === t.id) || t), ...list.filter(l => !current.some(t => t.id === l.id))])}
    onDeleteTournament={() => {}} onSaveSession={() => {}} onDeleteSession={() => {}} onSaveBankrollEvent={() => {}} onDeleteBankrollEvent={() => {}} /></div>;
}
createRoot(document.getElementById('root')).render(<Harness />);
`, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, write: false, format: 'esm',
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"development"' },
    // Offline: the yuan rate falls back to the app's fixed table.
    plugins: [{ name: 'offline', setup(builder) { builder.onLoad({ filter: /[\\/]stockQuoteService\.ts$/ }, () => ({ contents: 'export const fetchStockQuote = async () => { throw new Error("offline"); };', loader: 'js' })); } }],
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
  const waitFor = async expression => { for (let i = 0; i < 80; i++) { if (await evaluate(expression)) return; await new Promise(r => setTimeout(r, 100)); } throw new Error(`Timed out: ${expression}`); };
  const click = text => evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)}); if (!b) return false; b.click(); return true; })()`);
  const screenshot = async name => {
    const metrics = await send('Page.getLayoutMetrics');
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: metrics.cssContentSize.width, height: Math.min(metrics.cssContentSize.height, 4000), scale: 1 }, captureBeyondViewport: true });
    writeFileSync(`${output}/${name}.png`, Buffer.from(shot.data, 'base64'));
  };
  mkdirSync(output, { recursive: true });
  await send('Runtime.enable'); await send('DOM.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}` });
  await waitFor(`!!document.querySelector('[aria-label="Poker view"]')`);

  assert.ok(await click('Tournaments'), 'Tournaments view is offered');
  assert.ok(await click('Analysis'), 'Analysis sub-tab is offered');
  assert.ok(await click('Import GG summaries'), 'Import button on the empty Analysis view');
  await waitFor(`!!document.querySelector('[role="dialog"] input[type="file"]')`);
  const input = await send('Runtime.evaluate', { expression: `document.querySelector('[role="dialog"] input[type="file"]')` });
  await send('DOM.setFileInputFiles', { objectId: input.result.objectId, files: fixtureFiles });
  await waitFor(`/new tournament/.test(document.querySelector('[role="dialog"]').textContent)`);
  const found = await evaluate(`document.querySelector('[role="dialog"]').textContent.match(/(\\d+) new tournament/)[1]`);
  assert.equal(Number(found), fixtureFiles.length - handLogged.length, 'Every summary is read');
  if (handLogged.length) assert.ok(await evaluate(`document.querySelector('[role="dialog"]').textContent.includes('1 already logged by hand')`), 'The hand-logged tournament is recognised');
  await screenshot('import-dialog');
  assert.ok(await click(handLogged.length ? `Import ${found} · link 1` : `Import ${found}`), 'Import confirms');
  await waitFor(`window.__tournaments.length === ${fixtureFiles.length}`);
  if (handLogged.length) {
    const linked = await evaluate(`window.__tournaments.find(t => t.id === 'hand-logged')`);
    assert.match(linked.notes, /^logged by hand · GG #90001 · /, 'GG details added to the hand-logged entry');
    assert.equal(linked.placement, 120);
  }
  await waitFor(`!!document.querySelector('[data-poker-view="analysis"] table')`);
  const text = await evaluate(`document.querySelector('[data-poker-view="analysis"]').textContent`);
  for (const heading of ['Takeaways', 'Where you finish', 'Format', 'Speed', 'Buy-in per entry', 'Bullets', 'Start time', 'By event']) assert.ok(text.includes(heading), `Analysis shows ${heading}`);
  for (const tile of ['In the money', 'Buy-ins', 'Field size', 'Month']) assert.ok(text.includes(tile), `Analysis shows ${tile}`);
  // The event table searches and sorts.
  await evaluate(`(() => { const input = document.querySelector('input[placeholder="Search events"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, 'bounty'); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await waitFor(`(() => { const card = document.querySelector('input[placeholder="Search events"]').closest('.rounded-2xl'); const rows = [...card.querySelectorAll('tbody tr')]; return rows.length > 0 && rows.every(r => /bounty/i.test(r.children[0].textContent)); })()`);
  await evaluate(`(() => { const card = document.querySelector('input[placeholder="Search events"]').closest('.rounded-2xl'); [...card.querySelectorAll('th button')].find(b => b.textContent.trim().startsWith('Profit')).click(); })()`);
  await waitFor(`!!document.querySelector('th[aria-sort="descending"]')`);
  await screenshot('analysis-1280');
  // Results: one toolbar row; the rarer filters fold away behind Filters.
  assert.ok(await click('Results'), 'Results sub-tab');
  await waitFor(`!!document.querySelector('[data-poker-view="tournaments"]')`);
  assert.ok(!(await evaluate(`!!document.querySelector('select[aria-label="Tournament format"]')`)), 'Extra filters start folded away');
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('Filters')).click()`);
  await waitFor(`!!document.querySelector('select[aria-label="Tournament format"]')`);
  await evaluate(`(() => { const s = document.querySelector('select[aria-label="Tournament format"]'); const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(s, 'bounty'); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await waitFor(`[...document.querySelectorAll('button')].some(b => /^Filters1$/.test(b.textContent.trim()))`);
  await screenshot('results-1280');
  assert.ok(await click('Reset'), 'Reset button');
  await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Filters')`);
  assert.ok(await click('Analysis'), 'Back to Analysis');

  // Importing the same files again adds nothing.
  assert.ok(await click('Import GG summaries'));
  await waitFor(`!!document.querySelector('[role="dialog"] input[type="file"]')`);
  const again = await send('Runtime.evaluate', { expression: `document.querySelector('[role="dialog"] input[type="file"]')` });
  await send('DOM.setFileInputFiles', { objectId: again.result.objectId, files: fixtureFiles });
  await waitFor(`/new tournament/.test(document.querySelector('[role="dialog"]').textContent)`);
  const repeat = await evaluate(`document.querySelector('[role="dialog"]').textContent`);
  assert.ok(repeat.includes('0 new tournaments') && repeat.includes(`${fixtureFiles.length} already imported, skipped`), 'Re-import finds nothing new');
  assert.ok(await click('Cancel'));

  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await new Promise(r => setTimeout(r, 400));
  const overflow = await evaluate(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  assert.ok(overflow <= 1, `No sideways scrolling on a phone (${overflow}px)`);
  await screenshot('analysis-390');
  assert.deepEqual(exceptions, [], 'No runtime errors');
  console.log(`PASS: imported ${found} GG summaries${handLogged.length ? ', linked 1 logged by hand' : ''}; analysis rendered. Screenshots: ${output}/`);
} finally {
  socket?.close(); server?.close();
  if (browser && browser.exitCode === null) { const exited = new Promise(r => browser.once('exit', r)); browser.kill(); await Promise.race([exited, new Promise(r => setTimeout(r, 3000))]); }
  // Windows can hold the profile a moment after the browser exits.
  rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
