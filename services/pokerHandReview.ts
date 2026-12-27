import { STREET_NAMES, type HandAction, type ParsedHand, type Position, type Street } from './ggHandHistory';
import { evaluate, handClass, parseCard, seededRandom, SHOVE_PERCENTILE } from './pokerHandEval';

// Decision review: each of hero's actions, street by street, judged against what was known at the
// time - never the opponents' hidden cards.
//
// Preflop: hero's hand is placed in a strength order (share of starting hands at least as good)
// and compared with typical ranges for the spot: opening by position, defending against a raise,
// answering a 3-bet, and push/fold for short tournament stacks. Big all-in decisions use the maths
// instead: hero's equity against the range the opponent likely has, against the pot odds.
// Postflop: every opponent still in gets a range built from how they played (open from the button,
// call, bet the flop ...). Hero's equity against those ranges is sampled and compared with the
// price of a call, or with what a bet needs to be for value.
//
// These are estimates from rules of thumb and modelled ranges, not a solver. Tournament verdicts
// are chip-EV: near the bubble, at a final table or with bounties the right play can change.

export type Verdict = 'good' | 'close' | 'mistake' | 'info';
export interface Decision {
  actionIndex: number; // index in hand.actions
  street: Street;
  action: HandAction;
  pot: number; // chips in the middle before the action (what hero could win of it)
  toCall: number;
  stack: number; // hero's chips behind before the action
  spr?: number; // postflop: stack-to-pot ratio at the start of the street
  sizePct?: number; // hero's bet as a share of the pot, or a raise's size over the bet faced
  equity?: number; // against the estimated ranges
  needed?: number; // equity a call needs (pot odds)
  holding?: string; // "Top pair, flush draw"
  versus?: string; // who the ranges are, e.g. "BTN open (top 48%)"
  verdict: Verdict;
  title: string;
  detail: string;
}
export interface HandReview { decisions: Decision[]; mistakes: number; close: number; worst: Verdict }

const VERDICT_ORDER: Verdict[] = ['mistake', 'close', 'good', 'info'];
const POSITION_ORDER: Position[] = ['UTG', 'UTG+1', 'UTG+2', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'];
const pct = (value: number) => `${Math.round(value * 100)}%`;
const bbText = (chips: number, bb: number) => {
  const value = chips / bb;
  return `${Math.abs(value) >= 100 ? Math.round(value).toLocaleString() : value.toFixed(1).replace(/\.0$/, '')} bb`;
};

// ------------------------------------------------------------------------------------ combos & ranges

const COMBOS: [number, number][] = [];
for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) COMBOS.push([a, b]);
const COMBO_PCT = Float64Array.from(COMBOS, cards => SHOVE_PERCENTILE[handClass(cards)] ?? 1);
type Range = Float64Array; // weight per combo, 0-1

const rangeOf = (weight: (percentile: number) => number): Range => Float64Array.from(COMBO_PCT, weight);
// The top `share` of hands, softened at the edge so a borderline hand counts half.
const top = (share: number, extra = (_p: number) => 0) => rangeOf(p => (p <= share ? 1 : p <= share * 1.15 + 0.01 ? 0.5 : extra(p)));
const band = (low: number, high: number, below = 0.3) => rangeOf(p => (p < low ? below : p <= high ? 1 : p <= high * 1.15 ? 0.5 : 0));
const keepTop = (range: Range, share: number, rest = 0.05) => { for (let i = 0; i < range.length; i++) if (COMBO_PCT[i] > share) range[i] *= COMBO_PCT[i] <= share * 1.2 ? 0.5 : rest; };
const rangeShare = (range: Range) => { let w = 0; for (let i = 0; i < range.length; i++) w += range[i]; return w / range.length; };

// Typical first-in raising ranges by how many players are left to act behind (1 = small blind).
// Tournaments: 8-max with antes; cash: 6-max without.
const OPEN_SHARE = {
  mtt: [0, 0.45, 0.48, 0.32, 0.25, 0.2, 0.17, 0.15, 0.13, 0.12],
  cash: [0, 0.4, 0.45, 0.28, 0.21, 0.17, 0.15, 0.13, 0.12, 0.11],
};
const openShare = (hand: ParsedHand, behind: number) => OPEN_SHARE[hand.game][Math.min(9, Math.max(1, behind))];

// Approximate open-shove share for a short stack (chip EV, antes), as in the push/fold check.
const SHOVE_BB = [1.5, 3, 5, 8, 10, 12, 15, 20];
const SHOVE: number[][] = [
  [1, 1, 1, 1, 1, 1, 1], [1, 0.95, 0.85, 0.78, 0.72, 0.66, 0.6], [0.95, 0.8, 0.66, 0.57, 0.5, 0.45, 0.4],
  [0.75, 0.56, 0.44, 0.36, 0.31, 0.27, 0.24], [0.62, 0.46, 0.35, 0.28, 0.24, 0.21, 0.19], [0.55, 0.39, 0.29, 0.23, 0.19, 0.17, 0.15],
  [0.46, 0.31, 0.22, 0.17, 0.14, 0.12, 0.11], [0.36, 0.22, 0.15, 0.11, 0.09, 0.08, 0.07],
];
export function shoveShare(effectiveBb: number, behind: number) {
  const column = Math.min(7, Math.max(1, behind)) - 1;
  if (effectiveBb <= SHOVE_BB[0]) return SHOVE[0][column];
  if (effectiveBb >= SHOVE_BB[SHOVE_BB.length - 1]) return SHOVE[SHOVE.length - 1][column];
  const row = SHOVE_BB.findIndex(v => v >= effectiveBb);
  const t = (effectiveBb - SHOVE_BB[row - 1]) / (SHOVE_BB[row] - SHOVE_BB[row - 1]);
  return SHOVE[row - 1][column] + (SHOVE[row][column] - SHOVE[row - 1][column]) * t;
}

// ------------------------------------------------------------------------------------ board reading

function straightHigh(mask: number): number {
  const m = (mask << 1) | ((mask >> 12) & 1);
  for (let high = 13; high >= 4; high--) if (((m >> (high - 4)) & 31) === 31) return high - 1;
  return -1;
}
const rankMask = (cards: number[]) => cards.reduce((mask, c) => mask | (1 << (c >> 2)), 0);
// Flush draw: four of a suit with at least one in hand. Straight draw: two or more ranks that
// would make a straight the board alone doesn't (open-ended or double gutter).
function draws(hole: number[], board: number[]) {
  if (board.length >= 5) return { flush: false, straight: false };
  const all = [...hole, ...board];
  let flush = false;
  for (let s = 0; s < 4; s++) if (all.filter(c => (c & 3) === s).length === 4 && hole.some(c => (c & 3) === s)) flush = true;
  const mask = rankMask(all), boardMask = rankMask(board);
  let outs = 0;
  if (straightHigh(mask) < 0) for (let r = 0; r < 13; r++) if (!(mask & (1 << r)) && straightHigh(mask | (1 << r)) >= 0 && straightHigh(boardMask | (1 << r)) < 0) outs++;
  return { flush, straight: outs >= 2 };
}

const CATEGORY = ['High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight', 'Flush', 'Full house', 'Four of a kind', 'Straight flush'];
export function describeHolding(holeText: string[], boardText: string[]): string {
  const hole = holeText.map(parseCard), board = boardText.map(parseCard);
  const score = evaluate([...hole, ...board]);
  const category = score >> 20;
  let made = CATEGORY[category];
  const boardRanks = [...new Set(board.map(c => c >> 2))].sort((a, b) => b - a);
  if (category === 1) {
    const pairRank = (score >> 16) & 15;
    const holeRanks = hole.map(c => c >> 2);
    if (!holeRanks.includes(pairRank)) made = 'High card (the pair is on the board)';
    else if (holeRanks[0] === holeRanks[1]) made = pairRank > boardRanks[0] ? 'Overpair' : 'Underpair';
    else if (pairRank === boardRanks[0]) made = 'Top pair';
    else if (pairRank === boardRanks[1]) made = 'Second pair';
    else made = 'Weak pair';
  } else if (category === 2 && board.length) {
    const used = [(score >> 16) & 15, (score >> 12) & 15];
    if (!hole.some(c => used.includes(c >> 2))) made = 'Two pair on the board';
  } else if (category === 3) {
    const tripRank = (score >> 16) & 15;
    if (hole[0] >> 2 === tripRank && hole[1] >> 2 === tripRank) made = 'Set';
    else if (!hole.some(c => c >> 2 === tripRank)) made = 'Trips on the board';
  }
  const d = draws(hole, board);
  const extras = [d.flush && category < 5 ? 'flush draw' : '', d.straight && category < 4 ? 'straight draw' : ''].filter(Boolean);
  return [made, ...extras].join(', ');
}

// Narrows a range on a board after an action: bets and raises keep the stronger part plus draws
// and a few bluffs; calls drop the weakest; checks lose some of the strongest hands.
function narrow(range: Range, board: number[], type: HandAction['type']) {
  if (type === 'fold') return;
  const scored: { i: number; score: number; draw: boolean; w: number }[] = [];
  const blocked = new Set(board);
  const seven = new Int32Array(7);
  for (let i = 0; i < range.length; i++) {
    if (!range[i]) continue;
    const [a, b] = COMBOS[i];
    if (blocked.has(a) || blocked.has(b)) continue;
    seven[0] = a; seven[1] = b;
    for (let k = 0; k < board.length; k++) seven[2 + k] = board[k];
    const d = draws([a, b], board);
    scored.push({ i, score: evaluate(seven, 2 + board.length), draw: d.flush || d.straight, w: range[i] });
  }
  scored.sort((x, y) => y.score - x.score);
  const total = scored.reduce((sum, s) => sum + s.w, 0) || 1;
  let above = 0;
  for (const s of scored) {
    const position = (above + s.w / 2) / total; // share of the range that is stronger
    above += s.w;
    let factor = 1;
    if (type === 'bet') factor = position <= 0.5 ? 1 : s.draw ? 0.7 : 0.2;
    else if (type === 'raise') factor = position <= 0.3 ? 1 : s.draw ? 0.5 : 0.1;
    else if (type === 'call') factor = position <= 0.7 ? 1 : s.draw ? 0.9 : 0.25;
    else if (type === 'check') factor = position <= 0.1 ? 0.5 : 1;
    range[s.i] *= factor;
  }
}

// Hero's share of the pot against the opponents' ranges, sampled (seeded, so stable).
function equityVs(hero: number[], board: number[], ranges: Range[], samples: number, seed: number): number | undefined {
  const dead = new Set([...hero, ...board]);
  const pools = ranges.map(range => {
    const index: number[] = [], cumulative: number[] = [];
    let sum = 0;
    for (let i = 0; i < range.length; i++) {
      const [a, b] = COMBOS[i];
      if (!range[i] || dead.has(a) || dead.has(b)) continue;
      sum += range[i]; index.push(i); cumulative.push(sum);
    }
    return { index, cumulative, sum };
  });
  if (pools.some(p => !p.sum)) return undefined;
  const random = seededRandom(seed);
  const pick = (pool: typeof pools[number]) => {
    const target = random() * pool.sum;
    let lo = 0, hi = pool.cumulative.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (pool.cumulative[mid] < target) lo = mid + 1; else hi = mid; }
    return COMBOS[pool.index[lo]];
  };
  const missing = 5 - board.length;
  const seven = new Int32Array(7);
  const used = new Set<number>();
  let won = 0, counted = 0;
  for (let n = 0; n < samples; n++) {
    used.clear(); dead.forEach(c => used.add(c));
    const hands: [number, number][] = [];
    let ok = true;
    for (const pool of pools) {
      let combo: [number, number] | undefined;
      for (let tries = 0; tries < 12 && !combo; tries++) { const c = pick(pool); if (!used.has(c[0]) && !used.has(c[1])) combo = c; }
      if (!combo) { ok = false; break; }
      used.add(combo[0]); used.add(combo[1]); hands.push(combo);
    }
    if (!ok) continue;
    const runout: number[] = [];
    while (runout.length < missing) { const c = Math.floor(random() * 52); if (!used.has(c)) { used.add(c); runout.push(c); } }
    const full = [...board, ...runout];
    const score = (h: number[]) => { seven[0] = h[0]; seven[1] = h[1]; for (let k = 0; k < 5; k++) seven[2 + k] = full[k]; return evaluate(seven, 7); };
    const mine = score(hero);
    let best = true, ties = 0;
    for (const h of hands) { const s = score(h); if (s > mine) { best = false; break; } if (s === mine) ties++; }
    if (best) won += 1 / (ties + 1);
    counted++;
  }
  return counted >= samples / 4 ? won / counted : undefined;
}
const hashSeed = (text: string) => { let h = 2166136261; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return h >>> 0; };

// ------------------------------------------------------------------------------------ the review

interface Villain { name: string; position: Position; range?: Range; share?: number; label?: string }

export function reviewHand(hand: ParsedHand): HandReview | null {
  const heroSeat = hand.seats.find(s => s.hero);
  if (!heroSeat || hand.heroCards?.length !== 2 || !hand.bb) return null;
  const heroCards = hand.heroCards.map(parseCard);
  const heroPct = SHOVE_PERCENTILE[handClass(heroCards)] ?? 1;
  const cls = handClass(heroCards);
  const bb = hand.bb;
  const cash = hand.game === 'cash';
  const stackOf = new Map(hand.seats.map(s => [s.name, s.stack]));
  const positionOf = new Map(hand.seats.map(s => [s.name, s.position]));
  const behindOf = (name: string) => {
    const order = POSITION_ORDER.indexOf(positionOf.get(name) || 'UTG');
    return hand.seats.filter(s => POSITION_ORDER.indexOf(s.position) > order).length;
  };

  // Chips in: total per player, and this street's bets (for the amount to call).
  const total: Record<string, number> = {};
  let bets: Record<string, number> = {};
  let pot = 0;
  for (const post of hand.posts) {
    total[post.player] = (total[post.player] || 0) + post.amount;
    pot += post.amount;
    if (post.kind === 'sb' || post.kind === 'bb' || post.kind === 'straddle') bets[post.player] = (bets[post.player] || 0) + post.amount;
  }
  const folded = new Set<string>();
  const villains = new Map<string, Villain>(hand.seats.filter(s => !s.hero).map(s => [s.name, { name: s.name, position: s.position }]));
  const behindStack = (name: string) => (stackOf.get(name) || 0) - (total[name] || 0);

  let street: Street = 0;
  let raises = 0, limps = 0;
  let firstRaiseShare = 0;
  let sprAtStreet: number | undefined;
  const decisions: Decision[] = [];
  let boardCards: number[];
  try { boardCards = hand.board.map(parseCard); } catch { return null; }
  const boardAt = (s: Street) => (s === 0 ? [] : boardCards.slice(0, s + 2));
  let firstRaiser = '';

  hand.actions.forEach((action, actionIndex) => {
    if (action.street !== street) {
      street = action.street;
      bets = {};
      const live = hand.seats.filter(s => !folded.has(s.name) && behindStack(s.name) > 0);
      const heroBehind = behindStack('Hero');
      const deepest = Math.max(0, ...live.filter(s => !s.hero).map(s => behindStack(s.name)));
      sprAtStreet = pot ? Math.min(heroBehind, deepest) / pot : undefined;
    }
    const maxBet = Math.max(0, ...Object.values(bets));
    const own = bets[action.player] || 0;
    const behind = behindStack(action.player);
    const toCall = Math.min(Math.max(0, maxBet - own), behind);

    if (action.player === 'Hero') {
      // The pot hero can win: chips others bet beyond what hero can match go back to them.
      const excess = Math.max(0, maxBet - (own + behind));
      const winnable = pot - excess;
      const decision = street === 0
        ? preflopDecision({ hand, action, actionIndex, pot: winnable, toCall, stack: behind, heroPct, cls, raises, limps, firstRaiseShare, firstRaiser: villains.get(firstRaiser), villains, folded, heroCards, behindOf, behindStack, cash, bb })
        : postflopDecision({ hand, action, actionIndex, street, pot: winnable, toCall, stack: behind, heroCards, board: boardAt(street), villains, folded, spr: sprAtStreet, bb, maxBet, cash });
      if (decision) decisions.push(decision);
    } else {
      updateVillain({ hand, action, villains, raises, limps, firstRaiseShare, behindOf, board: boardAt(street), stack: behind, cash, bb });
      if (street === 0 && action.type === 'raise' && raises === 0) {
        firstRaiser = action.player;
        firstRaiseShare = villains.get(action.player)?.share ?? openShare(hand, behindOf(action.player));
      }
    }
    // Apply the action.
    total[action.player] = (total[action.player] || 0) + action.amount;
    bets[action.player] = (bets[action.player] || 0) + action.amount;
    pot += action.amount;
    if (action.type === 'fold') folded.add(action.player);
    if (street === 0) {
      // Hero's own open sets how wide callers defend.
      if (action.player === 'Hero' && action.type === 'raise' && raises === 0 && limps === 0) firstRaiseShare = openShare(hand, behindOf('Hero'));
      if (action.type === 'raise' || action.type === 'bet') raises++;
      else if (action.type === 'call' && raises === 0) limps++;
    }
  });

  const mistakes = decisions.filter(d => d.verdict === 'mistake').length;
  const close = decisions.filter(d => d.verdict === 'close').length;
  const worst = VERDICT_ORDER.find(v => decisions.some(d => d.verdict === v)) ?? 'info';
  return { decisions, mistakes, close, worst };
}

interface VillainContext {
  hand: ParsedHand; action: HandAction; villains: Map<string, Villain>; raises: number; limps: number; firstRaiseShare: number;
  behindOf: (name: string) => number; board: number[]; stack: number; cash: boolean; bb: number;
}
// Builds (preflop) and narrows (postflop) an opponent's range from what they did.
function updateVillain({ hand, action, villains, raises, limps, firstRaiseShare, behindOf, board, stack, cash, bb }: VillainContext) {
  const v = villains.get(action.player);
  if (!v) return;
  const allIn = action.allIn || action.amount >= stack;
  if (action.street > 0) {
    if (v.range) {
      narrow(v.range, board, action.type);
      if (action.type !== 'fold') v.label = `${v.label}, ${action.type === 'check' ? 'checked' : action.type === 'call' ? 'called' : action.type === 'bet' ? 'bet' : 'raised'} the ${STREET_NAMES[action.street].toLowerCase()}`;
    }
    return;
  }
  const position = v.position;
  if (!v.range) {
    if (action.type === 'fold') return;
    if (action.type === 'check') { v.range = rangeOf(p => (p <= 0.08 ? 0.3 : 1)); v.label = `${position} checked their option`; return; }
    if (action.type === 'call') {
      if (raises === 0) {
        v.range = position === 'SB' ? band(0.02, 0.75) : band(0.04, 0.6);
        v.label = `${position} limp`;
      } else if (raises === 1) {
        const high = position === 'BB' ? Math.min(0.65, firstRaiseShare * 1.6 + 0.12) : Math.min(0.45, firstRaiseShare * 0.7);
        v.range = band(0.02, high);
        v.label = `${position} call vs a raise (about top ${pct(high)})`;
      } else {
        v.range = band(0.01, 0.12, 0.5);
        v.label = `${position} call vs a 3-bet (about top 12%)`;
      }
      v.share = rangeShare(v.range);
      return;
    }
    // A raise.
    let share: number;
    if (raises === 0 && limps === 0) {
      const behind = behindOf(action.player);
      const own = hand.seats.find(s => s.name === action.player)?.stack ?? 0;
      const effective = Math.min(own, Math.max(0, ...hand.seats.filter(s => POSITION_ORDER.indexOf(s.position) > POSITION_ORDER.indexOf(position)).map(s => s.stack))) / bb;
      share = allIn && !cash && effective <= 20 ? shoveShare(effective, behind) : openShare(hand, behind);
      v.label = `${position} ${allIn ? 'shove' : 'open'} (about top ${pct(share)})`;
      v.range = top(share);
    } else if (raises === 0) {
      share = openShare(hand, behindOf(action.player)) * 0.6;
      v.label = `${position} raise over limpers (about top ${pct(share)})`;
      v.range = top(share);
    } else if (raises === 1) {
      share = allIn ? 0.12 : Math.max(0.035, Math.min(0.12, firstRaiseShare * 0.25));
      v.label = `${position} ${allIn ? 'all-in' : '3-bet'} (about top ${pct(share)}${allIn ? '' : ' plus some bluffs'})`;
      v.range = top(share, p => (!allIn && p > 0.25 && p <= 0.45 ? 0.15 : 0));
    } else {
      share = allIn ? 0.07 : 0.04;
      v.label = `${position} ${allIn ? 'all-in' : '4-bet'} (about top ${pct(share)})`;
      v.range = top(share);
    }
    v.share = share;
    return;
  }
  // Their second action preflop: answering a raise.
  if (action.type === 'call') { keepTop(v.range, Math.max(0.06, (v.share ?? 0.3) * 0.4)); v.label = `${v.label}, then called a raise`; }
  else if (action.type === 'raise') { keepTop(v.range, allIn ? 0.07 : 0.04, 0.02); v.label = `${v.label}, then ${allIn ? 'went all-in' : 're-raised'}`; }
}

interface PreflopContext {
  hand: ParsedHand; action: HandAction; actionIndex: number; pot: number; toCall: number; stack: number; heroPct: number; cls: string;
  raises: number; limps: number; firstRaiseShare: number; firstRaiser?: Villain; villains: Map<string, Villain>; folded: Set<string>; heroCards: number[];
  behindOf: (name: string) => number; behindStack: (name: string) => number; cash: boolean; bb: number;
}
function preflopDecision(c: PreflopContext): Decision | null {
  const { hand, action, pot, toCall, stack, heroPct, cls, raises, limps, cash, bb } = c;
  const position = hand.seats.find(s => s.hero)!.position;
  const base = { actionIndex: c.actionIndex, street: 0 as Street, action, pot, toCall, stack };
  const top = `${cls} is about the top ${pct(heroPct)} of starting hands`;
  const heroStackBb = (stack + (hand.posts.filter(p => p.player === 'Hero').reduce((s, p) => s + p.amount, 0))) / bb;
  const isAllIn = action.allIn || (action.type !== 'fold' && action.type !== 'check' && action.amount >= stack);
  const chipEv = cash ? '' : ' Chip EV: near the bubble, at a final table or with bounties the right range changes.';

  // Facing a big bet (an all-in, or a call of 40%+ of the stack): pot odds against their range.
  const committing = toCall > 0 && (toCall >= stack * 0.4 || [...c.villains.values()].some(v => !c.folded.has(v.name) && c.behindStack(v.name) <= 0));
  if (committing && raises > 0) {
    const live = [...c.villains.values()].filter(v => !c.folded.has(v.name) && v.range);
    const needed = toCall / (pot + toCall);
    const equity = live.length ? equityVs(c.heroCards, [], live.map(v => v.range!), 900, hashSeed(hand.id + c.actionIndex)) : undefined;
    const versus = live.map(v => v.label).filter(Boolean).join('; ');
    if (equity !== undefined) {
      const margin = equity - needed;
      const facts = `You needed ${pct(needed)} equity to call ${bbText(toCall, bb)} into ${bbText(pot + toCall, bb)}; against ${versus || 'their range'} ${cls} has about ${pct(equity)}.`;
      const out = { ...base, equity, needed, versus };
      if (action.type === 'fold') {
        if (margin >= 0.06) return { ...out, verdict: 'mistake', title: 'Folded a profitable call', detail: `${facts} Calling makes chips over time.${chipEv}` };
        if (margin >= -0.03) return { ...out, verdict: 'close', title: 'Close fold', detail: `${facts} Close to break-even either way.${chipEv}` };
        return { ...out, verdict: 'good', title: 'Good fold', detail: facts };
      }
      if (margin <= -0.08) return { ...out, verdict: 'mistake', title: action.type === 'call' ? 'Called without the odds' : 'Too loose all-in', detail: `${facts} Folding loses less over time.${chipEv}` };
      if (margin < 0) return { ...out, verdict: 'close', title: 'Slightly short of the odds', detail: `${facts} A small loss over time unless they are wider than this.${chipEv}` };
      return { ...out, verdict: 'good', title: action.type === 'call' ? 'Good call' : 'Good all-in', detail: facts };
    }
  }

  // First in (nobody has entered the pot): open, shove or fold.
  if (raises === 0 && limps === 0 && position !== 'BB') {
    const behindSeats = c.behindOf('Hero');
    const effective = Math.min(heroStackBb, Math.max(0, ...hand.seats.filter(s => !s.hero && POSITION_ORDER.indexOf(s.position) > POSITION_ORDER.indexOf(position)).map(s => s.stack / bb)));
    if (!cash && effective <= 20) {
      const chart = shoveShare(effective, behindSeats);
      const facts = `First in at ${effective.toFixed(1)} bb effective with ${behindSeats} to act: a push/fold chart shoves about the top ${pct(chart)}; ${top}.`;
      if (action.type === 'fold') {
        if (effective <= 15 && heroPct < chart * 0.75) return { ...base, verdict: 'mistake', title: 'Missed shove', detail: `${facts} Shoving wins the blinds and antes often enough to profit.${chipEv}` };
        return { ...base, verdict: heroPct < chart ? 'close' : 'good', title: heroPct < chart ? 'Close fold' : 'Good fold', detail: facts };
      }
      if (isAllIn) {
        if (heroPct > chart * 1.3 + 0.04) return { ...base, verdict: 'mistake', title: 'Shove too loose', detail: `${facts} This hand loses too often when called.${chipEv}` };
        return { ...base, verdict: heroPct > chart ? 'close' : 'good', title: heroPct > chart ? 'A bit loose' : 'Good shove', detail: facts };
      }
      if (action.type === 'call') return { ...base, verdict: position === 'SB' ? 'close' : 'mistake', title: 'Limped short-stacked', detail: `${facts} At this depth shove or fold is simpler and usually better.` };
      if (effective <= 12) return { ...base, verdict: 'close', title: 'Raised without shoving', detail: `${facts} Under about 12 bb a raise you can't fold to a shove usually works better as a shove.` };
      // 12-20 bb: a normal open is fine; judge it like one below.
    }
    const share = openShare(hand, behindSeats);
    const facts = `Typical ${position} opening range: about the top ${pct(share)}; ${top}.`;
    if (action.type === 'fold') {
      if (heroPct <= share * 0.5) return { ...base, verdict: 'mistake', title: 'Folded a standard open', detail: `${facts} This hand makes money opened from here.` };
      return { ...base, verdict: heroPct <= share ? 'close' : 'good', title: heroPct <= share ? 'Tight fold' : 'Good fold', detail: facts };
    }
    if (action.type === 'call') return { ...base, verdict: position === 'SB' ? 'close' : 'mistake', title: 'Open-limped', detail: `${facts} First in, raising (or folding) wins the blinds more often and keeps the initiative.${position === 'SB' ? ' Completing the small blind can be part of a strategy against the big blind.' : ''}` };
    if (heroPct <= share * 1.25 + 0.02) return { ...base, verdict: 'good', title: isAllIn ? 'Good shove' : 'Standard open', detail: facts };
    if (heroPct <= share * 1.7 + 0.05) return { ...base, verdict: 'close', title: 'A bit loose', detail: `${facts} Fine sometimes, especially against tight blinds.` };
    return { ...base, verdict: 'mistake', title: 'Opened too loose', detail: `${facts} Too weak to open from here; it often plays a big pot behind.` };
  }

  // Limpers only.
  if (raises === 0) {
    if (position === 'BB' && action.type === 'check') return { ...base, verdict: 'good', title: 'Checked your option', detail: `${top}.` };
    if (action.type === 'raise') return { ...base, verdict: heroPct <= 0.25 ? 'good' : 'close', title: heroPct <= 0.25 ? 'Good raise over limpers' : 'Light raise over limpers', detail: `${top}. Raising limpers with strong hands wins the pot or builds it in position.` };
    if (action.type === 'call') return { ...base, verdict: heroPct <= 0.12 ? 'close' : 'good', title: heroPct <= 0.12 ? 'Strong enough to raise' : 'Over-limped', detail: `${top}. ${heroPct <= 0.12 ? 'A hand this strong usually raises to punish the limpers.' : 'Fine with hands that play well multiway (small pairs, suited cards).'}` };
    if (action.type === 'fold') return { ...base, verdict: heroPct <= 0.12 ? 'mistake' : 'good', title: heroPct <= 0.12 ? 'Folded a strong hand' : 'Good fold', detail: `${top}.` };
  }

  // Facing one raise.
  const opener = c.firstRaiser;
  if (raises === 1) {
    const openerShare = c.firstRaiseShare || 0.2;
    const inPosition = position !== 'SB' && position !== 'BB';
    const continueShare = position === 'BB' ? Math.min(0.7, openerShare * 1.6 + 0.12) : openerShare * (inPosition ? 0.55 : 0.45);
    const threeBet = Math.max(0.03, openerShare * 0.22);
    const facts = `Against ${opener?.label ?? 'a raise'}, a typical ${position} continues with about the top ${pct(continueShare)} and 3-bets about the top ${pct(threeBet)}; ${top}.`;
    if (action.type === 'fold') {
      if (heroPct <= continueShare * 0.5) return { ...base, verdict: 'mistake', title: 'Folded too much', detail: `${facts} This hand is strong enough to call or 3-bet.` };
      return { ...base, verdict: heroPct <= continueShare ? 'close' : 'good', title: heroPct <= continueShare ? 'Tight fold' : 'Good fold', detail: facts };
    }
    if (action.type === 'call') {
      if (heroPct <= threeBet * 0.5) return { ...base, verdict: 'close', title: 'Strong enough to 3-bet', detail: `${facts} Calling is OK, but 3-betting builds the pot with a hand this good.` };
      if (heroPct <= continueShare * 1.2) return { ...base, verdict: 'good', title: 'Good call', detail: facts };
      if (heroPct <= continueShare * 1.8) return { ...base, verdict: 'close', title: 'Loose call', detail: `${facts} Playable, but it loses chips against a solid opener.` };
      return { ...base, verdict: 'mistake', title: 'Called too loose', detail: `${facts} Too weak to call: it's often dominated and out of position.` };
    }
    if (action.type === 'raise') {
      if (heroPct <= threeBet * 1.5) return { ...base, verdict: 'good', title: 'Value 3-bet', detail: facts };
      return { ...base, verdict: 'close', title: 'Light 3-bet', detail: `${facts} A bluff 3-bet: fine now and then with blockers (an ace or king) and suited hands.` };
    }
  }

  // Facing a 3-bet or more.
  if (raises >= 2) {
    const facts = `Against a re-raise, about the top 12% continue and the top 4% re-raise; ${top}.`;
    if (action.type === 'fold') return { ...base, verdict: heroPct <= 0.05 ? 'mistake' : heroPct <= 0.12 ? 'close' : 'good', title: heroPct <= 0.05 ? 'Folded a premium hand' : heroPct <= 0.12 ? 'Close fold' : 'Good fold', detail: facts };
    if (action.type === 'call') return { ...base, verdict: heroPct <= 0.15 ? 'good' : heroPct <= 0.25 ? 'close' : 'mistake', title: heroPct <= 0.15 ? 'Good call' : heroPct <= 0.25 ? 'Loose call' : 'Called a re-raise too loose', detail: facts };
    if (action.type === 'raise') return { ...base, verdict: heroPct <= 0.05 ? 'good' : 'close', title: heroPct <= 0.05 ? 'Value re-raise' : 'Light re-raise', detail: facts };
  }
  if (action.type === 'check') return { ...base, verdict: 'info', title: 'Checked', detail: `${top}.` };
  return null;
}

interface PostflopContext {
  hand: ParsedHand; action: HandAction; actionIndex: number; street: Street; pot: number; toCall: number; stack: number; heroCards: number[];
  board: number[]; villains: Map<string, Villain>; folded: Set<string>; spr?: number; bb: number; maxBet: number; cash: boolean;
}
function postflopDecision(c: PostflopContext): Decision | null {
  const { hand, action, street, pot, toCall, stack, bb } = c;
  // Opponents still in: they put chips in voluntarily (or checked the big blind), and haven't folded.
  const live = [...c.villains.values()].filter(v => !c.folded.has(v.name) && v.range);
  const boardText = hand.board.slice(0, street + 2);
  const holding = describeHolding(hand.heroCards!, boardText);
  const ranges = live.map(v => v.range!);
  const equity = equityVs(c.heroCards, c.board, ranges, street === 3 ? 700 : 500, hashSeed(`${hand.id}:${c.actionIndex}`));
  const versus = live.map(v => v.label ?? `${v.position}`).join('; ');
  const sizePct = action.type === 'bet' ? action.amount / pot : action.type === 'raise' && c.maxBet ? (action.to || 0) / c.maxBet : undefined;
  const base = { actionIndex: c.actionIndex, street, action, pot, toCall, stack, spr: c.spr, holding, versus, equity, sizePct };
  const name = STREET_NAMES[street].toLowerCase();
  const eq = equity === undefined ? 'unknown' : pct(equity);
  const multiway = live.length > 1 ? ` (${live.length} opponents)` : '';
  if (!live.length || equity === undefined) return { ...base, verdict: 'info', title: STREET_NAMES[street], detail: `${holding}.` };

  if (toCall > 0) {
    const needed = toCall / (pot + toCall);
    const margin = equity - needed;
    // Later streets can still cost more; on the river the price is exact.
    const slack = street === 3 ? 0.07 : 0.1;
    const facts = `${holding}. Calling ${bbText(toCall, bb)} into ${bbText(pot + toCall, bb)} needed ${pct(needed)} equity; against their likely range${multiway} you had about ${eq}.`;
    const out = { ...base, needed };
    if (action.type === 'fold') {
      if (margin >= slack) return { ...out, verdict: 'mistake', title: `Folded with the odds on the ${name}`, detail: `${facts} Calling makes chips over time.` };
      if (margin >= 0) return { ...out, verdict: 'close', title: 'Close fold', detail: `${facts} About break-even.` };
      return { ...out, verdict: 'good', title: 'Good fold', detail: facts };
    }
    if (action.type === 'call') {
      if (margin <= -(street === 3 ? 0.08 : 0.12)) return { ...out, verdict: 'mistake', title: `Called without the odds on the ${name}`, detail: `${facts} ${street === 3 ? 'They are rarely bluffing enough here for this call.' : 'Even with later streets to come this call loses chips.'}` };
      if (margin < 0) return { ...out, verdict: 'close', title: 'Slightly short of the odds', detail: `${facts} ${street < 3 ? 'Winning more on later streets can make up the gap.' : 'A bluff-catcher: fine if they bluff often.'}` };
      return { ...out, verdict: 'good', title: 'Good call', detail: facts };
    }
    if (action.type === 'raise') {
      if (equity >= 0.6) return { ...out, verdict: 'good', title: 'Value raise', detail: `${facts} Ahead of their range: raising builds the pot.` };
      if (street < 3 && equity >= 0.3) return { ...out, verdict: 'good', title: 'Semi-bluff raise', detail: `${facts} Enough equity to raise: it can win now or improve.` };
      return { ...out, verdict: 'close', title: 'Bluff raise', detail: `${facts} It needs them to fold often: risky against players who don't fold.` };
    }
  }

  // Nobody has bet: check or bet.
  const sizing = sizePct === undefined ? '' : ` Bet ${pct(sizePct)} of the pot.`;
  if (action.type === 'bet') {
    const tiny = sizePct !== undefined && sizePct < 0.2 && !action.allIn ? ' A very small bet gives them a cheap price to continue.' : '';
    if (equity >= 0.55) return { ...base, verdict: 'good', title: /^High card/.test(holding) ? 'Good bet: ahead of their range' : 'Value bet', detail: `${holding}: about ${eq} against their likely range${multiway}.${sizing}${tiny}` };
    if (street < 3 && equity >= 0.3) return { ...base, verdict: 'good', title: street === 1 ? 'Good c-bet / semi-bluff' : 'Semi-bluff', detail: `${holding}: about ${eq} against their likely range${multiway}, enough to bet and improve when called.${sizing}${tiny}` };
    if (street < 3 && equity < 0.3) return { ...base, verdict: 'close', title: street === 1 ? 'Bluff c-bet' : 'Bluff bet', detail: `${holding}: about ${eq} against their likely range${multiway}, with little to improve to. It works when they fold often enough: about ${pct((sizePct ?? 0.5) / (1 + (sizePct ?? 0.5)))} of the time at this size.${sizing}` };
    if (street === 3 && equity < 0.25) return { ...base, verdict: 'close', title: 'River bluff', detail: `${holding}: about ${eq} against their range${multiway}. A bluff needs them to fold about ${pct((sizePct ?? 0.5) / (1 + (sizePct ?? 0.5)))} of the time.${sizing}` };
    return { ...base, verdict: 'close', title: 'Thin bet', detail: `${holding}: about ${eq} against their likely range${multiway}. Worse hands may fold and better ones call.${sizing}${tiny}` };
  }
  if (action.type === 'check') {
    if (street === 3 && equity >= 0.8 && live.length === 1) return { ...base, verdict: 'close', title: 'Missed value?', detail: `${holding}: about ${eq} against their range. Betting the river gets paid by worse hands.` };
    if (street < 3 && equity >= 0.85) return { ...base, verdict: 'close', title: 'Slow-played', detail: `${holding}: about ${eq} against their range. Fine sometimes, but betting builds the pot and protects your hand.` };
    return { ...base, verdict: 'good', title: 'Checked', detail: `${holding}: about ${eq} against their likely range${multiway}.` };
  }
  return null;
}

// Reviews are kept by hand id: a hand never changes once imported.
const reviewCache = new Map<string, HandReview | null>();
export function reviewOf(hand: ParsedHand): HandReview | null {
  if (!reviewCache.has(hand.id)) {
    let result: HandReview | null = null;
    try { result = reviewHand(hand); } catch { result = null; }
    reviewCache.set(hand.id, result);
  }
  return reviewCache.get(hand.id) ?? null;
}

export interface ReviewSummary {
  reviewed: number;
  byStreet: { street: Street; good: number; close: number; mistake: number }[];
  leaks: { title: string; count: number; handIds: string[] }[]; // most common likely mistakes
}
export function summarizeReviews(entries: { id: string; review: HandReview | null }[]): ReviewSummary {
  const byStreet = ([0, 1, 2, 3] as Street[]).map(street => ({ street, good: 0, close: 0, mistake: 0 }));
  const leaks = new Map<string, { title: string; count: number; handIds: string[] }>();
  let reviewed = 0;
  for (const { id, review } of entries) {
    if (!review) continue;
    reviewed++;
    for (const d of review.decisions) {
      if (d.verdict === 'info') continue;
      byStreet[d.street][d.verdict]++;
      if (d.verdict === 'mistake') {
        const leak = leaks.get(d.title) ?? { title: d.title, count: 0, handIds: [] };
        leak.count++;
        if (!leak.handIds.includes(id)) leak.handIds.push(id);
        leaks.set(d.title, leak);
      }
    }
  }
  return { reviewed, byStreet, leaks: [...leaks.values()].sort((a, b) => b.count - a.count) };
}
