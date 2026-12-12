import { cashSessionIds, contributions, playerNet, type HandGame, type ParsedHand, type Position, type Street } from './ggHandHistory';
import { handClass, parseCard, potEquity, SHOVE_PERCENTILE } from './pokerHandEval';

// Poker > Hands: what the hand histories say about how you play. Preflop habits by position and
// stack, short-stack shoves against a push/fold chart (tournaments), how all-ins ran against
// expectation, and the hands worth reviewing (busts or lost stacks, big pots, flagged decisions).
// Tournament and cash hands are analysed apart: the typical ranges and stack depths differ.

export const POSITION_ORDER: Position[] = ['UTG', 'UTG+1', 'UTG+2', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'];
const STEAL_SEATS: Position[] = ['CO', 'BTN', 'SB'];

export interface Ratio { n: number; d: number }
const ratio = (): Ratio => ({ n: 0, d: 0 });
const add = (r: Ratio, opportunity: boolean, taken: boolean) => { if (opportunity) { r.d++; if (taken) r.n++; } };
export const rate = (r: Ratio) => (r.d ? r.n / r.d : undefined);

export interface ShoveCheck {
  action: 'shove' | 'fold' | 'limp' | 'raise';
  effectiveBb: number;
  behind: number; // players still to act
  percentile: number; // share of hands at least as strong as this one
  chart: number; // share of hands the chart shoves
  verdict: 'ok' | 'loose' | 'tight';
}

export interface AllInCheck {
  heroAllIn: boolean;
  street: Street; // when the last decision was made
  equity: number; // hero's share of the pots hero could win
  expected: number; // chips hero could expect back
  actual: number; // chips hero got back
  eligible: number; // chips in the pots hero could win
}

// How the hand finished for hero, for "where your chips go".
export type HandEnd = 'preflop' | 'preflopAllIn' | 'postflop' | 'showdown';
export const HAND_END_LABELS: Record<HandEnd, { label: string; help: string }> = {
  preflop: { label: 'Settled before the flop', help: 'Folds, blinds and antes, and raises that took the pot' },
  preflopAllIn: { label: 'All-in before the flop', help: 'Shoves and calls of shoves' },
  postflop: { label: 'After the flop, no showdown', help: 'Pots won by betting, or folded on a later street' },
  showdown: { label: 'Showdowns', help: 'Hands that reached showdown after the flop' },
};

export interface HandFacts {
  hand: ParsedHand;
  position: Position;
  stackBb: number;
  cls: string;
  net: number; // chips (cash: cents), after any EV cashout
  netBb: number;
  evNetBb: number; // netBb with all-in luck taken out: the all-in equity instead of the result
  rake: number; // hero's share of the rake, by what hero put in (cash)
  potBb: number;
  busted: boolean; // tournaments: out; cash: lost the whole stack
  endStack: number; // hero's chips after the hand
  ended: HandEnd;
  decided: boolean; // hero had a preflop decision
  vpip: boolean;
  pfr: boolean;
  firstIn: boolean;
  openLimp: boolean;
  steal: { opportunity: boolean; taken: boolean };
  threeBet: { opportunity: boolean; taken: boolean };
  foldTo3Bet: { opportunity: boolean; taken: boolean };
  bbVsSteal: { opportunity: boolean; folded: boolean };
  shortRaiseFold: { opportunity: boolean; taken: boolean };
  sawFlop: boolean;
  cbet: { opportunity: boolean; taken: boolean };
  showdown: boolean;
  wonShowdown: boolean;
  shove?: ShoveCheck;
  allIn?: AllInCheck;
}

// Approximate open-shove ranges (share of all hands) with antes, chip EV, no ICM or bounties.
// Rows are effective stacks in big blinds; columns are players left to act (1 = SB ... 7 = UTG at 8-max).
const CHART_BB = [1.5, 3, 5, 8, 10, 12, 15, 20];
const CHART: number[][] = [
  [1, 1, 1, 1, 1, 1, 1],
  [1, 0.95, 0.85, 0.78, 0.72, 0.66, 0.6],
  [0.95, 0.8, 0.66, 0.57, 0.5, 0.45, 0.4],
  [0.75, 0.56, 0.44, 0.36, 0.31, 0.27, 0.24],
  [0.62, 0.46, 0.35, 0.28, 0.24, 0.21, 0.19],
  [0.55, 0.39, 0.29, 0.23, 0.19, 0.17, 0.15],
  [0.46, 0.31, 0.22, 0.17, 0.14, 0.12, 0.11],
  [0.36, 0.22, 0.15, 0.11, 0.09, 0.08, 0.07],
];
export function shoveRange(effectiveBb: number, behind: number): number {
  const column = Math.min(7, Math.max(1, behind)) - 1;
  if (effectiveBb <= CHART_BB[0]) return CHART[0][column];
  if (effectiveBb >= CHART_BB[CHART_BB.length - 1]) return CHART[CHART.length - 1][column];
  const row = CHART_BB.findIndex(bb => bb >= effectiveBb);
  const [lowBb, highBb] = [CHART_BB[row - 1], CHART_BB[row]];
  const t = (effectiveBb - lowBb) / (highBb - lowBb);
  return CHART[row - 1][column] + (CHART[row][column] - CHART[row - 1][column]) * t;
}
const margin = (chart: number) => Math.max(0.04, chart * 0.25);

const hashSeed = (text: string) => { let h = 2166136261; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return h >>> 0; };
const equityCache = new Map<string, AllInCheck | null>();

function allInCheck(hand: ParsedHand, contrib: Record<string, number>, folded: Set<string>): AllInCheck | undefined {
  if (equityCache.has(hand.id)) return equityCache.get(hand.id) ?? undefined;
  const compute = (): AllInCheck | null => {
    const live = hand.seats.filter(s => !folded.has(s.name) && (contrib[s.name] || 0) > 0);
    const hero = live.find(s => s.hero);
    if (!hero || live.length < 2 || live.some(s => s.cards?.length !== 2)) return null;
    const anyAllIn = live.some(s => (contrib[s.name] || 0) >= s.stack);
    if (!anyAllIn) return null;
    // When hero is all-in, judge the moment hero's chips went in: betting between others after
    // that is a side pot hero can't win. Otherwise, the end of the betting.
    const heroAllIn = (contrib.Hero || 0) >= hero.stack;
    const deciding = heroAllIn ? hand.actions.filter(a => a.player === 'Hero') : hand.actions;
    const street = (deciding.length ? Math.max(...deciding.map(a => a.street)) : 0) as Street;
    const boardKnown = street === 0 ? 0 : street + 2;
    if (hand.board.length < boardKnown) return null;
    const board = hand.board.slice(0, boardKnown).map(parseCard);
    const players = hand.seats.filter(s => (contrib[s.name] || 0) > 0).map(s => ({
      name: s.name,
      cards: !folded.has(s.name) && s.cards?.length === 2 ? s.cards.map(parseCard) : [],
      contributed: contrib[s.name] || 0,
      live: !folded.has(s.name),
    }));
    const expected = potEquity(players, board, { samples: 3000, seed: hashSeed(hand.id) });
    const heroIndex = players.findIndex(p => p.name === 'Hero');
    const heroIn = contrib.Hero || 0;
    const eligible = players.reduce((sum, p) => sum + Math.min(p.contributed, heroIn), 0);
    // Cash pots are raked: compare with the share hero could expect after rake. An EV cashout
    // payment or receipt is part of what hero got back.
    const afterRake = hand.totalPot ? (hand.totalPot - hand.rake) / hand.totalPot : 1;
    return {
      heroAllIn,
      street,
      equity: eligible ? expected[heroIndex] / eligible : 0,
      expected: expected[heroIndex] * afterRake,
      actual: (hand.collected.Hero || 0) + (hand.cashout.Hero || 0),
      eligible,
    };
  };
  let result: AllInCheck | null = null;
  try { result = compute(); } catch { result = null; }
  equityCache.set(hand.id, result);
  return result ?? undefined;
}

export function handFacts(hand: ParsedHand): HandFacts | null {
  const hero = hand.seats.find(s => s.hero);
  if (!hero || hand.heroCards?.length !== 2 || !hand.bb) return null;
  const contrib = contributions(hand);
  const heroIn = contrib.Hero || 0;
  const net = playerNet(hand, 'Hero', contrib);
  const cash = hand.game === 'cash';
  const folded = new Set(hand.actions.filter(a => a.type === 'fold').map(a => a.player));
  const cls = handClass(hand.heroCards.map(parseCard));

  const pre = hand.actions.filter(a => a.street === 0);
  const firstIndex = pre.findIndex(a => a.player === 'Hero');
  const before = firstIndex < 0 ? [] : pre.slice(0, firstIndex);
  const firstRaise = before.findIndex(a => a.type === 'raise' || a.type === 'bet');
  const limpsBefore = before.filter((a, i) => a.type === 'call' && (firstRaise < 0 || i < firstRaise)).length;
  const raisesBefore = before.filter(a => a.type === 'raise' || a.type === 'bet').length;
  const callsBefore = before.filter(a => a.type === 'call').length;
  const heroPre = pre.filter(a => a.player === 'Hero');
  const first = heroPre[0];
  const decided = Boolean(first);
  const vpip = heroPre.some(a => a.type === 'call' || a.type === 'raise');
  const pfr = heroPre.some(a => a.type === 'raise');
  const firstIn = decided && raisesBefore === 0 && limpsBefore === 0 && hero.position !== 'BB';
  const rfi = firstIn && first.type === 'raise';
  const positionOf = (name: string) => hand.seats.find(s => s.name === name)?.position;

  // A raise after hero's open, and hero's answer to it.
  const reraiseIndex = rfi ? pre.findIndex((a, i) => i > firstIndex && a.player !== 'Hero' && a.type === 'raise') : -1;
  const answer = reraiseIndex >= 0 ? pre.slice(reraiseIndex + 1).find(a => a.player === 'Hero') : undefined;

  const raiser = before.find(a => a.type === 'raise');
  const bbVsSteal = hero.position === 'BB' && decided && raisesBefore === 1 && callsBefore === 0 && Boolean(raiser && STEAL_SEATS.includes(positionOf(raiser.player) as Position));
  const stackBb = hero.stack / hand.bb;

  // Who is left to act behind hero, and how deep the shortest relevant stack is.
  const heroOrder = POSITION_ORDER.indexOf(hero.position);
  const behindSeats = hand.seats.filter(s => !s.hero && POSITION_ORDER.indexOf(s.position) > heroOrder);
  const effectiveBb = Math.min(hero.stack, Math.max(0, ...behindSeats.map(s => s.stack))) / hand.bb;
  let shove: ShoveCheck | undefined;
  if (!cash && firstIn && behindSeats.length && effectiveBb <= 20) {
    const chart = shoveRange(effectiveBb, behindSeats.length);
    const percentile = SHOVE_PERCENTILE[cls] ?? 1;
    const action: ShoveCheck['action'] = first.type === 'raise' ? (first.allIn || (contrib.Hero || 0) >= hero.stack ? 'shove' : 'raise') : first.type === 'call' ? 'limp' : 'fold';
    let verdict: ShoveCheck['verdict'] = 'ok';
    if (action === 'shove' && percentile > chart + margin(chart)) verdict = 'loose';
    if (action === 'fold' && effectiveBb <= 15 && percentile < chart - margin(chart)) verdict = 'tight';
    shove = { action, effectiveBb, behind: behindSeats.length, percentile, chart, verdict };
  }

  // Postflop: leave out hands where hero was all-in before the flop.
  const allInPreflop = pre.some(a => a.player === 'Hero' && a.allIn) || (heroIn >= hero.stack && !hand.actions.some(a => a.street > 0 && a.player === 'Hero'));
  const sawFlop = hand.board.length >= 3 && !pre.some(a => a.player === 'Hero' && a.type === 'fold') && !allInPreflop;
  const lastPreRaiser = [...pre].reverse().find(a => a.type === 'raise')?.player;
  const flop = hand.actions.filter(a => a.street === 1);
  const heroFlopIndex = flop.findIndex(a => a.player === 'Hero');
  const cbetOpportunity = sawFlop && lastPreRaiser === 'Hero' && heroFlopIndex >= 0 && !flop.slice(0, heroFlopIndex).some(a => a.type === 'bet' || a.type === 'raise');
  const liveAtEnd = hand.seats.filter(s => !folded.has(s.name) && (contrib[s.name] || 0) > 0);
  const showdown = sawFlop && !folded.has('Hero') && liveAtEnd.length >= 2;

  const allIn = allInCheck(hand, contrib, folded);
  const shortRaise = !cash && rfi && !first.allIn && stackBb <= 15;
  return {
    hand,
    position: hero.position,
    stackBb,
    cls,
    net,
    netBb: net / hand.bb,
    evNetBb: (net + (allIn ? allIn.expected - allIn.actual : 0)) / hand.bb,
    rake: hand.totalPot && hand.rake ? (hand.rake * heroIn) / hand.totalPot : 0,
    potBb: hand.totalPot / hand.bb,
    busted: hero.stack + net <= 0,
    endStack: Math.max(0, hero.stack + net),
    ended: allInPreflop && !folded.has('Hero') ? 'preflopAllIn' : sawFlop ? (showdown ? 'showdown' : 'postflop') : 'preflop',
    decided,
    vpip,
    pfr,
    firstIn,
    openLimp: firstIn && first.type === 'call',
    steal: { opportunity: firstIn && STEAL_SEATS.includes(hero.position), taken: rfi && STEAL_SEATS.includes(hero.position) },
    threeBet: { opportunity: decided && raisesBefore === 1, taken: decided && raisesBefore === 1 && first.type === 'raise' },
    foldTo3Bet: { opportunity: Boolean(answer), taken: answer?.type === 'fold' },
    bbVsSteal: { opportunity: bbVsSteal, folded: bbVsSteal && first.type === 'fold' },
    shortRaiseFold: { opportunity: shortRaise, taken: shortRaise && heroPre.some(a => a.type === 'fold') },
    sawFlop,
    cbet: { opportunity: cbetOpportunity, taken: cbetOpportunity && flop[heroFlopIndex].type === 'bet' },
    showdown,
    wonShowdown: showdown && (hand.collected.Hero || 0) > 0,
    shove,
    allIn,
  };
}

export interface HabitRow {
  id: string;
  label: string;
  value?: number;
  sample: number;
  low: number;
  high: number;
  help: string;
  status: 'ok' | 'low' | 'high' | 'few';
}

export interface SplitRow { key: string; label: string; hands: number; vpip?: number; pfr?: number; threeBet?: number; bbPer100?: number }

export interface HandInsight { tone: 'good' | 'bad' | 'neutral'; title: string; detail: string }

export interface HandAnalysis {
  game: HandGame;
  hands: number;
  tournaments: number; // cash: table sessions
  facts: HandFacts[];
  netBb: number;
  bbPer100?: number;
  evBbPer100?: number;
  net: number; // chips (cash: cents)
  rake: number; // cash: hero's share of the rake, in cents
  habits: HabitRow[];
  byPosition: SplitRow[];
  byStack: SplitRow[];
  allIns: { count: number; expected: number; actual: number; aheadCount: number; heroAllIns: number; luckBb: number };
  shoves: { checked: number; loose: HandFacts[]; tight: HandFacts[] };
  busts: { count: number; behind: number; ahead: number; coinflip: number };
  whereChips: { key: HandEnd; label: string; help: string; hands: number; netBb: number }[];
  insights: HandInsight[];
}

const MIN_SAMPLE = 20;
type StackBucket = { key: string; label: string; test: (bb: number) => boolean };
const STACK_BUCKETS: Record<HandGame, StackBucket[]> = {
  mtt: [
    { key: 'deep', label: '40+ bb', test: bb => bb >= 40 },
    { key: 'mid', label: '20–40 bb', test: bb => bb >= 20 && bb < 40 },
    { key: 'short', label: '10–20 bb', test: bb => bb >= 10 && bb < 20 },
    { key: 'push', label: 'Under 10 bb', test: bb => bb < 10 },
  ],
  cash: [
    { key: 'deep', label: '150+ bb', test: bb => bb >= 150 },
    { key: 'full', label: '100–150 bb', test: bb => bb >= 100 && bb < 150 },
    { key: 'mid', label: '50–100 bb', test: bb => bb >= 50 && bb < 100 },
    { key: 'short', label: 'Under 50 bb', test: bb => bb < 50 },
  ],
};

// Typical ranges for winning low-stakes players: 8-max tournaments with antes, and 6-max cash
// (no antes, so less blind stealing and wider big-blind folds than in tournaments). Rough guides.
type Range = [number, number];
const RANGES: Record<HandGame, Record<string, Range>> = {
  mtt: { vpip: [0.18, 0.27], pfr: [0.14, 0.22], openLimp: [0, 0.05], steal: [0.35, 0.6], threeBet: [0.06, 0.11], foldTo3Bet: [0.4, 0.62], bbFold: [0.3, 0.55], cbet: [0.45, 0.72], wtsd: [0.24, 0.33], wsd: [0.48, 1] },
  cash: { vpip: [0.21, 0.29], pfr: [0.17, 0.24], openLimp: [0, 0.03], steal: [0.35, 0.55], threeBet: [0.06, 0.12], foldTo3Bet: [0.4, 0.6], bbFold: [0.35, 0.55], cbet: [0.45, 0.7], wtsd: [0.24, 0.32], wsd: [0.48, 1] },
};
export const habitRange = (game: HandGame, id: string): Range => RANGES[game][id];

function split(facts: HandFacts[], key: string, label: string): SplitRow {
  const decided = facts.filter(f => f.decided);
  const threeBet = ratio();
  facts.forEach(f => add(threeBet, f.threeBet.opportunity, f.threeBet.taken));
  const net = facts.reduce((sum, f) => sum + f.netBb, 0);
  return {
    key,
    label,
    hands: facts.length,
    vpip: decided.length ? decided.filter(f => f.vpip).length / decided.length : undefined,
    pfr: decided.length ? decided.filter(f => f.pfr).length / decided.length : undefined,
    threeBet: rate(threeBet),
    bbPer100: facts.length ? (net / facts.length) * 100 : undefined,
  };
}

const pctText = (value: number) => `${Math.round(value * 100)}%`;
const bbText = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(Math.abs(value) < 10 ? 1 : 0)} bb`;

export function analyzeHands(hands: ParsedHand[], game: HandGame = hands[0]?.game || 'mtt'): HandAnalysis {
  const cash = game === 'cash';
  const facts = hands.map(handFacts).filter((f): f is HandFacts => Boolean(f)).sort((a, b) => a.hand.playedAt.localeCompare(b.hand.playedAt) || a.hand.id.localeCompare(b.hand.id));
  const decided = facts.filter(f => f.decided);
  const ratios = {
    vpip: { n: decided.filter(f => f.vpip).length, d: decided.length },
    pfr: { n: decided.filter(f => f.pfr).length, d: decided.length },
    openLimp: ratio(), steal: ratio(), threeBet: ratio(), foldTo3Bet: ratio(), bbFold: ratio(), cbet: ratio(), wtsd: ratio(), wsd: ratio(), raiseFold: ratio(),
  };
  for (const f of facts) {
    add(ratios.openLimp, f.firstIn, f.openLimp);
    add(ratios.steal, f.steal.opportunity, f.steal.taken);
    add(ratios.threeBet, f.threeBet.opportunity, f.threeBet.taken);
    add(ratios.foldTo3Bet, f.foldTo3Bet.opportunity, f.foldTo3Bet.taken);
    add(ratios.bbFold, f.bbVsSteal.opportunity, f.bbVsSteal.folded);
    add(ratios.cbet, f.cbet.opportunity, f.cbet.taken);
    add(ratios.wtsd, f.sawFlop, f.showdown);
    add(ratios.wsd, f.showdown, f.wonShowdown);
    add(ratios.raiseFold, f.shortRaiseFold.opportunity, f.shortRaiseFold.taken);
  }

  const habit = (id: string, label: string, r: Ratio, help: string): HabitRow => {
    const [low, high] = RANGES[game][id];
    const value = rate(r);
    const status = r.d < MIN_SAMPLE || value === undefined ? 'few' : value < low ? 'low' : value > high ? 'high' : 'ok';
    return { id, label, value, sample: r.d, low, high, help, status };
  };
  const habits = [
    habit('vpip', 'Play a hand (VPIP)', ratios.vpip, 'Share of hands where you put chips in by choice.'),
    habit('pfr', 'Raise first (PFR)', ratios.pfr, 'Share of hands you raised before the flop.'),
    habit('openLimp', 'Open limp', ratios.openLimp, 'Calling the big blind when folded to you, instead of raising or folding.'),
    habit('steal', 'Steal from CO/BTN/SB', ratios.steal, cash ? 'Raising when folded to you late, to take the blinds.' : 'Raising when folded to you late, to take the blinds and antes.'),
    habit('threeBet', '3-bet', ratios.threeBet, 'Re-raising a single raise.'),
    habit('foldTo3Bet', 'Fold to a 3-bet', ratios.foldTo3Bet, 'Folding after you raised and someone re-raised.'),
    habit('bbFold', 'BB fold vs a steal', ratios.bbFold, 'Folding your big blind to a late-position raise.'),
    habit('cbet', 'Flop c-bet', ratios.cbet, 'Betting the flop after raising preflop, when checked to.'),
    habit('wtsd', 'Went to showdown', ratios.wtsd, 'Of flops you saw (not all-in preflop), how often you reached showdown.'),
    habit('wsd', 'Won at showdown', ratios.wsd, 'Of showdowns you reached, how often you won chips.'),
  ];

  const byPosition = POSITION_ORDER.map(position => split(facts.filter(f => f.position === position), position, position)).filter(row => row.hands > 0);
  const byStack = STACK_BUCKETS[game].map(bucket => split(facts.filter(f => bucket.test(f.stackBb)), bucket.key, bucket.label)).filter(row => row.hands > 0);

  const withAllIn = facts.filter(f => f.allIn);
  const allIns = {
    count: withAllIn.length,
    expected: withAllIn.reduce((sum, f) => sum + f.allIn!.expected / f.hand.bb, 0),
    actual: withAllIn.reduce((sum, f) => sum + f.allIn!.actual / f.hand.bb, 0),
    aheadCount: withAllIn.filter(f => f.allIn!.equity > 0.5).length,
    heroAllIns: withAllIn.filter(f => f.allIn!.heroAllIn).length,
    luckBb: 0,
  };
  allIns.luckBb = allIns.actual - allIns.expected;

  const checked = facts.filter(f => f.shove && (f.shove.action === 'shove' || f.shove.action === 'fold'));
  const shoves = { checked: checked.length, loose: checked.filter(f => f.shove!.verdict === 'loose'), tight: checked.filter(f => f.shove!.verdict === 'tight') };

  const bustFacts = facts.filter(f => f.busted);
  const busts = {
    count: bustFacts.length,
    behind: bustFacts.filter(f => f.allIn && f.allIn.equity < 0.4).length,
    ahead: bustFacts.filter(f => f.allIn && f.allIn.equity > 0.6).length,
    coinflip: bustFacts.filter(f => f.allIn && f.allIn.equity >= 0.4 && f.allIn.equity <= 0.6).length,
  };

  const whereChips = (Object.keys(HAND_END_LABELS) as HandEnd[]).map(key => {
    const group = facts.filter(f => f.ended === key);
    return { key, ...HAND_END_LABELS[key], hands: group.length, netBb: group.reduce((sum, f) => sum + f.netBb, 0) };
  });
  const netBb = facts.reduce((sum, f) => sum + f.netBb, 0);
  const evBb = facts.reduce((sum, f) => sum + f.evNetBb, 0);
  const tournaments = cash ? new Set(cashSessionIds(facts.map(f => f.hand)).values()).size : new Set(facts.map(f => f.hand.tournamentId)).size;
  const insights: HandInsight[] = [];
  const byId = Object.fromEntries(habits.map(h => [h.id, h]));
  if (facts.length < 3000) insights.push({ tone: 'neutral', title: `${facts.length.toLocaleString()} hands is an early read`, detail: 'Habits like VPIP and PFR settle after a few thousand hands; 3-bet and showdown numbers need more. Treat these as pointers to check in the hands, not verdicts.' });
  if (allIns.count >= 5) {
    const luck = allIns.luckBb;
    insights.push({
      tone: 'neutral',
      title: Math.abs(luck) < 10 ? 'All-ins ran about as expected' : luck < 0 ? `All-ins ran ${bbText(Math.abs(luck)).replace('+', '')} below expectation` : `All-ins ran ${bbText(luck).replace('+', '')} above expectation`,
      detail: `In ${allIns.count} all-in pots you were ahead when the money went in ${allIns.aheadCount} times. Your equity was worth ${allIns.expected.toFixed(0)} bb; you won ${allIns.actual.toFixed(0)} bb. Luck evens out; the decisions are what to judge.`,
    });
  }
  if (!cash && busts.count >= 3 && busts.behind + busts.ahead + busts.coinflip > 0) {
    insights.push({
      tone: busts.behind > busts.ahead + busts.coinflip ? 'bad' : 'neutral',
      title: `How you busted (${busts.count})`,
      detail: `With cards shown: behind ${busts.behind} times, flips ${busts.coinflip}, ahead and outdrawn ${busts.ahead}.${busts.behind > busts.ahead + busts.coinflip ? ' Most busts were with the worse hand: review those calls and shoves under Key hands.' : ' Mostly flips and bad beats, which is how most tournaments end.'}`,
    });
  }
  const vpip = byId.vpip, pfr = byId.pfr;
  if (vpip.value !== undefined && pfr.value !== undefined && vpip.status !== 'few' && vpip.value - pfr.value > 0.08) {
    insights.push({ tone: 'bad', title: 'Calling more than raising', detail: `You play ${pctText(vpip.value)} of hands but raise ${pctText(pfr.value)}. A gap over 8 points usually means flatting raises and limping: hands that win small pots and lose big ones. Raise or fold more often.` });
  }
  if (byId.openLimp.status === 'high') insights.push({ tone: 'bad', title: `Open-limping ${pctText(byId.openLimp.value!)} when folded to you`, detail: cash ? 'Raising first takes the blinds and the initiative; limping lets the big blind see a cheap flop in position on you less often than you think. Raise or fold.' : 'With antes in play, raising (or shoving short) takes the pot more often. Limping invites the big blind to see a cheap flop.' });
  if (byId.steal.status === 'low') insights.push({ tone: 'bad', title: `Stealing ${pctText(byId.steal.value!)} from late position`, detail: cash ? 'When folded to you in CO, BTN or SB, open wider: winning 6-max players raise around 40-50% there.' : 'When folded to you in CO, BTN or SB, the blinds and antes are worth fighting for. Winning players raise around 40-50% there.' });
  if (byId.threeBet.status === 'low') insights.push({ tone: 'bad', title: `3-betting only ${pctText(byId.threeBet.value!)}`, detail: 'Re-raising strong hands (and some blockers like A5s) builds pots when ahead and takes pots from loose openers. Flatting a lot instead is easy to play against.' });
  if (byId.foldTo3Bet.status === 'high') insights.push({ tone: 'bad', title: `Folding to ${pctText(byId.foldTo3Bet.value!)} of 3-bets`, detail: 'Opponents can re-raise you with anything. Open a little tighter, and continue (call or 4-bet) with more of what you open.' });
  if (byId.foldTo3Bet.status === 'low') insights.push({ tone: 'bad', title: `Folding to only ${pctText(byId.foldTo3Bet.value!)} of 3-bets`, detail: 'Calling re-raises out of position with medium hands costs chips. Fold the weaker part of your opening range.' });
  if (byId.bbFold.status === 'high') insights.push({ tone: 'bad', title: `Folding the big blind ${pctText(byId.bbFold.value!)} of the time to steals`, detail: cash ? 'Against small late-position opens you are closing the action with a good price. Defend wider, mostly by calling.' : 'With a blind and antes in the pot you are getting a good price. Defend wider against late-position raises.' });
  if (byId.wtsd.status === 'high' && byId.wsd.status !== 'few' && (byId.wsd.value ?? 1) < 0.5) insights.push({ tone: 'bad', title: 'Calling down too light', detail: `You reach showdown ${pctText(byId.wtsd.value!)} of the time and win ${pctText(byId.wsd.value!)} of them. Fold more marginal hands to river bets.` });
  if (shoves.checked >= 5) {
    const flagged = shoves.loose.length + shoves.tight.length;
    insights.push(flagged
      ? { tone: 'bad', title: `${flagged} short-stack decision${flagged === 1 ? '' : 's'} off the chart`, detail: `Of ${shoves.checked} times you were first in with 20 bb or less: ${shoves.loose.length} shove${shoves.loose.length === 1 ? '' : 's'} looser than the push/fold chart, ${shoves.tight.length} fold${shoves.tight.length === 1 ? '' : 's'} of a hand the chart shoves. They are listed under Key hands.` }
      : { tone: 'good', title: 'Short-stack shoves follow the chart', detail: `All ${shoves.checked} first-in shove or fold decisions at 20 bb or less are within the push/fold chart.` });
  }
  if (ratios.raiseFold.d >= 5 && ratios.raiseFold.n / ratios.raiseFold.d > 0.2) {
    insights.push({ tone: 'bad', title: `Raise-folding short stacks (${ratios.raiseFold.n} of ${ratios.raiseFold.d})`, detail: 'At 15 bb or less, a raise you then fold to a shove loses a big share of your stack. Shove those hands, or fold them.' });
  }
  const drain = [...whereChips].filter(w => w.hands >= 20).sort((a, b) => a.netBb - b.netBb)[0];
  if (drain && drain.netBb < -50 && drain.key !== 'preflop') {
    insights.push({ tone: 'bad', title: `Most chips lost: ${drain.label.toLowerCase()}`, detail: `${bbText(drain.netBb).replace('+', '')} over ${drain.hands} hands. ${drain.key === 'showdown' ? 'You reach showdown with hands that lose: fold more second-best hands to big bets.' : drain.key === 'postflop' ? 'You put chips in after the flop and then give up: bet with a plan, or check and fold earlier.' : cash ? 'Deep-stacked, getting it in before the flop should be rare: check those hands and the all-in equity on each.' : 'Check your shoves and calls against the push/fold chart and the all-in equity on each hand.'}` });
  }
  const goodHabits = habits.filter(h => h.status === 'ok').map(h => h.label.replace(/ \(.*\)/, '').toLowerCase());
  if (goodHabits.length >= 3) insights.push({ tone: 'good', title: 'In range', detail: `Within the typical range: ${goodHabits.slice(0, 5).join(', ')}.` });

  return {
    game,
    hands: facts.length,
    tournaments,
    facts,
    netBb,
    bbPer100: facts.length ? (netBb / facts.length) * 100 : undefined,
    evBbPer100: facts.length ? (evBb / facts.length) * 100 : undefined,
    net: facts.reduce((sum, f) => sum + f.net, 0),
    rake: facts.reduce((sum, f) => sum + f.rake, 0),
    habits,
    byPosition,
    byStack,
    allIns,
    shoves,
    busts,
    whereChips,
    insights,
  };
}
