// Slab prices must survive a full localStorage, a reload, and being lost from the device.
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const executable = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
if (!executable) throw new Error('A Chromium browser is required.');
const directory = mkdtempSync(path.join(tmpdir(), 'subtrack-slab-prices-'));
let browser, server, timer;
try {
  const bundle = await build({ stdin: { contents: `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import PokemonCardPanel from './components/PokemonCardPanel';
    import { loadPptPrices } from './services/pptPriceStore';
    import { latestOwnedPoint, fetchPptPrices } from './services/pptPriceService';
    import { saveMarketSnapshot } from './services/pokemonMarketService';
    const slab = id => ({ id, name: 'Slab ' + id, set: 'S', number: id, language: 'Japanese', grade: 'PSA 10', certificate: '', notes: '', prices: [], ppt: { tcgPlayerId: id, language: 'japanese', name: id, setName: 'S', cardNumber: id } });
    const point = (amount, day = '2026-12-01') => ({ day, grade: 'PSA 10', amount, currency: 'USD', sales: 1, lastSale: null, confidence: null });
    const legacy = 'subtrack_ppt_prices_v1:japanese:';
    window.queries = 0;
    window.live = [];
    window.fetch = async url => String(url).endsWith('/ppt/prices') ? Response.json({ points: window.live, fetchedToday: true, message: null, sourceKey: '', url: '' }) : new Response('{}', { status: 503 });
    const check = (value, message) => { if (!value) throw new Error(message); };
    async function run() {
      const [a, b] = [slab('111'), slab('222')];
      if (!location.hash) {
        // 111 was saved by the old version; 222 was wiped and exists only in the account history.
        localStorage.setItem(legacy + '111', JSON.stringify({ cachedOn: '2026-12-01', points: [point(100)], fetchedToday: true }));
        for (let size = 262144; size >= 16; size /= 16) { try { for (let i = 0; i < 64; i++) localStorage.setItem('f' + size + ':' + i, 'x'.repeat(size)); } catch {} }
        await loadPptPrices([a, b]);
        check(latestOwnedPoint(a)?.amount === 100, 'legacy price lost');
        check(localStorage.getItem(legacy + '111') === null, 'legacy price not moved');
        check(latestOwnedPoint(b)?.amount === 1200, 'price not restored from history, across pages');
        check(window.queries === 2, 'expected two pages, got ' + window.queries);
        try { for (let i = 0; i < 99; i++) localStorage.setItem('g' + i, 'x'.repeat(16)); } catch {}
        try { saveMarketSnapshot({ ...slab('9'), grade: 'Raw', ppt: undefined }, { fetchedAt: new Date().toISOString(), quotes: [], messages: ['x'.repeat(5000)] }); } catch {}
        check(latestOwnedPoint(a) && latestOwnedPoint(b), 'full storage erased slab prices');
        await fetchPptPrices(a); // answers with no points
        check(latestOwnedPoint(a)?.amount === 100, 'an empty answer erased a price');
        location.hash = 'reloaded'; location.reload(); return;
      }
      await loadPptPrices([a, b]);
      check(latestOwnedPoint(a)?.amount === 100 && latestOwnedPoint(b)?.amount === 1200, 'prices lost on reload');
      check(window.queries === 0, 'saved prices were downloaded again');
      // The tracker itself: a third slab, known only to the account, is priced on open.
      localStorage.clear();
      localStorage.setItem('subtrack_pokemon_watchlist_v1:u', JSON.stringify([a, b, slab('333')]));
      createRoot(document.getElementById('root')).render(<PokemonCardPanel baseCurrency="USD" />);
      for (let i = 0; i < 100 && !document.body.innerText.includes('3 of 3 slabs priced'); i++) await new Promise(r => setTimeout(r, 50));
      check(document.body.innerText.includes('3 of 3 slabs priced'), 'tracker did not price slabs: ' + document.body.innerText.slice(0, 400));
    }
    run().then(() => { if (location.hash && document.body.innerText) return fetchResult('ok'); }, e => fetchResult(e.message));
    function fetchResult(text) { const x = new XMLHttpRequest(); x.open('POST', '/result'); x.send(text); }
  `, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'esm', define: { 'process.env.NODE_ENV': '"development"', 'import.meta.env': '{}' }, plugins: [{ name: 'fake-account', setup(builder) {
    builder.onLoad({ filter: /[\\/]appDataService\.ts$/ }, () => ({ loader: 'js', contents: `
      const rows = Array.from({ length: 1200 }, (_, i) => ({ source_key: 'ppt:japanese:222', day: new Date(Date.UTC(2023, 0, 1 + i)).toISOString().slice(0, 10), grade: 'PSA 10', amount: String(i + 1), currency: 'USD', sales: 1, last_sale: null, confidence: null }));
      rows.push({ ...rows[0], source_key: 'ppt:japanese:333', amount: '7' });
      const query = table => { let keys = []; const q = { select: () => q, eq: () => q, order: () => q, in: (_, k) => { keys = k; return q; },
        maybeSingle: async () => ({ data: null }), upsert: async () => ({}),
        range: async (from, to) => { window.queries++; return { data: rows.filter(r => keys.includes(r.source_key)).slice(from, to + 1) }; } }; return q; };
      const client = { auth: { getSession: async () => ({ data: { session: { access_token: 't', user: { id: 'u' } } } }) }, from: query };
      export const getSupabaseClient = () => client;` }));
  } }] });
  const result = await new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out')), 40000);
    server = createServer((req, res) => {
      if (req.url === '/result') { let text = ''; req.on('data', d => text += d).on('end', () => { res.end(); resolve(text); }); return; }
      res.setHeader('Content-Type', req.url === '/app.js' ? 'text/javascript' : 'text/html');
      res.end(req.url === '/app.js' ? bundle.outputFiles[0].text : '<div id="root"></div><script type="module" src="/app.js"></script>');
    }).listen(0, '127.0.0.1', () => {
      browser = spawn(executable, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${directory}`, `http://127.0.0.1:${server.address().port}/`], { windowsHide: true, stdio: 'ignore' });
    });
  });
  assert.equal(result, 'ok');
  console.log('Slab prices survive full storage, empty answers and reloads, and are restored from the account history.');
} finally {
  clearTimeout(timer);
  if (browser && browser.exitCode === null) { browser.kill(); await Promise.race([new Promise(r => browser.once('exit', r)), new Promise(r => setTimeout(r, 2000))]); }
  server?.close(); server?.closeAllConnections?.();
  try { rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* browser still releasing files */ }
}
