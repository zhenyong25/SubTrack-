import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHand } from '../services/ggHandHistory';
import { describeHolding, reviewHand } from '../services/pokerHandReview';

// A GG-format tournament hand. Seats: [seat, name, stack]; body: lines after the blinds.
function makeHand(options: { id: string; button: number; seats: [number, string, number][]; posts: string[]; body: string[] }) {
  const { id, button, seats, posts, body } = options;
  return [
    `Poker Hand #${id}: Tournament #900000001, Test Special $5 Hold'em No Limit - Level10(500/1,000(125)) - 2026/10/28 21:00:00`,
    `Table '7' 8-max Seat #${button} is the button`,
    ...seats.map(([seat, name, stack]) => `Seat ${seat}: ${name} (${stack.toLocaleString('en-US')} in chips)`),
    ...posts,
    '*** HOLE CARDS ***',
    ...body,
  ].join('\n');
}
const NAMES = ['aaa1', 'bbb2', 'Hero', 'ccc3', 'ddd4', 'eee5'];
const SIX = (heroStack = 20000, others = 20000): [number, string, number][] => NAMES.map((name, i) => [i + 1, name, name === 'Hero' ? heroStack : others]);
const ANTES = NAMES.map(name => `${name}: posts the ante 125`);
const end = (winner: string, pot: string) => ['*** SHOWDOWN ***', `${winner} collected ${pot} from pot`, '*** SUMMARY ***', `Total pot ${pot} | Rake 0 | Jackpot 0 | Bingo 0 | Fortune 0 | Tax 0`];
const review = (text: string) => {
  const hand = parseHand(text);
  assert.ok(hand);
  const result = reviewHand(hand);
  assert.ok(result);
  return result;
};
const brief = (r: ReturnType<typeof review>) => r.decisions.map(d => `${d.street}:${d.action.type}:${d.verdict}:${d.title}`);

export const HANDS = {
  // Button seat 6: SB aaa1, BB bbb2, Hero UTG, ccc3 HJ, ddd4 CO, eee5 BTN.
  openAndBet: makeHand({ id: 'TM1', button: 6, seats: SIX(), posts: [...ANTES, 'aaa1: posts small blind 500', 'bbb2: posts big blind 1,000'], body: [
    'Dealt to Hero [Ah Kd]', 'Hero: raises 1,000 to 2,000', 'ccc3: folds', 'ddd4: folds', 'eee5: folds', 'aaa1: folds', 'bbb2: calls 1,000',
    '*** FLOP *** [Ks 7d 2c]', 'bbb2: checks', 'Hero: bets 1,500', 'bbb2: folds', 'Uncalled bet (1,500) returned to Hero', ...end('Hero', '5,250')] }),
  // Hero UTG opens 72o.
  looseOpen: makeHand({ id: 'TM4', button: 6, seats: SIX(), posts: [...ANTES, 'aaa1: posts small blind 500', 'bbb2: posts big blind 1,000'], body: [
    'Dealt to Hero [7h 2d]', 'Hero: raises 1,000 to 2,000', 'ccc3: folds', 'ddd4: folds', 'eee5: folds', 'aaa1: folds', 'bbb2: folds', 'Uncalled bet (1,000) returned to Hero', ...end('Hero', '3,250')] }),
  // Folded to hero in the SB with A9s at 6 bb: a chart shove, so folding is a mistake.
  missedShove: makeHand({ id: 'TM3', button: 2, seats: SIX(6000), posts: [...ANTES, 'Hero: posts small blind 500', 'ccc3: posts big blind 1,000'], body: [
    'Dealt to Hero [As 9s]', 'ddd4: folds', 'eee5: folds', 'aaa1: folds', 'bbb2: folds', 'Hero: folds', 'Uncalled bet (500) returned to ccc3', ...end('ccc3', '1,750')] }),
  // Hero BB, CO (ddd4) shoves 10 bb; hero calls with 7-2 offsuit: not the odds.
  badCall: makeHand({ id: 'TM5', button: 6, seats: SIX(20000, 10000), posts: [...ANTES, 'aaa1: posts small blind 500', 'Hero: posts big blind 1,000'], body: [
    'Dealt to Hero [7c 2d]', 'ccc3: folds', 'ddd4: raises 8,875 to 9,875 and is all-in', 'eee5: folds', 'aaa1: folds', 'Hero: calls 8,875',
    'ddd4: shows [Ad Jc]', '*** FLOP *** [2h 7s Kd]', '*** TURN *** [2h 7s Kd] [9s]', '*** RIVER *** [2h 7s Kd 9s] [3d]', ...end('Hero', '20,500')] }),
  // Flop: hero (BTN... here HJ ccc3 opens, hero calls in BB) folds a nut flush draw + overcards to a tiny bet.
  badFold: makeHand({ id: 'TM6', button: 6, seats: SIX(), posts: [...ANTES, 'aaa1: posts small blind 500', 'Hero: posts big blind 1,000'], body: [
    'Dealt to Hero [Ah Qh]', 'bbb2: folds', 'ccc3: raises 1,000 to 2,000', 'ddd4: folds', 'eee5: folds', 'aaa1: folds', 'Hero: calls 1,000',
    '*** FLOP *** [Jh 6h 2c]', 'Hero: checks', 'ccc3: bets 800', 'Hero: folds', 'Uncalled bet (800) returned to ccc3', ...end('ccc3', '5,250')] }),
  // River: hero has the nuts and checks it back heads-up.
  checkedNuts: makeHand({ id: 'TM7', button: 6, seats: SIX(), posts: [...ANTES, 'aaa1: posts small blind 500', 'bbb2: posts big blind 1,000'], body: [
    'Dealt to Hero [Ah Kh]', 'Hero: raises 1,000 to 2,000', 'ccc3: folds', 'ddd4: folds', 'eee5: folds', 'aaa1: folds', 'bbb2: calls 1,000',
    '*** FLOP *** [Qh Jh 2c]', 'bbb2: checks', 'Hero: bets 1,500', 'bbb2: calls 1,500',
    '*** TURN *** [Qh Jh 2c] [Th]', 'bbb2: checks', 'Hero: checks',
    '*** RIVER *** [Qh Jh 2c Th] [3d]', 'bbb2: checks', 'Hero: checks', ...end('Hero', '8,250')] }),
};

test('preflop: a standard open, a loose open and a missed shove', () => {
  const open = review(HANDS.openAndBet);
  assert.equal(open.decisions[0].verdict, 'good');
  assert.equal(open.decisions[0].title, 'Standard open');
  assert.equal(review(HANDS.looseOpen).decisions[0].verdict, 'mistake');
  const shove = review(HANDS.missedShove);
  assert.deepEqual(brief(shove), ['0:fold:mistake:Missed shove']);
  assert.match(shove.decisions[0].detail, /push\/fold chart/);
});

test('preflop all-in call uses pot odds against the shover\'s range', () => {
  const [call] = review(HANDS.badCall).decisions;
  assert.equal(call.verdict, 'mistake');
  assert.ok(call.needed! > 0.35 && call.needed! < 0.45, `needed ${call.needed}`);
  assert.ok(call.equity! < 0.32, `equity ${call.equity}`);
  assert.match(call.versus!, /shove \(about top/);
});

test('postflop: value bet, a fold with the odds, and checking the nuts', () => {
  const bet = review(HANDS.openAndBet).decisions[1];
  assert.equal(bet.verdict, 'good');
  assert.equal(bet.holding, 'Top pair');
  assert.ok(Math.abs(bet.sizePct! - 1500 / 5250) < 1e-9);
  const fold = review(HANDS.badFold).decisions.at(-1)!;
  assert.equal(fold.verdict, 'mistake');
  assert.match(fold.holding!, /flush draw/);
  assert.ok(fold.needed! < 0.15 && fold.equity! > 0.4);
  const nuts = review(HANDS.checkedNuts);
  assert.equal(nuts.decisions.at(-1)!.title, 'Missed value?');
  assert.equal(nuts.decisions.at(-1)!.holding, 'Straight flush');
  assert.ok(nuts.decisions.some(d => d.street === 2 && d.title === 'Slow-played'));
});

test('holding names', () => {
  assert.equal(describeHolding(['Ah', 'Kd'], ['Ks', '7d', '2c']), 'Top pair');
  assert.equal(describeHolding(['Qs', 'Qd'], ['Js', '7d', '2c']), 'Overpair');
  assert.equal(describeHolding(['7s', '7d'], ['7h', 'Kd', '2c']), 'Set');
  assert.equal(describeHolding(['Ah', '5h'], ['Kh', '7h', '2c']), 'High card, flush draw');
  assert.equal(describeHolding(['9s', '8d'], ['Th', '7d', '2c']), 'High card, straight draw');
  assert.equal(describeHolding(['As', 'Qd'], ['5h', '5d', '2c', '2s', '9h']), 'Two pair on the board');
});
