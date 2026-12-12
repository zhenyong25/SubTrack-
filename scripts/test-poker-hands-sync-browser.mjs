// Poker > Hands account sync, across two "devices" (two browser profiles) sharing one account.
// The Supabase table is stood in for by this script's server, so it runs offline.
// node scripts/test-poker-hands-sync-browser.mjs
// 1. Device A imports before the table exists: hands stay on A and wait to upload.
// 2. The table is created: A uploads its waiting hands on the next load.
// 3. Device B (empty) opens Hands: the hands download.
// 4. B deletes them: gone from the account, and from A on its next load (not re-uploaded).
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
const directory = mkdtempSync(path.join(tmpdir(), 'subtrack-poker-sync-'));

// Two tournaments, 12 hands each, each in its own file.
function hand(n, tournament) {
  const lines = [
    `Poker Hand #TM${800000 + n}: Tournament #${tournament}, Sync Test $5 Hold'em No Limit - Level8(200/400(50)) - 2026/10/20 20:${String(n % 60).padStart(2, '0')}:00`,
    "Table '3' 8-max Seat #6 is the button",
    ...['p1', 'p2', 'Hero', 'p4', 'p5', 'p6'].map((name, i) => `Seat ${i + 1}: ${name} (12,000 in chips)`),
    ...['p1', 'p2', 'Hero', 'p4', 'p5', 'p6'].map(name => `${name}: posts the ante 50`),
    'p1: posts small blind 200', 'p2: posts big blind 400', '*** HOLE CARDS ***', 'Dealt to Hero [7c 2d]',
    'Hero: folds', 'p4: raises 400 to 800', 'p5: folds', 'p6: folds', 'p1: folds', 'p2: folds', 'Uncalled bet (400) returned to p4',
    '*** SHOWDOWN ***', 'p4 collected 1,300 from pot', '*** SUMMARY ***', 'Total pot 1,300 | Rake 0 | Jackpot 0 | Bingo 0 | Fortune 0 | Tax 0',
  ];
  return lines.join('\n');
}
const handsDir = path.join(directory, 'hands');
mkdirSync(handsDir);
for (const [t, offset] of [[91, 0], [92, 12]]) writeFileSync(path.join(handsDir, `GG ${t}.txt`), Array.from({ length: 12 }, (_, i) => hand(offset + i, t)).reverse().join('\n\n\n'));
const files = readdirSync(handsDir).map(name => path.resolve(handsDir, name));

// The stand-in account table.
const db = { tableMissing: true, rows: [] };
const matches = (row, filters) => filters.every(([kind, column, value]) => (kind === 'eq' ? row[column] === value : value.includes(row[column])));
function handle({ table, op, cols, filters, row, order, range }) {
  if (table !== 'poker_hand_histories') return { data: null, error: { message: 'unknown table' } };
  if (db.tableMissing) return { data: null, error: { code: 'PGRST205', message: 'Could not find the table' } };
  // Like Supabase: ordered if asked, and never more than 1,000 rows per request.
  if (op === 'select') return { data: db.rows.filter(r => matches(r, filters)).sort((a, b) => (order ? String(a[order]).localeCompare(String(b[order])) : 0)).slice(range ? range[0] : 0, range ? Math.min(range[1] + 1, range[0] + 1000) : 1000).map(r => Object.fromEntries(cols.split(',').map(c => c.trim()).map(c => [c, r[c]]))), error: null };
  if (op === 'upsert') { db.rows = db.rows.filter(r => !(r.user_id === row.user_id && r.tournament_id === row.tournament_id)).concat(row); return { data: null, error: null }; }
  if (op === 'delete') { db.rows = db.rows.filter(r => !matches(r, filters)); return { data: null, error: null }; }
  return { data: null, error: { message: `unsupported ${op}` } };
}

const fakeAccount = `
const call = async body => (await fetch('/fake-db', { method: 'POST', body: JSON.stringify(body) })).json();
class Query {
  constructor(table) { this.table = table; this.filters = []; this.op = 'select'; }
  select(cols) { this.cols = cols; return this; }
  eq(column, value) { this.filters.push(['eq', column, value]); return this; }
  in(column, values) { this.filters.push(['in', column, values]); return this; }
  order(column) { this.orderBy = column; return this; }
  range(from, to) { this.rangeBy = [from, to]; return this; }
  upsert(row) { this.op = 'upsert'; this.row = row; return this; }
  delete() { this.op = 'delete'; return this; }
  then(resolve, reject) { return call({ table: this.table, op: this.op, cols: this.cols, filters: this.filters, row: this.row, order: this.orderBy, range: this.rangeBy }).then(resolve, reject); }
}
const client = { auth: { getSession: async () => ({ data: { session: { user: { id: 'user-1' } } }, error: null }) }, from: table => new Query(table) };
export const getSupabaseClient = () => client;
export const POKER_HAND_DB_PREFIX = 'subtrack_poker_hands_v1:';
`;

const browsers = []; let server;
try {
  const result = await build({
    stdin: { contents: `
import React from 'react';
import { createRoot } from 'react-dom/client';
import PokerHandsView from './components/PokerHandsView';
window.__toasts = [];
createRoot(document.getElementById('root')).render(<div style={{ maxWidth: 1200, margin: '0 auto', padding: 16 }}><PokerHandsView game="mtt" tournaments={[]} rangeFilter={null} inRange={() => true} onNotify={m => window.__toasts.push(m)} /></div>);
`, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, write: false, format: 'esm',
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"development"' },
    plugins: [{
      name: 'fake-account',
      setup(builder) {
        builder.onResolve({ filter: /appDataService$/ }, args => (/pokerHandStore\.ts$/.test(args.importer) ? { path: 'fake-account', namespace: 'fake' } : undefined));
        builder.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({ contents: fakeAccount, loader: 'js' }));
      },
    }],
  });
  const cssFile = readdirSync('dist/assets').find(file => file.startsWith('index-') && file.endsWith('.css'));
  const css = cssFile ? readFileSync(path.join('dist/assets', cssFile)) : '';
  server = createServer((request, response) => {
    if (request.url === '/fake-db') {
      let body = '';
      request.on('data', chunk => { body += chunk; });
      request.on('end', () => { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(handle(JSON.parse(body)))); });
    } else if (request.url === '/app.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(result.outputFiles[0].text); }
    else if (request.url === '/styles.css') { response.setHeader('Content-Type', 'text/css'); response.end(css); }
    else { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/styles.css"></head><body class="bg-background"><div id="root"></div><script type="module" src="/app.js"></script></body></html>'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;

  async function device(name) {
    const browser = spawn(executable, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${path.join(directory, name)}`, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    browsers.push(browser);
    const browserUrl = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Browser startup timed out')), 15000);
      browser.on('error', reject);
      browser.stderr.on('data', data => { const match = data.toString().match(/DevTools listening on (ws:\/\/\S+)/); if (match) { clearTimeout(timeout); resolve(match[1]); } });
    });
    const target = await (await fetch(`http://${new URL(browserUrl).host}/json/new?about:blank`, { method: 'PUT' })).json();
    const socket = new WebSocket(target.webSocketDebuggerUrl);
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
    const waitFor = async expression => { for (let i = 0; i < 200; i++) { if (await evaluate(expression)) return; await new Promise(r => setTimeout(r, 100)); } throw new Error(`${name} timed out: ${expression}`); };
    await send('Runtime.enable'); await send('DOM.enable'); await send('Page.enable');
    const text = () => evaluate(`document.querySelector('[data-poker-view="hands"]')?.textContent || ''`);
    const load = async () => {
      await send('Page.navigate', { url });
      await waitFor(`!!document.querySelector('[data-poker-view="hands"]') && !/Loading hands|Reviewing/.test(document.querySelector('[data-poker-view="hands"]').textContent)`);
      return text();
    };
    const click = label => evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)}); if (!b) return false; b.click(); return true; })()`);
    const importFiles = async () => {
      assert.ok(await click('Import hand histories'));
      await waitFor(`!!document.querySelector('[role="dialog"] input[type="file"]')`);
      const input = await send('Runtime.evaluate', { expression: `document.querySelector('[role="dialog"] input[type="file"]')` });
      await send('DOM.setFileInputFiles', { objectId: input.result.objectId, files });
      await waitFor(`/24 new hands/.test(document.querySelector('[role="dialog"]').textContent)`);
      assert.ok(await click('Import 24 hands'));
      await waitFor(`window.__toasts.length > 0 && !!document.querySelector('[data-poker-view="hands"] table')`);
      return evaluate('window.__toasts.at(-1)');
    };
    return { load, text, click, importFiles, evaluate, waitFor, exceptions };
  }

  const a = await device('device-a');
  assert.ok((await a.load()).includes('No hand histories yet'));
  const toast = await a.importFiles();
  assert.match(toast, /run supabase_poker_hands_schema\.sql/, 'Without the table, A is told to run the SQL');
  assert.equal(db.rows.length, 0);
  assert.ok((await a.load()).includes('24 hands · Saved on this device. To keep hands on every device, run supabase_poker_hands_schema.sql'), 'Hands kept on A');

  db.tableMissing = false;
  assert.ok((await a.load()).includes('24 hands · Synced to your account'), 'A uploads its waiting hands once the table exists');
  assert.deepEqual(db.rows.map(r => [r.tournament_id, r.hand_count]).sort(), [['91', 12], ['92', 12]]);
  assert.ok(db.rows.every(r => typeof r.hands_gz === 'string' && r.hands_gz.length < 2000), 'Rows hold the hands compressed');
  assert.deepEqual(db.rows.map(r => [r.tournament_id, r.played_from, r.played_to]).sort(), [['91', '2026-10-20T20:00:00', '2026-10-20T20:11:00'], ['92', '2026-10-20T20:12:00', '2026-10-20T20:23:00']]);

  const b = await device('device-b');
  assert.ok((await b.load()).includes('24 hands · Synced to your account'), 'B downloads the hands');
  assert.ok((await b.text()).includes('By position'), 'B shows the review');

  await b.evaluate('window.confirm = () => true');
  assert.ok(await b.click('Delete imported tournament hands'));
  await b.waitFor(`/No hand histories yet/.test(document.querySelector('[data-poker-view="hands"]').textContent)`);
  assert.equal(db.rows.length, 0, 'Deleted from the account');
  assert.ok((await a.load()).includes('No hand histories yet'), 'A drops hands deleted on B instead of uploading them again');
  assert.equal(db.rows.length, 0);

  // Importing again on A syncs straight away.
  assert.match(await a.importFiles(), /Synced to your account/);
  assert.equal(db.rows.length, 2);
  assert.ok((await b.load()).includes('24 hands · Synced to your account'));
  assert.deepEqual([...a.exceptions, ...b.exceptions], [], 'No runtime errors');
  console.log('PASS: hands wait for the table, upload once it exists, download on a second device, and stay deleted everywhere.');
} finally {
  server?.close();
  for (const browser of browsers) if (browser.exitCode === null) { const exited = new Promise(r => browser.once('exit', r)); browser.kill(); await Promise.race([exited, new Promise(r => setTimeout(r, 3000))]); }
  rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
