import test from 'node:test';
import assert from 'node:assert/strict';
import { latestPokemonPrices, safeMarketUrl, mergePokemonCards, copyToRemove, isPlainCopy, type PokemonPrice, type PokemonTrackedCard } from '../services/pokemonCardService';
import { searchCatalogCards, normalizeCardNumber, catalogImageUrl, fetchPokemonSet, fetchPokemonSets, findCardPictures, mergeSetIndex, exactCardNumberMatches, cardThumbnail } from '../services/pokemonCatalogService';
import { groupByGrade, gradeSummary } from '../components/PokemonSetDetail';
import { parseChineseCatalog, CHINESE_CATALOG_URL } from '../services/chinesePokemonCatalog';

const price = (id: string, changes: Partial<PokemonPrice> = {}): PokemonPrice => ({ id, source: 'PriceCharting', grade: 'Raw', amount: 100, currency: 'USD', kind: 'Market estimate', date: '2026-10-01', url: '', ...changes });
test('only the newest observation from each source enters comparisons, preserving history', () => {
  const observations = [price('new', { date: '2026-10-20' }), price('old'), price('other', { source: 'SNKRDUNK' })];
  assert.deepEqual(latestPokemonPrices(observations).map(p => p.id), ['new', 'other']);
  assert.equal(observations.length, 3);
});
test('raw, PSA grades, currencies and sale types remain separate', () => {
  const observations = [price('raw'), price('psa9', { grade: 'PSA 9' }), price('psa10', { grade: 'PSA 10' }), price('jpy', { currency: 'JPY' }), price('sale', { kind: 'Completed sale' }), price('ask', { kind: 'Asking price' })];
  assert.equal(latestPokemonPrices(observations).length, 6);
});
test('source matching ignores casing and whitespace, with last entry winning same-day ties', () => {
  assert.deepEqual(latestPokemonPrices([price('first'), price('last', { source: ' pricecharting ' })]).map(p => p.id), ['last']);
});
test('the minus button takes the newest plain raw copy and leaves slabs and annotated copies for last', () => {
  const copy = (id: string, changes: Partial<PokemonTrackedCard> = {}): PokemonTrackedCard => ({ id, name: 'Pikachu', set: 'S', number: '1', language: 'English', grade: 'Raw', certificate: '', notes: '', prices: [], ...changes });
  const slab = copy('slab', { grade: 'PSA 10' }), noted = copy('noted', { notes: 'signed' });
  assert.equal(copyToRemove([copy('old'), copy('new'), noted, slab])?.id, 'new');
  assert.equal(copyToRemove([noted, slab])?.id, 'noted');
  assert.equal(copyToRemove([slab])?.id, 'slab');
  assert.equal(copyToRemove([]), undefined);
  assert.deepEqual([copy('a'), noted, slab].map(isPlainCopy), [true, false, false]);
});
test('a card held raw and slabbed is grouped by grade, raw first and best slab next', () => {
  const copy = (id: string, grade: PokemonTrackedCard['grade']): PokemonTrackedCard => ({ id, name: 'Psyduck', set: 'S', number: '71', language: 'Japanese', grade, certificate: '', notes: '', prices: [] });
  const groups = groupByGrade([copy('a', 'PSA 9'), copy('b', 'Raw'), copy('c', 'PSA 10'), copy('d', 'Raw'), copy('e', 'PSA 10')]);
  assert.deepEqual(groups.map(group => [group.grade, group.copies.map(c => c.id)]), [['Raw', ['b', 'd']], ['PSA 10', ['c', 'e']], ['PSA 9', ['a']]]);
  assert.equal(gradeSummary(groups), '2 raw · PSA 10 ×2 · PSA 9');
  assert.equal(gradeSummary(groupByGrade([copy('a', 'Raw'), copy('b', 'PSA 10')])), '1 raw · PSA 10');
});
test('source links permit web URLs and reject executable schemes', () => {
  assert.equal(safeMarketUrl('javascript:alert(1)'), undefined);
  assert.equal(safeMarketUrl('data:text/html,test'), undefined);
  assert.equal(safeMarketUrl('invalid'), undefined);
  assert.equal(safeMarketUrl('https://www.pricecharting.com/'), 'https://www.pricecharting.com/');
});

const catalog = [
  { id: 'base1-4', localId: '4', name: 'Charizard' },
  { id: 'base1-40', localId: '40', name: 'Raticate' },
  { id: 'base1-TG04', localId: 'TG04', name: 'Trainer Gallery' },
];
test('printed numbers resolve exactly, allowing leading zeros and printed totals', () => {
  assert.deepEqual(searchCatalogCards(catalog, '004/102').map(c => c.id), ['base1-4']);
  assert.deepEqual(searchCatalogCards(catalog, 'TG4/TG30').map(c => c.id), ['base1-TG04']);
  assert.equal(normalizeCardNumber(' 001 / 165 '), '1');
});
test('name search is case insensitive and missing numbers do not fabricate results', () => {
  assert.deepEqual(searchCatalogCards(catalog, 'CHARIZARD').map(c => c.id), ['base1-4']);
  assert.equal(searchCatalogCards(catalog, '999').length, 0);
  assert.equal(searchCatalogCards(catalog, '').length, 3);
});
test('catalog thumbnails only use the trusted image host', () => {
  assert.equal(catalogImageUrl('https://assets.tcgdex.net/en/base/base1/4'), 'https://assets.tcgdex.net/en/base/base1/4/low.webp');
  assert.equal(catalogImageUrl('https://example.com/card'), undefined);
});
test('catalog requests scope sets and card lists to the selected language and cache successes', async () => {
  const originalFetch = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async url => {
    urls.push(String(url));
    if (String(url).startsWith('/pokemon-sets/')) return new Response('', { status: 404 }); // works without the built index
    return new Response(JSON.stringify(String(url).endsWith('/sets') ? [{ id: 'SV2a', name: '151', cardCount: { total: 210, official: 165 } }] : { id: 'SV2a', name: '151', cards: catalog }), { status: 200 });
  }) as typeof fetch;
  try {
    const sets = await fetchPokemonSets('ja');
    const detail = await fetchPokemonSet('ja', sets[0].id);
    assert.equal(detail.cards.length, 3);
    await fetchPokemonSets('ja');
    assert.deepEqual(urls.filter(url => url.startsWith('https:')), ['https://api.tcgdex.net/v2/ja/sets', 'https://api.tcgdex.net/v2/ja/sets/SV2a']);
  } finally { globalThis.fetch = originalFetch; }
});
test('the set index marks empty sets, adds missing ones and drops misfiled ones', () => {
  const tcgdex = [['S6a', 69], ['ADV2', 53], ['CS1a', 101], ['new1', 80]].map(([id, total]) => ({ id: String(id), name: String(id), cardCount: { total: Number(total), official: Number(total) } }));
  const index = [{ id: 'S6a', name: 'S6a', cards: 87, local: true }, { id: 'ADV2', name: 'ADV2', cards: 0 }, { id: 'M7', name: 'M7', cards: 78, local: true }];
  const sets = mergeSetIndex(tcgdex, index, 'ja');
  assert.deepEqual(sets.map(set => [set.id, set.available, set.cardCount.total]), [['S6a', 87, 87], ['ADV2', 0, 53], ['new1', undefined, 80], ['M7', 78, 78]]);
  assert.equal(mergeSetIndex(tcgdex, [], 'ja').length, 4); // no index, nothing hidden
});
test('a set saved in the app is read from there, with official card images', async () => {
  const originalFetch = globalThis.fetch;
  const imageUrl = 'https://asia.pokemon-card.com/tw/card-img/tw00009771.png';
  globalThis.fetch = (async url => {
    const path = String(url);
    if (path === '/pokemon-sets/zh-tw.json') return new Response(JSON.stringify({ sets: [{ id: 'SM5+', name: 'SM5+', cards: 1, local: true }] }));
    if (path === '/pokemon-cards/zh-tw/SM5p.json') return new Response(JSON.stringify({ id: 'SM5+', name: 'SM5+', cardCount: { total: 1, official: 50 }, cards: [{ id: 'SM5+-001', localId: '001', name: '毒薔薇', imageUrl }] }));
    throw new Error(`unexpected request ${path}`);
  }) as typeof fetch;
  try {
    const detail = await fetchPokemonSet('zh-tw', 'SM5+');
    assert.equal(cardThumbnail(detail.cards[0]), imageUrl);
  } finally { globalThis.fetch = originalFetch; }
});
test('cards TCGdex has no image of take the saved pictures, and saved cards without one get it', async () => {
  const originalFetch = globalThis.fetch;
  const picture = 'https://www.pokemon-card.com/assets/images/card_images/large/SV8/046000_P_PIKACHIXYUUEX.jpg';
  globalThis.fetch = (async url => {
    const path = String(url);
    if (path === '/pokemon-sets/ja.json') return new Response(JSON.stringify({ sets: [{ id: 'SV8', name: 'SV8', cards: 2, images: true }] }));
    if (path === '/pokemon-cards/ja/images/SV8.json') return new Response(JSON.stringify({ 'SV8-122': picture }));
    if (path === 'https://api.tcgdex.net/v2/ja/sets/SV8') return new Response(JSON.stringify({ id: 'SV8', name: 'SV8', cardCount: { total: 2, official: 106 }, cards: [{ id: 'SV8-122', localId: '122', name: 'ピカチュウex' }, { id: 'SV8-001', localId: '001', name: 'A', image: 'https://assets.tcgdex.net/ja/SV/SV8/001' }] }));
    throw new Error(`unexpected request ${path}`);
  }) as typeof fetch;
  try {
    const set = await fetchPokemonSet('ja', 'SV8');
    assert.deepEqual(set.cards.map(cardThumbnail), [picture, 'https://assets.tcgdex.net/ja/SV/SV8/001/low.webp']);
    const found = await findCardPictures([{ id: 'mine', language: 'Japanese', catalogId: 'SV8-122', catalogSetId: 'SV8' }, { id: 'typed', language: 'Japanese' }]);
    assert.deepEqual(found, { mine: picture });
  } finally { globalThis.fetch = originalFetch; }
});
test('failed catalog calls can be retried instead of caching the error', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('', { status: 503 })) as typeof fetch;
  try {
    await assert.rejects(fetchPokemonSets('en'), /unavailable/);
    globalThis.fetch = (async () => new Response('[]', { status: 200 })) as typeof fetch;
    assert.deepEqual(await fetchPokemonSets('en'), []);
  } finally { globalThis.fetch = originalFetch; }
});
const chineseFixture = { collections: [{ id: 511, commodityCode: 'CBB6C', name: '宝石包 VOL.6', cards: [
  { id: 21375, name: '变隐龙', image: 'img/511/76.png', details: { collectionNumber: '11 07/07', rarityText: '★★★', pokedexCode: '0352' } },
  { id: 21376, name: '变隐龙', image: 'img/511/70.png', details: { collectionNumber: '11 01/07', rarityText: '●' } },
] }] };
test('Chinese catalog resolves full grouped numbers to the exact name, rarity, image and stable ID', () => {
  const set = parseChineseCatalog(chineseFixture).get('CBB6C')!;
  assert.equal(set.cardCount.total, 2);
  const matches = exactCardNumberMatches(set.cards, '1107/07');
  assert.equal(matches.length, 1);
  assert.equal(matches[0].name, '变隐龙');
  assert.equal(matches[0].localId, '11 07/07');
  assert.equal(matches[0].rarity, '★★★');
  assert.equal(matches[0].pokedexNumber, 352);
  assert.match(cardThumbnail(matches[0])!, /img\/511\/76\.png$/);
  assert.equal(searchCatalogCards(set.cards, '1107/15').length, 0);
  assert.equal(searchCatalogCards(set.cards, '变隐龙').length, 2);
});
test('Chinese provider loads real card identities instead of empty reference entries', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async url => {
    assert.equal(String(url), CHINESE_CATALOG_URL);
    return new Response(JSON.stringify(chineseFixture), { status: 200 });
  }) as typeof fetch;
  try {
    const sets = await fetchPokemonSets('zh-cn');
    assert.equal(sets.find(s => s.id === 'CBB6C')?.cardCount.total, 2);
    const detail = await fetchPokemonSet('zh-cn', 'CBB6C');
    assert.equal(detail.cards[0].name, '变隐龙');
    assert.equal(detail.cards[0].localId, '11 07/07');
    await assert.rejects(fetchPokemonSet('zh-cn', 'MISSING'), /not in the Chinese catalog/);
  } finally { globalThis.fetch = originalFetch; }
});
test('duplicate collection rows preserve distinct card variants without duplicating stable IDs', () => {
  const source = chineseFixture.collections[0];
  const set = parseChineseCatalog({ collections: [source, { ...source, cards: [source.cards[0], { ...source.cards[0], id: 90000, details: { ...source.cards[0].details, rarityText: 'Alternate' } }] }] }).get('CBB6C')!;
  assert.equal(set.cards.length, 3);
  assert.equal(exactCardNumberMatches(set.cards, '1107/07').length, 2);
});
test('live CBB6C source resolves the reported card and actual checklist size', { skip: !process.env.POKEMON_LIVE_CATALOG }, async () => {
  const response = await fetch(CHINESE_CATALOG_URL);
  assert.ok(response.ok);
  const set = parseChineseCatalog(await response.json()).get('CBB6C')!;
  assert.equal(set.cards.length, 196);
  const [card] = exactCardNumberMatches(set.cards, '1107/07');
  assert.equal(card.name, '变隐龙');
  assert.equal(card.rarity, '★★★');
});

const tracked = (id: string, changes: Partial<PokemonTrackedCard> = {}): PokemonTrackedCard => ({ id, name: id, set: 'Set', number: '1', language: 'Japanese', grade: 'PSA 10', certificate: '', notes: '', prices: [], ...changes });
test('account and device collections merge by card instead of one replacing the other', () => {
  const account = [tracked('slab-a'), tracked('slab-b')];
  const device = [tracked('raw-c', { grade: 'Raw' })];
  assert.deepEqual(mergePokemonCards(account, device).map(c => c.id), ['slab-a', 'slab-b', 'raw-c']);
  assert.deepEqual(mergePokemonCards([], device).map(c => c.id), ['raw-c']);
  assert.deepEqual(mergePokemonCards(account, []).map(c => c.id), ['slab-a', 'slab-b']);
});
test('a card on both sides keeps device edits and price history from both', () => {
  const merged = mergePokemonCards(
    [tracked('a', { notes: 'old', prices: [price('p1'), price('p2', { amount: 90 })] })],
    [tracked('a', { notes: 'new', prices: [price('p2', { amount: 120 }), price('p3')] })],
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].notes, 'new');
  assert.deepEqual(merged[0].prices.map(p => [p.id, p.amount]), [['p1', 100], ['p2', 120], ['p3', 100]]);
});
test('cards deleted on the device and not yet synced do not come back from the account', () => {
  assert.deepEqual(mergePokemonCards([tracked('a'), tracked('b')], [tracked('a')], ['b']).map(c => c.id), ['a']);
});
