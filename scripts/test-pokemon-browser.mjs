import { build } from 'esbuild';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const slowCloud = process.argv.includes('--slow-cloud');
const executable = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
if (!executable) throw new Error('A Chromium browser is required.');
const directory = mkdtempSync(path.join(tmpdir(), 'subtrack-pokemon-browser-'));
let browser, socket, server;
try {
  const bundle = await build({ stdin: { contents: `
    import React, { useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import { PokemonSetDetail } from './components/PokemonSetDetail';
    window.testMarket = () => {
      const host = document.createElement('div');
      host.id = 'market-set';
      document.body.appendChild(host);
      createRoot(host).render(<PokemonSetDetail language="English" info={{id:'sv03.5',name:'151'}} onQuickAdd={card => window.quickCopy = card} cards={[]} values={{}} fx={{currency:'USD',rate:1}} />);
    };
    import PokemonCardPicker from './components/PokemonCardPicker';
    import PokemonCardPanel from './components/PokemonCardPanel';
    import { openPokemonCardStore } from './services/pokemonCardStorage';
    import { pokemonDeviceStore } from './services/pokemonDeviceStore';
    window.openCards = openPokemonCardStore;
    window.deviceCards = pokemonDeviceStore;
    window.fetch = async (url) => {
      if (url.endsWith('/sets/sv03.5')) return Response.json({id:'sv03.5', name:'151', cards:[{id:'a',localId:'001',name:'Bulbasaur'},{id:'b',localId:'002',name:'Ivysaur'}]});
      if (url === '/pokemon-prices/ja.json') {
        const first = { id: 541, name: 'Fixture', set: 'Test', number: '10', finish: 'Normal', before: 10, price: 12 };
        const second = { id: 542, name: 'Second', set: 'Test', number: '11', finish: 'Normal', before: 1, price: 2 };
        return Response.json({updated: '2026-12-13', sets: {}, rising: {
          30: { since: '2026-11-13', compared: 31, count: 21, amount: [first], percent: [second] },
          7: { since: '2026-12-06', compared: 32, count: 1, amount: [first], percent: [first] }
        }});
      }
      if (url === '/pokemon-prices/en.json') return Response.json({updated:new Date().toISOString(), sets:{'sv03.5':{rows:{1:[101,1,'Normal'],2:[102,2,'Normal']},variants:{1:[[101,1,'Normal'],[103,12,'Master Ball']]}}}});
      if (url === '/api/pokemon/market') {
        window.marketCalls = (window.marketCalls || 0) + 1;
        if (window.marketFail) return new Response('', {status:503});
        return new Response(JSON.stringify({fetchedAt:new Date().toISOString(),messages:[],quotes:[{source:'Guardian TCG',sourceId:'2929059',grade:'Raw',amount:6.48,currency:'USD',variant:'Provider default printing',updatedAt:'2026-10-19T08:42:30.255Z',url:'https://guardiantcg.app/pokemon-chn/gem-pack-6/kecleon-1107?id=2929059',basis:'Published market quote; not an individual completed sale'},{source:'Guardian TCG',sourceId:'2929059',grade:'PSA 10',amount:87,currency:'USD',variant:'Provider default printing',updatedAt:null,url:'https://guardiantcg.app/pokemon-chn/gem-pack-6/kecleon-1107?id=2929059',basis:'Cached PSA quote; provider does not supply its price date or sale sample'}]}));
      }
      if (url.includes('pokemon-species')) return new Response(JSON.stringify({names:[{language:{name:'en'},name:'Kecleon'}]}));
      if (url.includes('PTCG-CHS-Datasets') && url.endsWith('.json')) return new Response(JSON.stringify({collections:[{id:511,commodityCode:'CBB6C',name:'宝石包 VOL.6',cards:[{id:21375,name:'变隐龙',image:'img/511/76.png',details:{collectionNumber:'11 07/07',rarityText:'★★★',pokedexCode:'0352'}}]}]}));
      const language = url.includes('/ja/') ? 'Japanese' : 'English';
      const cards = [{id: 'base1-4', localId: '4', name: language + ' Charizard'}];
      return new Response(JSON.stringify(url.endsWith('/sets') ? [{id: 'base1', name: 'Base Set', cardCount: {total: 102, official: 102}}] : {id:'base1', name:'Base Set', cards}));
    };
    function Harness() {
      const [card, setCard] = useState({ id: 'test', name:'', set:'', number:'', language:'', prices:[] });
      return <><PokemonCardPicker card={card} onChange={patch => setCard(c => ({...c, ...patch}))} /><pre id="state">{JSON.stringify(card)}</pre><div id="panel"><PokemonCardPanel baseCurrency="SGD" /></div></>;
    }
    createRoot(document.getElementById('root')).render(<Harness />);
  `, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'esm', define: { 'process.env.NODE_ENV': '"development"' }, plugins: [{name: 'offline-storage', setup(builder) {
    builder.onLoad({ filter: /[\\/]appDataService\.ts$/ }, () => ({ contents: slowCloud ? `
      window.uploads = [];
      const db = {
        auth: { getSession: async () => ({data:{session:{user:{id:'fixture'}}}}) },
        from: () => db, select: () => db, eq: () => db, maybeSingle: async () => ({data:null}),
        upsert: ({cards}) => new Promise(resolve => window.uploads.push({cards, resolve})),
      };
      export const getSupabaseClient = () => db;
    ` : 'export const getSupabaseClient = () => null;', loader: 'js' }));
  }}] });
  server = createServer((req, res) => {
    res.setHeader('Content-Type', req.url === '/app.js' ? 'text/javascript' : 'text/html');
    res.end(req.url === '/app.js' ? bundle.outputFiles[0].text : '<div id="root"></div><script type="module" src="/app.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  browser = spawn(executable, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${directory}`, 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  const browserUrl = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Browser startup timed out')), 15000);
    browser.on('error', reject);
    browser.stderr.on('data', data => { const match = data.toString().match(/DevTools listening on (ws:\/\/\S+)/); if (match) { clearTimeout(timeout); resolve(match[1]); } });
  });
  const target = await (await fetch(`http://${new URL(browserUrl).host}/json/new?about:blank`, { method: 'PUT' })).json();
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  let id = 0;
  const pending = new Map();
  socket.addEventListener('message', event => { const message = JSON.parse(event.data); const callback = pending.get(message.id); if (callback) { pending.delete(message.id); message.error ? callback.reject(message.error) : callback.resolve(message.result); } });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const next = ++id; pending.set(next, { resolve, reject }); socket.send(JSON.stringify({ id: next, method, params })); });
  const evaluate = async expression => { const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description); return result.result.value; };
  const waitFor = async expression => { for (let i = 0; i < 60; i++) { if (await evaluate(expression)) return; await new Promise(resolve => setTimeout(resolve, 100)); } throw new Error(`Timed out: ${expression}\n${await evaluate('document.body.innerText')}`); };
  const select = (selector, value) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  const fill = (selector, value) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  const state = () => evaluate(`JSON.parse(document.getElementById('state').textContent)`);
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}` });
  await waitFor(`Boolean(document.querySelector('select'))`);
  assert.equal(await evaluate(`document.querySelector('input[placeholder^="e.g. 151"]').disabled`), true);
  await select('select', 'English');
  await waitFor(`Boolean(document.querySelector('button[data-set-id="base1"]'))`);
  await evaluate(`document.querySelector('button[data-set-id="base1"]').click()`);
  await waitFor(`!document.querySelector('input[placeholder^="e.g. 004"]').disabled`);
  await fill('input[placeholder^="e.g. 004"]', '004/102');
  await waitFor(`JSON.parse(document.getElementById('state').textContent).name === 'English Charizard'`);
  assert.equal((await state()).catalogId, 'base1-4');
  await fill('input[placeholder^="e.g. 004"]', '999');
  await waitFor(`!JSON.parse(document.getElementById('state').textContent).name`);
  assert.equal((await state()).catalogId, undefined);
  await select('select', 'Japanese');
  await waitFor(`!JSON.parse(document.getElementById('state').textContent).catalogSetId`);
  assert.equal((await state()).number, '');
  await waitFor(`Boolean(document.querySelector('button[data-set-id="base1"]'))`);
  await evaluate(`document.querySelector('button[data-set-id="base1"]').click()`);
  await waitFor(`!document.querySelector('input[placeholder^="e.g. 004"]').disabled`);
  await fill('input[placeholder^="e.g. 004"]', '4');
  await waitFor(`JSON.parse(document.getElementById('state').textContent).name === 'Japanese Charizard'`);
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Enter manually')).click()`);
  await waitFor(`!document.querySelector('input[placeholder="Enter card name"]').readOnly`);
  assert.equal((await state()).catalogId, undefined);
  const trackerMenu = '#panel [aria-label="Card tracker"] button';
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('${trackerMenu}')].map(b => b.textContent.trim())`),
    ['Overview', 'Cards', 'Sets', 'Rising']);
  assert.equal(await evaluate(`document.querySelector('${trackerMenu}[aria-pressed="true"]').textContent.trim()`), 'Overview');
  await evaluate(`document.querySelectorAll('${trackerMenu}')[1].click()`);
  await evaluate(`[...document.querySelectorAll('#panel button')].find(b => b.textContent.includes('Add card')).click()`);
  await waitFor(`Boolean(document.querySelector('#panel form'))`);
  assert.equal(await evaluate(`document.querySelector('#panel form select').value`), 'Raw');
  assert.equal(await evaluate(`Boolean(document.querySelector('#panel form input[pattern]'))`), false);
  await evaluate(`(() => { const el = [...document.querySelectorAll('#panel form select')].find(s => [...s.options].some(o => o.value === 'Simplified Chinese')); el.value = 'Simplified Chinese'; el.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  await waitFor(`Boolean(document.querySelector('#panel button[data-set-id="CBB6C"]'))`);
  assert.ok(await evaluate(`document.querySelector('#panel button[data-set-id="CBB6C"]').textContent.includes('1 card')`));
  await evaluate(`document.querySelector('#panel form button[data-set-id="CBB6C"]').click()`);
  await waitFor(`!document.querySelector('#panel input[placeholder^="e.g. 004"]').disabled`);
  await fill('#panel input[placeholder^="e.g. 004"]', '1107/07');
  await waitFor(`document.querySelector('#panel input[placeholder="Select a set and find your card"]').value === '变隐龙'`);
  await waitFor(`document.querySelector('#panel').innerText.includes('English Pokémon name: Kecleon')`);
  const variantSelector = '#panel select[aria-label="Printing variant"]';
  await select(variantSelector, 'Holo');
  await select('#panel form select', 'PSA 10');
  assert.equal(await evaluate(`document.querySelector('${variantSelector}').value`), 'Holo');
  await select('#panel form select', 'Raw');
  await select(variantSelector, '');
  await evaluate(`document.querySelector('#panel button[type="submit"]').click()`);
  const storage = 'subtrack_pokemon_watchlist_v1:' + (slowCloud ? 'fixture' : 'guest');
  await waitFor(`JSON.parse(localStorage.getItem('${storage}') || '[]').length === 1`);
  const saved = await evaluate(`JSON.parse(localStorage.getItem('${storage}'))[0]`);
  assert.equal(saved.grade, 'Raw');
  assert.equal(saved.number, '11 07/07');
  assert.equal(saved.name, '变隐龙');
  assert.equal(saved.englishSpeciesName, 'Kecleon');
  assert.equal(saved.rarity, '★★★');
  assert.equal(saved.catalogId, 'chs-511-21375');
  assert.equal(saved.catalogSetId, 'CBB6C');
  assert.equal(saved.certificate, '');
  await waitFor(`!document.querySelector('#panel form') && document.querySelectorAll('#panel .grid > button[aria-label]').length === 1`);
  await evaluate(`document.querySelector('#panel button[aria-label^="变隐龙"]').click()`);
  await waitFor(`Boolean(document.querySelector('#panel [role="dialog"]'))`);
  // Simplified Chinese isn't covered by PokemonPriceTracker, so the panel says so and the older free sources apply.
  await waitFor(`document.querySelector('#panel').innerText.includes('Live prices cover English and Japanese cards')`);
  await evaluate(`document.querySelector('#panel details').open = true`);
  await waitFor(`document.querySelector('#panel').innerText.includes('$6.48')`);
  assert.ok(await evaluate(`document.querySelector('#panel').innerText.includes('shown in SGD')`), 'market prices use the preferred currency');
  assert.ok(await evaluate(`window.marketCalls >= 1`));
  assert.equal(await evaluate(`[...document.querySelectorAll('#panel button')].some(b => b.textContent.includes('Log price'))`), false);
  assert.ok(await evaluate(`document.querySelector('#panel').innerText.includes('$87')`));
  await evaluate(`window.marketFail = true; document.querySelector('#panel button[aria-label="Refresh market prices"]').click()`);
  await waitFor(`document.querySelector('#panel').innerText.includes('could not be fetched')`);
  assert.ok(await evaluate(`document.querySelector('#panel').innerText.includes('$6.48')`), 'failed refresh preserves the last quote');
  const snapshotCount = await evaluate(`Object.keys(localStorage).filter(k => k.startsWith('subtrack_pokemon_market_v1:')).length`);
  assert.equal(snapshotCount, 1);
  if (!slowCloud) {
    await evaluate(`(() => {
      const key = Object.keys(localStorage).find(k => k.startsWith('subtrack_pokemon_market_v1:'));
      const [today] = JSON.parse(localStorage.getItem(key));
      const prior = (days, source) => ({...today, fetchedAt: new Date(Date.now() - days * 86400000).toISOString(),
        quotes: [{...today.quotes[0], source, amount: days === 6 ? 3.24 : 1}]});
      localStorage.setItem(key, JSON.stringify([today, prior(6, today.quotes[0].source), prior(7, 'Other')]));
      document.querySelector('#panel [aria-label="Close"]').click();
    })()`);
    const choose = label => evaluate(`[...document.querySelectorAll('#panel button')].find(b => b.textContent === '${label}').click()`);
    await choose('Overview');
    await waitFor(`document.querySelector('#panel').innerText.includes('Whole collection')`);
    await choose('Rising');
    await waitFor(`document.querySelector('#panel').innerText.includes('+100.0%')`);
    await choose('1D');
    await waitFor(`document.querySelector('#panel').innerText.includes('two dates')`);
    await choose('30D');
    await waitFor(`document.querySelector('#panel').innerText.includes('+100.0%')`);
    await choose('English market');
    await waitFor(`document.querySelector('#panel').innerText.includes('No matching market prices')`);
    await choose('Japanese market');
    await waitFor(`document.querySelector('#panel a[href$="/541"]')?.innerText.includes('+20.0%')`);
    await select('#panel select[aria-label="Sort gains"]', 'percent');
    await waitFor(`document.querySelector('#panel a[href*="tcgplayer.com/product/"]').href.endsWith('/542')`);
    await choose('7D');
    await waitFor(`document.querySelector('#panel').innerText.includes('2026-12-06') && !!document.querySelector('#panel a[href$="/541"]')`);
    await choose('My cards');
    await evaluate(`[...document.querySelectorAll('#panel button')].find(b => b.textContent.includes('+100.0%')).click()`);
    await waitFor(`Boolean(document.querySelector('#panel [role="dialog"]'))`);
  }
  if (slowCloud) {
    await waitFor('window.uploads.length === 1');
    await evaluate(`document.querySelector('#panel [aria-label="Close"]').click()`);
    await evaluate(`[...document.querySelectorAll('#panel button')].find(b => b.textContent === 'Sets').click()`);
    await waitFor(`!!document.querySelector('#panel [aria-label*="open set"]')`);
    await evaluate(`document.querySelector('#panel [aria-label*="open set"]').click()`);
    await waitFor(`!!document.querySelector('#panel [aria-label^="Add a raw"]')`);
    await evaluate(`for(let i=0;i<6;i++) document.querySelector('#panel [aria-label^="Add a raw"]').click()`);
    await waitFor(`document.querySelector('#panel').innerText.includes('Qty 7')`);
    await evaluate(`document.querySelector('#panel [aria-label^="Remove one"]').click()`);
    await waitFor(`document.querySelector('#panel').innerText.includes('Qty 6')`);
    assert.equal(await evaluate('window.uploads.length'), 1);
    await evaluate('window.uploads[0].resolve({})');
    await waitFor('window.uploads.length === 2');
    assert.equal(await evaluate('new Set(window.uploads[1].cards.map(c => c.id)).size'), 6);
    assert.equal(await evaluate(`localStorage.getItem('${storage}:pending')`), 'true');
    await evaluate('window.uploads[1].resolve({error:true})');
    await waitFor(`document.querySelector('#panel').innerText.includes('sync failed')`);
    assert.equal(await evaluate(`localStorage.getItem('${storage}:pending')`), 'true');
    await evaluate(`document.querySelector('#panel [aria-label^="Add a raw"]').click()`);
    await waitFor('window.uploads.length === 3');
    assert.equal(await evaluate('window.uploads[2].cards.length'), 7);
    await evaluate('window.uploads[2].resolve({})');
    await waitFor(`document.querySelector('#panel').innerText.includes('Synced to your account')`);
    assert.equal(await evaluate(`localStorage.getItem('${storage}:pending')`), null);
    await evaluate(`(() => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key === '${storage}') { Storage.prototype.setItem = write; throw new Error('Fixture quota exceeded'); }
        return write.call(this, key, value);
      };
      document.querySelector('#panel [aria-label^="Remove one"]').click();
    })()`);
    await waitFor(`document.querySelector('#panel').innerText.includes('Fixture quota exceeded')`);
    assert.equal(await evaluate(`localStorage.getItem('${storage}:deleted')`), null);
    assert.equal(await evaluate(`JSON.parse(localStorage.getItem('${storage}')).length`), 7);
    console.log('Slow cloud passed: form and rapid taps completed while upload blocked, failure and retry preserved.');
  }
  if (!slowCloud) {
    await evaluate(`[...document.querySelectorAll('#panel button')].find(b => b.textContent.trim() === 'Edit').click()`);
    await waitFor(`!!document.querySelector('${variantSelector}')`);
    await select(variantSelector, 'Holo');
    await evaluate(`document.querySelector('#panel button[type="submit"]').click()`);
    await waitFor(`JSON.parse(localStorage.getItem('${storage}'))[0].variant === 'Holo'`);
    await evaluate(`document.querySelector('#panel [aria-label="Close"]').click()`);
    await evaluate(`[...document.querySelectorAll('#panel button')].find(b => b.textContent === 'Sets').click()`);
    await waitFor(`!!document.querySelector('#panel [aria-label*="open set"]')`);
    await evaluate(`document.querySelector('#panel [aria-label*="open set"]').click()`);
    const pick = '#panel select[aria-label^="Variant for"]';
    await waitFor(`document.querySelector('${pick}')?.value === 'Holo'`);
    await select(pick, 'Reverse Holo');
    await evaluate(`document.querySelector('#panel [aria-label^="Add a raw"]').click()`);
    await waitFor(`document.querySelector('#panel').innerText.includes('Qty 2')`);
    await select(pick, 'Holo');
    await evaluate(`document.querySelector('#panel [aria-label^="Remove one"]').click()`);
    await waitFor(`JSON.parse(localStorage.getItem('${storage}')).length === 1`);
    assert.equal(await evaluate(`JSON.parse(localStorage.getItem('${storage}'))[0].variant`), 'Reverse Holo');
  }
  await evaluate('window.testMarket()');
  await waitFor("document.querySelector('#market-set').innerText.includes('2 of 2 priced')");
  assert.equal(await evaluate("document.querySelector('#market-set a').href"), 'https://www.tcgplayer.com/product/101');
  await evaluate("[...document.querySelectorAll('#market-set button')].find(b => b.textContent.includes('Highest price')).click()");
  await waitFor("document.querySelector('#market-set a').href.endsWith('/102')");
  assert.match(await evaluate("document.querySelector('#market-set img').src"), /102_200w/);
  await select('#market-set select[aria-label^="Variant for Bulbasaur"]', 'Master Ball');
  await waitFor("!!document.querySelector('#market-set a[href$=\"/103\"]')");
  await evaluate(`document.querySelector('#market-set [aria-label="Add a raw Bulbasaur"]').click()`);
  assert.deepEqual(await evaluate('[window.quickCopy.variant, window.quickCopy.grade]'), ['Master Ball', 'Raw']);
  await select('#market-set select[aria-label^="Variant for Bulbasaur"]', 'Reverse Holo');
  await waitFor("document.querySelector('#market-set').innerText.includes('No matching raw price')");
  // Fill this isolated profile's actual Web Storage quota, then save and reopen.
  const overflow = await evaluate(`(async () => {
    const store = await window.openCards();
    const first = store.cards[0];
    for (let size = 1024 * 256; size >= 16; size /= 16) {
      try {
        for (let i = 0; i < 64; i++) localStorage.setItem('fixture:' + size + ':' + i, 'x'.repeat(size));
      } catch (e) { if (e.name !== 'QuotaExceededError') throw e; }
    }
    const next = [...store.cards, { ...first, id: 'extra-copy', notes: 'a'.repeat(4096) }];
    const original = localStorage.getItem('${storage}');
    const originalPending = localStorage.getItem('${storage}:pending');
    const put = IDBObjectStore.prototype.put;
    let rejected = false;
    try {
      IDBObjectStore.prototype.put = () => { throw new DOMException('No space', 'QuotaExceededError'); };
      await store.save(next);
    } catch { rejected = true; }
    finally { IDBObjectStore.prototype.put = put; }
    if (!rejected || localStorage.getItem('${storage}') !== original || localStorage.getItem('${storage}:pending') !== originalPending) {
      throw new Error('A failed migration changed the original collection or pending marker');
    }
    await store.save(next);
    const device = await window.deviceCards('${storage}');
    const migrated = await device.read();
    const reopened = await window.openCards();
    await reopened.save(reopened.cards.filter(card => card.id !== first.id));
    const latest = await device.read();
    return [localStorage.getItem('${storage}') === null, reopened.cards.length === store.cards.length + 1,
      JSON.parse(migrated.cards)[0].id === first.id, latest.pending, latest.deleted.includes(first.id),
      JSON.parse(latest.cards).some(card => card.id === 'extra-copy')];
  })()`);
  assert.deepEqual(overflow, [true, true, true, slowCloud, slowCloud, true]);
  await evaluate('window.beforeReload = true');
  await send('Page.reload');
  await waitFor("!window.beforeReload && typeof window.openCards === 'function' && !!document.querySelector('select')");
  assert.ok(await evaluate("(async () => (await window.openCards()).cards.some(card => card.id === 'extra-copy'))()"));
  console.log('Browser checks passed, including full localStorage, deletion and reload.');
} finally {
  socket?.close();
  if (browser && browser.exitCode === null) { browser.kill(); await Promise.race([new Promise(resolve => browser.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 2000))]); }
  server?.close();
  if (path.dirname(path.resolve(directory)) !== path.resolve(tmpdir()) || !path.basename(directory).startsWith('subtrack-pokemon-browser-')) throw new Error('Unexpected browser directory');
  try { rmSync(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 }); } catch { /* Browser may still hold its temporary profile. */ }
}
