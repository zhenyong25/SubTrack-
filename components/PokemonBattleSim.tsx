import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, Flag, Loader2, RotateCcw, Swords, Trophy } from 'lucide-react';
import {
  DECKS, HEAL_AMOUNT, KNOCKOUTS_TO_WIN, POISON_DAMAGE, aiToAct, applyAction, canPay, cardDef, chooseAiAction, hpLeft, legalActions, newGame, simulateMany,
  type Action, type AiLevel, type Attack, type Card, type Cost, type CreatureDef, type EnergyType, type GameState, type InPlay, type SimulationSummary,
} from '../services/tcgBattleEngine';

// Battle sim: play Creature Clash, an original creature card battle game, against the computer,
// or run many computer-vs-computer games to compare decks. Your win record stays on this device.

const RECORD_KEY = 'subtrack_battle_record';
const SETUP_KEY = 'subtrack_battle_setup';
const AI_DELAY_MS = 600;
const TYPE_STYLE: Record<Cost, { chip: string; bar: string }> = {
  Flame: { chip: 'bg-orange-500 text-white', bar: 'from-orange-500/25' },
  Tide: { chip: 'bg-sky-500 text-white', bar: 'from-sky-500/25' },
  Leaf: { chip: 'bg-emerald-500 text-white', bar: 'from-emerald-500/25' },
  Spark: { chip: 'bg-yellow-400 text-slate-900', bar: 'from-yellow-400/30' },
  Mind: { chip: 'bg-purple-500 text-white', bar: 'from-purple-500/25' },
  Stone: { chip: 'bg-amber-700 text-white', bar: 'from-amber-700/25' },
  Any: { chip: 'bg-slate-300 text-slate-700 dark:bg-slate-600 dark:text-slate-100', bar: 'from-slate-400/20' },
};
const select = 'rounded-xl border border-border bg-background px-3 py-2 text-sm text-textMain';
interface Record3 { wins: number; losses: number; draws: number }

function readJson<T>(key: string, fallback: T): T {
  try { const raw = localStorage.getItem(key); return raw ? { ...fallback, ...JSON.parse(raw) } : fallback; } catch { return fallback; }
}
function writeJson(key: string, value: unknown) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked */ } }

export function effectText(attack: Attack): string {
  const e = attack.effect;
  if (!e) return '';
  switch (e.kind) {
    case 'heal': return `Heal ${e.amount} from this creature.`;
    case 'poison': return `The defender is poisoned (${POISON_DAMAGE} after each turn).`;
    case 'paralyzeFlip': return 'Flip a coin. Heads: the defender is paralyzed.';
    case 'draw': return `Draw ${e.count} card${e.count === 1 ? '' : 's'}.`;
    case 'benchHit': return `${e.amount} damage to each of the opponent's benched creatures.`;
    case 'recoil': return `This creature takes ${e.amount} damage.`;
    case 'extraEnergy': return `+${e.amount} for each energy beyond the cost (up to 2).`;
    case 'flipBonus': return `Flip a coin. Heads: +${e.amount} damage.`;
    case 'discardEnergy': return `Discard ${e.count} energy from this creature.`;
  }
}

const Pip: React.FC<{ type: Cost; size?: string }> = ({ type, size = 'h-4 w-4 text-[9px]' }) => (
  <span title={type} className={`inline-flex ${size} items-center justify-center rounded-full font-black ${TYPE_STYLE[type].chip}`}>{type === 'Any' ? '★' : type[0]}</span>
);

const CreatureTile: React.FC<{ ip: InPlay; highlight?: boolean; onClick?: () => void; label?: string }> = ({ ip, highlight, onClick, label }) => {
  const def = cardDef(ip.card) as CreatureDef;
  const left = Math.max(0, hpLeft(ip));
  const pct = (left / def.hp) * 100;
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag type={onClick ? 'button' : undefined} onClick={onClick} data-target={highlight ? '' : undefined} aria-label={label || `${def.name}, ${left} of ${def.hp} HP`}
      className={`relative w-28 shrink-0 rounded-2xl border bg-gradient-to-b ${TYPE_STYLE[def.type].bar} to-transparent p-2 text-left transition-all ${highlight ? 'border-primary ring-2 ring-primary' : 'border-border'} ${onClick ? 'hover:-translate-y-0.5 cursor-pointer' : ''}`}>
      <div className="flex items-center justify-between gap-1">
        <span className="truncate text-xs font-bold text-textMain">{def.name}</span>
        <Pip type={def.type} />
      </div>
      <div className="my-1 text-center text-3xl leading-none" aria-hidden>{def.glyph}</div>
      <div className="h-1.5 overflow-hidden rounded-full bg-border">
        <div className={`h-full ${pct > 50 ? 'bg-emerald-500' : pct > 25 ? 'bg-amber-500' : 'bg-red-500'}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-0.5 text-[10px] font-semibold text-secondary">{left}/{def.hp} HP{def.stage === 1 ? ' · Stage 1' : ''}</div>
      <div className="mt-1 flex min-h-4 flex-wrap gap-0.5">
        {ip.energy.map(e => <Pip key={e.uid} type={(cardDef(e) as { type: EnergyType }).type} size="h-3.5 w-3.5 text-[8px]" />)}
      </div>
      {(ip.poisoned || ip.paralyzed) && (
        <div className="absolute -top-2 right-1 flex gap-0.5">
          {ip.poisoned && <span className="rounded-full bg-purple-600 px-1.5 text-[9px] font-black text-white">PSN</span>}
          {ip.paralyzed && <span className="rounded-full bg-yellow-500 px-1.5 text-[9px] font-black text-slate-900">PAR</span>}
        </div>
      )}
    </Tag>
  );
}

const HandCard: React.FC<{ card: Card; selected: boolean; playable: boolean; onClick: () => void }> = ({ card, selected, playable, onClick }) => {
  const def = cardDef(card);
  const body = def.kind === 'creature'
    ? <><span className="text-2xl" aria-hidden>{def.glyph}</span><span className="text-[10px] font-semibold text-secondary">{def.stage === 0 ? 'Basic' : `From ${cardDef(def.evolvesFrom!).name}`} · {def.hp} HP</span></>
    : def.kind === 'energy'
      ? <><Pip type={def.type} size="h-7 w-7 text-xs" /><span className="text-[10px] font-semibold text-secondary">Energy</span></>
      : <><span className="text-2xl" aria-hidden>🎒</span><span className="text-[10px] leading-tight text-secondary">{def.text}</span></>;
  return (
    <button type="button" onClick={onClick} aria-pressed={selected} data-hand-card={def.kind}
      className={`flex h-32 w-24 shrink-0 flex-col items-center justify-start gap-1 rounded-xl border bg-surface p-2 text-center transition-all ${selected ? '-translate-y-2 border-primary ring-2 ring-primary' : 'border-border'} ${playable ? 'hover:-translate-y-1' : 'opacity-60'}`}>
      <span className="w-full truncate text-xs font-bold text-textMain">{def.name}</span>
      {body}
    </button>
  );
}

function SideInfo({ state, side }: { state: GameState; side: 0 | 1 }) {
  const p = state.players[side];
  const deck = DECKS.find(d => d.id === p.deckId);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-secondary">
      <span className="font-bold text-textMain">{p.name}</span>
      <span>{deck?.name}</span>
      <span>Hand {p.hand.length}</span>
      <span>Deck {p.deck.length}</span>
      <span>Discard {p.discard.length}</span>
      <span className="flex items-center gap-1" aria-label={`${p.knockouts} of ${KNOCKOUTS_TO_WIN} knockouts`}>
        KOs {Array.from({ length: KNOCKOUTS_TO_WIN }, (_, i) => <Trophy key={i} size={13} className={i < p.knockouts ? 'text-amber-500' : 'text-border'} />)}
      </span>
    </div>
  );
}

const sameAction = (a: Action, b: Action) => JSON.stringify(a) === JSON.stringify(b);

export default function PokemonBattleSim() {
  const saved = readJson(SETUP_KEY, { deck: 'inferno', rival: 'random', level: 'normal' as AiLevel });
  const [deck, setDeck] = useState(saved.deck);
  const [rival, setRival] = useState(saved.rival);
  const [level, setLevel] = useState<AiLevel>(saved.level);
  const [game, setGame] = useState<GameState | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [retreating, setRetreating] = useState(false);
  const [error, setError] = useState('');
  const [record, setRecord] = useState<Record3>(() => readJson(RECORD_KEY, { wins: 0, losses: 0, draws: 0 }));
  const counted = useRef<GameState | null>(null);

  useEffect(() => writeJson(SETUP_KEY, { deck, rival, level }), [deck, rival, level]);

  // The computer acts one step at a time so you can follow its turn.
  useEffect(() => {
    if (!game || aiToAct(game) === null) return;
    const timer = setTimeout(() => setGame(current => {
      if (!current) return current;
      const side = aiToAct(current);
      return side === null ? current : applyAction(current, chooseAiAction(current, side));
    }), game.phase === 'setup' ? 0 : AI_DELAY_MS);
    return () => clearTimeout(timer);
  }, [game]);

  useEffect(() => {
    if (!game || game.phase !== 'over' || counted.current === game) return;
    counted.current = game;
    setRecord(previous => {
      const next = { ...previous };
      if (game.winner === 0) next.wins++; else if (game.winner === 1) next.losses++; else next.draws++;
      writeJson(RECORD_KEY, next);
      return next;
    });
  }, [game]);

  const start = () => {
    const rivalDeck = rival === 'random' ? DECKS[Math.floor(Math.random() * DECKS.length)].id : rival;
    counted.current = null;
    setSelected(null); setRetreating(false); setError('');
    setGame(newGame({ decks: [deck, rivalDeck], ai: [null, level], names: ['You', 'Rival'] }));
  };

  const myMove = !!game && aiToAct(game) === null && game.phase !== 'over' && (game.phase !== 'main' || game.current === 0);
  const legal = useMemo(() => (game && myMove ? legalActions(game, 0) : []), [game, myMove]);
  const act = (action: Action) => {
    if (!game) return;
    try { setGame(applyAction(game, action)); setError(''); } catch (e) { setError(e instanceof Error ? e.message : 'That move is not allowed.'); }
    setSelected(null); setRetreating(false);
  };

  if (!game) return <Lobby {...{ deck, setDeck, rival, setRival, level, setLevel, record, start }} />;

  const me = game.players[0];
  const rivalPlayer = game.players[1];
  const forCard = (uid: string) => legal.filter(a => 'card' in a && a.card === uid);
  const selectedActions = selected ? forCard(selected) : [];
  const targetAction = (uid: string): Action | undefined => {
    if (game.phase === 'promote') return legal.find(a => a.type === 'promote' && a.target === uid);
    if (retreating) return legal.find(a => a.type === 'retreat' && a.target === uid);
    return selectedActions.find(a => 'target' in a && a.target === uid);
  };
  const clickHand = (card: Card) => {
    setRetreating(false);
    if (game.phase === 'setup') {
      const action = legal.find(a => a.type === (me.active ? 'bench' : 'setActive') && 'card' in a && a.card === card.uid);
      if (action) act(action); else setError(cardDef(card).kind === 'creature' ? 'Only basic creatures can start in play.' : 'Pick a basic creature.');
      return;
    }
    setError('');
    setSelected(selected === card.uid ? null : card.uid);
  };
  const clickMine = (ip: InPlay) => {
    const action = targetAction(ip.card.uid);
    if (action) act(action);
  };

  const prompt = (() => {
    if (game.phase === 'over') return game.winner === 0 ? 'You won!' : game.winner === 1 ? 'Rival won this one.' : 'It\'s a draw.';
    if (game.phase === 'setup') return me.ready ? 'Waiting for the rival…' : me.active ? 'Add basic creatures to your bench (optional), then start.' : 'Pick a basic creature from your hand to be your active creature.';
    if (game.phase === 'promote') return game.pendingPromote.includes(0) ? 'Your creature was knocked out. Choose one from your bench to send out.' : 'Rival is choosing a creature…';
    if (game.current === 1) return 'Rival is taking their turn…';
    if (retreating) return 'Choose a benched creature to swap in.';
    const chosen = selected ? me.hand.find(c => c.uid === selected) : undefined;
    if (chosen) {
      const def = cardDef(chosen);
      if (!selectedActions.length) return `${def.name} can't be played right now.`;
      if (selectedActions.some(a => 'target' in a && a.target)) return `Choose a creature for ${def.name}.`;
      return `Play ${def.name}?`;
    }
    return game.turn === 1 ? 'Your turn. The first player can\'t attack on turn 1.' : 'Your turn: attach one energy, play cards, then attack.';
  })();

  const active = me.active;
  const activeDef = active ? cardDef(active.card) as CreatureDef : null;
  const untargeted = selectedActions.filter(a => !('target' in a) || !a.target);
  const canRetreat = legal.some(a => a.type === 'retreat');

  return (
    <div className="space-y-3">
      <div className="space-y-3 rounded-3xl border border-border bg-surface p-4">
        <SideInfo state={game} side={1} />
        <div className="flex items-end gap-3 overflow-x-auto pb-1">
          {rivalPlayer.bench.map(ip => <CreatureTile key={ip.card.uid} ip={ip} />)}
          {!rivalPlayer.bench.length && <span className="text-xs text-secondary">Rival bench is empty.</span>}
        </div>
        <div className="flex justify-center">{rivalPlayer.active ? <CreatureTile ip={rivalPlayer.active} /> : <div className="h-32 w-28 rounded-2xl border border-dashed border-border" />}</div>

        <div className="rounded-2xl bg-background p-3">
          <p className="text-sm font-bold text-textMain" role="status">{prompt}</p>
          {error && <p role="alert" className="mt-1 text-xs text-red-500">{error}</p>}
          <ol className="mt-2 max-h-28 space-y-0.5 overflow-y-auto text-xs text-secondary" aria-label="Battle log">
            {game.log.slice(-8).map((line, i) => <li key={`${game.log.length}-${i}`}>{line}</li>)}
          </ol>
        </div>

        <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start sm:justify-center">
          {active ? <CreatureTile ip={active} highlight={!!targetAction(active.card.uid)} onClick={targetAction(active.card.uid) ? () => clickMine(active) : undefined} /> : <div className="h-32 w-28 rounded-2xl border border-dashed border-border" />}
          {activeDef && game.phase !== 'setup' && (
            <div className="w-full max-w-sm space-y-2">
              {activeDef.attacks.map((attack, index) => {
                const action: Action = { type: 'attack', player: 0, index };
                const allowed = legal.some(a => sameAction(a, action));
                return (
                  <button key={attack.name} type="button" data-attack disabled={!allowed} onClick={() => act(action)}
                    className={`w-full rounded-xl border p-2 text-left transition-colors ${allowed ? 'border-primary bg-primary/10 hover:bg-primary/20' : 'border-border opacity-60'}`}>
                    <span className="flex items-center gap-2">
                      <span className="flex gap-0.5">{attack.cost.map((c, i) => <Pip key={i} type={c} />)}</span>
                      <span className="flex-1 text-sm font-bold text-textMain">{attack.name}</span>
                      <span className="text-sm font-black text-textMain">{attack.damage || ''}{attack.effect?.kind === 'extraEnergy' || attack.effect?.kind === 'flipBonus' ? '+' : ''}</span>
                    </span>
                    {attack.effect && <span className="mt-0.5 block text-[11px] text-secondary">{effectText(attack)}</span>}
                    {!allowed && myMove && game.phase === 'main' && active && !canPay(attack.cost, active) && <span className="block text-[11px] text-secondary">Needs more energy.</span>}
                  </button>
                );
              })}
              <p className="text-[11px] text-secondary">
                Weak to {activeDef.weakness ? <Pip type={activeDef.weakness} /> : '—'} ×2 · Resists {activeDef.resistance ? <Pip type={activeDef.resistance} /> : '—'} −30 · Retreat {activeDef.retreat || 'free'}
              </p>
              <div className="flex gap-2">
                <button type="button" disabled={!canRetreat} onClick={() => { setSelected(null); setRetreating(!retreating); }}
                  className={`flex-1 rounded-xl border px-3 py-2 text-sm font-bold ${retreating ? 'border-primary text-primary' : 'border-border text-secondary'} disabled:opacity-50`}>
                  {retreating ? 'Cancel retreat' : 'Retreat'}
                </button>
                <button type="button" disabled={!legal.some(a => a.type === 'endTurn')} onClick={() => act({ type: 'endTurn', player: 0 })}
                  className="flex-1 rounded-xl bg-primary px-3 py-2 text-sm font-bold text-white disabled:opacity-50">End turn</button>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-end gap-3 overflow-x-auto pb-1 pt-2">
          {me.bench.map(ip => <CreatureTile key={ip.card.uid} ip={ip} highlight={!!targetAction(ip.card.uid)} onClick={targetAction(ip.card.uid) ? () => clickMine(ip) : undefined} />)}
          {!me.bench.length && <span className="text-xs text-secondary">Your bench is empty (up to 5).</span>}
        </div>
        <SideInfo state={game} side={0} />
      </div>

      <div className="rounded-3xl border border-border bg-surface p-4">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-bold text-textMain">Your hand</h3>
          {untargeted.map(action => (
            <button key={action.type} type="button" onClick={() => act(action)} className="rounded-full bg-primary px-3 py-1 text-xs font-bold text-white">
              {action.type === 'bench' ? 'Put on bench' : 'Play card'}
            </button>
          ))}
          {game.phase === 'setup' && !me.ready && <button type="button" disabled={!legal.some(a => a.type === 'ready')} onClick={() => act({ type: 'ready', player: 0 })} className="rounded-full bg-primary px-3 py-1 text-xs font-bold text-white disabled:opacity-50">Start battle</button>}
          <span className="flex-1" />
          <button type="button" onClick={() => {
            if (game.phase === 'over') setGame(null);
            else if (confirm('Give up this game? It counts as a loss.')) setGame({ ...game, phase: 'over', winner: 1, pendingPromote: [], log: [...game.log, 'You gave up.'] });
          }}
            className="flex items-center gap-1 rounded-full border border-border px-3 py-1 text-xs font-bold text-secondary">
            {game.phase === 'over' ? <><RotateCcw size={12} /> New game</> : <><Flag size={12} /> Give up</>}
          </button>
        </div>
        <div className="flex gap-2 overflow-x-auto pb-2 pt-2">
          {me.hand.map(card => <HandCard key={card.uid} card={card} selected={selected === card.uid} playable={myMove && forCard(card.uid).length > 0} onClick={() => clickHand(card)} />)}
          {!me.hand.length && <span className="text-xs text-secondary">No cards in hand.</span>}
        </div>
      </div>
    </div>
  );
}

interface LobbyProps {
  deck: string; setDeck: (v: string) => void; rival: string; setRival: (v: string) => void;
  level: AiLevel; setLevel: (v: AiLevel) => void; record: Record3; start: () => void;
}
function Lobby({ deck, setDeck, rival, setRival, level, setLevel, record, start }: LobbyProps) {
  return (
    <div className="space-y-4">
      <div className="rounded-3xl border border-border bg-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-textMain"><Swords size={18} /> Creature Clash</h2>
            <p className="mt-1 max-w-xl text-sm text-secondary">An original creature card battle game. Attach one energy a turn, evolve your basics, and attack. Weakness doubles damage. The first to {KNOCKOUTS_TO_WIN} knockouts wins, or when the other side has no creatures left.</p>
          </div>
          <p className="text-sm text-secondary"><span className="font-bold text-textMain">{record.wins}</span> W · <span className="font-bold text-textMain">{record.losses}</span> L{record.draws ? ` · ${record.draws} D` : ''}</p>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {DECKS.map(d => (
            <button key={d.id} type="button" onClick={() => setDeck(d.id)} aria-pressed={deck === d.id}
              className={`rounded-2xl border p-3 text-left transition-colors ${deck === d.id ? 'border-primary bg-primary/10' : 'border-border hover:border-primary/50'}`}>
              <span className="flex items-center gap-1.5 text-sm font-bold text-textMain">{d.types.map(t => <Pip key={t} type={t} />)} {d.name}</span>
              <span className="mt-1 block text-xs text-secondary">{d.blurb}</span>
            </button>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="text-xs font-semibold text-secondary">Rival deck
            <select value={rival} onChange={e => setRival(e.target.value)} className={`mt-1 block ${select}`}>
              <option value="random">Random</option>
              {DECKS.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-secondary">Rival skill
            <select value={level} onChange={e => setLevel(e.target.value as AiLevel)} className={`mt-1 block ${select}`}>
              <option value="easy">Easy</option>
              <option value="normal">Normal</option>
            </select>
          </label>
          <button type="button" onClick={start} className="flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-white"><Swords size={15} /> Start battle</button>
        </div>
        <details className="mt-4 text-xs text-secondary">
          <summary className="cursor-pointer font-semibold">How to play</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Each deck has 40 cards. You draw 7 to start and 1 at the start of each turn.</li>
            <li>Setup: put a basic creature in your active spot and up to 5 on your bench.</li>
            <li>On your turn: put basics on the bench, evolve creatures that have been in play since an earlier turn (not on either player's first turn), attach one energy, play trainers, and retreat once by discarding energy.</li>
            <li>Attacking ends your turn. The player who goes first can't attack on turn 1.</li>
            <li>Poison deals {POISON_DAMAGE} after each turn. A paralyzed creature can't attack or retreat during its next turn. Field Medic heals {HEAL_AMOUNT}.</li>
            <li>You lose if you can't draw at the start of your turn.</li>
          </ul>
        </details>
      </div>
      <DeckSimulator />
    </div>
  );
}

function DeckSimulator() {
  const [a, setA] = useState(DECKS[0].id);
  const [b, setB] = useState(DECKS[1].id);
  const [games, setGames] = useState(200);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ a: string; b: string; summary: SimulationSummary } | null>(null);
  const run = () => {
    setRunning(true);
    setTimeout(() => {
      setResult({ a, b, summary: simulateMany([a, b], games, Math.floor(Math.random() * 1e6)) });
      setRunning(false);
    }, 30);
  };
  const name = (id: string) => DECKS.find(d => d.id === id)?.name || id;
  const pct = (n: number) => result ? `${Math.round((n / result.summary.games) * 100)}%` : '';
  return (
    <div className="rounded-3xl border border-border bg-surface p-5">
      <h3 className="flex items-center gap-2 text-base font-bold text-textMain"><BarChart3 size={16} /> Deck simulator</h3>
      <p className="mt-1 text-sm text-secondary">Have the computer play one deck against another many times and compare win rates.</p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold text-secondary">Deck A
          <select value={a} onChange={e => setA(e.target.value)} className={`mt-1 block ${select}`}>{DECKS.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
        </label>
        <label className="text-xs font-semibold text-secondary">Deck B
          <select value={b} onChange={e => setB(e.target.value)} className={`mt-1 block ${select}`}>{DECKS.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
        </label>
        <label className="text-xs font-semibold text-secondary">Games
          <select value={games} onChange={e => setGames(Number(e.target.value))} className={`mt-1 block ${select}`}>{[50, 200, 500, 1000].map(n => <option key={n} value={n}>{n}</option>)}</select>
        </label>
        <button type="button" onClick={run} disabled={running} className="flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-white disabled:opacity-60">
          {running ? <Loader2 size={15} className="animate-spin" /> : <BarChart3 size={15} />} Run
        </button>
      </div>
      {result && (
        <div className="mt-4 space-y-2" aria-live="polite">
          <div className="flex h-3 overflow-hidden rounded-full bg-border">
            <div className="bg-primary" style={{ width: pct(result.summary.wins[0]) }} />
            <div className="bg-slate-400" style={{ width: pct(result.summary.draws) }} />
          </div>
          <div className="flex flex-wrap justify-between gap-2 text-sm">
            <span><span className="font-bold text-textMain">{name(result.a)}</span> <span className="text-secondary">{result.summary.wins[0]} wins ({pct(result.summary.wins[0])})</span></span>
            <span><span className="font-bold text-textMain">{name(result.b)}</span> <span className="text-secondary">{result.summary.wins[1]} wins ({pct(result.summary.wins[1])})</span></span>
          </div>
          <p className="text-xs text-secondary">
            {result.summary.games} games · {result.summary.draws} draws · {result.summary.averageTurns.toFixed(1)} turns on average · the player going first won {pct(result.summary.firstPlayerWins)}
          </p>
        </div>
      )}
    </div>
  );
}
