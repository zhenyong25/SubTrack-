import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DECKS, KNOCKOUTS_TO_WIN, aiToAct, applyAction, cardDef, chooseAiAction, deckSize, finalDamage, isBasic, legalActions, newGame,
  simulateMany, simulateMatch, unpaid, whyIllegal, type CreatureDef, type GameState, type InPlay, type Side,
} from '../services/tcgBattleEngine';

const creature = (id: string) => cardDef(id) as CreatureDef;
const play = (uid: string, id: string, extra: Partial<InPlay> = {}): InPlay => ({ card: { uid, id }, under: [], energy: [], damage: 0, poisoned: false, paralyzed: false, enteredTurn: 0, ...extra });
const energy = (uid: string, type: string) => ({ uid, id: `${type}-energy` });

/** A game already in the main phase with the given boards, for rule checks. */
function board(changes: (state: GameState) => void): GameState {
  const state = newGame({ decks: ['inferno', 'tidal'], ai: [null, null], seed: 5 });
  state.players.forEach(p => { p.hand = []; p.ready = true; p.bench = []; });
  state.players[0].active = play('a0', 'emberpup');
  state.players[1].active = play('b0', 'puddlefin');
  state.phase = 'main'; state.turn = 3; state.current = 0;
  changes(state);
  return state;
}

test('every prebuilt deck has 40 cards and only known cards', () => {
  DECKS.forEach(deck => {
    assert.equal(deckSize(deck), 40, deck.name);
    Object.keys(deck.cards).forEach(id => assert.ok(cardDef(id)));
  });
});

test('evolutions name a basic that exists', () => {
  DECKS.flatMap(deck => Object.keys(deck.cards)).map(id => cardDef(id)).forEach(def => {
    if (def.kind === 'creature' && def.stage === 1) assert.equal(creature(def.evolvesFrom!).stage, 0);
  });
});

test('a new game deals 7 cards with at least one basic to each side', () => {
  const state = newGame({ decks: ['inferno', 'growth'], ai: [null, 'normal'], seed: 42 });
  state.players.forEach(p => { assert.equal(p.hand.length, 7); assert.ok(p.hand.some(isBasic)); assert.equal(p.deck.length, 33); });
  assert.equal(state.phase, 'setup');
});

test('the same seed and choices replay the same game', () => {
  assert.deepEqual(simulateMatch(['inferno', 'tidal'], 99), simulateMatch(['inferno', 'tidal'], 99));
});

test('energy costs: typed symbols need that type, Any takes whatever is left', () => {
  assert.equal(unpaid(['Flame', 'Any'], ['Flame', 'Stone']), 0);
  assert.equal(unpaid(['Flame', 'Any'], ['Stone', 'Stone']), 1);
  assert.equal(unpaid(['Flame', 'Flame', 'Any'], ['Flame']), 2);
});

test('weakness doubles damage and resistance takes 30 off', () => {
  assert.equal(finalDamage(30, 'Tide', creature('emberpup')), 60);
  assert.equal(finalDamage(30, 'Spark', creature('pebblet')), 0);
  assert.equal(finalDamage(50, 'Flame', creature('puddlefin')), 50);
});

test('setup: the human picks an active and the game starts once both are ready', () => {
  let state = newGame({ decks: ['inferno', 'tidal'], ai: [null, 'normal'], seed: 3 });
  assert.match(whyIllegal(state, { type: 'ready', player: 0 }) || '', /active/);
  while (aiToAct(state) !== null) state = applyAction(state, chooseAiAction(state, aiToAct(state)!));
  const basic = state.players[0].hand.find(isBasic)!;
  state = applyAction(state, { type: 'setActive', player: 0, card: basic.uid });
  state = applyAction(state, { type: 'ready', player: 0 });
  assert.equal(state.phase, 'main');
  assert.equal(state.turn, 1);
});

test('only one energy per turn, and the first player cannot attack on turn 1', () => {
  let state = board(s => { s.players[0].hand = [energy('e1', 'flame'), energy('e2', 'flame')]; s.turn = 1; });
  state = applyAction(state, { type: 'attach', player: 0, card: 'e1', target: 'a0' });
  assert.match(whyIllegal(state, { type: 'attach', player: 0, card: 'e2', target: 'a0' })!, /already/);
  assert.match(whyIllegal(state, { type: 'attack', player: 0, index: 0 })!, /turn 1/);
});

test('an attack deals damage with weakness, ends the turn, and the knockout is scored', () => {
  const state = board(s => {
    s.players[0].active = play('a0', 'sparkit', { energy: [energy('e1', 'spark'), energy('e2', 'spark')] });
    s.players[1].active = play('b0', 'puddlefin', { damage: 0 });
    s.players[1].bench = [play('b1', 'shellby')];
  });
  const after = applyAction(state, { type: 'attack', player: 0, index: 1 }); // Bolt 30 ×2 vs Tide = 60 ≥ 50 HP
  assert.equal(after.players[0].knockouts, 1);
  assert.equal(after.players[1].active, null);
  assert.equal(after.phase, 'promote');
  assert.deepEqual(after.pendingPromote, [1]);
  const promoted = applyAction(after, { type: 'promote', player: 1, target: 'b1' });
  assert.equal(promoted.current, 1);
  assert.equal(promoted.phase, 'main');
});

test('knocking out the last creature in play wins, as does the third knockout', () => {
  const lastOne = applyAction(board(s => {
    s.players[0].active = play('a0', 'sparkit', { energy: [energy('e1', 'spark'), energy('e2', 'spark')] });
  }), { type: 'attack', player: 0, index: 1 });
  assert.equal(lastOne.phase, 'over');
  assert.equal(lastOne.winner, 0);
  const third = applyAction(board(s => {
    s.players[0].active = play('a0', 'sparkit', { energy: [energy('e1', 'spark'), energy('e2', 'spark')] });
    s.players[0].knockouts = KNOCKOUTS_TO_WIN - 1;
    s.players[1].bench = [play('b1', 'shellby')];
  }), { type: 'attack', player: 0, index: 1 });
  assert.equal(third.winner, 0);
});

test('evolving needs the right basic, which was not played this turn', () => {
  const state = board(s => { s.players[0].hand = [{ uid: 'h1', id: 'blazehound' }]; s.players[0].bench = [play('a1', 'emberpup', { enteredTurn: 3 })]; });
  assert.equal(whyIllegal(state, { type: 'evolve', player: 0, card: 'h1', target: 'a0' }), null);
  assert.match(whyIllegal(state, { type: 'evolve', player: 0, card: 'h1', target: 'a1' })!, /turn it was played/);
  const evolved = applyAction(state, { type: 'evolve', player: 0, card: 'h1', target: 'a0' });
  assert.equal(evolved.players[0].active!.card.id, 'blazehound');
  assert.equal(evolved.players[0].active!.under[0].id, 'emberpup');
});

test('poison ticks at the end of a turn; paralysis stops attacks and wears off', () => {
  let state = board(s => {
    s.players[0].active = play('a0', 'emberpup', { energy: [energy('e1', 'flame')], paralyzed: true });
    s.players[1].active = play('b0', 'shellby', { poisoned: true });
  });
  assert.match(whyIllegal(state, { type: 'attack', player: 0, index: 0 })!, /paralyzed/);
  state = applyAction(state, { type: 'endTurn', player: 0 });
  assert.equal(state.players[1].active!.damage, 10);
  assert.equal(state.players[0].active!.paralyzed, false);
});

test('retreat pays energy equal to its cost and swaps in a benched creature', () => {
  const state = board(s => { s.players[0].active = play('a0', 'emberpup', { energy: [energy('e1', 'flame'), energy('e2', 'flame')] }); s.players[0].bench = [play('a1', 'pebblet')]; });
  const after = applyAction(state, { type: 'retreat', player: 0, target: 'a1' });
  assert.equal(after.players[0].active!.card.uid, 'a1');
  assert.equal(after.players[0].bench[0].energy.length, 1);
  assert.match(whyIllegal(after, { type: 'retreat', player: 0, target: 'a0' })!, /already/);
});

test('every AI choice is a legal action, and AI-vs-AI games finish', () => {
  for (let seed = 1; seed <= 15; seed++) {
    let state = newGame({ decks: [DECKS[seed % 3].id, DECKS[(seed + 1) % 3].id], ai: ['normal', seed % 2 ? 'easy' : 'normal'], seed });
    let steps = 0;
    while (state.phase !== 'over' && steps++ < 5000) {
      const side = aiToAct(state) as Side;
      const action = chooseAiAction(state, side);
      assert.ok(legalActions(state, side).some(a => JSON.stringify(a) === JSON.stringify(action)) || action.type === 'endTurn' || action.type === 'ready', JSON.stringify(action));
      state = applyAction(state, action);
    }
    assert.equal(state.phase, 'over', `seed ${seed}`);
  }
});

test('the simulator tallies wins, draws and turns over many games', () => {
  const summary = simulateMany(['inferno', 'growth'], 30, 11);
  assert.equal(summary.wins[0] + summary.wins[1] + summary.draws, 30);
  assert.ok(summary.averageTurns > 2);
  assert.ok(summary.draws < 10, `too many draws: ${summary.draws}`);
});
