// Published pull rates: the chance one booster pack holds a card of each rarity tier.
//
// English: TCGplayer Authentication Center studies (most 8,000+ packs per set), as collected on
// pullrates.com (checked 2026-12-12). Values are per-pack probabilities. Shrouded Fable has no
// study yet (pullrates.com marks its numbers as estimates); Black Bolt and White Flare come from
// one pooled 700-pack study, too small to catch a Black White Rare.
//
// Japanese: The Pokémon Company publishes no odds and no study of TCGplayer's size exists, so
// these are ranges from community box tallies for a standard 30-pack main-set box. Traditional
// Chinese boxes follow the Japanese box structure. Simplified Chinese boxes print their own odds on
// the back of each box.

export type PullTier = 'double' | 'ultra' | 'ir' | 'sir' | 'gold' | 'ace' | 'shiny' | 'shinyUltra' | 'megaAttack' | 'masterBall';

export const PULL_TIERS: { key: PullTier; label: string; hint: string }[] = [
  { key: 'sir', label: 'SIR', hint: 'Special illustration rare (any one of them)' },
  { key: 'gold', label: 'Hyper / MHR', hint: 'Hyper rare (gold), or Mega hyper rare in Mega Evolution sets' },
  { key: 'ir', label: 'IR', hint: 'Illustration rare' },
  { key: 'ultra', label: 'Ultra', hint: 'Ultra rare (full art ex)' },
  { key: 'double', label: 'Double', hint: 'Double rare (regular ex)' },
  { key: 'ace', label: 'ACE SPEC', hint: 'ACE SPEC rare' },
  { key: 'shinyUltra', label: 'Shiny Ultra', hint: 'Shiny ultra rare' },
  { key: 'shiny', label: 'Shiny', hint: 'Shiny rare' },
  { key: 'megaAttack', label: 'Mega Attack', hint: 'Mega attack rare' },
  { key: 'masterBall', label: 'Master Ball', hint: 'Master Ball pattern foil' },
];

export interface SetPullRates {
  id: string; // TCGdex set id, as on catalogue cards
  name: string;
  released: string;
  sample: string;
  estimated?: boolean;
  rates: Partial<Record<PullTier, number>>; // probability per pack, 0-1
  note?: string;
}

const p = (percent: number) => percent / 100;

// Newest first.
export const ENGLISH_PULL_RATES: SetPullRates[] = [
  { id: 'me04', name: 'Chaos Rising', released: '2026-05-22', sample: '8,500+ packs', rates: { double: p(20.30), ultra: p(8.29), ir: p(10.66), sir: p(1.21), gold: p(0.10) } },
  { id: 'me03', name: 'Perfect Order', released: '2026-03-27', sample: '3,500+ packs', rates: { double: p(20.97), ultra: p(8.54), ir: p(11.20), sir: p(1.23), gold: p(0.06) } },
  { id: 'me02.5', name: 'Ascended Heroes', released: '2026-01-30', sample: '2,000+ packs', rates: { double: p(20.37), ultra: p(4.81), ir: p(11.25), sir: p(1.44), gold: p(0.19), megaAttack: p(3.47) } },
  { id: 'me02', name: 'Phantasmal Flames', released: '2025-11-14', sample: '5,000+ packs', rates: { double: p(20.77), ultra: p(8.06), ir: p(10.97), sir: p(1.25), gold: p(0.08) } },
  { id: 'me01', name: 'Mega Evolution', released: '2025-09-26', sample: '5,000+ packs', rates: { double: p(20.91), ultra: p(8.23), ir: p(10.89), sir: p(0.99), gold: p(0.08) } },
  { id: 'sv10.5w', name: 'White Flare', released: '2025-07-18', sample: '700+ packs (pooled with Black Bolt)', rates: { double: p(21.11), ultra: p(5.83), ir: p(16.39), sir: p(1.25), masterBall: p(5.14) }, note: 'No Black White Rare turned up in the sample, so its rate is unknown.' },
  { id: 'sv10.5b', name: 'Black Bolt', released: '2025-07-18', sample: '700+ packs (pooled with White Flare)', rates: { double: p(21.11), ultra: p(5.83), ir: p(16.39), sir: p(1.25), masterBall: p(5.14) }, note: 'No Black White Rare turned up in the sample, so its rate is unknown.' },
  { id: 'sv10', name: 'Destined Rivals', released: '2025-05-30', sample: '8,000+ packs', rates: { double: p(19.83), ultra: p(6.39), ir: p(8.29), sir: p(1.06), gold: p(0.67) } },
  { id: 'sv09', name: 'Journey Together', released: '2025-03-28', sample: '8,000+ packs', rates: { double: p(20.29), ultra: p(6.54), ir: p(8.50), sir: p(1.16), gold: p(0.73) } },
  { id: 'sv08.5', name: 'Prismatic Evolutions', released: '2025-01-17', sample: '1,200+ packs', rates: { double: p(16.51), ultra: p(7.46), sir: p(2.22), gold: p(0.56), ace: p(4.68), masterBall: p(4.92) }, note: 'No illustration rares in this set.' },
  { id: 'sv08', name: 'Surging Sparks', released: '2024-11-08', sample: '8,000+ packs', rates: { double: p(16.94), ultra: p(6.74), ir: p(7.67), sir: p(1.15), gold: p(0.53), ace: p(5.03) } },
  { id: 'sv07', name: 'Stellar Crown', released: '2024-09-13', sample: '8,000+ packs', rates: { double: p(16.90), ultra: p(6.75), ir: p(7.79), sir: p(1.11), gold: p(0.73), ace: p(4.94) } },
  { id: 'sv06.5', name: 'Shrouded Fable', released: '2024-08-02', sample: 'estimate', estimated: true, rates: { double: p(16.67), ultra: p(6.67), ir: p(8.33), sir: p(1.49), ace: p(5) } },
  { id: 'sv06', name: 'Twilight Masquerade', released: '2024-05-24', sample: '8,000+ packs', rates: { double: p(16.93), ultra: p(6.61), ir: p(7.73), sir: p(1.17), gold: p(0.68), ace: p(5.06) } },
  { id: 'sv05', name: 'Temporal Forces', released: '2024-03-22', sample: '8,000+ packs', rates: { double: p(16.83), ultra: p(6.67), ir: p(7.72), sir: p(1.17), gold: p(0.72), ace: p(5.00) } },
  { id: 'sv04.5', name: 'Paldean Fates', released: '2024-01-26', sample: '1,500+ packs', rates: { double: p(15.89), ultra: p(6.61), ir: p(7.22), sir: p(1.72), gold: p(1.61), shiny: p(25.44), shinyUltra: p(7.72) } },
  { id: 'sv04', name: 'Paradox Rift', released: '2023-11-03', sample: '8,000+ packs', rates: { double: p(15.57), ultra: p(6.64), ir: p(7.70), sir: p(2.11), gold: p(1.22) } },
  { id: 'sv03.5', name: '151', released: '2023-09-22', sample: '1,500+ packs', rates: { double: p(13.28), ultra: p(6.44), ir: p(8.50), sir: p(3.11), gold: p(1.94) } },
  { id: 'sv03', name: 'Obsidian Flames', released: '2023-08-11', sample: '8,000+ packs', rates: { double: p(13.61), ultra: p(6.63), ir: p(7.60), sir: p(3.13), gold: p(1.92) } },
  { id: 'sv02', name: 'Paldea Evolved', released: '2023-06-09', sample: '8,000+ packs', rates: { double: p(13.72), ultra: p(6.64), ir: p(7.70), sir: p(3.17), gold: p(1.76) } },
  { id: 'sv01', name: 'Scarlet & Violet', released: '2023-03-31', sample: '8,000+ packs', rates: { double: p(13.76), ultra: p(6.57), ir: p(7.67), sir: p(3.15), gold: p(1.85) } },
];
export const ENGLISH_PULL_SOURCE = { label: 'TCGplayer Authentication Center studies, via pullrates.com', url: 'https://pullrates.com/sets' };

// Per 30-pack box, as [low, high] counts; per-pack odds follow from dividing by 30.
export interface BoxEstimate { code: string; label: string; perBox: [number, number]; hint: string }
export const JAPANESE_BOX_PACKS = 30;
export const JAPANESE_BOX_ESTIMATES: BoxEstimate[] = [
  { code: 'SAR', label: 'SAR', perBox: [1 / 3.5, 1], hint: 'Special art rare: from about one in every 3–4 boxes to one per box, depending on the set' },
  { code: 'UR', label: 'UR (gold)', perBox: [1 / 12, 1 / 8], hint: 'Ultra rare (gold): about one in 8–12 boxes' },
  { code: 'SR', label: 'SR', perBox: [1, 2], hint: 'Super rare (full art): about 1–2 per box' },
  { code: 'AR', label: 'AR', perBox: [2, 3], hint: 'Art rare: about 2–3 per box' },
];
export const JAPANESE_SOURCES = [
  { label: 'Enthusiast Avenue, 46-box tally', url: 'https://enthusiastavenue.com/blogs/guides/japanese-pokemon-pull-rates-god-packs' },
  { label: 'TCGTalk, 57 boxes of 30th Celebrations', url: 'https://tcgtalk.com/guides/30th-celebrations-japanese-pull-rates-box-opening' },
  { label: 'Samurai Sword Tokyo', url: 'https://samuraiswordtokyo.com/blogs/news/tag/mur' },
];

// Chance of at least one hit in `packs` packs at per-pack probability `rate`.
export const atLeastOne = (rate: number, packs: number) => 1 - (1 - rate) ** packs;
// "1 in N" for a per-pack probability.
export const oneIn = (rate: number) => Math.round(1 / rate);
export const pullRatesFor = (setId: string | undefined) => ENGLISH_PULL_RATES.find(set => set.id === setId);
