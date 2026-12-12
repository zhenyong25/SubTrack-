// Fills card lists TCGdex lacks, from the official Pokémon card databases, as static files:
//   public/pokemon-cards/<language>/<set>.json   one set's cards (number, name, rarity, image link)
//   public/pokemon-sets/<language>.json          gains, per set, `cards` (how many cards are listed,
//                                                0 = none) and `local` (read the file above)
//   public/pokemon-cards/<language>/images/<set>.json   pictures for the cards TCGdex has no image of,
//                                                by card ID, for sets marked `images` in the index:
//                                                Japanese, Traditional Chinese, Thai and Indonesian
//                                                from the official databases; French, German,
//                                                Spanish, Italian and Portuguese from the same card in English
// Japanese: www.pokemon-card.com. Traditional Chinese: asia.pokemon-card.com/tw, which also has
// whole sets TCGdex doesn't list. Images stay on those sites; only their links are stored.
// Runs after build-pokemon-set-index.mjs (npm run build:pokemon-sets). Sets already saved are not
// read again, except ones from the last 60 days (lists are often incomplete at launch): pass
// --refresh to re-read them all, or --refresh=SV5K,M7 for some.
// The weekly GitHub job (.github/workflows/refresh-pokemon-cards.yml) runs this too, so it never
// throws away what is already saved: a site that is down, or suddenly lists far fewer cards, leaves
// the existing lists alone and the run ends in an error for someone to look at.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const SETS = path.resolve('public/pokemon-sets'), CARDS = path.resolve('public/pokemon-cards');
const CACHE = path.resolve('node_modules/.cache/pokemon-cards');
const refreshArg = process.argv.find(arg => arg.startsWith('--refresh'));
const RECENT = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10), TODAY = new Date().toISOString().slice(0, 10);
const recent = set => (set.releaseDate || set.sortDate || '') >= RECENT;
const safeId = id => /^[\w.+-]{1,20}$/.test(id); // set codes become file names
const refresh = id => !!refreshArg && (!refreshArg.includes('=') || refreshArg.split('=')[1].split(',').includes(id));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const fileName = id => `${id.replace(/\+/g, 'p')}.json`;

// A site answering 403 or 429 is asking for fewer requests: every request to it waits a minute.
const pausedUntil = new Map();
async function get(url, kind = 'json') {
  const host = new URL(url).host;
  for (let i = 1; ; i++) {
    try {
      while (pausedUntil.get(host) > Date.now()) await sleep(pausedUntil.get(host) - Date.now());
      const response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(30000) });
      if (response.status === 403 || response.status === 429) pausedUntil.set(host, Date.now() + 60000);
      if (!response.ok) throw new Error(`${response.status} ${url}`);
      return await response[kind]();
    } catch (error) { if (i >= 4) throw error; await sleep(1500 * i); }
  }
}
async function pool(items, size, task) {
  const results = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (next < items.length) { const i = next++; results[i] = await task(items[i]); } }));
  return results;
}
const text = html => html.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// One card page's details, remembered between runs so an interrupted build picks up where it stopped.
// A page without a name or number isn't remembered, so it is read again next time.
async function detail(language, id, url, parse) {
  const file = path.join(CACHE, language, `${id}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  const card = parse(await get(url, 'text'));
  if (card.number) writeFileSync(file, JSON.stringify(card));
  await sleep(250);
  return card;
}

// --- Japanese -------------------------------------------------------------
// TCGdex set code -> the official database's, where they differ.
const JA_CODE = {
  L1a: 'L1-Bhg', L1b: 'L1-Bss', L2: 'L2-B', L3: 'L3-B', BW1a: 'BW1-Bb', BW1b: 'BW1-Bw', BW2: 'BW2-B', BW3a: 'BW3-Bp', BW3b: 'BW3-Bh', BW4: 'BW4-B',
  BW5a: 'BW5-Brz', BW5b: 'BW5-Brn', BW6a: 'BW6-Bf', BW6b: 'BW6-Bc', BW7: 'BW7-B', BW8b: 'BW8-Brn', BW9: 'BW9-B', EBB: 'BW10-B', XY1a: 'XY1-Bx', XY1b: 'XY1-By',
  XY5a: 'XY5-Bg', XY5b: 'XY5-Bt', XY6: 'XY6-B', XY7: 'XY7-B', XY8a: 'XY8-Bb', XY8b: 'XY8-Br', XY9: 'XY9-B', XY10: 'XY10-B', XY11a: 'XY11-Bb', XY11b: 'XY11-Br',
  'SM1+': 'SM1p', 'sm2+': 'SM2p', 'SM4+': 'SM4p', 'SM5+': 'SM5p',
};
// TCGdex gives CP5 the name of XY11b.
const JA_NAME = { CP5: '幻・伝説ドリームキラコレクション' };
const JA_IMAGES = /^\/assets\/images\/card_images\/[a-z]+\/([^/]+)\/[\w.-]+$/;
async function japaneseCards(set) {
  const code = JA_CODE[set.id] || set.id;
  const url = page => `https://www.pokemon-card.com/card-search/resultAPI.php?keyword=&regulation_sidebar_form=all&pg=${encodeURIComponent(code)}&page=${page}`;
  const first = await get(url(1));
  if (!first.hitCnt) return [];
  const rows = [...first.cardList];
  for (let page = 2; page <= first.maxPage; page++) rows.push(...(await get(url(page))).cardList);
  // Only this set's own cards, not reprints filed under it.
  const own = rows.filter(row => row.cardThumbFile?.match(JA_IMAGES)?.[1].toLowerCase() === code.toLowerCase());
  return pool(own, 2, async row => {
    const info = await detail('ja', row.cardID, `https://www.pokemon-card.com/card-search/details.php/card/${row.cardID}/regu/all`, html => {
      const subtext = html.match(/<div class="subtext[^>]*>([\s\S]*?)<\/div>/)?.[1] || '';
      return { number: text(subtext).replace(/\s/g, ''), rarity: subtext.match(/ic_rare_(\w+?)\.gif/)?.[1], dex: Number(html.match(/<h4>No\.(\d+)/)?.[1]) || undefined };
    });
    return { source: row.cardID, name: text(row.cardNameViewText), imageUrl: `https://www.pokemon-card.com${row.cardThumbFile}`, ...info };
  });
}
// The newest products in the official search's list, which can include sets TCGdex doesn't have yet.
async function newestJapaneseSets() {
  const html = await get('https://www.pokemon-card.com/card-search/', 'text');
  const options = [...html.matchAll(/name: "pg", value: "(\d+)", group: "group-item-name", label: "([^"]*)"/g)].slice(0, 25);
  if (!options.length) throw new Error("The official site's product list could not be read");
  const sets = new Map();
  for (const [, product, label] of options) {
    const result = await get(`https://www.pokemon-card.com/card-search/resultAPI.php?keyword=&regulation_sidebar_form=all&pg=${product}&page=1`);
    const id = result.cardList?.[0]?.cardThumbFile?.match(JA_IMAGES)?.[1];
    const name = text(label);
    // Products sharing a code (deck pairs) are one set.
    if (id && safeId(id) && !sets.has(id)) sets.set(id, { id, name: /パック/.test(name) ? name.match(/「([^」]+)」/)?.[1] || name : name });
    await sleep(100);
  }
  return [...sets.values()];
}
// The rarity icons' file names: ic_rare_sar -> SAR, ic_rare_u_c -> U.
const rarityName = value => value ? value.replace(/_c$/, '').replace(/_/g, ' ').toUpperCase() : undefined;

// --- Traditional Chinese ----------------------------------------------------
const TW = 'https://asia.pokemon-card.com/tw/card-search';
async function taiwanSets() {
  const html = await get(`${TW}/`, 'text');
  const found = [...html.matchAll(/class="expansionCode" value="([^"]+)"[^>]*>\s*<label[^>]*>([\s\S]*?)<\/label>/g)].map(([, id, label]) => {
    const name = text(label);
    // 擴充包「狂野之力」 -> 狂野之力; a deck's or promo's whole label is its name.
    return { id, name: /擴充包/.test(name) ? name.match(/「([^」]+)」/)?.[1] || name : name };
  });
  return [...new Map(found.map(set => [set.id, set])).values()];
}
// The Asia site's card search: Traditional Chinese (tw), Thai (th) and Indonesian (id) share one layout.
const asiaCards = (region, language) => async set => {
  const base = `https://asia.pokemon-card.com/${region}/card-search`;
  const url = page => `${base}/list/?pageNo=${page}&expansionCodes=${encodeURIComponent(set.id)}`;
  const rows = html => [...html.matchAll(new RegExp(`detail\\/(\\d+)\\/"[\\s\\S]*?data-original="(https:\\/\\/asia\\.pokemon-card\\.com\\/${region}\\/card-img\\/[\\w.-]+)"`, 'g'))].map(([, id, image]) => ({ id, image }));
  const first = await get(url(1), 'text');
  // "/ 共 5 頁", "/ ทั้งหมด 2 หน้า", "/ Total 2 halaman"
  const pages = Number(first.match(/resultTotalPages">[^<\d]*(\d+)/)?.[1]) || 1;
  const list = rows(first);
  for (let page = 2; page <= pages; page++) list.push(...rows(await get(url(page), 'text')));
  return pool(list, 2, async row => {
    const info = await detail(language, row.id, `${base}/detail/${row.id}/`, html => ({
      name: text((html.match(/<h1 class="pageHeader cardDetail">([\s\S]*?)<\/h1>/)?.[1] || '').replace(/<span class="evolveMarker">[\s\S]*?<\/span>/, '')),
      number: text(html.match(/class="collectorNumber">([\s\S]*?)<\/span>/)?.[1] || ''),
      dex: Number(html.match(/<h3>\s*No\.\s*(\d+)/)?.[1]) || undefined,
    }));
    return { source: row.id, imageUrl: row.image, ...info };
  });
};
const taiwanCards = asiaCards('tw', 'zh-tw');

// --- Writing ----------------------------------------------------------------
function listOf(set, rows) {
  const ids = new Map(), seen = new Set(), cards = [];
  for (const row of rows) {
    const [localId, total] = (row.number || '').split('/').map(part => part.trim());
    if (!row.name) continue;
    // A finish of the same card (mirror, ball patterns) has the same number and name: one entry.
    const key = `${localId}|${row.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // TCGdex's ID format, so cards saved from here keep their identity if TCGdex adds the set.
    const base = `${set.id}-${localId || `x${row.source}`}`, count = (ids.get(base) || 0) + 1;
    ids.set(base, count);
    cards.push({ id: count > 1 ? `${base}-${count}` : base, localId: localId || '—', name: row.name, imageUrl: row.imageUrl, rarity: rarityName(row.rarity), pokedexNumber: row.dex, official: Number(total) || 0 });
  }
  const number = card => /^\d/.test(card.localId) ? parseInt(card.localId, 10) : Infinity;
  cards.sort((a, b) => number(a) - number(b) || a.localId.localeCompare(b.localId));
  const totals = new Map(); cards.forEach(card => card.official && totals.set(card.official, (totals.get(card.official) || 0) + 1));
  const official = [...totals].sort((a, b) => b[1] - a[1])[0]?.[0] || 0;
  return { id: set.id, name: set.name, cardCount: { total: cards.length, official }, releaseDate: set.releaseDate, cards: cards.map(({ official: _, ...card }) => card) };
}
// A failed set keeps its saved list, if any, and is reported; the next run tries it again.
const failed = [];
async function saveSet(language, set, read) {
  if (!safeId(set.id)) return 0;
  const file = path.join(CARDS, language, fileName(set.id));
  const before = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).cards.length : 0;
  if (before && !refresh(set.id) && !recent(set)) return before;
  let list;
  try {
    list = listOf(set, await read(set));
    if (list.cards.length < before) throw new Error(`${list.cards.length} cards now, ${before} saved`);
  } catch (error) { failed.push(`${language} ${set.id}: ${error.message}${before ? ' (kept the saved list)' : ''}`); return before; }
  if (!list.cards.length) return 0;
  writeFileSync(file, JSON.stringify(list));
  const odd = list.cards.filter(card => card.localId === '—').length;
  console.log(`${language} ${set.id} ${set.name}: ${list.cards.length} cards${odd ? ` (${odd} without a number)` : ''}`);
  return list.cards.length;
}

async function fillSet(language, set, tcgdexCount, read) {
  set.cards = tcgdexCount;
  const done = existsSync(path.join(CARDS, language, fileName(set.id)));
  if (!done && tcgdexCount && tcgdexCount >= (set.total || 0)) return;
  const saved = await saveSet(language, set, read);
  if (saved > tcgdexCount) { set.cards = saved; set.total = saved; set.local = true; }
}

for (const language of ['ja', 'zh-tw', 'th', 'id', 'fr', 'de', 'es', 'it', 'pt-br']) { mkdirSync(path.join(CARDS, language, 'images'), { recursive: true }); mkdirSync(path.join(CACHE, language), { recursive: true }); }
const indexes = Object.fromEntries(readdirSync(SETS).filter(name => name.endsWith('.json')).map(name => [name.slice(0, -5), JSON.parse(readFileSync(path.join(SETS, name), 'utf8'))]));
const originals = structuredClone(indexes);
const counts = {};
// Per language and set, the cards TCGdex has no image of; and every English card's image, by ID.
const missingImages = {}, englishImages = new Map();
for (const language of Object.keys(indexes)) {
  const cards = await get(`https://api.tcgdex.net/v2/${language}/cards`);
  const count = counts[language] = new Map();
  const missing = missingImages[language] = new Map();
  for (const card of cards) {
    const id = card.id.slice(0, -(card.localId.length + 1)).toLowerCase(); count.set(id, (count.get(id) || 0) + 1);
    if (!card.image) missing.set(id, [...(missing.get(id) || []), card]);
    else if (language === 'en' && card.image.startsWith('https://assets.tcgdex.net/')) englishImages.set(card.id, `${card.image}/low.webp`);
  }
  const index = indexes[language];
  const had = index.sets.reduce((sum, set) => sum + (set.local ? 0 : set.cards || 0), 0);
  if (!cards.length || cards.length < had * 0.9) throw new Error(`TCGdex returned ${cards.length} ${language} cards, ${had} before; nothing changed`);
  // Simplified Chinese products TCGdex also lists, all under one wrong name and empty, as Japanese and Traditional Chinese sets.
  if (language === 'ja' || language === 'zh-tw') index.sets = index.sets.filter(set => !/^CS[\dA]/.test(set.id) || count.get(set.id.toLowerCase()));
  // Sets TCGdex added since the index was built.
  const known = new Set(index.sets.map(set => set.id.toLowerCase()));
  for (const set of await get(`https://api.tcgdex.net/v2/${language}/sets`)) {
    if (known.has(set.id.toLowerCase()) || (/^CS[\dA]/.test(set.id) && !count.get(set.id.toLowerCase()))) continue;
    const page = await get(`https://api.tcgdex.net/v2/${language}/sets/${encodeURIComponent(set.id)}`);
    const image = (page.cards || []).map(card => card.image).filter(url => url?.startsWith('https://assets.tcgdex.net/'));
    const logo = [set.logo, page.logo].find(url => url?.startsWith('https://assets.tcgdex.net/'));
    index.sets.push({ id: set.id, name: set.name, total: set.cardCount?.total || undefined, releaseDate: page.releaseDate || undefined, sortDate: page.releaseDate ? undefined : TODAY,
      logo: logo && `${logo}.png`, cover: logo || !image.length ? undefined : `${image[Math.floor(image.length / 2)]}/low.webp` });
    console.log(`${language}: new set ${set.id} ${set.name}`);
  }
  for (const set of index.sets) { set.cards = count.get(set.id.toLowerCase()) || 0; delete set.local; }
}

const byNewest = (a, b) => (b.releaseDate || b.sortDate || '').localeCompare(a.releaseDate || a.sortDate || '') || a.name.localeCompare(b.name);
const firstImage = (language, set) => JSON.parse(readFileSync(path.join(CARDS, language, fileName(set.id)), 'utf8')).cards.find(card => card.imageUrl)?.imageUrl;
async function japanese() {
  const plain = id => id.toLowerCase().replace(/-/g, '');
  const codes = new Map(indexes.ja.sets.flatMap(set => [[plain(set.id), set], [plain(JA_CODE[set.id] || set.id), set]]));
  // No release date there: a set takes the date of the listed set just newer than it.
  let sortDate;
  for (const set of await newestJapaneseSets()) {
    const known = codes.get(plain(set.id));
    if (known) { sortDate = known.releaseDate || known.sortDate || sortDate; continue; }
    const entry = { ...set, sortDate: sortDate || TODAY };
    await fillSet('ja', entry, 0, japaneseCards);
    if (!entry.cards) continue;
    entry.cover = firstImage('ja', entry); indexes.ja.sets.push(entry);
  }
  for (const set of [...indexes.ja.sets]) {
    if (JA_NAME[set.id]) set.name = JA_NAME[set.id];
    await fillSet('ja', set, counts.ja.get(set.id.toLowerCase()) || 0, japaneseCards);
    if (!set.logo && !set.banner && !set.cover && set.local) set.cover = firstImage('ja', set);
  }
  indexes.ja.sets.sort(byNewest);
}
async function taiwanese() {
  const index = indexes['zh-tw'], official = await taiwanSets();
  if (official.length < 100) throw new Error('The official site returned too few Traditional Chinese sets');
  const ja = new Map(indexes.ja.sets.map(set => [set.id.toLowerCase(), set]));
  const byId = new Map(index.sets.map(set => [set.id.toLowerCase(), set]));
  const added = new Set();
  let sortDate;
  for (const entry of official) { // newest first
    const twin = ja.get(entry.id.toLowerCase());
    let set = byId.get(entry.id.toLowerCase());
    sortDate = set?.releaseDate || twin?.releaseDate || (twin ? undefined : sortDate) || sortDate;
    if (!set) {
      set = { id: entry.id, name: entry.name, logo: twin?.logo, banner: twin?.banner, cover: twin?.cover };
      index.sets.push(set); added.add(set); byId.set(entry.id.toLowerCase(), set);
    }
    // Its own release date isn't published there: place it by the Japanese set's date and its
    // position in the site's newest-first list, without showing that as its date.
    if (!set.releaseDate && !set.sortDate && !/^A[CS]|^SM/.test(set.id)) set.sortDate = sortDate || TODAY;
    await fillSet('zh-tw', set, counts['zh-tw'].get(set.id.toLowerCase()) || 0, taiwanCards);
    if (!set.logo && !set.banner && !set.cover && set.local) set.cover = firstImage('zh-tw', set);
  }
  index.sets = index.sets.filter(set => set.cards || !added.has(set));
  index.sets.sort(byNewest);
}
// --- Pictures for cards TCGdex has no image of ------------------------------------
const numberKey = value => String(value || '').split('/')[0].replace(/\s/g, '').toLowerCase().replace(/\d+/g, digits => String(Number(digits)));
// Each card takes the picture of the official card with its number (and name, when several share it).
function matchPictures(cards, rows) {
  const byNumber = new Map();
  for (const row of rows) if (row.imageUrl && row.number) byNumber.set(numberKey(row.number), [...(byNumber.get(numberKey(row.number)) || []), row]);
  const found = {};
  for (const card of cards) {
    const candidates = byNumber.get(numberKey(card.localId)) || [];
    const named = candidates.find(row => row.name === card.name);
    const pick = named || (new Set(candidates.map(row => row.name)).size === 1 ? candidates[0] : undefined);
    if (pick) found[card.id] = pick.imageUrl;
  }
  return found;
}
async function pictures(language, read) {
  let written = 0, cards = 0;
  for (const set of indexes[language]?.sets || []) {
    const missing = missingImages[language]?.get(set.id.toLowerCase());
    const file = path.join(CARDS, language, 'images', fileName(set.id));
    delete set.images;
    if (!missing?.length || set.local || !safeId(set.id)) continue;
    if (existsSync(file) && !refresh(set.id) && !recent(set)) { set.images = true; continue; }
    try {
      const found = matchPictures(missing, await read(set));
      if (Object.keys(found).length) { writeFileSync(file, JSON.stringify(found)); written++; cards += Object.keys(found).length; }
    } catch (error) { failed.push(`${language} ${set.id} pictures: ${error.message}${existsSync(file) ? ' (kept the saved ones)' : ''}`); }
    if (existsSync(file)) set.images = true;
  }
  console.log(`${language}: pictures for ${cards} cards in ${written} sets`);
}
// European printings share their English card's ID and artwork.
async function europeanPictures(language) {
  let cards = 0;
  for (const set of indexes[language]?.sets || []) {
    const missing = missingImages[language]?.get(set.id.toLowerCase()) || [];
    const file = path.join(CARDS, language, 'images', fileName(set.id));
    const found = Object.fromEntries(missing.filter(card => englishImages.has(card.id)).map(card => [card.id, englishImages.get(card.id)]));
    delete set.images;
    if (Object.keys(found).length && safeId(set.id)) { writeFileSync(file, JSON.stringify(found)); set.images = true; cards += Object.keys(found).length; }
  }
  console.log(`${language}: ${cards} pictures from the English cards`);
}

// One site being down leaves its language as it was and doesn't hold up the other.
for (const [language, run] of [['ja', japanese], ['zh-tw', taiwanese]].map(([language, task]) => {
  const before = structuredClone(originals[language]);
  return [language, task().catch(error => { failed.push(`${language}: ${error.message} (kept everything as it was)`); indexes[language] = before; })];
})) await run;
for (const language of ['fr', 'de', 'es', 'it', 'pt-br']) await europeanPictures(language);
await Promise.all([
  pictures('ja', japaneseCards),
  (async () => { for (const [region, language] of [['tw', 'zh-tw'], ['th', 'th'], ['id', 'id']]) await pictures(language, asiaCards(region, language)); })(),
]);

for (const [language, index] of Object.entries(indexes)) {
  writeFileSync(path.join(SETS, `${language}.json`), JSON.stringify(index));
  console.log(`${language}: ${index.sets.length} sets, ${index.sets.reduce((sum, set) => sum + (set.cards || 0), 0)} cards, ${index.sets.filter(set => set.local).length} from the official database, ${index.sets.filter(set => !set.cards).length} without a card list`);
}
if (failed.length) { console.error(`Failed, run again to retry:\n${failed.join('\n')}`); if (process.env.GITHUB_ACTIONS) failed.forEach(line => console.log(`::error::${line}`)); process.exitCode = 1; }
