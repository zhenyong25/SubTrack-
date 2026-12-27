import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cashSessionIds, contributions, parseHand, planHandImport, playerNet, splitHands } from '../services/ggHandHistory';
import { cashResults, handSessionRecords, isHandSession, planSessionSync, reconcileCash, stableUuid } from '../services/pokerCashAnalysis';
import { storedFromRaw } from '../services/pokerHandCodec';
import { evaluate, handClass, parseCard, potEquity, SHOVE_ORDER, SHOVE_PERCENTILE } from '../services/pokerHandEval';
import { analyzeHands, handFacts, shoveRange } from '../services/pokerHandAnalysis';

const cards = (text: string) => text.split(' ').map(parseCard);

// A GG-format hand. Seats: [seat, name, stack]; body: lines after the blinds are posted.
function makeHand(options: { id: string; tournament?: string; level?: string; time?: string; button: number; seats: [number, string, number][]; posts: string[]; body: string[] }) {
  const { id, tournament = '900000001', level = 'Level10(500/1,000(125))', time = '2026/10/28 21:00:00', button, seats, posts, body } = options;
  return [
    `Poker Hand #${id}: Tournament #${tournament}, Test Special $5 Hold'em No Limit - ${level} - ${time}`,
    `Table '7' 8-max Seat #${button} is the button`,
    ...seats.map(([seat, name, stack]) => `Seat ${seat}: ${name} (${stack.toLocaleString('en-US')} in chips)`),
    ...posts,
    '*** HOLE CARDS ***',
    ...body,
  ].join('\n');
}

const SIX = (heroStack = 20000): [number, string, number][] => [[1, 'aaa1', 20000], [2, 'bbb2', 20000], [3, 'Hero', heroStack], [4, 'ccc3', 20000], [5, 'ddd4', 20000], [6, 'eee5', 20000]];
const ANTES = ['aaa1', 'bbb2', 'Hero', 'ccc3', 'ddd4', 'eee5'].map(name => `${name}: posts the ante 125`);

// Button seat 6: SB aaa1, BB bbb2, Hero UTG, ccc3 HJ, ddd4 CO, eee5 BTN.
const heroOpensAndWins = makeHand({
  id: 'TM1', button: 6, seats: SIX(), posts: [...ANTES, 'aaa1: posts small blind 500', 'bbb2: posts big blind 1,000'],
  body: [
    'Dealt to aaa1 ', 'Dealt to bbb2 ', 'Dealt to Hero [Ah Kd]', 'Dealt to ccc3 ', 'Dealt to ddd4 ', 'Dealt to eee5 ',
    'Hero: raises 1,000 to 2,000', 'ccc3: folds', 'ddd4: folds', 'eee5: folds', 'aaa1: folds', 'bbb2: calls 1,000',
    '*** FLOP *** [Ks 7d 2c]', 'bbb2: checks', 'Hero: bets 1,500', 'bbb2: folds', 'Uncalled bet (1,500) returned to Hero',
    '*** SHOWDOWN ***', 'Hero collected 5,250 from pot', '*** SUMMARY ***', 'Total pot 5,250 | Rake 0 | Jackpot 0 | Bingo 0 | Fortune 0 | Tax 0', 'Board [Ks 7d 2c]',
    'Seat 3: Hero won (5,250)',
  ],
});

// Hero (BTN, 8,000 = 8 bb) shoves AA, BB calls with KK and wins: hero busts with ~82% equity.
const heroBustsWithAces = makeHand({
  id: 'TM2', time: '2026/10/28 21:05:00', button: 3, seats: SIX(8000), posts: [...ANTES, 'ccc3: posts small blind 500', 'ddd4: posts big blind 1,000'],
  body: [
    'Dealt to Hero [Ac Ad]',
    'eee5: folds', 'aaa1: folds', 'bbb2: folds', 'Hero: raises 6,875 to 7,875 and is all-in', 'ccc3: folds', 'ddd4: calls 6,875',
    'Hero: shows [Ac Ad]', 'ddd4: shows [Kh Ks]',
    '*** FLOP *** [2h 7c Kd]', '*** TURN *** [2h 7c Kd] [9s]', '*** RIVER *** [2h 7c Kd 9s] [3d]',
    '*** SHOWDOWN ***', 'ddd4 collected 17,000 from pot', '*** SUMMARY ***', 'Total pot 17,000 | Rake 0 | Jackpot 0 | Bingo 0 | Fortune 0 | Tax 0', 'Board [2h 7c Kd 9s 3d]',
    'Seat 3: Hero (button) showed [Ac Ad] and lost with a pair of Aces',
    'Seat 5: ddd4 (big blind) showed [Kh Ks] and won (17,000) with three of a kind, Kings',
  ],
});

// Folded to hero in the SB with A9s at 6 bb: the chart shoves this, so a fold is flagged.
const heroFoldsShove = makeHand({
  id: 'TM3', time: '2026/10/28 21:10:00', button: 2, seats: SIX(6000), posts: [...ANTES, 'Hero: posts small blind 500', 'ccc3: posts big blind 1,000'],
  body: [
    'Dealt to Hero [As 9s]',
    'ddd4: folds', 'eee5: folds', 'aaa1: folds', 'bbb2: folds', 'Hero: folds', 'Uncalled bet (500) returned to ccc3',
    '*** SHOWDOWN ***', 'ccc3 collected 1,750 from pot', '*** SUMMARY ***', 'Total pot 1,750 | Rake 0 | Jackpot 0 | Bingo 0 | Fortune 0 | Tax 0',
  ],
});

test('evaluator ranks hand categories and kickers', () => {
  const score = (text: string) => evaluate(cards(text));
  assert.ok(score('Ah Kh Qh Jh Th 2c 3d') > score('9s 9h 9d 9c Ah 2c 3d'), 'royal flush beats quads');
  assert.ok(score('9s 9h 9d Ac Ah 2c 3d') > score('2h 5h 7h 9h Jh Ac Kd'), 'full house beats flush');
  assert.ok(score('Ah 2c 3d 4s 5h 9c Jd') > score('Ah Ac Ad Ks Qh 9c 2d'), 'wheel straight beats trips');
  assert.ok(score('6h 2c 3d 4s 5h 9c Jd') > score('Ah 2c 3d 4s 5h 9c Jd'), 'six-high straight beats the wheel');
  assert.ok(score('Ah Ac Kd 7s 6h 3c 2d') > score('Ah Ac Qd 7s 6h 3c 2d'), 'kicker decides a pair');
  assert.equal(score('Ah Ac Kd Ks 6h 6c 2d'), score('Ah Ac Kd Ks 6h 3c 2d'), 'two pair plays one kicker');
});

test('pot equity: exact on the river, sampled preflop, side pots', () => {
  const river = potEquity([{ cards: cards('Ah Kh'), contributed: 100, live: true }, { cards: cards('Qs Qd'), contributed: 100, live: true }], cards('Qh 7h 2c 3h 9d'));
  assert.deepEqual(river, [200, 0]); // hero's flush beats the set
  const pre = potEquity([{ cards: cards('Ac Ad'), contributed: 100, live: true }, { cards: cards('Kh Ks'), contributed: 100, live: true }], []);
  assert.ok(pre[0] / 200 > 0.78 && pre[0] / 200 < 0.86, `AA vs KK ~82%, got ${pre[0] / 200}`);
  // Short stack (50) can only win the main pot: 50 x 3 plus 20 dead = 170 at most.
  const side = potEquity([
    { cards: cards('Ac Ad'), contributed: 50, live: true },
    { cards: cards('Kh Ks'), contributed: 200, live: true },
    { cards: cards('Qh Qs'), contributed: 200, live: true },
    { cards: [], contributed: 20, live: false },
  ], cards('2c 7d 9s Jh 3c'));
  assert.deepEqual(side, [170, 300, 0, 0]);
});

test('hand classes and the shove order', () => {
  assert.equal(handClass(cards('Kd Ah')), 'AKo');
  assert.equal(handClass(cards('9s Ts')), 'T9s');
  assert.equal(handClass(cards('7c 7d')), '77');
  assert.equal(SHOVE_ORDER.length, 169);
  assert.equal(new Set(SHOVE_ORDER).size, 169);
  assert.equal(SHOVE_ORDER[0], 'AA');
  assert.ok(SHOVE_PERCENTILE.AA < 0.01 && SHOVE_PERCENTILE[SHOVE_ORDER[168]] === 1);
  assert.ok(SHOVE_PERCENTILE.AKs < SHOVE_PERCENTILE.K9o && SHOVE_PERCENTILE['22'] < SHOVE_PERCENTILE['72o']);
  assert.ok(shoveRange(10, 1) > shoveRange(10, 7), 'the SB shoves wider than UTG');
  assert.ok(shoveRange(8, 3) > shoveRange(15, 3), 'shorter stacks shove wider');
});

test('parses a GG hand: positions, amounts, pot', () => {
  const hand = parseHand(heroOpensAndWins)!;
  assert.equal(hand.id, 'TM1');
  assert.equal(hand.tournamentId, '900000001');
  assert.equal(hand.tournamentName, 'Test Special $5');
  assert.deepEqual([hand.sb, hand.bb, hand.ante, hand.level], [500, 1000, 125, 10]);
  assert.equal(hand.playedAt, '2026-10-28T21:00:00');
  assert.deepEqual(hand.seats.map(s => s.position), ['SB', 'BB', 'UTG', 'HJ', 'CO', 'BTN']);
  assert.deepEqual(hand.heroCards, ['Ah', 'Kd']);
  assert.deepEqual(hand.board, ['Ks', '7d', '2c']);
  const raise = hand.actions.find(a => a.player === 'Hero' && a.type === 'raise')!;
  assert.deepEqual([raise.amount, raise.to], [2000, 2000]);
  assert.equal(hand.actions.find(a => a.player === 'bbb2' && a.type === 'call')!.amount, 1000);
  const contrib = contributions(hand);
  assert.equal(contrib.Hero, 125 + 2000); // the flop bet was returned
  assert.equal(contrib.bbb2, 125 + 1000 + 1000);
  assert.equal(Object.values(contrib).reduce((a, b) => a + b, 0), hand.totalPot);
});

test('import plan: splits files, skips repeats and non-hand files', () => {
  const file = `${heroBustsWithAces}\n\n\n${heroOpensAndWins}\n`;
  assert.equal(splitHands(file).length, 2);
  const plan = planHandImport([
    { name: 'a.txt', text: file.replace(/\n/g, '\r\n') },
    { name: 'b.txt', text: `${heroOpensAndWins}\n\n${heroFoldsShove}` },
    { name: 'summary.txt', text: 'Tournament #1, Test Hold\'em No Limit\nBuy-in: $5\n' },
  ], new Set(['TM3']));
  assert.deepEqual(plan.fresh.map(h => h.id), ['TM1', 'TM2']); // oldest first
  assert.equal(plan.duplicates, 2); // TM1 twice, TM3 already saved
  assert.deepEqual(plan.unreadable, ['summary.txt']);
  assert.deepEqual(plan.tournaments.map(t => [t.id, t.hands]), [['900000001', 2]]);
});

test('hand facts: preflop habits, busts, all-in equity, push/fold', () => {
  const win = handFacts(parseHand(heroOpensAndWins)!)!;
  assert.equal(win.position, 'UTG');
  assert.ok(win.vpip && win.pfr && win.firstIn && !win.openLimp);
  assert.equal(win.netBb, (5250 - 2125) / 1000);
  assert.ok(win.cbet.opportunity && win.cbet.taken);
  assert.ok(win.sawFlop && !win.showdown);

  const bust = handFacts(parseHand(heroBustsWithAces)!)!;
  assert.ok(bust.busted);
  assert.equal(bust.position, 'BTN');
  assert.equal(bust.shove?.action, 'shove');
  assert.equal(bust.shove?.verdict, 'ok');
  assert.ok(bust.allIn && bust.allIn.heroAllIn && bust.allIn.street === 0);
  assert.ok(bust.allIn!.equity > 0.78 && bust.allIn!.equity < 0.86);
  assert.equal(bust.allIn!.actual, 0);

  const fold = handFacts(parseHand(heroFoldsShove)!)!;
  assert.equal(fold.position, 'SB');
  assert.equal(fold.shove?.action, 'fold');
  assert.equal(fold.shove?.verdict, 'tight');
});

test('analysis adds the hands up', () => {
  const analysis = analyzeHands([heroOpensAndWins, heroBustsWithAces, heroFoldsShove].map(text => parseHand(text)!));
  assert.equal(analysis.hands, 3);
  assert.equal(analysis.tournaments, 1);
  assert.equal(analysis.busts.count, 1);
  assert.equal(analysis.allIns.count, 1);
  assert.ok(analysis.allIns.luckBb < -10); // lost a pot AA was ~82% to win
  assert.equal(analysis.shoves.tight.length, 1);
  assert.equal(analysis.habits.find(h => h.id === 'vpip')!.value, 2 / 3);
  assert.deepEqual(analysis.byPosition.map(r => r.key), ['UTG', 'BTN', 'SB']);
  assert.ok(analysis.insights.length > 0);
  // Every hand lands in one "where your chips go" row, and the rows add up to the total.
  assert.equal(analysis.whereChips.reduce((sum, row) => sum + row.hands, 0), 3);
  assert.ok(Math.abs(analysis.whereChips.reduce((sum, row) => sum + row.netBb, 0) - analysis.netBb) < 1e-9);
  assert.deepEqual(analysis.facts.map(f => f.ended), ['postflop', 'preflopAllIn', 'preflop']);
  assert.deepEqual(analysis.facts.map(f => f.endStack), [20000 - 2125 + 5250, 0, 6000 - 625]);
});

test('account copy: hands pack small and unpack unchanged', async () => {
  const { packHands, unpackHands, storedFromRaw } = await import('../services/pokerHandCodec');
  const stored = [heroBustsWithAces, heroOpensAndWins, heroFoldsShove].map(text => storedFromRaw(text)!);
  assert.deepEqual(stored.map(h => [h.id, h.tournamentId, h.playedAt]), [['TM2', '900000001', '2026-10-28T21:05:00'], ['TM1', '900000001', '2026-10-28T21:00:00'], ['TM3', '900000001', '2026-10-28T21:10:00']]);
  const packed = await packHands(stored);
  assert.ok(packed.length < stored.reduce((sum, h) => sum + h.raw.length, 0) / 2, 'compressed to under half');
  const back = await unpackHands(packed);
  assert.deepEqual(back.map(h => h.id), ['TM1', 'TM2', 'TM3']); // oldest first
  assert.deepEqual(back.find(h => h.id === 'TM2')!.raw, stored[0].raw);
  assert.equal(storedFromRaw('not a hand'), null);
});

// Cash games, in GG's format: amounts in dollars, run it twice, EV cashout, straddles, missed blinds.
const cashRunTwice = `Poker Hand #HD9001: Hold'em No Limit ($0.1/$0.25) - 2026/09/29 00:51:18
Table 'NLHRed51' 6-max Seat #1 is the button
Seat 1: p1 ($49.19 in chips)
Seat 2: p2 ($25 in chips)
Seat 3: Hero ($3.64 in chips)
Seat 4: p4 ($46.86 in chips)
Seat 5: p5 ($6.58 in chips)
Seat 6: p6 ($49.04 in chips)
p2: posts small blind $0.1
Hero: posts big blind $0.25
*** HOLE CARDS ***
Dealt to Hero [Jh Kc]
p4: raises $0.25 to $0.5
p5: calls $0.5
p6: folds
p1: folds
p2: folds
Hero: raises $3.14 to $3.64 and is all-in
p4: raises $5.91 to $9.55
p5: folds
Uncalled bet ($5.91) returned to p4
p4: shows [Js Jd]
Hero: shows [Jh Kc]
*** FIRST FLOP *** [6s 8c 5c]
*** FIRST TURN *** [6s 8c 5c] [3c]
*** FIRST RIVER *** [6s 8c 5c 3c] [5s]
*** SECOND FLOP *** [2d Jc 5d]
*** SECOND TURN *** [2d Jc 5d] [7c]
*** SECOND RIVER *** [2d Jc 5d 7c] [3s]
*** FIRST SHOWDOWN ***
p4 collected $3.6 from pot
*** SECOND SHOWDOWN ***
p4 collected $3.59 from pot
*** SUMMARY ***
Total pot $7.88 | Rake $0.44 | Jackpot $0.25 | Bingo $0 | Fortune $0 | Tax $0
Hand was run two times
FIRST Board [6s 8c 5c 3c 5s]
SECOND Board [2d Jc 5d 7c 3s]
Seat 3: Hero (big blind) showed [Jh Kc] and lost with a pair of Fives, and lost with a pair of Jacks`;

const cashCashout = `Poker Hand #HD9002: Hold'em No Limit ($0.1/$0.25) - 2026/09/29 01:20:17
Table 'NLHRed51' 6-max Seat #3 is the button
Seat 1: Hero ($25.7 in chips)
Seat 2: q2 ($25.67 in chips)
Seat 3: q3 ($31.63 in chips)
Seat 4: q4 ($49.05 in chips)
Seat 5: q5 ($6.99 in chips)
q4: posts small blind $0.1
q5: posts big blind $0.25
*** HOLE CARDS ***
Dealt to Hero [Qs Qd]
Hero: raises $0.25 to $0.5
q2: folds
q3: folds
q4: folds
q5: calls $0.25
*** FLOP *** [Jd Ks 3d]
q5: bets $0.37
Hero: raises $0.61 to $0.98
q5: raises $2.3 to $3.28
Hero: calls $2.3
*** TURN *** [Jd Ks 3d] [4s]
q5: bets $3.21 and is all-in
Hero: calls $3.21
q5: shows [3s 3h] (three of a kind, Threes)
Hero: shows [Qs Qd] (a pair of Queens)
q5: Chooses to EV Cashout
*** RIVER *** [Jd Ks 3d 4s] [7c]
q5: Pays Cashout Risk ($0.74)
*** SHOWDOWN ***
q5 collected $13.14 from pot
*** SUMMARY ***
Total pot $14.08 | Rake $0.69 | Jackpot $0.25 | Bingo $0 | Fortune $0 | Tax $0
Board [Jd Ks 3d 4s 7c]`;

const cashStraddle = `Poker Hand #HD9003: Hold'em No Limit ($0.25/$0.5) - 2026/09/29 03:38:18
Table 'NLHPurple56' 6-max Seat #5 is the button
Seat 1: r1 ($56.34 in chips)
Seat 2: r2 ($68.58 in chips)
Seat 3: Hero ($35.9 in chips)
Seat 4: r4 ($72.33 in chips)
Seat 5: r5 ($25 in chips)
Seat 6: r6 ($50 in chips)
r6: posts small blind $0.25
r1: posts big blind $0.5
Hero: straddle $1
*** HOLE CARDS ***
Dealt to Hero [3h Kc]
r4: raises $1 to $2
r5: folds
r6: raises $6 to $8
r1: folds
r2: folds
Hero: folds
r4: folds
Uncalled bet ($6) returned to r6
*** SHOWDOWN ***
r6 collected $5.23 from pot
*** SUMMARY ***
Total pot $5.5 | Rake $0.27 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0`;

const cashMissedBlind = `Poker Hand #HD9004: Hold'em No Limit ($0.1/$0.25) - 2026/09/29 01:30:00
Table 'NLHRed51' 6-max Seat #1 is the button
Seat 1: s1 ($25 in chips)
Seat 2: s2 ($25 in chips)
Seat 3: s3 ($25 in chips)
Seat 4: Hero ($25 in chips)
s2: posts small blind $0.1
s3: posts big blind $0.25
Hero: posts missed blind $0.1
Hero: posts big blind $0.25
*** HOLE CARDS ***
Dealt to Hero [9h 9c]
s1: raises $0.5 to $0.75
s2: folds
s3: folds
Hero: calls $0.5
*** FLOP *** [Ah Kd 2c]
Hero: checks
s1: bets $1
Hero: folds
Uncalled bet ($1) returned to s1
*** SHOWDOWN ***
s1 collected $1.86 from pot
*** SUMMARY ***
Total pot $1.95 | Rake $0.09 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0`;

const sum = (values: Record<string, number>) => Object.values(values).reduce((a, b) => a + b, 0);

test('cash: run it twice, in cents, kept by day', () => {
  const hand = parseHand(cashRunTwice)!;
  assert.equal(hand.game, 'cash');
  assert.equal(hand.tournamentId, '020260929');
  assert.equal(hand.tournamentName, 'NLH $0.10/$0.25');
  assert.deepEqual([hand.sb, hand.bb, hand.level, hand.table], [10, 25, 0, 'NLHRed51']);
  assert.deepEqual(hand.board, ['6s', '8c', '5c', '3c', '5s']);
  assert.deepEqual(hand.board2, ['2d', 'Jc', '5d', '7c', '3s']);
  assert.equal(hand.collected.p4, 719);
  assert.equal(hand.rake, 69);
  const contrib = contributions(hand);
  assert.equal(sum(contrib), hand.totalPot);
  assert.equal(sum(hand.collected) + hand.rake, hand.totalPot);
  assert.equal(playerNet(hand, 'Hero', contrib), -364);
  assert.equal(storedFromRaw(cashRunTwice)?.tournamentId, '020260929');
});

test('cash: EV cashout is part of the result', () => {
  const hand = parseHand(cashCashout)!;
  const contrib = contributions(hand);
  assert.equal(contrib.Hero, 699);
  assert.equal(sum(contrib), hand.totalPot);
  assert.equal(hand.cashout.q5, -74);
  assert.equal(playerNet(hand, 'q5', contrib), 1314 - 74 - 699);
  assert.equal(playerNet(hand, 'Hero', contrib), -699);
});

test('cash: straddles and missed blinds add up', () => {
  const straddle = parseHand(cashStraddle)!;
  assert.deepEqual([straddle.sb, straddle.bb], [25, 50]);
  const sc = contributions(straddle);
  assert.equal(sc.Hero, 100);
  assert.equal(sc.r6, 200);
  assert.equal(sum(sc), straddle.totalPot);
  const missed = parseHand(cashMissedBlind)!;
  assert.ok(missed.posts.some(p => p.player === 'Hero' && p.kind === 'dead' && p.amount === 10));
  const call = missed.actions.find(a => a.player === 'Hero' && a.type === 'call')!;
  assert.equal(call.amount, 50); // the dead blind doesn't count towards the call
  const mc = contributions(missed);
  assert.equal(mc.Hero, 85);
  assert.equal(sum(mc), missed.totalPot);
  assert.equal(sum(missed.collected) + missed.rake, missed.totalPot);
});

test('cash: sessions, import plan and results', () => {
  const hands = [cashRunTwice, cashCashout, cashMissedBlind, cashStraddle].map(text => parseHand(text)!);
  const sessions = cashSessionIds(hands);
  assert.equal(sessions.get('HD9001'), sessions.get('HD9002')); // same table, 29 minutes apart
  assert.equal(sessions.get('HD9002'), sessions.get('HD9004'));
  assert.notEqual(sessions.get('HD9001'), sessions.get('HD9003')); // another table
  const plan = planHandImport([{ name: 'cash.txt', text: [cashRunTwice, cashCashout, cashMissedBlind, cashStraddle].join('\n\n\n') }, { name: 'mtt.txt', text: heroOpensAndWins }], new Set());
  assert.deepEqual([plan.cashHands, plan.tournamentHands], [4, 1]);
  assert.equal(plan.tournaments.filter(t => t.game === 'cash').length, 2);
  const analysis = analyzeHands(hands);
  assert.equal(analysis.game, 'cash');
  assert.equal(analysis.tournaments, 2);
  assert.equal(analysis.net, -364 - 699 - 85 - 100);
  assert.ok(analysis.facts.find(f => f.hand.id === 'HD9001')!.busted); // lost the whole stack
  const results = cashResults(analysis.facts);
  assert.equal(results.hands, 4);
  assert.equal(results.sessions.length, 2);
  assert.equal(results.net, analysis.net);
  assert.equal(results.timeline.at(-1)!.net, results.net);
  assert.ok(results.rake > 0);
});

test('cash: imported hands against logged sessions, day by day', () => {
  const facts = analyzeHands([cashRunTwice, cashCashout].map(text => parseHand(text)!)).facts; // 2026-09-29, -$3.64 and -$6.99
  const check = reconcileCash(facts, [
    { sessionDate: '2026-09-29', buyInUsd: 50, cashOutUsd: 39.37 }, // -$10.63: matches
    { sessionDate: '2026-09-30', buyInUsd: 25, cashOutUsd: 30 }, // no hands imported
  ]);
  assert.deepEqual(check.days.map(d => d.date), ['2026-09-30', '2026-09-29']);
  assert.equal(check.days[1].hands, -1063);
  assert.equal(check.days[1].difference, 0);
  assert.equal(check.days[1].tables, 1);
  assert.deepEqual([check.matched, check.onlyLogged, check.onlyHands], [1, 1, 0]);
  assert.deepEqual([check.logged, check.hands, check.bothDifference], [-1063 + 500, -1063, 0]);
});

test('cash: sessions built from the hands, and the plan to save them', () => {
  const facts = analyzeHands([cashRunTwice, cashCashout, cashMissedBlind, cashStraddle].map(text => parseHand(text)!)).facts;
  const records = handSessionRecords(facts);
  assert.equal(records.length, 2);
  const red = records.find(r => r.venue === 'GG · NLHRed51')!;
  assert.equal(red.sessionDate, '2026-09-29');
  assert.equal(red.game, 'NLH $0.10/$0.25');
  assert.equal(Math.round((red.cashOutUsd - red.buyInUsd) * 100), -364 - 699 - 85);
  assert.equal(red.buyInUsd, 11.48); // the first stack ($3.64) is less than the loss, so the buy-in is raised to it
  assert.ok(red.cashOutUsd >= 0);
  assert.match(red.id, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(stableUuid('x'), stableUuid('x'));
  assert.notEqual(stableUuid('x'), stableUuid('y'));
  assert.ok(isHandSession(red));
  assert.deepEqual(handSessionRecords(facts).map(r => r.id), records.map(r => r.id)); // stable: building again updates

  const manual = { id: 'm1', sessionDate: '2026-09-29', buyInUsd: 50, cashOutUsd: 40 };
  const otherDay = { id: 'm2', sessionDate: '2026-08-01', buyInUsd: 50, cashOutUsd: 60 };
  const stale = { id: 'old', sessionDate: '2026-07-01', buyInUsd: 10, cashOutUsd: 5, notes: 'From GG hand histories [gg-hands:gone]' };
  const first = planSessionSync(records, [manual, otherDay, stale]);
  assert.deepEqual([first.add.length, first.update.length, first.unchanged], [2, 0, 0]);
  assert.deepEqual(first.stale.map(s => s.id), ['old']);
  assert.deepEqual(first.manualSameDay.map(s => s.id), ['m1']);
  const saved = records.map(r => ({ ...r, investmentId: 'poker' }));
  const again = planSessionSync(records, saved);
  assert.deepEqual([again.add.length, again.update.length, again.unchanged], [0, 0, 2]);
});
