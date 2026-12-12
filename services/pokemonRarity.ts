import type { PokemonTrackedCard } from './pokemonCardService';

// Rarity labels come from three places and speak three dialects: TCGdex ("Special illustration
// rare", the same English names for every language), the Japanese lists in public/pokemon-cards
// (C, U, R, RR, SR, ...), and the Simplified Chinese dataset (SAR, AR, UR, with ★ marking mirror
// variants and ●/◆/★ marking gem-pack commons to rares). rarityTier puts them all on one scale.

export type RarityTier = 'sir' | 'ir' | 'gold' | 'ultra' | 'shiny' | 'double' | 'ace' | 'rare' | 'common' | 'promo' | 'unknown';

// Best first; `hit` marks the pulls collectors chase.
export const RARITY_TIERS: { key: RarityTier; label: string; hint: string; hit: boolean }[] = [
  { key: 'sir', label: 'SIR / SAR', hint: 'Special illustration rare, special art rare, character super rare', hit: true },
  { key: 'ir', label: 'IR / AR', hint: 'Illustration rare, art rare, character rare', hit: true },
  { key: 'gold', label: 'Gold / Hyper', hint: 'Hyper rare, UR, HR, secret rare, black white rare', hit: true },
  { key: 'ultra', label: 'Ultra / SR', hint: 'Ultra rare, SR, full art trainer', hit: true },
  { key: 'shiny', label: 'Shiny', hint: 'Shiny rare, shiny ultra rare (S, SSR), radiant, amazing rare', hit: true },
  { key: 'double', label: 'Double rare', hint: 'Double and triple rare (RR, RRR), V, VMAX, VSTAR', hit: false },
  { key: 'ace', label: 'ACE SPEC', hint: 'ACE SPEC rare', hit: false },
  { key: 'rare', label: 'Rare', hint: 'Rare and holo rare', hit: false },
  { key: 'common', label: 'Common / Unc.', hint: 'Common and uncommon', hit: false },
  { key: 'promo', label: 'Promo', hint: 'Promo cards', hit: false },
  { key: 'unknown', label: 'Unknown', hint: 'No rarity recorded (usually a card entered by hand)', hit: false },
];
const HITS = new Set(RARITY_TIERS.filter(tier => tier.hit).map(tier => tier.key));
export const isHitTier = (tier: RarityTier) => HITS.has(tier);

const CODES: Record<string, RarityTier> = {
  SAR: 'sir', SIR: 'sir', CSR: 'sir',
  AR: 'ir', IR: 'ir', CHR: 'ir',
  UR: 'gold', HR: 'gold', BWR: 'gold', FUR: 'gold', MUR: 'gold',
  SR: 'ultra',
  S: 'shiny', SSR: 'shiny', K: 'shiny', A: 'shiny',
  RR: 'double', RRR: 'double',
  ACE: 'ace',
  R: 'rare',
  C: 'common', U: 'common',
  PR: 'promo', P: 'promo',
};

export function rarityTier(rarity: string | undefined | null): RarityTier {
  const text = (rarity || '').trim();
  if (!text || /^none$/i.test(text) || text.startsWith('无标记')) return 'unknown';
  // Chinese mirror variants (C★, R★★) and Japanese reprint markers ("S 2") rank as the base code.
  const code = text.replace(/[★☆✦✧◇]+$/u, '').replace(/\s+\d+$/, '').trim().toUpperCase();
  if (CODES[code]) return CODES[code];
  if (/^[●◆]$/u.test(text)) return 'common';
  if (/^★{1,3}$/u.test(text)) return 'rare'; // gem packs: ★ to ★★★ are their rares
  const name = text.toLowerCase();
  if (name.includes('special illustration') || name.includes('special art') || name.includes('character super')) return 'sir';
  if (name.includes('illustration rare') || name.includes('character rare') || name === 'art rare') return 'ir';
  if (name.includes('hyper') || name.includes('secret') || name.includes('black white') || name.includes('gold')) return 'gold';
  if (name.includes('shiny') || name.includes('shining') || name.includes('radiant') || name.includes('amazing')) return 'shiny';
  if (name.includes('ultra') || name.includes('full art')) return 'ultra';
  if (name.includes('double') || name.includes('triple') || /\bv(max|star)?\b/.test(name)) return 'double';
  if (name.includes('ace spec')) return 'ace';
  if (name.includes('promo')) return 'promo';
  if (name === 'common' || name === 'uncommon' || name.includes('diamond')) return 'common';
  if (name.includes('rare') || name.includes('holo') || name.includes('legend') || name.includes('prime') || name.includes('star')) return 'rare';
  return 'unknown';
}

export interface LanguageMix {
  language: string;
  count: number;
  value: number;
  tiers: Record<RarityTier, number>;
  known: number; // cards with a rarity on record
  hits: number;
  hitRate: number | null; // hits among cards with a known rarity; null when none is known
  sirRate: number | null;
  irRate: number | null;
}

const emptyTiers = () => Object.fromEntries(RARITY_TIERS.map(tier => [tier.key, 0])) as Record<RarityTier, number>;

// The collection per printing language, most cards first, with how its rarities stack up.
export function languageMix(cards: PokemonTrackedCard[], values: Record<string, number | null>): LanguageMix[] {
  const byLanguage = new Map<string, { count: number; value: number; tiers: Record<RarityTier, number> }>();
  cards.forEach(card => {
    const language = card.language?.trim() || 'Unknown';
    const entry = byLanguage.get(language) || { count: 0, value: 0, tiers: emptyTiers() };
    entry.count += 1;
    entry.value += values[card.id] ?? 0;
    entry.tiers[rarityTier(card.rarity)] += 1;
    byLanguage.set(language, entry);
  });
  return [...byLanguage].map(([language, entry]) => {
    const known = entry.count - entry.tiers.unknown;
    const hits = RARITY_TIERS.reduce((sum, tier) => sum + (tier.hit ? entry.tiers[tier.key] : 0), 0);
    const rate = (n: number) => known ? n / known : null;
    return { language, ...entry, known, hits, hitRate: rate(hits), sirRate: rate(entry.tiers.sir), irRate: rate(entry.tiers.ir) };
  }).sort((a, b) => b.count - a.count || a.language.localeCompare(b.language));
}
