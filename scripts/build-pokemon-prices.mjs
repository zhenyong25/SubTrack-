import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';

const root = 'public/pokemon-prices';
const key = s => s.replace(/&/g, 'and').normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '');
const aliases = { 'sv03.5': 'Scarlet & Violet 151', sv01: 'Scarlet & Violet Base Set', swsh1: 'Sword & Shield Base Set', sm1: 'SM Base Set', xy1: 'XY Base Set', '30th-c': '30th Celebration Classic Collection' };
export function matchGroup(lang, set, groups) {
  const matches = groups.filter(g => lang === 'ja'
    ? g.abbreviation?.toLowerCase() === set.id.toLowerCase()
    : key(g.name.replace(/^(SM - |XY - |EX )/, '').replace(/^(?:(?:ME|SV|SWSH|SM|XY|BW|DP|EX)\d*[a-z]?)\s*:\s*/i, '')) === key(aliases[set.id] || set.name.replace(/^McDonald's Collection/, "McDonald's Promos").replace(/^Expedition Base Set$/, 'Expedition')));
  return matches.length === 1 ? matches[0] : null;
}

// One standard printing per collector number. Never promote a reverse, stamped or
// first edition price when the ordinary printing is unavailable.
export function buildRows(products, prices) {
  const byProduct = new Map();
  for (const p of prices) {
    if (!['Normal', 'Holofoil', 'Unlimited', 'Unlimited Holofoil'].includes(p.subTypeName)) continue;
    if (!byProduct.has(p.productId) || p.subTypeName === 'Normal') byProduct.set(p.productId, p);
  }
  const rows = new Map();
  for (const p of products) {
    const number = p.extendedData?.find(e => e.name === 'Number')?.value?.split('/')[0].trim();
    if (!number || !/^[a-z]*\d+[a-z]*$/i.test(number) || !Number.isSafeInteger(p.productId)) continue;
    if (/pattern|mirror holo|stamped|reverse holo|code card|jumbo|oversized/i.test(p.name)) continue;
    const id = number.toLowerCase().replace(/\d+/, n => String(Number(n)));
    const price = byProduct.get(p.productId);
    const amount = Number.isFinite(price?.marketPrice) && price.marketPrice > 0 ? price.marketPrice : null;
    rows.set(id, rows.has(id) ? null : [p.productId, amount, price?.subTypeName ?? null]);
  }
  return Object.fromEntries([...rows].filter(([, value]) => value));
}

// More than one product can share a number (e.g. Japanese 151). Only
// expose a price when the number AND printing resolve to one listing.
export function buildVariants(products, prices) {
  const byProduct = new Map();
  for (const quote of prices) {
    if (!byProduct.has(quote.productId)) byProduct.set(quote.productId, []);
    byProduct.get(quote.productId).push(quote);
  }
  const rows = new Map();
  for (const p of products) {
    const number = p.extendedData?.find(e => e.name === 'Number')?.value?.split('/')[0].trim();
    if (!number || !/^[a-z]*\d+[a-z]*$/i.test(number) || !Number.isSafeInteger(p.productId)) continue;
    if (/code card|jumbo|oversized/i.test(p.name)) continue;
    const id = number.toLowerCase().replace(/\d+/, n => String(Number(n)));
    const special = /master\s*ball/i.test(p.name) && /pattern|mirror|reverse/i.test(p.name) ? 'Master Ball'
      : /pok[eé]\s*ball/i.test(p.name) && /pattern|mirror|reverse/i.test(p.name) ? 'Poké Ball'
      : /mirror holo/i.test(p.name) ? 'Mirror Holo'
      : /reverse holo/i.test(p.name) ? 'Reverse Holo'
      : /stamped|stamp\)|error\)|pattern/i.test(p.name) ? p.name.match(/\(([^()]+)\)$/)?.[1] || 'Stamped' : '';
    for (const q of byProduct.get(p.productId) || []) {
      if (!q.subTypeName) continue;
      const label = special || q.subTypeName.replace(/Holofoil/g, 'Holo');
      if (!rows.has(id)) rows.set(id, new Map());
      const options = rows.get(id);
      const amount = Number.isFinite(q.marketPrice) && q.marketPrice > 0 ? q.marketPrice : null;
      options.set(label, options.has(label) ? null : [p.productId, amount, label]);
    }
  }
  return Object.fromEntries([...rows].map(([id, options]) => [id, [...options.values()].filter(Boolean)])
    .filter(([, options]) => options.length));
}

async function download(path) {
  for (let i = 0; ; i++) {
    try {
      await wait(350); // Three workers share the upstream request rate.
      const res = await fetch('https://tcgcsv.com/' + path, { headers: { 'User-Agent': 'SubTrack/1.0' }, signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(path + ' HTTP ' + res.status);
      if (path.endsWith('.txt')) return new Date((await res.text()).trim()).toISOString();
      const { results } = await res.json();
      if (!Array.isArray(results) || !results.length) throw new Error('Empty feed ' + path);
      return results;
    } catch (err) {
      if (i === 2) throw err;
      await wait(2000 * (i + 1));
    }
  }
}

// Carry one previous quote alongside each matching product and printing.
// Keep the tuple bounded even after many refreshes.
export function attachPreviousPrices(old, output) {
  if (!(old.updated < output.updated)) return;
  output.previousUpdated = old.updated;
  function attach(row, prior) {
    if (row[1] > 0 && row[2] && prior?.[0] === row[0] && prior[2] === row[2] && prior[1] > 0) {
      row[3] = prior[1];
    }
  }
  for (const [id, set] of Object.entries(output.sets)) {
    const previous = old.sets[id];
    if (!previous || previous.groupId !== set.groupId) continue;
    for (const [number, row] of Object.entries(set.rows)) attach(row, previous.rows[number]);
    for (const [number, rows] of Object.entries(set.variants || {})) {
      for (const row of rows) attach(row, previous.variants?.[number]?.find(p => p[0] === row[0] && p[2] === row[2]));
    }
  }
}

// The rolling history stays outside public/. Only leaderboards ship to browsers.
// A missing day is never interpolated or substituted for a requested period.
const dayBefore = (date, days) => new Date(Date.parse(date) - days * 86400000).toISOString().slice(0, 10);

export function rollHistory(history, feed) {
  const today = feed.updated.slice(0, 10);
  const dates = [...history.dates.filter(date => date >= dayBefore(today, 30) && date < today), today];
  const indexes = dates.slice(0, -1).map(day => history.dates.indexOf(day));
  const prices = {};
  for (const set of Object.values(feed.sets)) {
    for (const [id, price, finish] of Object.values(set.rows)) {
      if (!finish) continue;
      const key = id + ':' + finish;
      const prior = history.prices[key];
      const cents = price > 0 ? Math.round(price * 100) : null;
      prices[key] = [...indexes.map(i => prior?.[i] ?? null), cents];
    }
  }
  return { dates, prices };
}

export function marketRankings(history, feed, sets, names) {
  const labels = new Map(sets.map(set => [set.id, set.name]));
  const periods = {};
  for (const days of [1, 7, 30]) {
    const since = dayBefore(feed.updated, days);
    const index = history.dates.indexOf(since);
    if (index < 0) continue;
    const gainers = [];
    let compared = 0;
    for (const [setId, set] of Object.entries(feed.sets)) {
      for (const [number, [id, price, finish]] of Object.entries(set.rows)) {
        const before = history.prices[id + ':' + finish]?.[index] / 100;
        if (!(before > 0 && price > 0)) continue;
        compared++;
        if (price > before) gainers.push({ id, name: names.get(id), set: labels.get(setId), number, finish, before, price });
      }
    }
    if (!compared) continue;
    const top = score => gainers.sort((a, b) => score(b) - score(a) || a.id - b.id).slice(0, 20);
    periods[days] = { since, compared, count: gainers.length,
      amount: top(row => Math.round((row.price - row.before) * 100)),
      percent: top(row => row.price / row.before) };
  }
  return periods;
}

async function sync() {
  await mkdir(root, { recursive: true });
  await mkdir('data/pokemon-history', { recursive: true });
  const updated = await download('last-updated.txt');
  for (const [lang, category] of [['en', 3], ['ja', 85]]) {
    const file = root + '/' + lang + '.json';
    const old = JSON.parse(await readFile(file, 'utf8').catch(err => { if (err.code === 'ENOENT') return '{}'; throw err; }));
    if (old.updated > updated || (old.version === 2 && old.updated === updated && !process.argv.includes('--extend'))) {
      console.log(lang, 'already current', old.updated);
      continue;
    }
    const groups = await download('tcgplayer/' + category + '/groups');
    const { sets } = JSON.parse(await readFile('public/pokemon-sets/' + lang + '.json', 'utf8'));
    const output = { version: 2, updated, sets: {} };
    const names = new Map();
    const queue = sets.filter(s => matchGroup(lang, s, groups));
    console.log(lang, queue.length, 'matched sets');
    let failed = 0;
    async function worker() {
      while (queue.length) {
        const set = queue.shift();
        const { groupId } = matchGroup(lang, set, groups);
        if (old.version === 2 && old.updated === updated && old.sets[set.id]?.groupId === groupId) {
          output.sets[set.id] = old.sets[set.id];
          continue;
        }
        const base = 'tcgplayer/' + category + '/' + groupId;
        try {
          const products = await download(base + '/products');
          const prices = await download(base + '/prices');
          const rows = buildRows(products, prices);
          for (const product of products) names.set(product.productId, product.name);
          const variants = buildVariants(products, prices);
          if (Object.keys(rows).length || Object.keys(variants).length) output.sets[set.id] = { groupId, rows, variants };
          else if (old.sets?.[set.id]) throw new Error('Empty replacement');
        } catch (err) {
          console.error(lang, set.id, err.message);
          failed++;
        }
      }
    }
    await Promise.all([worker(), worker(), worker()]);
    const ids = Object.keys(output.sets).sort();
    const countQuotes = sets => Object.values(sets).reduce((sum, set) =>
      sum + Object.values(set.rows).filter(row => row[1]).length, 0);
    if (failed || !ids.length || countQuotes(output.sets) < countQuotes(old.sets || {}) * 0.9 || ids.length < Object.keys(old.sets || {}).length * 0.9) {
      console.error('Keeping previous', lang, 'snapshot');
      process.exitCode = 1;
      continue;
    }
    output.sets = Object.fromEntries(ids.map(id => [id, output.sets[id]]));
    if (old.updated === updated) output.previousUpdated = old.previousUpdated;
    else attachPreviousPrices(old, output);
    if (old.updated === updated) output.rising = old.rising;
    else {
      const path = 'data/pokemon-history/' + lang + '.json';
      const prior = await readFile(path, 'utf8').then(JSON.parse).catch(err => {
        if (err.code !== 'ENOENT') throw err;
        return { dates: [], prices: {} };
      });
      const history = rollHistory(prior, output);
      output.rising = marketRankings(history, output, sets, names);
      await writeFile(path + '.tmp', JSON.stringify(history) + '\n');
      await rename(path + '.tmp', path);
    }
    await writeFile(file + '.tmp', JSON.stringify(output) + '\n');
    await rename(file + '.tmp', file);
    console.log(lang, ids.length, 'sets saved');
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await sync();
