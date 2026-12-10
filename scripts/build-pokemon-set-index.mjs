// Builds public/pokemon-sets/<language>.json: every TCGdex set with its name, release date, card
// count, logo, PokemonPriceTracker set artwork (Japanese) and - for sets without either (all Japanese, Korean, Thai, Indonesian and
// Traditional Chinese ones, and some others) - a cover card image, so the Sets view shows a picture
// for every set without the browser fetching hundreds of set pages. Only names, dates and links to
// TCGdex's own image URLs are stored; no images are copied.
// Re-run after new sets release: npm run build:pokemon-sets
// Simplified Chinese is not here: its dataset's terms rule out redistribution, so the browser reads it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const API = 'https://api.tcgdex.net/v2';
const LANGUAGES = ['en', 'ja', 'zh-tw', 'ko', 'fr', 'de', 'es', 'it', 'pt-br', 'id', 'th'];
const OUT = path.resolve('public/pokemon-sets');
const ENERGY = /energy|エネルギー|能量|에너지|énergie|energie|energía|energia|พลังงาน|energi/i;

async function get(url, init, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(30000) });
      if (response.ok) return await response.json();
      if (response.status === 404) return null;
      throw new Error(`${response.status} ${url}`);
    } catch (error) { if (i >= tries) throw error; await new Promise(r => setTimeout(r, 1000 * i)); }
  }
}
async function pool(items, size, task) {
  const queue = [...items]; const results = [];
  await Promise.all(Array.from({ length: size }, async () => { for (let item = queue.shift(); item; item = queue.shift()) results.push(await task(item)); }));
  return results;
}
// A set's picture when it has no logo: the first secret-rare slot that isn't an energy (usually
// full-art), else the set's middle card.
function coverCard(set) {
  const cards = (set.cards || []).filter(card => typeof card.image === 'string' && card.image.startsWith('https://assets.tcgdex.net/'));
  if (!cards.length) return undefined;
  const official = set.cardCount?.official || 0;
  const pick = cards.slice(official).find(card => !ENERGY.test(card.name)) || cards.find((card, i) => i >= cards.length / 2 && !ENERGY.test(card.name)) || cards[0];
  return `${pick.image}/low.webp`;
}
const logoUrl = logo => typeof logo === 'string' && logo.startsWith('https://assets.tcgdex.net/') ? `${logo}.png` : undefined;

// PokemonPriceTracker's set list has artwork for every Japanese set (and most English ones), which
// TCGdex lacks. Read only when POKEMON_PRICE_TRACKER_API_KEY is set (env or .env): 1 credit per language.
const pptKey = process.env.POKEMON_PRICE_TRACKER_API_KEY || (existsSync('.env') ? readFileSync('.env', 'utf8').match(/^POKEMON_PRICE_TRACKER_API_KEY=["']?([^"'\r\n]+)/m)?.[1] : undefined);
const codeKey = code => code.toLowerCase().replace(/\+/g, 'p');
const normal = name => name.toLowerCase().replace(/^[^:]{1,12}:\s*/, '').replace(/pok[eé]mon|[^a-z0-9]+/g, '');
async function pptBanners(language) {
  if (!pptKey) return null;
  const data = await get(`https://www.pokemonpricetracker.com/api/v2/sets?language=${language}&limit=1000`, { headers: { Authorization: `Bearer ${pptKey}` } }).catch(() => null);
  const sets = Array.isArray(data?.data) ? data.data : [];
  const image = set => [set.imageCdnUrl400, set.imageCdnUrl].find(url => typeof url === 'string' && url.startsWith('https://tcgplayer-cdn.tcgplayer.com/'));
  const byCode = new Map(), byName = new Map(), byDate = new Map();
  for (const set of sets) {
    const url = image(set); if (!url) continue;
    // "SV2a: Pokemon Card 151", "SM1+: Sun & Moon", "SV-P Promotional Cards"
    const code = set.name.match(/^([A-Za-z0-9+.-]{1,10}):/)?.[1] || set.name.match(/^([A-Z]{1,4}[0-9]*[A-Za-z]?-?[A-Z0-9]{0,2}) /)?.[1];
    if (code && !byCode.has(codeKey(code))) byCode.set(codeKey(code), url);
    byName.set(normal(set.name), url);
    const day = String(set.releaseDate || '').slice(0, 10);
    if (day) byDate.set(day, byDate.has(day) ? null : url); // only a date with a single set is usable
  }
  console.log(`PokemonPriceTracker ${language}: ${sets.length} sets`);
  return { byCode, byName, byDate };
}
const banners = { ja: await pptBanners('japanese'), en: await pptBanners('english') };

// English via GraphQL: dates and logos for every set in one call.
const english = (await get(`${API}/graphql`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: '{ sets { id name logo releaseDate cardCount { total } } }' }) }))?.data?.sets || [];
const englishById = new Map(english.map(set => [set.id, set]));
const englishLogoByName = new Map(english.filter(set => set.logo).map(set => [normal(set.name), logoUrl(set.logo)]));
if (english.length < 100) throw new Error('TCGdex returned too few English sets');
mkdirSync(OUT, { recursive: true });

for (const language of LANGUAGES) {
  const list = await get(`${API}/${language}/sets`);
  if (!Array.isArray(list) || !list.length) { console.warn(`${language}: no sets`); continue; }
  let fetched = 0;
  const sets = await pool(list, 8, async set => {
    const en = englishById.get(set.id);
    let logo = logoUrl(set.logo) || logoUrl(en?.logo);
    let releaseDate = language === 'en' || ['fr', 'de', 'es', 'it', 'pt-br'].includes(language) ? en?.releaseDate : undefined;
    let cover;
    // Set pages carry the release date and card images; only fetch the ones that need them.
    if (!releaseDate || !logo) {
      const detail = await get(`${API}/${language}/sets/${encodeURIComponent(set.id)}`); fetched++;
      releaseDate = detail?.releaseDate || releaseDate;
      logo = logo || logoUrl(detail?.logo);
      if (!logo && detail) cover = coverCard(detail);
    }
    const ppt = banners[language === 'ja' ? 'ja' : 'en'];
    const banner = language === 'ja' ? ppt?.byCode.get(codeKey(set.id)) || undefined
      : !logo ? ppt?.byName.get(normal(en?.name || set.name)) : undefined;
    return { id: set.id, name: set.name, total: set.cardCount?.total || undefined, releaseDate: releaseDate || undefined, logo, banner, cover };
  });
  // A Japanese set without a code match takes the artwork of the only PPT set released that day,
  // when it is also the only TCGdex set that day.
  if (language === 'ja' && banners.ja) {
    const count = new Map(); sets.forEach(set => set.releaseDate && count.set(set.releaseDate, (count.get(set.releaseDate) || 0) + 1));
    for (const set of sets) if (!set.banner && set.releaseDate && count.get(set.releaseDate) === 1 && banners.ja.byDate.get(set.releaseDate)) set.banner = banners.ja.byDate.get(set.releaseDate);
  }
  // TCGplayer shows a generic "Pokémon Card Game" image for sets it has no artwork for: the same
  // picture under each set's own file name (identical size, different bytes). Drop any image size
  // that several sets share, so those sets fall back to a card or their own tile instead.
  if (sets.some(set => set.banner)) {
    const sizes = new Map();
    await pool([...new Set(sets.map(set => set.banner).filter(Boolean))], 2, async url => {
      for (let i = 0; i < 4; i++) {
        try { const response = await fetch(url, { signal: AbortSignal.timeout(20000) }); if (response.ok) sizes.set(url, (await response.arrayBuffer()).byteLength); return; }
        catch { await new Promise(r => setTimeout(r, 1500 * (i + 1))); }
      }
    });
    const uses = new Map(); for (const size of sizes.values()) uses.set(size, (uses.get(size) || 0) + 1);
    let dropped = 0;
    for (const set of sets) if (set.banner && (uses.get(sizes.get(set.banner)) || 0) > 2) { delete set.banner; dropped++; }
    if (dropped) console.log(`${language}: dropped ${dropped} placeholder images (sizes: ${[...uses].filter(([, n]) => n > 2).map(([size, n]) => `${size}×${n}`).join(", ")})`);
  }
  // Last resort for a set sharing an English set's name (e.g. Japanese "30th CELEBRATION"): that logo.
  for (const set of sets) if (!set.logo && !set.banner && !set.cover) set.logo = englishLogoByName.get(normal(set.name));
  sets.sort((a, b) => (b.releaseDate || '').localeCompare(a.releaseDate || '') || a.name.localeCompare(b.name));
  writeFileSync(path.join(OUT, `${language}.json`), JSON.stringify({ builtAt: new Date().toISOString().slice(0, 10), sets }));
  const pictured = sets.filter(set => set.logo || set.banner || set.cover).length;
  console.log(`${language}: ${sets.length} sets, ${pictured} with a picture (${sets.length - pictured} without), ${fetched} set pages read`);
}
