// Creature Clash: an original creature-battle card game for the Pokémon hub's Battle sim tab.
// Creatures, cards and names are original. The rules engine is pure and seeded, so the same
// seed and actions always give the same game (tests and AI-vs-AI simulations rely on this).

export type EnergyType = 'Flame' | 'Tide' | 'Leaf' | 'Spark' | 'Mind' | 'Stone';
export type Cost = EnergyType | 'Any';
export type AttackEffect =
  | { kind: 'heal'; amount: number }
  | { kind: 'poison' }
  | { kind: 'paralyzeFlip' }
  | { kind: 'draw'; count: number }
  | { kind: 'benchHit'; amount: number }
  | { kind: 'recoil'; amount: number }
  | { kind: 'extraEnergy'; amount: number }
  | { kind: 'flipBonus'; amount: number }
  | { kind: 'discardEnergy'; count: number };
export interface Attack { name: string; cost: Cost[]; damage: number; effect?: AttackEffect }
export interface CreatureDef { kind: 'creature'; id: string; name: string; type: EnergyType; hp: number; stage: 0 | 1; evolvesFrom?: string; attacks: Attack[]; weakness?: EnergyType; resistance?: EnergyType; retreat: number; glyph: string }
export interface EnergyDef { kind: 'energy'; id: string; name: string; type: EnergyType }
export type TrainerEffect = 'heal' | 'draw' | 'switch' | 'search';
export interface TrainerDef { kind: 'trainer'; id: string; name: string; text: string; effect: TrainerEffect }
export type CardDef = CreatureDef | EnergyDef | TrainerDef;

export interface Card { uid: string; id: string }
export interface InPlay { card: Card; under: Card[]; energy: Card[]; damage: number; poisoned: boolean; paralyzed: boolean; enteredTurn: number }
export type AiLevel = 'easy' | 'normal';
export interface PlayerState { name: string; deckId: string; ai: AiLevel | null; deck: Card[]; hand: Card[]; discard: Card[]; active: InPlay | null; bench: InPlay[]; knockouts: number; ready: boolean }
export type Phase = 'setup' | 'main' | 'promote' | 'over';
export type Side = 0 | 1;
export interface GameState {
  players: [PlayerState, PlayerState];
  current: Side; turn: number; phase: Phase;
  energyPlayed: boolean; retreated: boolean;
  pendingPromote: Side[];
  winner: Side | 'draw' | null;
  log: string[];
  seed: number; nextUid: number;
}
export type Action =
  | { type: 'setActive'; player: Side; card: string }
  | { type: 'bench'; player: Side; card: string }
  | { type: 'ready'; player: Side }
  | { type: 'evolve'; player: Side; card: string; target: string }
  | { type: 'attach'; player: Side; card: string; target: string }
  | { type: 'trainer'; player: Side; card: string; target?: string }
  | { type: 'retreat'; player: Side; target: string }
  | { type: 'attack'; player: Side; index: number }
  | { type: 'endTurn'; player: Side }
  | { type: 'promote'; player: Side; target: string };

export const KNOCKOUTS_TO_WIN = 3;
export const BENCH_SIZE = 5;
export const HAND_SIZE = 7;
export const TURN_LIMIT = 120;
export const POISON_DAMAGE = 10;
export const RESISTANCE = 30;
export const HEAL_AMOUNT = 30;

// ── Cards ───────────────────────────────────────────────────────────────────────────────
const creature = (c: Omit<CreatureDef, 'kind'>): CreatureDef => ({ kind: 'creature', ...c });
const CREATURES: CreatureDef[] = [
  creature({ id: 'emberpup', name: 'Emberpup', type: 'Flame', hp: 70, stage: 0, weakness: 'Tide', retreat: 1, glyph: '🐶', attacks: [
    { name: 'Nip', cost: ['Any'], damage: 10 }, { name: 'Ember', cost: ['Flame', 'Any'], damage: 30 }] }),
  creature({ id: 'blazehound', name: 'Blazehound', type: 'Flame', hp: 110, stage: 1, evolvesFrom: 'emberpup', weakness: 'Tide', retreat: 2, glyph: '🐺', attacks: [
    { name: 'Flame Fang', cost: ['Flame', 'Any'], damage: 40 }, { name: 'Wildfire', cost: ['Flame', 'Flame', 'Any'], damage: 100, effect: { kind: 'discardEnergy', count: 1 } }] }),
  creature({ id: 'cindermoth', name: 'Cindermoth', type: 'Flame', hp: 70, stage: 0, weakness: 'Tide', retreat: 1, glyph: '🦋', attacks: [
    { name: 'Scorch Dust', cost: ['Flame'], damage: 10, effect: { kind: 'poison' } }, { name: 'Heat Wave', cost: ['Flame', 'Any', 'Any'], damage: 50 }] }),
  creature({ id: 'pebblet', name: 'Pebblet', type: 'Stone', hp: 70, stage: 0, weakness: 'Leaf', resistance: 'Spark', retreat: 2, glyph: '🦔', attacks: [
    { name: 'Tackle', cost: ['Any'], damage: 10 }, { name: 'Rock Toss', cost: ['Stone', 'Any'], damage: 30 }] }),
  creature({ id: 'bouldron', name: 'Bouldron', type: 'Stone', hp: 130, stage: 1, evolvesFrom: 'pebblet', weakness: 'Leaf', resistance: 'Spark', retreat: 3, glyph: '🦏', attacks: [
    { name: 'Quake', cost: ['Stone', 'Any', 'Any'], damage: 60, effect: { kind: 'benchHit', amount: 10 } }, { name: 'Landslide', cost: ['Stone', 'Stone', 'Any', 'Any'], damage: 120, effect: { kind: 'recoil', amount: 30 } }] }),
  creature({ id: 'puddlefin', name: 'Puddlefin', type: 'Tide', hp: 50, stage: 0, weakness: 'Spark', retreat: 1, glyph: '🐟', attacks: [
    { name: 'Splash', cost: ['Any'], damage: 10 }, { name: 'Water Jet', cost: ['Tide', 'Any'], damage: 30 }] }),
  creature({ id: 'torrentail', name: 'Torrentail', type: 'Tide', hp: 100, stage: 1, evolvesFrom: 'puddlefin', weakness: 'Spark', retreat: 1, glyph: '🐬', attacks: [
    { name: 'Tidal Swirl', cost: ['Tide', 'Any'], damage: 40, effect: { kind: 'extraEnergy', amount: 20 } }, { name: 'Riptide', cost: ['Tide', 'Tide', 'Any'], damage: 90 }] }),
  creature({ id: 'shellby', name: 'Shellby', type: 'Tide', hp: 80, stage: 0, weakness: 'Spark', retreat: 2, glyph: '🦀', attacks: [
    { name: 'Pinch', cost: ['Tide'], damage: 20 }, { name: 'Shell Bash', cost: ['Tide', 'Any', 'Any'], damage: 50, effect: { kind: 'heal', amount: 20 } }] }),
  creature({ id: 'sparkit', name: 'Sparkit', type: 'Spark', hp: 60, stage: 0, weakness: 'Stone', retreat: 1, glyph: '🦊', attacks: [
    { name: 'Static', cost: ['Spark'], damage: 10, effect: { kind: 'paralyzeFlip' } }, { name: 'Bolt', cost: ['Spark', 'Any'], damage: 30 }] }),
  creature({ id: 'thunderlynx', name: 'Thunderlynx', type: 'Spark', hp: 100, stage: 1, evolvesFrom: 'sparkit', weakness: 'Stone', retreat: 1, glyph: '🐆', attacks: [
    { name: 'Charge Claw', cost: ['Spark', 'Any'], damage: 50 }, { name: 'Thunder Pounce', cost: ['Spark', 'Spark', 'Any'], damage: 70, effect: { kind: 'flipBonus', amount: 40 } }] }),
  creature({ id: 'zapbee', name: 'Zapbee', type: 'Spark', hp: 50, stage: 0, weakness: 'Stone', retreat: 0, glyph: '🐝', attacks: [
    { name: 'Buzz', cost: ['Any'], damage: 10, effect: { kind: 'draw', count: 1 } }, { name: 'Jolt Sting', cost: ['Spark', 'Any'], damage: 30, effect: { kind: 'paralyzeFlip' } }] }),
  creature({ id: 'sproutle', name: 'Sproutle', type: 'Leaf', hp: 60, stage: 0, weakness: 'Flame', retreat: 1, glyph: '🐸', attacks: [
    { name: 'Vine Whip', cost: ['Leaf'], damage: 20 }, { name: 'Sap Drain', cost: ['Leaf', 'Any'], damage: 20, effect: { kind: 'heal', amount: 20 } }] }),
  creature({ id: 'thornback', name: 'Thornback', type: 'Leaf', hp: 120, stage: 1, evolvesFrom: 'sproutle', weakness: 'Flame', retreat: 2, glyph: '🦎', attacks: [
    { name: 'Thorn Lash', cost: ['Leaf', 'Any'], damage: 50 }, { name: 'Bramble Crush', cost: ['Leaf', 'Leaf', 'Any', 'Any'], damage: 110 }] }),
  creature({ id: 'mossling', name: 'Mossling', type: 'Leaf', hp: 60, stage: 0, weakness: 'Flame', retreat: 1, glyph: '🐛', attacks: [
    { name: 'Spore Puff', cost: ['Leaf'], damage: 10, effect: { kind: 'poison' } }, { name: 'Absorb', cost: ['Leaf', 'Any'], damage: 30, effect: { kind: 'heal', amount: 30 } }] }),
  creature({ id: 'wispy', name: 'Wispy', type: 'Mind', hp: 50, stage: 0, weakness: 'Mind', resistance: 'Stone', retreat: 1, glyph: '👻', attacks: [
    { name: 'Haunt', cost: ['Mind'], damage: 10, effect: { kind: 'paralyzeFlip' } }, { name: 'Mind Pulse', cost: ['Mind', 'Any'], damage: 30 }] }),
  creature({ id: 'phantomage', name: 'Phantomage', type: 'Mind', hp: 100, stage: 1, evolvesFrom: 'wispy', weakness: 'Mind', resistance: 'Stone', retreat: 1, glyph: '🦉', attacks: [
    { name: 'Psy Bolt', cost: ['Mind', 'Any'], damage: 40, effect: { kind: 'extraEnergy', amount: 20 } }, { name: 'Nightmare', cost: ['Mind', 'Mind', 'Any'], damage: 60, effect: { kind: 'poison' } }] }),
];
const ENERGY_TYPES: EnergyType[] = ['Flame', 'Tide', 'Leaf', 'Spark', 'Mind', 'Stone'];
const ENERGIES: EnergyDef[] = ENERGY_TYPES.map(type => ({ kind: 'energy', id: `${type.toLowerCase()}-energy`, name: `${type} Energy`, type }));
const TRAINERS: TrainerDef[] = [
  { kind: 'trainer', id: 'field-medic', name: 'Field Medic', effect: 'heal', text: `Heal ${HEAL_AMOUNT} damage from one of your creatures.` },
  { kind: 'trainer', id: 'supply-run', name: 'Supply Run', effect: 'draw', text: 'Draw 2 cards.' },
  { kind: 'trainer', id: 'tag-out', name: 'Tag Out', effect: 'switch', text: 'Swap your active creature with one on your bench.' },
  { kind: 'trainer', id: 'scout-map', name: 'Scout Map', effect: 'search', text: 'Put a random basic creature from your deck into your hand.' },
];
export const CARD_DEFS: Record<string, CardDef> = Object.fromEntries([...CREATURES, ...ENERGIES, ...TRAINERS].map(card => [card.id, card]));
export const cardDef = (card: Card | string): CardDef => {
  const found = CARD_DEFS[typeof card === 'string' ? card : card.id];
  if (!found) throw new Error(`Unknown card ${typeof card === 'string' ? card : card.id}`);
  return found;
};
const creatureOf = (card: Card) => cardDef(card) as CreatureDef;
export const isBasic = (card: Card) => { const d = cardDef(card); return d.kind === 'creature' && d.stage === 0; };

const TRAINER_SET: Record<string, number> = { 'field-medic': 2, 'supply-run': 3, 'tag-out': 2, 'scout-map': 2 };
export interface DeckDef { id: string; name: string; types: EnergyType[]; blurb: string; cards: Record<string, number> }
export const DECKS: DeckDef[] = [
  { id: 'inferno', name: 'Inferno Rush', types: ['Flame', 'Stone'], blurb: 'Hard-hitting Flame attackers backed by tough Stone walls.',
    cards: { emberpup: 4, blazehound: 3, cindermoth: 3, pebblet: 3, bouldron: 2, 'flame-energy': 10, 'stone-energy': 6, ...TRAINER_SET } },
  { id: 'tidal', name: 'Tidal Surge', types: ['Tide', 'Spark'], blurb: 'Fast Tide creatures that scale with energy, and Spark paralysis.',
    cards: { puddlefin: 4, torrentail: 3, shellby: 2, sparkit: 3, thunderlynx: 2, zapbee: 1, 'tide-energy': 10, 'spark-energy': 6, ...TRAINER_SET } },
  { id: 'growth', name: 'Wild Growth', types: ['Leaf', 'Mind'], blurb: 'Leaf creatures that heal and poison, with Mind spellcasters.',
    cards: { sproutle: 4, thornback: 3, mossling: 2, wispy: 3, phantomage: 3, 'leaf-energy': 9, 'mind-energy': 7, ...TRAINER_SET } },
];
export const deckSize = (deck: DeckDef) => Object.values(deck.cards).reduce((sum, n) => sum + n, 0);

// ── Helpers ─────────────────────────────────────────────────────────────────────────────
function random(state: GameState): number {
  let t = (state.seed = (state.seed + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const flip = (state: GameState) => random(state) < 0.5;
function shuffle(state: GameState, cards: Card[]) {
  for (let i = cards.length - 1; i > 0; i--) { const j = Math.floor(random(state) * (i + 1)); [cards[i], cards[j]] = [cards[j], cards[i]]; }
}
const log = (state: GameState, line: string) => { state.log.push(line); if (state.log.length > 80) state.log.splice(0, state.log.length - 80); };
const other = (side: Side): Side => (side === 0 ? 1 : 0);
export const inPlay = (player: PlayerState): InPlay[] => (player.active ? [player.active, ...player.bench] : [...player.bench]);
const findInPlay = (player: PlayerState, uid: string) => inPlay(player).find(ip => ip.card.uid === uid);
export const hpLeft = (ip: InPlay) => creatureOf(ip.card).hp - ip.damage;
function draw(player: PlayerState, count: number) { for (let i = 0; i < count && player.deck.length; i++) player.hand.push(player.deck.shift()!); }
const takeFromHand = (player: PlayerState, uid: string) => player.hand.splice(player.hand.findIndex(c => c.uid === uid), 1)[0];
const place = (card: Card, turn: number): InPlay => ({ card, under: [], energy: [], damage: 0, poisoned: false, paralyzed: false, enteredTurn: turn });
const energyTypes = (ip: InPlay) => ip.energy.map(card => (cardDef(card) as EnergyDef).type);

/** How many cost symbols the given energy types leave unpaid. */
export function unpaid(cost: Cost[], pool: EnergyType[]): number {
  const left = [...pool];
  let missing = 0;
  for (const symbol of cost) if (symbol !== 'Any') { const i = left.indexOf(symbol); if (i < 0) missing++; else left.splice(i, 1); }
  const any = cost.filter(symbol => symbol === 'Any').length;
  return missing + Math.max(0, any - left.length);
}
export const canPay = (cost: Cost[], ip: InPlay) => unpaid(cost, energyTypes(ip)) === 0;

/** Damage an attack does to a defender after weakness (×2) and resistance (−30). */
export function finalDamage(base: number, attackerType: EnergyType, defender: CreatureDef): number {
  if (base <= 0) return 0;
  let damage = base;
  if (defender.weakness === attackerType) damage *= 2;
  if (defender.resistance === attackerType) damage = Math.max(0, damage - RESISTANCE);
  return damage;
}
function baseDamage(attack: Attack, ip: InPlay): number {
  if (attack.effect?.kind === 'extraEnergy') return attack.damage + attack.effect.amount * Math.min(2, Math.max(0, ip.energy.length - attack.cost.length));
  return attack.damage;
}

// ── Setup ───────────────────────────────────────────────────────────────────────────────
export interface NewGameOptions { decks: [string, string]; names?: [string, string]; ai: [AiLevel | null, AiLevel | null]; seed?: number }
export function newGame(options: NewGameOptions): GameState {
  const state: GameState = {
    players: [0, 1].map(i => ({ name: options.names?.[i] ?? (i === 0 ? 'You' : 'Rival'), deckId: options.decks[i], ai: options.ai[i], deck: [], hand: [], discard: [], active: null, bench: [], knockouts: 0, ready: false })) as [PlayerState, PlayerState],
    current: 0, turn: 0, phase: 'setup', energyPlayed: false, retreated: false, pendingPromote: [], winner: null, log: [],
    seed: (options.seed ?? Math.floor(Math.random() * 2 ** 31)) | 0, nextUid: 1,
  };
  state.players.forEach(player => {
    const deck = DECKS.find(d => d.id === player.deckId);
    if (!deck) throw new Error(`Unknown deck ${player.deckId}`);
    Object.entries(deck.cards).forEach(([id, count]) => { for (let i = 0; i < count; i++) player.deck.push({ uid: `c${state.nextUid++}`, id }); });
    for (let attempt = 0; attempt < 50; attempt++) {
      player.deck.push(...player.hand.splice(0));
      shuffle(state, player.deck);
      draw(player, HAND_SIZE);
      if (player.hand.some(isBasic)) break;
      log(state, `${player.name} had no basic creature and redrew.`);
    }
  });
  state.current = flip(state) ? 0 : 1;
  log(state, `Coin flip: ${state.players[state.current].name} will go first.`);
  return state;
}

function startGame(state: GameState) {
  state.phase = 'main';
  state.turn = 1;
  log(state, `Turn 1 · ${state.players[state.current].name}`);
  draw(state.players[state.current], 1);
}

function beginNextTurn(state: GameState) {
  state.current = other(state.current);
  state.turn++;
  state.energyPlayed = false;
  state.retreated = false;
  state.phase = 'main';
  const player = state.players[state.current];
  if (state.turn > TURN_LIMIT) { state.phase = 'over'; state.winner = 'draw'; log(state, 'Turn limit reached: the game is a draw.'); return; }
  if (!player.deck.length) { endWith(state, other(state.current), `${player.name} has no cards left to draw.`); return; }
  log(state, `Turn ${state.turn} · ${player.name}`);
  draw(player, 1);
}

function endWith(state: GameState, winner: Side | 'draw', reason: string) {
  state.phase = 'over';
  state.winner = winner;
  state.pendingPromote = [];
  log(state, reason);
  log(state, winner === 'draw' ? 'The game is a draw.' : `${state.players[winner].name} win${state.players[winner].name === 'You' ? '' : 's'}!`);
}

/** Knock out any creature at 0 HP; score it; decide the winner or who must promote. Returns true if the game ended. */
function resolveKnockouts(state: GameState): boolean {
  ([0, 1] as Side[]).forEach(side => {
    const player = state.players[side];
    inPlay(player).filter(ip => hpLeft(ip) <= 0).forEach(ip => {
      player.discard.push(ip.card, ...ip.under, ...ip.energy);
      if (player.active === ip) player.active = null;
      else player.bench = player.bench.filter(b => b !== ip);
      state.players[other(side)].knockouts++;
      log(state, `${player.name === 'You' ? 'Your' : `${player.name}'s`} ${creatureOf(ip.card).name} was knocked out.`);
    });
  });
  const wins = ([0, 1] as Side[]).map(side => {
    const opponent = state.players[other(side)];
    return state.players[side].knockouts >= KNOCKOUTS_TO_WIN || (!opponent.active && !opponent.bench.length);
  });
  if (wins[0] && wins[1]) { endWith(state, 'draw', 'Both sides reached a win at once.'); return true; }
  if (wins[0] || wins[1]) {
    const winner: Side = wins[0] ? 0 : 1;
    const loser = state.players[other(winner)];
    endWith(state, winner, state.players[winner].knockouts >= KNOCKOUTS_TO_WIN ? `${state.players[winner].name} scored ${KNOCKOUTS_TO_WIN} knockouts.` : `${loser.name} has no creatures left in play.`);
    return true;
  }
  ([0, 1] as Side[]).forEach(side => { if (!state.players[side].active && !state.pendingPromote.includes(side)) state.pendingPromote.push(side); });
  return false;
}

function finishTurn(state: GameState) {
  ([0, 1] as Side[]).forEach(side => {
    const active = state.players[side].active;
    if (active?.poisoned) { active.damage += POISON_DAMAGE; log(state, `Poison does ${POISON_DAMAGE} damage to ${creatureOf(active.card).name}.`); }
  });
  if (resolveKnockouts(state)) return;
  const mine = state.players[state.current].active;
  if (mine) mine.paralyzed = false;
  if (state.pendingPromote.length) { state.phase = 'promote'; return; }
  beginNextTurn(state);
}

// ── Rules ───────────────────────────────────────────────────────────────────────────────
/** Why an action is not allowed right now, or null if it is. */
export function whyIllegal(state: GameState, action: Action): string | null {
  if (state.phase === 'over') return 'The game is over.';
  const player = state.players[action.player];
  const inHand = (uid: string) => player.hand.find(c => c.uid === uid);
  const myTurn = state.phase === 'main' && state.current === action.player;
  switch (action.type) {
    case 'setActive': {
      if (state.phase !== 'setup' || player.ready) return 'Not in setup.';
      const card = inHand(action.card);
      return card && isBasic(card) ? null : 'Choose a basic creature from your hand.';
    }
    case 'bench': {
      if (!(state.phase === 'setup' && !player.ready) && !myTurn) return 'Not your turn.';
      const card = inHand(action.card);
      if (!card || !isBasic(card)) return 'Only basic creatures go on the bench.';
      return player.bench.length < BENCH_SIZE ? null : 'Your bench is full.';
    }
    case 'ready':
      return state.phase === 'setup' && !player.ready && player.active ? null : 'Choose an active creature first.';
    case 'evolve': {
      if (!myTurn) return 'Not your turn.';
      const card = inHand(action.card);
      const def = card && cardDef(card);
      if (!def || def.kind !== 'creature' || def.stage !== 1) return 'That card is not an evolution.';
      if (state.turn <= 2) return 'No evolving on the first turn of either player.';
      const target = findInPlay(player, action.target);
      if (!target || target.card.id !== def.evolvesFrom) return `It evolves from ${creatureOf({ uid: '', id: def.evolvesFrom! }).name}.`;
      return target.enteredTurn < state.turn ? null : 'A creature can\'t evolve the turn it was played.';
    }
    case 'attach': {
      if (!myTurn) return 'Not your turn.';
      if (state.energyPlayed) return 'You already attached energy this turn.';
      const card = inHand(action.card);
      if (!card || cardDef(card).kind !== 'energy') return 'That card is not energy.';
      return findInPlay(player, action.target) ? null : 'Choose one of your creatures.';
    }
    case 'trainer': {
      if (!myTurn) return 'Not your turn.';
      const card = inHand(action.card);
      const def = card && cardDef(card);
      if (!def || def.kind !== 'trainer') return 'That card is not a trainer.';
      if (def.effect === 'heal') { const target = action.target ? findInPlay(player, action.target) : undefined; return target && target.damage > 0 ? null : 'Choose a damaged creature.'; }
      if (def.effect === 'draw') return player.deck.length ? null : 'Your deck is empty.';
      if (def.effect === 'switch') return player.active && player.bench.some(b => b.card.uid === action.target) ? null : 'Choose a benched creature.';
      return player.deck.some(isBasic) ? null : 'No basic creatures left in your deck.';
    }
    case 'retreat': {
      if (!myTurn) return 'Not your turn.';
      if (state.retreated) return 'You already retreated this turn.';
      const active = player.active!;
      if (active.paralyzed) return 'A paralyzed creature can\'t retreat.';
      if (active.energy.length < creatureOf(active.card).retreat) return 'Not enough energy to retreat.';
      return player.bench.some(b => b.card.uid === action.target) ? null : 'Choose a benched creature.';
    }
    case 'attack': {
      if (!myTurn) return 'Not your turn.';
      if (state.turn === 1) return 'The first player can\'t attack on turn 1.';
      const active = player.active!;
      if (active.paralyzed) return 'Your active creature is paralyzed.';
      const attack = creatureOf(active.card).attacks[action.index];
      if (!attack) return 'No such attack.';
      return canPay(attack.cost, active) ? null : 'Not enough energy.';
    }
    case 'endTurn':
      return myTurn ? null : 'Not your turn.';
    case 'promote':
      return state.phase === 'promote' && state.pendingPromote.includes(action.player) && player.bench.some(b => b.card.uid === action.target) ? null : 'Choose a benched creature.';
  }
}

/** Every action the player may take now. */
export function legalActions(state: GameState, side: Side): Action[] {
  const player = state.players[side];
  const targets = inPlay(player).map(ip => ip.card.uid);
  const benchTargets = player.bench.map(b => b.card.uid);
  const candidates: Action[] = [];
  player.hand.forEach(card => {
    const def = cardDef(card);
    if (def.kind === 'creature') {
      candidates.push({ type: 'setActive', player: side, card: card.uid }, { type: 'bench', player: side, card: card.uid });
      targets.forEach(target => candidates.push({ type: 'evolve', player: side, card: card.uid, target }));
    } else if (def.kind === 'energy') targets.forEach(target => candidates.push({ type: 'attach', player: side, card: card.uid, target }));
    else if (def.effect === 'heal') targets.forEach(target => candidates.push({ type: 'trainer', player: side, card: card.uid, target }));
    else if (def.effect === 'switch') benchTargets.forEach(target => candidates.push({ type: 'trainer', player: side, card: card.uid, target }));
    else candidates.push({ type: 'trainer', player: side, card: card.uid });
  });
  benchTargets.forEach(target => candidates.push({ type: 'retreat', player: side, target }, { type: 'promote', player: side, target }));
  if (player.active) creatureOf(player.active.card).attacks.forEach((_, index) => candidates.push({ type: 'attack', player: side, index }));
  candidates.push({ type: 'ready', player: side }, { type: 'endTurn', player: side });
  return candidates.filter(action => whyIllegal(state, action) === null);
}

/** Apply an action to a copy of the state. Throws if the action is not allowed. */
export function applyAction(previous: GameState, action: Action): GameState {
  const reason = whyIllegal(previous, action);
  if (reason) throw new Error(reason);
  const state: GameState = structuredClone(previous);
  const player = state.players[action.player];
  const opponent = state.players[other(action.player)];
  const name = (card: Card) => cardDef(card).name;
  switch (action.type) {
    case 'setActive': {
      if (player.active) player.hand.push(player.active.card);
      player.active = place(takeFromHand(player, action.card), 0);
      break;
    }
    case 'bench': {
      const card = takeFromHand(player, action.card);
      player.bench.push(place(card, state.phase === 'setup' ? 0 : state.turn));
      if (state.phase === 'main') log(state, `${player.name} benched ${name(card)}.`);
      break;
    }
    case 'ready': {
      player.ready = true;
      if (state.players.every(p => p.ready)) {
        state.players.forEach(p => log(state, `${p.name} start${p.name === 'You' ? '' : 's'} with ${name(p.active!.card)}${p.bench.length ? ` and ${p.bench.length} on the bench` : ''}.`));
        startGame(state);
      }
      break;
    }
    case 'evolve': {
      const card = takeFromHand(player, action.card);
      const target = findInPlay(player, action.target)!;
      log(state, `${player.name} evolved ${name(target.card)} into ${name(card)}.`);
      target.under.push(target.card);
      target.card = card;
      target.poisoned = false;
      target.paralyzed = false;
      break;
    }
    case 'attach': {
      const card = takeFromHand(player, action.card);
      const target = findInPlay(player, action.target)!;
      target.energy.push(card);
      state.energyPlayed = true;
      log(state, `${player.name} attached ${name(card)} to ${name(target.card)}.`);
      break;
    }
    case 'trainer': {
      const card = takeFromHand(player, action.card);
      const def = cardDef(card) as TrainerDef;
      player.discard.push(card);
      if (def.effect === 'heal') {
        const target = findInPlay(player, action.target!)!;
        target.damage = Math.max(0, target.damage - HEAL_AMOUNT);
        log(state, `${player.name} played ${def.name} on ${name(target.card)}.`);
      } else if (def.effect === 'draw') { draw(player, 2); log(state, `${player.name} played ${def.name} and drew 2.`); }
      else if (def.effect === 'switch') {
        const index = player.bench.findIndex(b => b.card.uid === action.target);
        const old = player.active!;
        old.poisoned = old.paralyzed = false;
        player.active = player.bench[index];
        player.bench[index] = old;
        log(state, `${player.name} played ${def.name}: ${name(player.active.card)} is now active.`);
      } else {
        const basics = player.deck.filter(isBasic);
        const found = basics[Math.floor(random(state) * basics.length)];
        player.deck.splice(player.deck.indexOf(found), 1);
        player.hand.push(found);
        shuffle(state, player.deck);
        log(state, `${player.name} played ${def.name} and found ${name(found)}.`);
      }
      break;
    }
    case 'retreat': {
      const old = player.active!;
      const cost = creatureOf(old.card).retreat;
      player.discard.push(...old.energy.splice(old.energy.length - cost, cost));
      old.poisoned = false;
      const index = player.bench.findIndex(b => b.card.uid === action.target);
      player.active = player.bench[index];
      player.bench[index] = old;
      state.retreated = true;
      log(state, `${player.name} retreated ${name(old.card)} for ${name(player.active.card)}.`);
      break;
    }
    case 'attack': {
      const me = player.active!;
      const def = creatureOf(me.card);
      const attack = def.attacks[action.index];
      const effect = attack.effect;
      let damage = baseDamage(attack, me);
      let line = `${name(me.card)} used ${attack.name}`;
      if (effect?.kind === 'flipBonus') { const heads = flip(state); line += heads ? ' (heads, +' + effect.amount + ')' : ' (tails)'; if (heads) damage += effect.amount; }
      const target = opponent.active!;
      if (damage > 0) {
        const dealt = finalDamage(damage, def.type, creatureOf(target.card));
        target.damage += dealt;
        line += ` for ${dealt} damage`;
      }
      log(state, `${line}.`);
      if (effect?.kind === 'poison') { target.poisoned = true; log(state, `${name(target.card)} is poisoned.`); }
      if (effect?.kind === 'paralyzeFlip') { if (flip(state)) { target.paralyzed = true; log(state, `Heads: ${name(target.card)} is paralyzed.`); } else log(state, 'Tails: no paralysis.'); }
      if (effect?.kind === 'heal') me.damage = Math.max(0, me.damage - effect.amount);
      if (effect?.kind === 'draw') draw(player, effect.count);
      if (effect?.kind === 'benchHit') opponent.bench.forEach(b => { b.damage += effect.amount; });
      if (effect?.kind === 'recoil') { me.damage += effect.amount; log(state, `${name(me.card)} took ${effect.amount} recoil.`); }
      if (effect?.kind === 'discardEnergy') player.discard.push(...me.energy.splice(Math.max(0, me.energy.length - effect.count)));
      if (resolveKnockouts(state)) break;
      finishTurn(state);
      break;
    }
    case 'endTurn':
      finishTurn(state);
      break;
    case 'promote': {
      const index = player.bench.findIndex(b => b.card.uid === action.target);
      player.active = player.bench.splice(index, 1)[0];
      state.pendingPromote = state.pendingPromote.filter(side => side !== action.player);
      log(state, `${player.name} sent out ${name(player.active.card)}.`);
      if (!state.pendingPromote.length) beginNextTurn(state);
      break;
    }
  }
  return state;
}

// ── Computer opponent ───────────────────────────────────────────────────────────────────
/** The computer player that must act now, if any. */
export function aiToAct(state: GameState): Side | null {
  if (state.phase === 'over') return null;
  if (state.phase === 'setup') return ([0, 1] as Side[]).find(side => state.players[side].ai && !state.players[side].ready) ?? null;
  if (state.phase === 'promote') return state.pendingPromote.find(side => state.players[side].ai) ?? null;
  return state.players[state.current].ai ? state.current : null;
}

const bestAttackDamage = (ip: InPlay) => Math.max(0, ...creatureOf(ip.card).attacks.filter(a => canPay(a.cost, ip)).map(a => baseDamage(a, ip)));
const strength = (ip: InPlay) => hpLeft(ip) + bestAttackDamage(ip) * 2 + ip.energy.length * 15;
const strongestAttack = (def: CreatureDef) => def.attacks[def.attacks.length - 1];

function attachScore(state: GameState, side: Side, card: Card, ip: InPlay): number {
  const type = (cardDef(card) as EnergyDef).type;
  const def = creatureOf(ip.card);
  // Plan for the evolution this creature can become, if one is in the deck list.
  const next = CREATURES.find(c => c.evolvesFrom === def.id);
  const goal = strongestAttack(next ?? def).cost;
  const before = unpaid(goal, energyTypes(ip));
  const after = unpaid(goal, [...energyTypes(ip), type]);
  let score = (before - after) * 5;
  if (ip === state.players[side].active) score += 3;
  if (type === def.type) score += 1;
  return score;
}

/** One action for a computer player. Normal plays sensibly; easy skips trainers and retreats. */
export function chooseAiAction(state: GameState, side: Side): Action {
  const player = state.players[side];
  const opponent = state.players[other(side)];
  const level = player.ai ?? 'normal';
  const legal = legalActions(state, side);
  const pick = <T extends Action['type']>(type: T) => legal.filter((a): a is Extract<Action, { type: T }> => a.type === type);
  const card = (uid: string) => player.hand.find(c => c.uid === uid)!;
  const ip = (uid: string) => findInPlay(player, uid)!;

  if (state.phase === 'setup') {
    if (!player.active) {
      const options = pick('setActive');
      return options.reduce((best, a) => creatureOf(card(a.card)).hp > creatureOf(card(best.card)).hp ? a : best, options[0]);
    }
    const bench = pick('bench');
    if (bench.length && player.bench.length < 3) return bench[0];
    return { type: 'ready', player: side };
  }
  if (state.phase === 'promote') {
    const options = pick('promote');
    return options.reduce((best, a) => strength(ip(a.target)) > strength(ip(best.target)) ? a : best, options[0]);
  }

  const evolve = pick('evolve');
  if (evolve.length) return evolve.find(a => a.target === player.active?.card.uid) ?? evolve[0];
  const bench = pick('bench');
  if (bench.length && player.bench.length < 4) return bench[0];

  if (level === 'normal') {
    const trainers = pick('trainer');
    const byEffect = (effect: TrainerEffect) => trainers.filter(a => (cardDef(card(a.card)) as TrainerDef).effect === effect);
    const search = byEffect('search');
    if (search.length && !player.hand.some(isBasic) && player.bench.length < 3) return search[0];
    const drawCards = byEffect('draw');
    if (drawCards.length && player.hand.length <= 4 && player.deck.length > 6) return drawCards[0];
    const heal = byEffect('heal').filter(a => ip(a.target!).damage >= 30);
    if (heal.length) return heal.reduce((best, a) => ip(a.target!).damage + (a.target === player.active?.card.uid ? 15 : 0) > ip(best.target!).damage + (best.target === player.active?.card.uid ? 15 : 0) ? a : best, heal[0]);
    const active = player.active!;
    const opponentHit = opponent.active ? bestAttackDamage(opponent.active) * (creatureOf(active.card).weakness === creatureOf(opponent.active.card).type ? 2 : 1) : 0;
    const switchTo = byEffect('switch').filter(a => strength(ip(a.target!)) > strength(active) && bestAttackDamage(ip(a.target!)) > 0);
    if (switchTo.length && (hpLeft(active) <= opponentHit || bestAttackDamage(active) === 0)) return switchTo[0];
  }

  if (!state.energyPlayed) {
    const attach = pick('attach');
    if (attach.length) {
      const scored = attach.map(a => ({ a, score: attachScore(state, side, card(a.card), ip(a.target)) })).sort((x, y) => y.score - x.score);
      if (level === 'easy' || scored[0].score > 0) return scored[0].a;
    }
  }

  const attacks = pick('attack');
  if (level === 'normal' && player.active) {
    const retreat = pick('retreat').filter(a => bestAttackDamage(ip(a.target)) > 0);
    if (!attacks.length && retreat.length) return retreat.reduce((best, a) => strength(ip(a.target)) > strength(ip(best.target)) ? a : best, retreat[0]);
  }
  if (attacks.length) {
    if (level === 'easy') return attacks[state.turn % attacks.length];
    const me = player.active!;
    const meDef = creatureOf(me.card);
    const target = opponent.active!;
    const value = (index: number) => {
      const attack = meDef.attacks[index];
      let base = baseDamage(attack, me);
      if (attack.effect?.kind === 'flipBonus') base += attack.effect.amount / 2;
      const dealt = finalDamage(base, meDef.type, creatureOf(target.card));
      let score = dealt + (dealt >= hpLeft(target) ? 1000 : 0);
      const e = attack.effect;
      if (e?.kind === 'poison' && !target.poisoned) score += 15;
      if (e?.kind === 'paralyzeFlip') score += 10;
      if (e?.kind === 'heal') score += Math.min(e.amount, me.damage) / 2;
      if (e?.kind === 'benchHit') score += opponent.bench.length * e.amount;
      if (e?.kind === 'recoil' && hpLeft(me) <= e.amount) score -= 200;
      if (e?.kind === 'discardEnergy' && dealt < hpLeft(target)) score -= 25;
      return score;
    };
    return attacks.reduce((best, a) => value(a.index) > value(best.index) ? a : best, attacks[0]);
  }
  return { type: 'endTurn', player: side };
}

// ── Simulation ──────────────────────────────────────────────────────────────────────────
export interface MatchResult { winner: Side | 'draw'; turns: number; firstPlayer: Side }
export function simulateMatch(decks: [string, string], seed: number, levels: [AiLevel, AiLevel] = ['normal', 'normal']): MatchResult {
  let state = newGame({ decks, ai: levels, names: ['Deck A', 'Deck B'], seed });
  const firstPlayer = state.current;
  for (let step = 0; step < 20000 && state.phase !== 'over'; step++) {
    const side = aiToAct(state);
    if (side === null) break;
    state = applyAction(state, chooseAiAction(state, side));
  }
  return { winner: state.phase === 'over' ? state.winner! : 'draw', turns: state.turn, firstPlayer };
}
export interface SimulationSummary { games: number; wins: [number, number]; draws: number; averageTurns: number; firstPlayerWins: number }
export function simulateMany(decks: [string, string], games: number, seed = 1, levels: [AiLevel, AiLevel] = ['normal', 'normal']): SimulationSummary {
  const summary: SimulationSummary = { games, wins: [0, 0], draws: 0, averageTurns: 0, firstPlayerWins: 0 };
  let turns = 0;
  for (let i = 0; i < games; i++) {
    const result = simulateMatch(decks, seed + i * 7919, levels);
    turns += result.turns;
    if (result.winner === 'draw') summary.draws++;
    else { summary.wins[result.winner]++; if (result.winner === result.firstPlayer) summary.firstPlayerWins++; }
  }
  summary.averageTurns = games ? turns / games : 0;
  return summary;
}
