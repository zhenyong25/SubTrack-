// Binance history: crypto sent in and out valued, own wallets apart, and the return, in an installed Chromium.
// node scripts/test-crypto-history-browser.mjs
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
const marketMode = process.argv.includes('--market');
const output = marketMode ? 'artifacts/crypto-market' : 'artifacts/crypto-history';
const directory = mkdtempSync(path.join(tmpdir(), 'subtrack-crypto-history-'));

let browser; let socket; let server;
try {
  const result = await build({
    stdin: { contents: marketMode ? "import './tests/crypto-market-browser-fixture';" : `
import React from 'react';
import { createRoot } from 'react-dom/client';
import CryptoHistoryDialog from './components/CryptoHistoryDialog';
import { pastPriceId } from './services/cryptoPastPrices';
// Stub rates and prices so the fixture uses reproducible reference values.
const mixed = new URLSearchParams(location.search).has('mixed');
window.fetch = async input => {
  if (String(input).startsWith('https://api.frankfurter.dev/')) return Response.json([
    { date: '2021-09-03', base: 'SGD', quote: 'USD', rate: 0.74475 },
    { date: '2021-09-06', base: 'SGD', quote: 'USD', rate: 0.74495 },
  ]);
  return new Response('{}', { status: 400 });
};
const tx = (id, type, time, fields) => ({ id: 'e2:' + id, sourceId: 'e2', type, time, ...fields });
const items = [
  tx('b1', 'buy', '2021-05-05T04:18:00.000Z', { outAsset: 'USD', outAmount: '1166', inAsset: 'DOGE', inAmount: '1600', feeAmount: '10', feeAsset: 'USD', note: 'Credit Card' }),
  tx('b2', 'buy', '2021-05-11T04:16:00.000Z', { outAsset: 'USD', outAmount: '1000', inAsset: 'BUSD', inAmount: '980', note: 'Credit Card' }),
  tx('d1', 'deposit', '2021-06-01T10:00:00.000Z', { inAsset: 'ETH', inAmount: '1', note: 'ETH' }),
  tx('w1', 'withdrawal', '2022-01-03T10:00:00.000Z', { outAsset: 'ETH', outAmount: '0.5', note: 'ETH · 0x5D2b000000000000000000000000000000004b23' }),
  tx('w2', 'withdrawal', '2022-02-03T10:00:00.000Z', { outAsset: 'USDT', outAmount: '300', note: 'TRX · TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE' }),
  tx('w3', 'withdrawal', '2022-03-03T10:00:00.000Z', { outAsset: 'OBSCURE', outAmount: '9', note: 'BSC · 0x9999000000000000000000000000000000001111' }),
  ...Array.from({ length: 40 }, (_, i) => tx('convert-' + i, 'convert', '2020-01-01T00:00:00.000Z', { inAsset: 'SOL', inAmount: '2', outAsset: 'BTC', outAmount: '0.01' })),
];
const mixedItems = [
  tx('usd', 'buy', '2021-05-05T04:18:00.000Z', { outAsset: 'USD', outAmount: '2166', inAsset: 'DOGE', inAmount: '1600' }),
  tx('sgd', 'buy', '2021-09-04T04:18:00.000Z', { outAsset: 'SGD', outAmount: '100', inAsset: 'USDT', inAmount: '74.23' }),
  tx('s1', 'sell', '2021-09-06T05:03:00.000Z', { outAsset: 'USDT', outAmount: '1213.98', inAsset: 'SGD', inAmount: '1589.09' }),
  tx('s2', 'sell', '2021-09-06T04:51:00.000Z', { outAsset: 'USDT', outAmount: '450.13', inAsset: 'SGD', inAmount: '589.67' }),
];
localStorage.setItem('subtrack_crypto_transactions_v1', JSON.stringify({ e2: mixed ? mixedItems : items }));
localStorage.setItem('subtrack_crypto_past_prices_v1', JSON.stringify({ [pastPriceId('ETH', items[2].time)]: 700, [pastPriceId('ETH', items[3].time)]: 3000 }));
const source = { id: 'e2', kind: 'exchange', label: 'Binance', exchange: 'binance' };
const own = new Map([['0x5d2b000000000000000000000000000000004b23', 'Ledger']]);
createRoot(document.getElementById('root')).render(<CryptoHistoryDialog source={source} heldAssets={[]} valueUsd={mixed ? 0.07 : 2500} ownWallets={own} onUseInvested={(amount, currency, since) => { window.__used = [amount, currency, since]; }} onClose={() => {}} />);
`, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, write: false, format: 'esm',
    // Stylesheets imported by components (the shops map's Leaflet CSS) aren't needed here.
    loader: { '.css': 'empty', '.png': 'empty' },
    plugins: [{ name: 'fixture-worker-url', setup(builder) {
      builder.onResolve({ filter: /\?url$/ }, args => ({ path: args.path, namespace: 'fixture-url' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture-url' }, () => ({ contents: 'export default "/unused-worker.js";', loader: 'js' }));
    } }],
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"development"' },
  });
  const { css } = await postcss([tailwindcss(), autoprefixer()]).process(readFileSync('styles.css', 'utf8'), { from: 'styles.css' });
  server = createServer((request, response) => {
    if (request.url === '/app.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(result.outputFiles[0].text); }
    else if (request.url === '/styles.css') { response.setHeader('Content-Type', 'text/css'); response.end(css); }
    else if (/^\/crypto-icons\/[a-z0-9]+\.png$/.test(request.url)) {
      response.setHeader('Content-Type', 'image/png');
      response.end(readFileSync(path.join('public', request.url.slice(1))));
    }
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
  const screenshot = async name => {
    const metrics = await send('Page.getLayoutMetrics');
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: metrics.cssContentSize.width, height: Math.min(metrics.cssContentSize.height, 5000), scale: 1 }, captureBeyondViewport: true });
    writeFileSync(`${output}/${name}.png`, Buffer.from(shot.data, 'base64'));
  };
  mkdirSync(output, { recursive: true });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}` });
  if (marketMode) {
    const button = label => `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
    await waitFor(`!!${button('Crypto(0)')}`);
    await evaluate(`${button('Crypto(0)')}.click()`);
    await waitFor(`!!${button('Market')}`);
    assert.ok(await evaluate(`window.marketCalls.every(url => !url.includes('coingecko.com/api/'))`), 'Holdings does not call the market feed');
    await evaluate(`${button('Market')}.click()`);
    const rows = `document.querySelectorAll('[aria-label="Crypto market prices"] tbody tr')`;
    await waitFor(`${rows}.length === 20`);
    assert.ok(await evaluate(`document.getElementById('crypto-market-heading') && document.body.textContent.includes('58.2%')`));
    assert.ok(await evaluate(`!!document.querySelector('canvas[aria-label="Bitcoin 7-day price trend"]')`));
    await screenshot('market-desktop');
    await evaluate(`document.querySelector('[aria-label="Next market page"]').click()`);
    await waitFor(`${rows}.length === 5`);
    await evaluate(`${button('Gainers')}.click()`);
    await waitFor(`${rows}.length === 2`);
    await evaluate(`${button('Losers')}.click()`);
    await waitFor(`${rows}.length === 1 && ${rows}[0].textContent.includes('Ethereum')`);
    await evaluate(`${button('Ranked')}.click()`);
    await evaluate(`document.querySelector('[aria-label="Add Bitcoin to watchlist"]').click()`);
    await evaluate(`${button('Watchlist (1)')}.click()`);
    await waitFor(`${rows}.length === 1 && ${rows}[0].textContent.includes('Bitcoin')`);
    await evaluate(`document.querySelector('[aria-label="View Bitcoin market chart"]').click()`);
    await waitFor(`document.querySelector('dialog[open]')?.textContent.includes('Circulating supply') && !!document.querySelector('.recharts-surface')`);
    await evaluate(`document.querySelector('[aria-label="Close asset chart"]').click()`);
    await evaluate(`${button('Ranked')}.click()`);
    await evaluate(`(() => {
      const search = document.querySelector('[aria-label="Search coins"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, 'Outside');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await evaluate(`${button('Search all')}.click()`);
    await waitFor(`${rows}.length === 1 && ${rows}[0].textContent.includes('Outside Coin')`);
    await evaluate(`document.querySelector('[aria-label="Add Outside Coin to watchlist"]').click()`);
    await evaluate(`${button('Holdings')}.click()`);
    await waitFor(`!document.getElementById('crypto-market-heading')`);
    await evaluate(`${button('Market')}.click()`);
    await evaluate(`${button('Watchlist (2)')}.click()`);
    await waitFor(`${rows}.length === 2 && [...${rows}].some(r => r.textContent.includes('Outside Coin'))`);
    await evaluate(`${button('Ranked')}.click()`);
    // CoinMarketCap-style extras: header totals, sectors, load more, DEX, exchanges, chains.
    const body = () => evaluate('document.body.textContent');
    await waitFor(`/Fear & Greed23Extreme Fear/.test(document.body.textContent) && /DeFi market cap\\$92/.test(document.body.textContent) && /Real-world assets \\$31/.test(document.body.textContent)`);
    const chip = label => `[...document.querySelectorAll('[aria-label="Sector"] button')].find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
    await evaluate(`${chip('RWA')}.click()`);
    await waitFor(`${rows}.length === 2 && ${rows}[0].textContent.includes('Ondo') && /Top 2 in RWA/.test(document.body.textContent)`);
    await evaluate(`${button('Gainers')}.click()`);
    await waitFor(`${rows}.length === 1 && ${rows}[0].textContent.includes('Ondo')`);
    await evaluate(`${button('Ranked')}.click()`);
    await screenshot('market-sector');
    await evaluate(`${chip('All coins')}.click()`);
    await waitFor(`${rows}.length === 20`);
    await evaluate(`document.querySelector('[aria-label="Next market page"]').click()`);
    await waitFor(`[...document.querySelectorAll('button')].some(b => /^Load ranks 26/.test(b.textContent))`);
    await evaluate(`[...document.querySelectorAll('button')].find(b => /^Load ranks 26/.test(b.textContent)).click()`);
    await waitFor(`/of 125 · Top 125 by market cap/.test(document.body.textContent)`);
    const section = label => `[...document.querySelectorAll('[aria-label="Market sections"] button')].find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
    await evaluate(`${section('Sectors')}.click()`);
    const sectorRows = `document.querySelectorAll('[aria-label="Crypto sectors"] tbody tr')`;
    await waitFor(`${sectorRows}.length === 4 && ${sectorRows}[0].textContent.includes('Stablecoins')`);
    assert.ok(await evaluate(`![...document.querySelectorAll('img')].some(img => img.src.startsWith('javascript'))`), 'Only https logos');
    await screenshot('market-sectors');
    await evaluate(`[...document.querySelectorAll('[aria-label="Crypto sectors"] button')].find(b => b.textContent === 'Pet Coins').click()`);
    await waitFor(`!!${chip('Pet Coins')} && /in Pet Coins/.test(document.body.textContent) && window.marketCalls.some(u => u.includes('category=pet-coins'))`);
    await evaluate(`${chip('All coins')}.click()`);
    await evaluate(`${section('DEX')}.click()`);
    const dexRows = label => `document.querySelectorAll('[aria-label="${label}"] tbody tr')`;
    await waitFor(`${dexRows('Trending DEX pairs')}.length === 1 && ${dexRows('Trending DEX pairs')}[0].textContent.includes('FINE / SOL') && ${dexRows('Trending DEX pairs')}[0].textContent.includes('Raydium')`);
    assert.match(await evaluate(`${dexRows('Trending DEX pairs')}[0].querySelector('a').href`), /^https:\/\/www\.geckoterminal\.com\/solana\/pools\/Pool1$/);
    await screenshot('market-dex');
    await evaluate(`${button('New pairs')}.click()`);
    await waitFor(`${dexRows('New DEX pairs')}.length === 1 && ${dexRows('New DEX pairs')}[0].textContent.includes('NEWT / SOL')`);
    await evaluate(`${button('Solana')}.click()`);
    await waitFor(`window.marketCalls.some(u => u.includes('/networks/solana/new_pools'))`);
    await evaluate(`${button('DEX volume ranking')}.click()`);
    await waitFor(`${dexRows('DEX volume ranking')}.length === 2 && ${dexRows('DEX volume ranking')}[0].textContent.includes('PancakeSwap') && /Largest DEXPancakeSwap AMM 58\\.3%/.test(document.body.textContent)`);
    await screenshot('market-dex-volume');
    await evaluate(`${section('Exchanges')}.click()`);
    await waitFor(`${dexRows('Crypto exchanges')}.length === 2 && ${dexRows('Crypto exchanges')}[0].textContent.includes('Big Exchange') && ${dexRows('Crypto exchanges')}[0].textContent.includes('10/10') && ${dexRows('Crypto exchanges')}[0].textContent.includes('$4.15M')`);
    await evaluate(`${button('24h volume')}.click()`);
    await waitFor(`${dexRows('Crypto exchanges')}[0].textContent.includes('Small Exchange')`);
    await evaluate(`${section('Chains')}.click()`);
    await waitFor(`${dexRows('Chains by total value locked')}.length === 2 && ${dexRows('Chains by total value locked')}[0].textContent.includes('Ethereum') && ${dexRows('Chains by total value locked')}[0].textContent.includes('87.0%')`);
    await screenshot('market-chains');
    await evaluate(`${section('Coins')}.click()`);
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await waitFor('innerWidth === 390');
    for (const name of ['Chains', 'Exchanges', 'DEX', 'Sectors', 'Coins']) {
      await evaluate(`${section(name)}.click()`);
      await new Promise(r => setTimeout(r, 300));
      const width = await evaluate('[innerWidth, document.documentElement.scrollWidth]');
      assert.ok(width[0] === 390 && width[1] <= 390, `${name} fits the phone width (${width})`);
    }
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await waitFor('innerWidth === 1280');
    void body;
    await evaluate(`${button('Ranked')}.click()`);
    await evaluate(`window.failRankings(); ${button('Refresh market')}.click()`);
    await waitFor(`document.body.textContent.includes('Showing the last fetched prices.') && ${rows}.length === 20`);
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await waitFor('innerWidth === 390');
    assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Market fits the phone width');
    await screenshot('market-mobile');
    assert.deepEqual(exceptions, [], 'No browser runtime errors');
    console.log('PASS: Crypto view switch, rankings, movers, watchlist, global search, coin chart, sectors, load more, DEX, exchanges, chains, failed refresh and mobile layout.');
  } else {
  const card = () => evaluate(`document.querySelector('[data-crypto-flows]')?.textContent || ''`);
  await waitFor(`/1 transfer had no price/.test(document.querySelector('[data-crypto-flows]')?.textContent || '')`);
  const text = await card();
  assert.match(text, /Sent in from elsewhere · 1.*\$700\.00/, 'Deposit valued at the price when it arrived');
  assert.match(text, /Sent out \(withdrawals and Binance Pay\) · 2\$300\.00/, 'Withdrawal to someone else counts as taken out');
  assert.match(text, /To your own wallets · 1.*\$1,500\.00/, 'Withdrawal to a tracked wallet is a move');
  assert.match(text, /\$66\.00 estimated loss−2\.3%/, 'Return');
  assert.match(text, /\$2,500\.00 held here \+ \$300\.00 out − \$2,866\.00 in/, 'Return inputs');
  assert.ok(await evaluate(`/To your wallet: Ledger/.test(document.body.textContent) && /TRX · TQn9Y2…bLSE/.test(document.body.textContent) && /≈ \\$1,500\\.00/.test(document.body.textContent)`), 'Table names the wallet, shortens addresses and shows values');
  const fits = () => evaluate(`(() => {
    const dialog = document.querySelector('.crypto-history-dialog');
    const rect = dialog.getBoundingClientRect();
    const scroll = dialog.querySelector('[data-crypto-history-scroll]');
    scroll.scrollTop = scroll.scrollHeight;
    const close = dialog.querySelector('[aria-label="Close"]').getBoundingClientRect();
    const result = dialog.matches(':modal') && rect.top >= 0 && rect.bottom <= innerHeight &&
      rect.left >= 0 && rect.right <= innerWidth && scroll.scrollTop > 0 &&
      close.top >= rect.top && close.bottom <= rect.bottom;
    scroll.scrollTop = 0;
    return result;
  })()`);
  assert.ok(await fits(), 'Long history scrolls inside the desktop dialog and leaves Close visible');
  await evaluate(`document.querySelector('img[src="/crypto-icons/eth.png"]').loading = 'eager'`);
  await waitFor(`document.querySelector('img[src="/crypto-icons/eth.png"]').naturalWidth > 0`);
  await screenshot('history-flows-1280');
  await evaluate(`document.querySelector('[data-crypto-flows] input[type=checkbox]').click()`);
  await waitFor(`/\\$634\\.00 estimated gain/.test(document.querySelector('[data-crypto-flows]').textContent)`);
  assert.ok(await evaluate(`[...document.querySelectorAll('[data-crypto-flows] button')].find(b => b.textContent === 'Use as amount invested')?.disabled`), 'An unpriced transfer prevents saving the estimate as amount invested');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await new Promise(r => setTimeout(r, 300));
  const overflow = await evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  assert.ok(overflow <= 1, `Fits a phone (${overflow}px)`);
  assert.ok(await fits(), 'Long history scrolls inside the mobile dialog and leaves Close visible');
  await screenshot('history-flows-390');
  await evaluate(`(() => {
    const search = document.querySelector('[aria-label="Filter transaction assets"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, 'DOGE');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await waitFor(`document.querySelectorAll('[data-records] tbody tr').length === 1 && document.querySelector('[data-records] tbody tr').textContent.includes('DOGE')`);
  assert.ok(await evaluate(`document.querySelector('[data-records] tbody td:nth-child(5) svg') && document.querySelector('[data-records] tbody td:nth-child(6) svg') !== null`), 'Fee and details have icons');
  await evaluate(`(() => {
    const report = [...document.querySelectorAll('details')].find(e => e.textContent.includes('Import Binance Spot Trade History'));
    report.open = true;
    const files = new DataTransfer();
    files.items.add(new File([
      'Order No,Time,Pair,Side,Price,Executed,Amount,Fee\\n1,2021-06-21 19:00:00,DOGEBUSD,SELL,0.2,100DOGE,20BUSD,0BNB'
    ], 'Spot Trade History (UTC+8).csv', { type: 'text/csv' }));
    const input = report.querySelector('[type=file]');
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const importButton = `[...document.querySelectorAll('button')].find(b => b.textContent === 'Import spot trades')`;
  await waitFor(`!${importButton}.disabled`);
  await evaluate(`${importButton}.click()`);
  await waitFor(`document.querySelector('[data-records] tbody')?.textContent.includes('Spot CSV')`);
  assert.match(await evaluate(`document.querySelector('[data-records] tbody').textContent`), /20 BUSD.*100 DOGE/);
  await evaluate(`${importButton}.click()`);
  await waitFor(`document.body.textContent.includes('All spot fills in this report are already in the history.')`);
  assert.equal(await evaluate(`document.querySelectorAll('[data-records] tbody tr').length`), 1);
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?mixed=1` });
  await waitFor(`document.querySelector('[data-return]')?.textContent.includes('estimated loss')`);
  assert.match(await card(), /\$617\.34 estimated loss/, 'Combined loss uses historical FX for each dated cash flow');
  assert.ok(await evaluate(`document.body.textContent.includes('2,078.76') && document.body.textContent.includes('net cash out')`));
  await screenshot('history-mixed-390');
  assert.deepEqual(exceptions, [], 'No runtime errors');
  console.log(`PASS: crypto sent in and out is valued, own wallets kept apart, and the return adds up. Screenshots: ${output}/`);
  }
} finally {
  socket?.close(); server?.close();
  if (browser && browser.exitCode === null) { const exited = new Promise(r => browser.once('exit', r)); browser.kill(); await Promise.race([exited, new Promise(r => setTimeout(r, 3000))]); }
  rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
