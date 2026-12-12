// Card maths for hand review: a 7-card evaluator, all-in equity and preflop hand classes.
// Cards are ints 0-51: rank = card >> 2 (0 = deuce ... 12 = ace), suit = card & 3.

export const RANKS = '23456789TJQKA';
export const SUITS = 'cdhs';

export function parseCard(text: string): number {
  const rank = RANKS.indexOf(text[0]?.toUpperCase());
  const suit = SUITS.indexOf(text[1]?.toLowerCase());
  if (rank < 0 || suit < 0 || text.length !== 2) throw new Error(`Bad card ${text}`);
  return rank * 4 + suit;
}

// The highest card of a straight in a rank mask, or -1. The ace also plays low (A-2-3-4-5).
function straightHigh(mask: number): number {
  const m = (mask << 1) | ((mask >> 12) & 1);
  for (let top = 13; top >= 4; top--) if (((m >> (top - 4)) & 31) === 31) return top - 1;
  return -1;
}

const counts = new Int8Array(13);
const suitMasks = new Int32Array(4);
const suitCounts = new Int8Array(4);

// Higher score = better hand. Category in the top bits, then up to five ranks, 4 bits each.
export function evaluate(cards: ArrayLike<number>, length = cards.length): number {
  counts.fill(0); suitMasks.fill(0); suitCounts.fill(0);
  let rankMask = 0;
  for (let i = 0; i < length; i++) {
    const card = cards[i];
    const rank = card >> 2;
    const suit = card & 3;
    counts[rank]++;
    suitMasks[suit] |= 1 << rank;
    suitCounts[suit]++;
    rankMask |= 1 << rank;
  }
  let flush = -1;
  for (let s = 0; s < 4; s++) {
    if (suitCounts[s] >= 5) {
      const high = straightHigh(suitMasks[s]);
      if (high >= 0) return (8 << 20) | (high << 16);
      let score = 5 << 20, shift = 16;
      for (let r = 12; r >= 0 && shift >= 0; r--) if (suitMasks[s] & (1 << r)) { score |= r << shift; shift -= 4; }
      flush = score;
    }
  }
  let quad = -1, trip = -1, trip2 = -1, pair = -1, pair2 = -1;
  for (let r = 12; r >= 0; r--) {
    const n = counts[r];
    if (n === 4) quad = r;
    else if (n === 3) { if (trip < 0) trip = r; else if (trip2 < 0) trip2 = r; }
    else if (n === 2) { if (pair < 0) pair = r; else if (pair2 < 0) pair2 = r; }
  }
  const kickers = (exclude: number[], take: number, shift: number) => {
    let score = 0;
    for (let r = 12; r >= 0 && take > 0; r--) {
      if (counts[r] && !exclude.includes(r)) { score |= r << shift; shift -= 4; take--; }
    }
    return score;
  };
  if (quad >= 0) return (7 << 20) | (quad << 16) | kickers([quad], 1, 12);
  if (trip >= 0 && (trip2 >= 0 || pair >= 0)) return (6 << 20) | (trip << 16) | (Math.max(trip2, pair) << 12);
  if (flush >= 0) return flush;
  const straight = straightHigh(rankMask);
  if (straight >= 0) return (4 << 20) | (straight << 16);
  if (trip >= 0) return (3 << 20) | (trip << 16) | kickers([trip], 2, 12);
  if (pair >= 0 && pair2 >= 0) return (2 << 20) | (pair << 16) | (pair2 << 12) | kickers([pair, pair2], 1, 8);
  if (pair >= 0) return (1 << 20) | (pair << 16) | kickers([pair], 3, 12);
  return kickers([], 5, 16);
}

// Small seeded generator, so the same hand always gets the same estimate.
export function seededRandom(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13; state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5; state >>>= 0;
    return state / 4294967296;
  };
}

export interface AllInPlayer { cards: number[]; contributed: number; live: boolean }

// Chips each player can expect from the pot (main and side pots), given the board so far.
// Folded players' chips are dead money. Exact when two or fewer cards are to come, else sampled.
export function potEquity(players: AllInPlayer[], board: number[], options: { samples?: number; seed?: number } = {}): number[] {
  const live = players.map((p, i) => (p.live ? i : -1)).filter(i => i >= 0);
  const levels = [...new Set(live.map(i => players[i].contributed))].sort((a, b) => a - b);
  const pots: { amount: number; eligible: number[] }[] = [];
  let previous = 0;
  levels.forEach((level, index) => {
    let amount = 0;
    for (const p of players) amount += Math.max(0, Math.min(p.contributed, index === levels.length - 1 ? Infinity : level) - previous);
    pots.push({ amount, eligible: live.filter(i => players[i].contributed >= level) });
    previous = level;
  });
  const used = new Set<number>([...board, ...players.flatMap(p => p.cards)]);
  const deck: number[] = [];
  for (let c = 0; c < 52; c++) if (!used.has(c)) deck.push(c);
  const missing = 5 - board.length;
  const expected = players.map(() => 0);
  const hand = new Int32Array(7);
  const scores = new Array<number>(players.length).fill(0);
  const settle = (runout: number[], weight: number) => {
    for (const i of live) {
      hand[0] = players[i].cards[0]; hand[1] = players[i].cards[1];
      for (let b = 0; b < board.length; b++) hand[2 + b] = board[b];
      for (let b = 0; b < runout.length; b++) hand[2 + board.length + b] = runout[b];
      scores[i] = evaluate(hand, 7);
    }
    for (const pot of pots) {
      if (!pot.amount) continue;
      let best = -1; let winners: number[] = [];
      for (const i of pot.eligible) {
        if (scores[i] > best) { best = scores[i]; winners = [i]; }
        else if (scores[i] === best) winners.push(i);
      }
      for (const w of winners) expected[w] += (pot.amount / winners.length) * weight;
    }
  };
  if (missing === 0) settle([], 1);
  else if (missing === 1) deck.forEach(c => settle([c], 1 / deck.length));
  else if (missing === 2) {
    const total = (deck.length * (deck.length - 1)) / 2;
    for (let a = 0; a < deck.length; a++) for (let b = a + 1; b < deck.length; b++) settle([deck[a], deck[b]], 1 / total);
  } else {
    const samples = options.samples ?? 3000;
    const random = seededRandom(options.seed ?? 7);
    const pool = deck.slice();
    const runout: number[] = new Array(missing);
    for (let n = 0; n < samples; n++) {
      for (let k = 0; k < missing; k++) {
        const j = k + Math.floor(random() * (pool.length - k));
        const swap = pool[k]; pool[k] = pool[j]; pool[j] = swap;
        runout[k] = pool[k];
      }
      settle(runout, 1 / samples);
    }
  }
  return expected;
}

// "AKs", "T9o", "77" for two hole cards.
export function handClass(cards: number[]): string {
  const [a, b] = cards[0] >> 2 >= cards[1] >> 2 ? cards : [cards[1], cards[0]];
  const high = RANKS[a >> 2], low = RANKS[b >> 2];
  if (high === low) return high + low;
  return `${high}${low}${(a & 3) === (b & 3) ? 's' : 'o'}`;
}

// The 169 starting hands, strongest first, for shoving: the average of each hand's equity against
// a random hand and against a typical calling range (top 20%). Worked out once with potEquity
// (20,000 samples each) by scripts/rank-preflop-hands.mjs.
export const SHOVE_ORDER = 'AA KK QQ JJ TT AKs 99 AKo AQs AQo AJs 88 AJo ATs 77 ATo A9s 66 KQs A8s KJs A9o KQo 55 A7s A8o KTs A5s A6s KJo A4s 44 A3s QJs KTo A2s A7o K9s 33 QTs A6o A5o JTs A4o A3o QJo K8s 22 Q9s A2o K7s K9o QTo J9s K5s K6s T9s Q8s JTo K4s J8s K2s K3s K8o T8s Q9o Q6s Q7s K7o 98s J7s Q5s Q4s K6o J9o K5o T9o T7s Q8o 97s 87s Q3s K4o J6s Q2s J8o T6s K3o T8o J5s Q7o K2o J4s 86s Q6o 96s 76s J3s 98o J2s Q5o T5s J7o T7o 95s 65s Q4o 75s T4s 87o T3s Q3o 85s 97o T2s J6o 54s Q2o J4o J5o T6o 86o 94s 64s 84s 96o 93s 76o 74s 92s J3o 53s T5o 63s T4o J2o 82s 85o 65o 83s 95o 73s 75o T3o 43s 52s T2o 54o 42s 64o 62s 32s 94o 72s 84o 74o 93o 53o 92o 63o 83o 73o 82o 43o 52o 62o 42o 72o 32o'.split(' ');

const COMBOS = (hand: string) => (hand.length === 2 ? 6 : hand[2] === 's' ? 4 : 12);
// Share of all 1,326 starting combos at least as strong as each hand (AA = 0.5%, 32o = 100%).
export const SHOVE_PERCENTILE: Record<string, number> = (() => {
  const out: Record<string, number> = {};
  let running = 0;
  for (const hand of SHOVE_ORDER) { running += COMBOS(hand); out[hand] = running / 1326; }
  return out;
})();
