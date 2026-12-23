// Poker > Hands: import GG hand histories, review, replay, persistence, in an installed Chromium.
// node scripts/test-poker-hands-browser.mjs [--files=<folder of GG hand history .txt files>]
// Without --files it imports generated hands. Screenshots go to artifacts/poker-hands/.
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
const output = 'artifacts/poker-hands';
const directory = mkdtempSync(path.join(tmpdir(), 'subtrack-poker-hands-'));
const filesArgument = process.argv.find(value => value.startsWith('--files='))?.slice(8);
const cashArgument = process.argv.find(value => value.startsWith('--cash='))?.slice(7);

// Generated hands: two tournaments of 30 hands. Hero opens and wins, folds, defends the BB, and
// busts in the last hand of each (AK shoved into a pair).
const RANKS = '23456789TJQKA';
const SUITS = 'cdhs';
function hand(n, tournament, minute) {
  const id = `TM${700000 + n}`;
  const head = `Poker Hand #${id}: Tournament #${tournament}, Generated ${tournament === 81 ? 'Daily Special $5' : 'Bounty Hunters $8.88'} Hold'em No Limit - Level8(200/400(50)) - 2026/10/${tournament === 81 ? 20 : 21} 20:${String(minute).padStart(2, '0')}:00`;
  const names = ['p1', 'p2', 'Hero', 'p4', 'p5', 'p6'];
  const last = n % 30 === 29;
  const heroStack = last ? 3000 : 12000;
  const seats = names.map((name, i) => `Seat ${i + 1}: ${name} (${(name === 'Hero' ? heroStack : 15000).toLocaleString('en-US')} in chips)`);
  const antes = names.map(name => `${name}: posts the ante 50`);
  const cards = `${RANKS[12 - (n % 5)]}${SUITS[n % 4]} ${RANKS[(n * 7) % 12]}${SUITS[(n + 1) % 4]}`;
  const lines = [head, "Table '3' 8-max Seat #6 is the button", ...seats, ...antes, 'p1: posts small blind 200', 'p2: posts big blind 400', '*** HOLE CARDS ***'];
  if (last) {
    lines.push('Dealt to Hero [Ac Kd]', 'Hero: raises 2,550 to 2,950 and is all-in', 'p4: folds', 'p5: folds', 'p6: calls 2,950', 'p1: folds', 'p2: folds',
      'Hero: shows [Ac Kd]', 'p6: shows [9h 9s]', '*** FLOP *** [2c 5d 7s]', '*** TURN *** [2c 5d 7s] [Th]', '*** RIVER *** [2c 5d 7s Th] [3h]', '*** SHOWDOWN ***',
      'p6 collected 6,800 from pot', '*** SUMMARY ***', 'Total pot 6,800 | Rake 0 | Jackpot 0 | Bingo 0 | Fortune 0 | Tax 0', 'Board [2c 5d 7s Th 3h]',
      'Seat 3: Hero showed [Ac Kd] and lost with Ace high', 'Seat 6: p6 (button) showed [9h 9s] and won (6,800) with a pair of Nines');
  } else if (n % 3 === 0) {
    lines.push(`Dealt to Hero [${cards}]`, 'Hero: raises 400 to 800', 'p4: folds', 'p5: folds', 'p6: folds', 'p1: folds', 'p2: calls 400', '*** FLOP *** [Kc 8d 3s]', 'p2: checks',
      'Hero: bets 600', 'p2: folds', 'Uncalled bet (600) returned to Hero', '*** SHOWDOWN ***', 'Hero collected 2,100 from pot', '*** SUMMARY ***',
      'Total pot 2,100 | Rake 0 | Jackpot 0 | Bingo 0 | Fortune 0 | Tax 0', 'Board [Kc 8d 3s]', 'Seat 3: Hero won (2,100)');
  } else {
    lines.push(`Dealt to Hero [${cards}]`, 'Hero: folds', 'p4: raises 400 to 800', 'p5: folds', 'p6: folds', 'p1: folds', 'p2: folds', 'Uncalled bet (400) returned to p4',
      '*** SHOWDOWN ***', 'p4 collected 1,300 from pot', '*** SUMMARY ***', 'Total pot 1,300 | Rake 0 | Jackpot 0 | Bingo 0 | Fortune 0 | Tax 0', 'Seat 4: p4 collected (1,300)');
  }
  return lines.join('\n');
}
// Cash hands, GG's format: two sessions at one table (a two-hour gap), dollars, a straddle now and then.
function cashHand(n, minute) {
  const at = new Date(Date.UTC(2026, 8, 20, 18, minute));
  const stamp = at.toISOString().slice(0, 19).replace('T', ' ').replace(/-/g, '/');
  const cards = ['As Kd', '7h 2c', 'Qs Qc', '9d 8d', 'Kh 4s'][n % 5];
  const lines = [`Poker Hand #HD7${String(n).padStart(5, '0')}: Hold'em No Limit ($0.1/$0.25) - ${stamp}`, "Table 'NLHRed9' 6-max Seat #6 is the button",
    'Seat 1: c1 ($25 in chips)', 'Seat 2: c2 ($30 in chips)', 'Seat 3: Hero ($25 in chips)', 'Seat 4: c4 ($40 in chips)', 'Seat 5: c5 ($25 in chips)', 'Seat 6: c6 ($25 in chips)',
    'c1: posts small blind $0.1', 'c2: posts big blind $0.25', '*** HOLE CARDS ***', `Dealt to Hero [${cards}]`];
  if (n % 4 === 0) {
    lines.push('Hero: raises $0.5 to $0.75', 'c4: folds', 'c5: folds', 'c6: folds', 'c1: folds', 'c2: folds', 'Uncalled bet ($0.5) returned to Hero', '*** SHOWDOWN ***', 'Hero collected $0.6 from pot', '*** SUMMARY ***', 'Total pot $0.6 | Rake $0 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0');
  } else if (n % 4 === 1) {
    lines.push('Hero: raises $0.5 to $0.75', 'c4: calls $0.75', 'c5: folds', 'c6: folds', 'c1: folds', 'c2: folds', '*** FLOP *** [Jc 8d 3s]', 'Hero: bets $1', 'c4: calls $1',
      '*** TURN *** [Jc 8d 3s] [2h]', 'Hero: checks', 'c4: bets $3', 'Hero: folds', 'Uncalled bet ($3) returned to c4', '*** SHOWDOWN ***', 'c4 collected $3.65 from pot', '*** SUMMARY ***', 'Total pot $3.85 | Rake $0.2 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0');
  } else {
    lines.push('Hero: folds', 'c4: raises $0.5 to $0.75', 'c5: folds', 'c6: folds', 'c1: folds', 'c2: folds', 'Uncalled bet ($0.5) returned to c4', '*** SHOWDOWN ***', 'c4 collected $0.6 from pot', '*** SUMMARY ***', 'Total pot $0.6 | Rake $0 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0');
  }
  return lines.join('\n');
}
const cashDir = cashArgument || path.join(directory, 'cash');
if (!cashArgument) {
  mkdirSync(cashDir);
  const hands = Array.from({ length: 60 }, (_, i) => cashHand(i, i < 30 ? i : 150 + i)).reverse();
  writeFileSync(path.join(cashDir, 'GG20260920 - NLHRed9 - 0.1 - 0.25 - 6max.txt'), hands.join('\n\n\n'));
}
const cashFiles = readdirSync(cashDir).filter(name => name.endsWith('.txt')).map(name => path.resolve(cashDir, name));
const expectedCash = new Set(cashFiles.flatMap(file => [...readFileSync(file, 'utf8').matchAll(/^Poker Hand #(\S+):/gm)].map(m => m[1]))).size;
const fixtureDir = filesArgument || path.join(directory, 'hands');
if (!filesArgument) {
  mkdirSync(fixtureDir);
  for (const [t, offset] of [[81, 0], [82, 30]]) {
    // Newest first, like GG's files.
    const hands = Array.from({ length: 30 }, (_, i) => hand(offset + i, t, i)).reverse();
    writeFileSync(path.join(fixtureDir, `GG hands ${t}.txt`), hands.join('\n\n\n'));
  }
}
const fixtureFiles = readdirSync(fixtureDir).filter(name => name.endsWith('.txt') && !name.includes('Tournament #')).map(name => path.resolve(fixtureDir, name));
const expectedHands = new Set(fixtureFiles.flatMap(file => [...readFileSync(file, 'utf8').matchAll(/^Poker Hand #(\S+):/gm)].map(m => m[1]))).size;

let browser; let socket; let server;
try {
  const result = await build({
    stdin: { contents: `
import React from 'react';
import { createRoot } from 'react-dom/client';
import PokerPanel from './components/PokerPanel';
window.__toasts = []; window.__sync = [];
createRoot(document.getElementById('root')).render(<div style={{ maxWidth: 1200, margin: '0 auto', padding: 16 }}><PokerPanel tournaments={[]} bankroll={[]} sessions={[
  { id: 's1', investmentId: 'poker', sessionDate: '2026-09-20', buyInUsd: 25, cashOutUsd: 20 },
  { id: 's2', investmentId: 'poker', sessionDate: '2026-08-02', buyInUsd: 25, cashOutUsd: 40 },
]}
  onSaveTournament={() => {}} onImportTournaments={() => {}} onNotify={message => window.__toasts.push(message)}
  onDeleteTournament={() => {}} onSaveSession={() => {}} onDeleteSession={() => {}} onSyncSessions={(sessions, removeIds) => { window.__sync.push({ sessions, removeIds }); }} onSaveBankrollEvent={() => {}} onDeleteBankrollEvent={() => {}} /></div>);
`, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, write: false, format: 'esm',
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"development"' },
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
  const waitFor = async (expression, tries = 150) => { for (let i = 0; i < tries; i++) { if (await evaluate(expression)) return; await new Promise(r => setTimeout(r, 100)); } throw new Error(`Timed out: ${expression}`); };
  const click = text => evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)}); if (!b) return false; b.click(); return true; })()`);
  const viewText = () => evaluate(`document.querySelector('[data-poker-view="hands"]')?.textContent || ''`);
  const screenshot = async name => {
    const metrics = await send('Page.getLayoutMetrics');
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: metrics.cssContentSize.width, height: Math.min(metrics.cssContentSize.height, 5000), scale: 1 }, captureBeyondViewport: true });
    writeFileSync(`${output}/${name}.png`, Buffer.from(shot.data, 'base64'));
  };
  const openHands = async () => {
    await waitFor(`!!document.querySelector('[aria-label="Poker view"]')`);
    assert.ok(await click('Tournaments'), 'Tournaments view is offered');
    assert.ok(!(await evaluate(`[...document.querySelectorAll('[aria-label="Poker view"] button')].some(b => /^(Hands|Analysis)$/.test(b.textContent.trim()))`)), 'Hands and Analysis live under Tournaments and Cash games');
    assert.ok(await click('Hands'), 'Hands sub-tab is offered');
    await waitFor(`!!document.querySelector('[data-poker-view="hands"]') && !/Loading hands/.test(document.querySelector('[data-poker-view="hands"]').textContent)`);
  };
  const chooseFiles = async (files = fixtureFiles) => {
    assert.ok(await click('Import hand histories'));
    await waitFor(`!!document.querySelector('[role="dialog"] input[type="file"]')`);
    const input = await send('Runtime.evaluate', { expression: `document.querySelector('[role="dialog"] input[type="file"]')` });
    await send('DOM.setFileInputFiles', { objectId: input.result.objectId, files });
    await waitFor(`/new hand/.test(document.querySelector('[role="dialog"]').textContent)`);
    return evaluate(`document.querySelector('[role="dialog"]').textContent`);
  };
  mkdirSync(output, { recursive: true });
  await send('Runtime.enable'); await send('DOM.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  const url = `http://127.0.0.1:${server.address().port}`;
  await send('Page.navigate', { url });
  await openHands();
  assert.ok((await viewText()).includes('No hand histories yet'), 'Empty state explains the import');

  const dialog = await chooseFiles();
  const found = Number(dialog.match(/([\d,]+) new hands?/)[1].replace(/,/g, ''));
  assert.equal(found, expectedHands, 'Every hand is read, repeats across files counted once');
  await screenshot('import-dialog');
  const confirm = `Import ${found.toLocaleString('en-US')} hands`;
  assert.ok(await click(confirm), 'Import confirms');
  await waitFor(`!!document.querySelector('[data-poker-view="hands"] table')`, 600);
  const text = await viewText();
  for (const heading of ['Takeaways', 'Your habits vs typical winning players', 'By position', 'By stack size', 'Key hands', 'All-in luck', 'Starting hands', 'Where your chips go']) assert.ok(text.includes(heading), `Hands view shows ${heading}`);
  assert.ok(text.includes(`${found.toLocaleString('en-US')}`), 'Hand count shown');
  await screenshot('hands-1280');

  // Replay the first key hand, step to the next, close.
  const rows = await evaluate(`[...document.querySelectorAll('[data-poker-view="hands"] ul.divide-y > li > button')].length`);
  assert.ok(rows > 0, 'Key hands listed (busts)');
  await evaluate(`document.querySelector('[data-poker-view="hands"] ul.divide-y > li > button').click()`);
  await waitFor(`!!document.querySelector('[role="dialog"][aria-label="Hand replay"]')`);
  const replay = await evaluate(`document.querySelector('[role="dialog"][aria-label="Hand replay"]').textContent`);
  for (const part of ['Preflop', 'Table', 'Copy hand history', 'All-in']) assert.ok(replay.includes(part), `Replay shows ${part}`);
  await screenshot('replay-1280');
  // Decision review: each of hero's actions has a verdict, and the summary card fills in.
  assert.ok(await evaluate(`document.querySelectorAll('[role="dialog"][aria-label="Hand replay"] [data-decision]').length > 0 && !!document.querySelector('[data-hand-review]')`), 'Replay reviews hero decisions');
  const fitsScreen = () => evaluate(`(() => {
    const dialog = document.querySelector('[role="dialog"][aria-label="Hand replay"]').getBoundingClientRect();
    const close = document.querySelector('[role="dialog"][aria-label="Hand replay"] [aria-label="Close"]').getBoundingClientRect();
    const body = document.querySelector('[data-replay-body]');
    return dialog.top >= 0 && dialog.bottom <= innerHeight && close.top >= 0 && body.scrollHeight >= body.clientHeight;
  })()`);
  assert.ok(await fitsScreen(), 'Replay fits the window, header and close button on screen');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 700, deviceScaleFactor: 1, mobile: true });
  await waitFor('innerWidth === 390');
  assert.ok(await fitsScreen(), 'Replay fits a phone screen');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await waitFor('innerWidth === 1280');
  if (rows > 1) {
    await evaluate(`document.querySelector('[aria-label="Next hand"]').click()`);
    await waitFor(`/2\\//.test(document.querySelector('[role="dialog"][aria-label="Hand replay"]').textContent)`);
  }
  await evaluate(`document.querySelector('[role="dialog"][aria-label="Hand replay"] [aria-label="Close"]').click()`);
  await waitFor(`/Decision review/.test(document.querySelector('[data-decision-review]')?.textContent || '') && !document.querySelector('[data-decision-review] [role=status]')`, 300);
  const reviewCard = await evaluate(`document.querySelector('[data-decision-review]').textContent`);
  for (const part of ['Preflop', 'Flop', 'Turn', 'River', 'Most common leaks']) assert.ok(reviewCard.includes(part), `Decision review shows ${part}`);
  await evaluate(`[...document.querySelectorAll('[aria-label="Key hands"] button')].find(b => b.textContent === 'Likely mistakes').click()`);
  await waitFor(`/likely mistake|No likely mistakes/.test(document.querySelector('[data-poker-view="hands"]').textContent)`);
  const leak = await evaluate(`!!document.querySelector('[aria-label="Most common leaks"] button')`);
  if (leak) {
    await evaluate(`document.querySelector('[aria-label="Most common leaks"] button').click()`);
    await waitFor(`!!document.querySelector('[role="dialog"][aria-label="Hand replay"] [data-decision="mistake"]')`);
    await screenshot('review-mistake-1280');
    await evaluate(`document.querySelector('[role="dialog"][aria-label="Hand replay"] [aria-label="Close"]').click()`);
  }
  await evaluate(`[...document.querySelectorAll('[aria-label="Key hands"] button')].find(b => b.textContent === 'Busts').click()`);

  // Sort the position table by hands; the grid opens the hands for a starting hand.
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.title === 'Sort by Hands').click()`);
  await waitFor(`document.querySelector('th[aria-sort="descending"]') !== null`);
  const sortedHands = await evaluate(`(() => { const table = document.querySelector('th[aria-sort="descending"]').closest('table'); return [...table.querySelectorAll('tbody tr')].map(r => Number(r.children[1].textContent)); })()`);
  assert.deepEqual(sortedHands, [...sortedHands].sort((a, b) => b - a), 'Position table sorts by hands');
  await evaluate(`[...document.querySelectorAll('button[aria-label]')].find(b => /: dealt \\d+/.test(b.getAttribute('aria-label'))).click()`);
  await waitFor(`!!document.querySelector('[role="dialog"][aria-label="Hand replay"]')`);
  await evaluate(`document.querySelector('[role="dialog"][aria-label="Hand replay"] [aria-label="Close"]').click()`);
  assert.ok(await click('Played'), 'Grid switches to how often hands are played');
  assert.ok((await viewText()).includes('Always'), 'Frequency legend shown');
  // Key hands search narrows the list.
  await evaluate(`(() => { const input = document.querySelector('input[aria-label], input[placeholder="Hand (AK, QQ) or event"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, 'zzzz-no-match'); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await waitFor(`/Try clearing the search/.test(document.querySelector('[data-poker-view="hands"]').textContent)`);
  await evaluate(`(() => { const input = document.querySelector('input[placeholder="Hand (AK, QQ) or event"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, ''); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);

  // One tournament only.
  const options = await evaluate(`[...document.querySelectorAll('select[aria-label="Tournament"] option')].map(o => o.value)`);
  assert.ok(options.length >= 2, 'Tournament picker lists tournaments');
  await evaluate(`(() => { const s = document.querySelector('select[aria-label="Tournament"]'); const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(s, ${JSON.stringify(options[1])}); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await waitFor(`/GG #${options[1]}/.test(document.querySelector('[data-poker-view="hands"]').textContent) && !!document.querySelector('[data-poker-view="hands"] table')`, 300);
  await waitFor(`/Your stack through the tournament/.test(document.querySelector('[data-poker-view="hands"]').textContent)`);
  await screenshot('tournament-1280');

  // Saved on the device: still there after a reload; a second import adds nothing.
  await send('Page.navigate', { url });
  await openHands();
  await waitFor(`!!document.querySelector('[data-poker-view="hands"] table')`, 600);
  assert.ok((await viewText()).includes(`${found.toLocaleString('en-US')} hands · Saved on this device. Sign in`), 'Hands persist across reloads (signed out: on this device)');
  const repeat = await chooseFiles();
  assert.ok(repeat.includes('0 new hands') && repeat.includes(`${found.toLocaleString('en-US')} already imported`), 'Re-import finds nothing new');
  assert.ok(await click('Cancel'));

  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await new Promise(r => setTimeout(r, 400));
  const overflow = await evaluate(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  assert.ok(overflow <= 1, `No sideways scrolling on a phone (${overflow}px)`);
  await screenshot('hands-390');
  await evaluate(`document.querySelector('[data-poker-view="hands"] ul.divide-y > li > button').click()`);
  await waitFor(`!!document.querySelector('[role="dialog"][aria-label="Hand replay"]')`);
  const replayOverflow = await evaluate(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  assert.ok(replayOverflow <= 1, `Replay fits a phone (${replayOverflow}px)`);
  await screenshot('replay-390');
  await evaluate(`document.querySelector('[role="dialog"][aria-label="Hand replay"] [aria-label="Close"]').click()`);

  // Cash games: their own Hands and Analysis, kept apart from the tournament hands.
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  const cashText = view => evaluate(`document.querySelector('[data-poker-view="${view}"]')?.textContent || ''`);
  assert.ok(await click('Cash games'));
  assert.ok(await click('Hands'), 'Cash games has a Hands sub-tab');
  await waitFor(`/No cash hand histories yet/.test(document.querySelector('[data-poker-view="cash-hands"]')?.textContent || '')`);
  const cashDialog = await chooseFiles(cashFiles);
  const cashFound = Number(cashDialog.match(/([\d,]+) new hands?/)[1].replace(/,/g, ''));
  assert.equal(cashFound, expectedCash, 'Every cash hand is read');
  assert.ok(/cash hands from/.test(cashDialog), 'Import splits out the cash hands');
  assert.ok(await click(`Import ${cashFound.toLocaleString('en-US')} hands`));
  await waitFor(`!!document.querySelector('[data-poker-view="cash-hands"] table')`, 600);
  const cashHands = await cashText('cash-hands');
  for (const part of ['Win rate', 'By stack depth', 'Key hands', 'Biggest pots', 'Lost stack', 'session']) assert.ok(cashHands.includes(part), `Cash hands view shows ${part}`);
  assert.ok(!cashHands.includes('Off the chart'), 'No push/fold check for cash');
  const sessionOptions = await evaluate(`[...document.querySelectorAll('select[aria-label="Session"] option')].length`);
  if (!cashArgument) assert.equal(sessionOptions, 3, 'Two sessions (split at the two-hour gap) plus All');
  await screenshot('cash-hands-1280');
  await evaluate(`document.querySelector('[data-poker-view="cash-hands"] ul.divide-y > li > button').click()`);
  await waitFor(`!!document.querySelector('[role="dialog"][aria-label="Hand replay"]')`);
  assert.ok(/\$/.test(await evaluate(`document.querySelector('[role="dialog"][aria-label="Hand replay"]').textContent`)), 'Cash replay shows dollars');
  await screenshot('cash-replay-1280');
  await evaluate(`document.querySelector('[role="dialog"][aria-label="Hand replay"] [aria-label="Close"]').click()`);

  assert.ok(await click('Analysis'), 'Cash games has an Analysis sub-tab');
  await waitFor(`!!document.querySelector('[data-poker-view="cash-analysis"] [data-cash-sessions]')`, 600);
  const cashAnalysis = await cashText('cash-analysis');
  for (const part of ['Profit', 'Win rate', 'All-in EV', 'Hourly', 'Rake paid', 'Profit over hands', 'Takeaways', 'Sessions', 'By stake', 'Time into the session']) assert.ok(cashAnalysis.includes(part), `Cash analysis shows ${part}`);
  if (!cashArgument) {
    const compare = await evaluate(`document.querySelector('[data-cash-compare]')?.textContent || ''`);
    assert.ok(/Imported hands vs logged sessions/.test(compare) && /1 day logged with no hands imported/.test(compare), 'Logged sessions are compared with the hands');
  }
  await screenshot('cash-analysis-1280');
  await evaluate(`[...document.querySelectorAll('[role="group"][aria-label="Chart profit by"] button')].find(b => b.textContent === 'sessions').click()`);
  await waitFor(`/Profit over sessions/.test(document.querySelector('[data-poker-view="cash-analysis"]')?.textContent || '')`);
  assert.match(await evaluate(`document.querySelector('[data-poker-view="cash-analysis"] [role="img"]')?.getAttribute('aria-label') || ''`), /over \d+ sessions/, 'Profit chart switches to sessions');
  await new Promise(r => setTimeout(r, 400)); // let the toggle's colour transition finish
  await screenshot('cash-analysis-sessions-1280');
  await evaluate(`[...document.querySelectorAll('[role="group"][aria-label="Chart profit by"] button')].find(b => b.textContent === 'hands').click()`);
  await evaluate(`[...document.querySelectorAll('[data-cash-sessions] button')].find(b => b.title === 'Sort by profit').click()`);
  await waitFor(`!!document.querySelector('[data-cash-sessions] th[aria-sort="descending"]')`);
  await evaluate(`document.querySelector('[data-cash-sessions] tbody button[title="Review these hands"]').click()`);
  await waitFor(`/Your result through the session/.test(document.querySelector('[data-poker-view="cash-hands"]')?.textContent || '')`, 300);
  assert.notEqual(await evaluate(`document.querySelector('select[aria-label="Session"]').value`), 'all', 'Review opens that session');
  await screenshot('cash-session-1280');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  assert.ok(await click('Analysis'));
  await waitFor(`!!document.querySelector('[data-poker-view="cash-analysis"] [data-cash-sessions]')`, 600);
  await new Promise(r => setTimeout(r, 400));
  const cashOverflow = await evaluate(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  assert.ok(cashOverflow <= 1, `Cash analysis fits a phone (${cashOverflow}px)`);
  await screenshot('cash-analysis-390');

  // Sessions from the hands: one per table session, replacing the one logged by hand that day.
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  assert.ok(await click('Sessions'), 'Cash games has a Sessions sub-tab');
  assert.ok(await click('Sessions from hands'), 'Sessions can be built from the hands');
  await waitFor(`/in your hands/.test(document.querySelector('[role="dialog"][aria-label="Sessions from hands"]')?.textContent || '')`, 300);
  const syncText = await evaluate(`document.querySelector('[role="dialog"][aria-label="Sessions from hands"]').textContent`);
  if (!cashArgument) assert.ok(/2 sessions in your hands/.test(syncText) && /Replace 1 session you logged by hand/.test(syncText), 'Dialog counts the sessions and the one to replace');
  await screenshot('cash-sync-dialog');
  assert.ok(await click('Update sessions'));
  await waitFor(`window.__sync.length === 1`);
  const sync = await evaluate(`window.__sync[0]`);
  if (!cashArgument) {
    assert.equal(sync.sessions.length, 2, 'Two sessions saved');
    assert.deepEqual(sync.removeIds, ['s1'], 'The session logged by hand on that day is replaced; the other day is kept');
    assert.equal(Math.round(sync.sessions.reduce((sum, x) => sum + (x.cashOutUsd - x.buyInUsd), 0) * 100), -2100, 'Sessions carry the result from the hands');
  }
  assert.ok(await click('Hands'));

  // Delete only the cash hands; the tournament hands stay.
  await evaluate(`window.confirm = () => true`);
  assert.ok(await click('Hands'));
  await waitFor(`!!document.querySelector('[data-poker-view="cash-hands"] table')`, 600);
  assert.ok(await click('Delete imported cash hands'));
  await waitFor(`/No cash hand histories yet/.test(document.querySelector('[data-poker-view="cash-hands"]').textContent)`);
  await openHands();
  await waitFor(`!!document.querySelector('[data-poker-view="hands"] table')`, 600);
  assert.ok((await viewText()).includes(`${found.toLocaleString('en-US')} hands`), 'Tournament hands survive deleting the cash hands');

  // Delete from the device.
  assert.ok(await click('Delete imported tournament hands'));
  await waitFor(`/No hand histories yet/.test(document.querySelector('[data-poker-view="hands"]').textContent)`);
  assert.deepEqual(exceptions, [], 'No runtime errors');
  console.log(`PASS: imported ${found} tournament and ${cashFound} cash hands from ${fixtureFiles.length} files; review, replay, tournament filter, persistence and delete work. Screenshots: ${output}/`);
} finally {
  socket?.close(); server?.close();
  if (browser && browser.exitCode === null) { const exited = new Promise(r => browser.once('exit', r)); browser.kill(); await Promise.race([exited, new Promise(r => setTimeout(r, 3000))]); }
  rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
