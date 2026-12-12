import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, BarChart3, CheckCircle2, ChevronLeft, ChevronRight, Cloud, Coins, Copy, FileText, Hand, HardDrive, Info, Layers, ListChecks, Loader2, MapPin, Percent, Search, Sparkles, Trash2, TrendingUp, Trophy, Upload, X } from 'lucide-react';
import { CardTitle, HandGrid, RangeBar, SplitCard, StackJourney, WhereChipsCard } from './PokerHandsCharts';
import { usePokerHands } from './usePokerHands';
import type { PokerMttTournament } from '../types';
import { cashSessionIds, contributions, planHandImport, STREET_NAMES, type HandGame, type HandImportPlan, type ParsedHand } from '../services/ggHandHistory';
import { analyzeHands, habitRange, POSITION_ORDER, type HabitRow, type HandAnalysis, type HandFacts, type HandInsight } from '../services/pokerHandAnalysis';
import { addStoredHands, clearStoredHands } from '../services/pokerHandStore';
import { ggMeta, readZipTexts } from '../services/ggTournamentImport';
import { reviewOf, type HandReview } from '../services/pokerHandReview';
import { DecisionNote, DecisionReviewCard, useHandReviews, VerdictChip } from './PokerDecisionReview';

// Poker > Tournaments > Hands and Poker > Cash games > Hands: imported GG hand histories,
// reviewed. Playing habits against typical winning ranges, short-stack shoves against a push/fold
// chart (tournaments), all-in luck, and key hands to replay.

const BOX = 'min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-sm';
const pct = (value?: number) => (value === undefined ? '-' : `${Math.round(value * 100)}%`);
const bb = (value: number, signed = false) => {
  const text = Math.abs(value) >= 100 ? Math.round(value).toLocaleString() : value.toFixed(1).replace(/\.0$/, '');
  return `${signed && value > 0 ? '+' : ''}${text} bb`;
};
const tone = (value: number) => (value > 0 ? 'text-emerald-500' : value < 0 ? 'text-red-500' : 'text-textMain');
const usd = (value: number) => `${value < 0 ? '-' : value > 0 ? '+' : ''}$${Math.abs(value).toFixed(2)}`;
export const centsText = (cents: number, signed = false) => `${cents < 0 ? '-' : signed && cents > 0 ? '+' : ''}$${Math.abs(cents / 100).toFixed(2)}`;
const rangeText = (game: HandGame, id: string) => habitRange(game, id).map(v => `${Math.round(v * 100)}`).join('–') + '%';
const when = (playedAt: string) => {
  const date = new Date(`${playedAt}`);
  return Number.isNaN(date.getTime()) ? playedAt : date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const SUIT: Record<string, { symbol: string; className: string; name: string }> = {
  s: { symbol: '♠', className: 'text-slate-800 dark:text-slate-100', name: 'spades' },
  h: { symbol: '♥', className: 'text-red-500', name: 'hearts' },
  d: { symbol: '♦', className: 'text-blue-500', name: 'diamonds' },
  c: { symbol: '♣', className: 'text-emerald-600 dark:text-emerald-400', name: 'clubs' },
};
const RANK_NAME: Record<string, string> = { A: 'Ace', K: 'King', Q: 'Queen', J: 'Jack', T: '10' };

const CardChip: React.FC<{ card: string }> = ({ card }) => {
  const suit = SUIT[card[1]] || SUIT.s;
  return (
    <span className={`inline-flex h-6 min-w-[1.6rem] items-center justify-center rounded-md border border-border bg-white px-1 text-xs font-extrabold shadow-sm dark:bg-slate-900 ${suit.className}`} title={`${RANK_NAME[card[0]] || card[0]} of ${suit.name}`}>
      {card[0] === 'T' ? '10' : card[0]}{suit.symbol}
    </span>
  );
};
const Cards: React.FC<{ cards?: string[]; className?: string }> = ({ cards, className = '' }) => (
  <span className={`inline-flex gap-0.5 ${className}`}>{cards?.length ? cards.map(card => <CardChip key={card} card={card} />) : <span className="text-xs text-secondary">-</span>}</span>
);

const Tile: React.FC<{ label: string; value: string; note?: string; valueTone?: string; Icon: React.ElementType }> = ({ label, value, note, valueTone = 'text-textMain', Icon }) => (
  <div className="min-w-0 rounded-2xl border border-border bg-background p-4">
    <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-secondary"><Icon size={13} className="shrink-0 text-primary" aria-hidden />{label}</p>
    <p className={`mt-2 break-words text-lg font-extrabold tabular-nums sm:text-xl ${valueTone}`}>{value}</p>
    {note && <p className="mt-1 text-[11px] text-secondary">{note}</p>}
  </div>
);

const INSIGHT_STYLE: Record<HandInsight['tone'], { Icon: React.ElementType; className: string; label: string }> = {
  good: { Icon: CheckCircle2, className: 'text-emerald-500', label: 'Strength' },
  bad: { Icon: AlertTriangle, className: 'text-amber-500', label: 'Leak' },
  neutral: { Icon: Info, className: 'text-secondary', label: 'Note' },
};

const STATUS: Record<HabitRow['status'], { text: string; className: string }> = {
  ok: { text: 'In range', className: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' },
  low: { text: 'Low', className: 'bg-amber-500/15 text-amber-600 dark:text-amber-400' },
  high: { text: 'High', className: 'bg-amber-500/15 text-amber-600 dark:text-amber-400' },
  few: { text: 'Few hands', className: 'bg-background text-secondary' },
};

const HabitsCard: React.FC<{ habits: HabitRow[]; game: HandGame }> = ({ habits, game }) => (
  <div className={BOX}>
    <CardTitle Icon={ListChecks} title="Your habits vs typical winning players" note={`Typical ranges for low-stakes ${game === 'cash' ? '6-max cash games' : '8-max tournaments'}: rough guides, not rules. The green band is the typical range; the marker is you.`} />
    <table className="mt-2 w-full table-fixed text-left text-xs">
      <colgroup><col /><col className="w-12" /><col className="w-[4.5rem]" /><col className="w-[4.5rem]" /></colgroup>
      <thead className="text-[10px] uppercase tracking-wide text-secondary">
        <tr><th className="py-1.5 pr-2 font-bold" /><th className="py-1.5 pr-2 text-right font-bold">You</th><th className="py-1.5 pr-2 text-right font-bold">Typical</th><th className="py-1.5 text-right font-bold" /></tr>
      </thead>
      <tbody className="divide-y divide-border">
        {habits.map(habit => (
          <tr key={habit.id} className="text-textMain">
            <td className="py-2 pr-2"><p className="break-words font-semibold">{habit.label}</p><p className="break-words text-[10px] leading-snug text-secondary">{habit.help}</p><RangeBar value={habit.value} low={habit.low} high={habit.high} ok={habit.status === 'ok' || habit.status === 'few'} /></td>
            <td className="py-2 pr-2 text-right font-bold tabular-nums" title={`${habit.sample} chances`}>{pct(habit.value)}</td>
            <td className="whitespace-nowrap py-2 pr-2 text-right tabular-nums text-secondary">{habit.high >= 1 ? `${pct(habit.low)}+` : `${pct(habit.low)}–${pct(habit.high)}`}</td>
            <td className="py-2 text-right"><span className={`inline-block whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-bold ${STATUS[habit.status].className}`}>{STATUS[habit.status].text}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

type KeyFilter = 'busts' | 'flagged' | 'allins' | 'biggest' | 'mistakes';
const KEY_FILTERS: Record<HandGame, { id: KeyFilter; label: string }[]> = {
  mtt: [
    { id: 'busts', label: 'Busts' },
    { id: 'flagged', label: 'Off the chart' },
    { id: 'allins', label: 'All-ins' },
    { id: 'biggest', label: 'Biggest pots' },
    { id: 'mistakes', label: 'Likely mistakes' },
  ],
  cash: [
    { id: 'biggest', label: 'Biggest pots' },
    { id: 'busts', label: 'Lost stack' },
    { id: 'allins', label: 'All-ins' },
    { id: 'mistakes', label: 'Likely mistakes' },
  ],
};
const flagged = (f: HandFacts) => f.shove && f.shove.verdict !== 'ok';
function keyHands(analysis: HandAnalysis, filter: KeyFilter, reviews: Map<string, HandReview | null>): HandFacts[] {
  const newest = (list: HandFacts[]) => [...list].reverse();
  // Likely mistakes: the costliest first.
  if (filter === 'mistakes') return analysis.facts.filter(f => (reviews.get(f.hand.id)?.mistakes ?? 0) > 0).sort((a, b) => a.netBb - b.netBb);
  if (filter === 'busts') return newest(analysis.facts.filter(f => f.busted));
  if (filter === 'flagged') return newest(analysis.facts.filter(flagged));
  if (filter === 'allins') return newest(analysis.facts.filter(f => f.allIn));
  return [...analysis.facts].sort((a, b) => b.potBb - a.potBb).filter(f => f.hand.actions.some(a => a.player === 'Hero' && a.type !== 'fold')).slice(0, 40);
}

type KeySort = 'newest' | 'oldest' | 'lost' | 'won' | 'pot';
const KEY_SORTS: { id: KeySort; label: string }[] = [
  { id: 'newest', label: 'Newest first' }, { id: 'oldest', label: 'Oldest first' }, { id: 'lost', label: 'Biggest losses' }, { id: 'won', label: 'Biggest wins' }, { id: 'pot', label: 'Biggest pots' },
];
function sortHands(list: HandFacts[], sort: KeySort) {
  const out = [...list];
  if (sort === 'newest') out.sort((a, b) => b.hand.playedAt.localeCompare(a.hand.playedAt));
  if (sort === 'oldest') out.sort((a, b) => a.hand.playedAt.localeCompare(b.hand.playedAt));
  if (sort === 'lost') out.sort((a, b) => a.netBb - b.netBb);
  if (sort === 'won') out.sort((a, b) => b.netBb - a.netBb);
  if (sort === 'pot') out.sort((a, b) => b.potBb - a.potBb);
  return out;
}

function tags(f: HandFacts, review?: HandReview | null) {
  const out: { text: string; className: string }[] = [];
  if (review?.mistakes) out.push({ text: `${review.mistakes} likely mistake${review.mistakes === 1 ? '' : 's'}`, className: 'bg-red-500/15 text-red-600 dark:text-red-400' });
  if (f.busted) out.push({ text: f.hand.game === 'cash' ? 'Lost stack' : 'Bust', className: 'bg-red-500/15 text-red-600 dark:text-red-400' });
  if (f.hand.cashout.Hero) out.push({ text: 'EV cashout', className: 'bg-background text-secondary' });
  if (f.shove?.verdict === 'tight') out.push({ text: 'Missed shove', className: 'bg-amber-500/15 text-amber-600 dark:text-amber-400' });
  if (f.shove?.verdict === 'loose') out.push({ text: 'Loose shove', className: 'bg-amber-500/15 text-amber-600 dark:text-amber-400' });
  if (f.allIn) out.push({ text: `${Math.round(f.allIn.equity * 100)}% equity`, className: 'bg-background text-secondary' });
  return out;
}

// ------------------------------------------------------------------------------------------ replay

const nameOf = (hand: ParsedHand, player: string) => {
  if (player === 'Hero') return 'You';
  return hand.seats.find(s => s.name === player)?.position || player;
};

const HandReplay: React.FC<{ facts: HandFacts; onClose: () => void; onPrev?: () => void; onNext?: () => void; position?: string }> = ({ facts, onClose, onPrev, onNext, position }) => {
  const { hand } = facts;
  const cash = hand.game === 'cash';
  const money = (chips: number, signed = false) => (cash ? ` (${centsText(chips, signed)})` : '');
  const [copied, setCopied] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  // A new hand starts at the top of the scrolling body.
  useEffect(() => { setCopied(false); body.current?.scrollTo({ top: 0 }); }, [hand.id]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowLeft' && onPrev) onPrev();
      if (event.key === 'ArrowRight' && onNext) onNext();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onPrev, onNext]);
  const lastStreet = hand.actions.length ? Math.max(...hand.actions.map(a => a.street)) : 0;
  const returnedTotal = Object.values<number>(hand.returned).reduce((sum, v) => sum + v, 0);
  const posted = hand.posts.reduce((sum, p) => sum + p.amount, 0);
  const potAt = (street: number) => posted + hand.actions.filter(a => a.street < street).reduce((sum, a) => sum + a.amount, 0) - (street > lastStreet ? returnedTotal : 0);
  const streets = [0, 1, 2, 3].filter(street => street === 0 || hand.board.length >= street + 2);
  const boardFor = (street: number) => (street === 1 ? hand.board.slice(0, 3) : street === 2 ? hand.board.slice(3, 4) : street === 3 ? hand.board.slice(4, 5) : []);
  const contrib = contributions(hand);
  // The decision review, and the pot before each action (for bet sizes).
  const review = useMemo(() => reviewOf(hand), [hand]);
  const decisionAt = useMemo(() => new Map((review?.decisions ?? []).map(d => [d.actionIndex, d])), [review]);
  const potBefore = useMemo(() => {
    let running = posted;
    return hand.actions.map(action => { const before = running; running += action.amount; return before; });
  }, [hand, posted]);
  const sprAt = (street: number) => review?.decisions.find(d => d.street === street && d.spr !== undefined)?.spr;
  const copy = async () => {
    try { await navigator.clipboard.writeText(hand.raw); setCopied(true); } catch { setCopied(false); }
  };
  const order = ['UTG', 'UTG+1', 'UTG+2', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'];
  const seats = [...hand.seats].sort((a, b) => order.indexOf(a.position) - order.indexOf(b.position));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-2 backdrop-blur-sm sm:p-4" onClick={onClose}>
      <div role="dialog" aria-label="Hand replay" className="flex max-h-full w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl animate-scale-in" onClick={event => event.stopPropagation()}>
        <div className="flex shrink-0 items-start justify-between gap-2 border-b border-border bg-background p-4">
          <div className="min-w-0">
            <h3 className="truncate text-base font-bold text-textMain" title={hand.tournamentName}>{hand.tournamentName}</h3>
            <p className="text-[11px] text-secondary">{when(hand.playedAt)} · {cash ? `${hand.seats.length} players` : `Level ${hand.level} (${hand.sb.toLocaleString()}/${hand.bb.toLocaleString()}${hand.ante ? `, ante ${hand.ante.toLocaleString()}` : ''})`} · Table {hand.table} · {hand.id}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {(onPrev || onNext) && (
              <>
                <button type="button" disabled={!onPrev} onClick={onPrev} className="rounded-lg p-1 text-secondary hover:text-textMain disabled:opacity-30" aria-label="Previous hand"><ChevronLeft size={18} /></button>
                {position && <span className="text-[11px] tabular-nums text-secondary">{position}</span>}
                <button type="button" disabled={!onNext} onClick={onNext} className="rounded-lg p-1 text-secondary hover:text-textMain disabled:opacity-30" aria-label="Next hand"><ChevronRight size={18} /></button>
              </>
            )}
            <button type="button" onClick={onClose} className="-mr-1 p-1 text-secondary hover:text-textMain" aria-label="Close"><X size={18} /></button>
          </div>
        </div>
        <div ref={body} data-replay-body className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4">
          <div className="flex flex-wrap items-center gap-3">
            <Cards cards={hand.heroCards} />
            <p className="text-sm text-textMain"><span className="font-bold">{facts.position}</span> · {bb(facts.stackBb)} · <span className={`font-bold ${tone(facts.netBb)}`}>{bb(facts.netBb, true)}{money(facts.net, true)}</span>{facts.busted && <span className="ml-1.5 rounded-full bg-red-500/15 px-1.5 py-0.5 text-[10px] font-bold text-red-600 dark:text-red-400">{cash ? 'Lost stack' : 'Bust'}</span>}</p>
          </div>

          {review && review.decisions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-2 text-xs text-secondary" data-hand-review>
              <span className="font-bold text-textMain">Decision review:</span>
              {review.mistakes > 0 && <VerdictChip verdict="mistake" text={`${review.mistakes} likely mistake${review.mistakes === 1 ? '' : 's'}`} />}
              {review.close > 0 && <VerdictChip verdict="close" text={`${review.close} close`} />}
              {!review.mistakes && !review.close && <VerdictChip verdict="good" text="No mistakes found" />}
              <span>Each of your actions is checked below.</span>
            </div>
          )}

          {(facts.shove || facts.allIn) && (
            <div className="space-y-1.5 rounded-xl bg-background p-3 text-xs text-secondary">
              {facts.shove && (
                <p>
                  <span className="font-bold text-textMain">Push/fold check: </span>
                  First in at {bb(facts.shove.effectiveBb)} effective with {facts.shove.behind} to act. The chart shoves the top {pct(facts.shove.chart)} of hands; {facts.cls} is top {pct(facts.shove.percentile)}.{' '}
                  {facts.shove.verdict === 'tight' && <span className="font-bold text-amber-600 dark:text-amber-400">You folded a hand the chart shoves.</span>}
                  {facts.shove.verdict === 'loose' && <span className="font-bold text-amber-600 dark:text-amber-400">Looser than the chart.</span>}
                  {facts.shove.verdict === 'ok' && <span className="font-bold text-emerald-600 dark:text-emerald-400">{facts.shove.action === 'shove' ? 'A chart shove.' : facts.shove.action === 'fold' ? 'Fine to fold.' : facts.shove.action === 'limp' ? 'You limped: at this depth shove or fold is simpler.' : 'You raised without shoving: at this depth a shove usually works better.'}</span>}
                </p>
              )}
              {facts.allIn && (
                <p>
                  <span className="font-bold text-textMain">All-in: </span>
                  When {facts.allIn.heroAllIn ? 'your' : 'the'} chips went in ({STREET_NAMES[facts.allIn.street].toLowerCase()}) you had {pct(facts.allIn.equity)} equity, worth {bb(facts.allIn.expected / hand.bb)} of the {bb(facts.allIn.eligible / hand.bb)} you could win. You got {bb(facts.allIn.actual / hand.bb)}.
                </p>
              )}
            </div>
          )}

          <div>
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-secondary">Table</h4>
            <ul className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {seats.map(seat => (
                <li key={seat.name} className={`flex min-w-0 items-center justify-between gap-1 rounded-lg border px-2 py-1.5 text-xs ${seat.hero ? 'border-primary/50 bg-primary/5' : 'border-border'}`}>
                  <span className="min-w-0"><span className="block font-bold text-textMain">{seat.hero ? `${seat.position} · You` : seat.position}</span><span className="block tabular-nums text-secondary">{bb(seat.stack / hand.bb)}</span></span>
                  {seat.cards?.length ? <Cards cards={seat.cards} /> : null}
                </li>
              ))}
            </ul>
          </div>

          <ol className="space-y-3">
            {streets.map(street => {
              const actions = hand.actions.filter(a => a.street === street);
              return (
                <li key={street}>
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-[11px] font-bold uppercase tracking-wider text-secondary">{STREET_NAMES[street]}</h4>
                    {street > 0 && <Cards cards={boardFor(street)} />}
                    <span className="text-[11px] tabular-nums text-secondary">pot {bb(potAt(street) / hand.bb)}{street > 0 && sprAt(street) !== undefined ? ` · SPR ${sprAt(street)! < 10 ? sprAt(street)!.toFixed(1) : Math.round(sprAt(street)!)}` : ''}</span>
                  </div>
                  {actions.length > 0 ? (
                    <ul className="mt-1 space-y-0.5 text-xs">
                      {actions.map(action => {
                        const hero = action.player === 'Hero';
                        const at = hand.actions.indexOf(action);
                        const decision = decisionAt.get(at);
                        const verb = action.type === 'raise' ? `raises to ${bb((action.to || 0) / hand.bb)}` : action.type === 'bet' ? `bets ${bb(action.amount / hand.bb)}` : action.type === 'call' ? `calls ${bb(action.amount / hand.bb)}` : action.type === 'check' ? 'checks' : 'folds';
                        const size = action.type === 'bet' && street > 0 && potBefore[at] ? ` (${Math.round((action.amount / potBefore[at]) * 100)}% pot)` : '';
                        return (
                          <li key={at} className={hero ? 'font-bold text-textMain' : action.type === 'fold' ? 'text-secondary/70' : 'text-secondary'}>
                            <span className={hero ? 'text-primary' : ''}>{nameOf(hand, action.player)}</span> {verb}<span className="font-normal text-secondary">{size}</span>{action.allIn && <span className="ml-1 rounded bg-red-500/15 px-1 text-[10px] font-bold text-red-600 dark:text-red-400">all-in</span>}
                            {decision && <DecisionNote decision={decision} />}
                          </li>
                        );
                      })}
                    </ul>
                  ) : street > 0 && <p className="mt-1 text-xs text-secondary">No betting (all-in).</p>}
                </li>
              );
            })}
          </ol>

          {hand.board2?.length ? (
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-secondary">Ran twice: second board</h4>
              <Cards cards={hand.board2} />
            </div>
          ) : null}

          <div className="rounded-xl bg-background p-3 text-xs text-secondary">
            <p><span className="font-bold text-textMain">Pot {bb(hand.totalPot / hand.bb)}{money(hand.totalPot)}</span> · you put in {bb((contrib.Hero || 0) / hand.bb)}{money(contrib.Hero || 0)}{hand.rake ? ` · rake ${bb(hand.rake / hand.bb)}${money(hand.rake)}` : ''}</p>
            {Object.entries<number>(hand.collected).map(([player, amount]) => <p key={player}>{nameOf(hand, player)} won {bb(amount / hand.bb)}{money(amount)}</p>)}
            {hand.cashout.Hero ? <p>EV cashout: you {hand.cashout.Hero > 0 ? 'received' : 'paid'} {bb(Math.abs(hand.cashout.Hero) / hand.bb)}{money(Math.abs(hand.cashout.Hero))}, so your result matches your equity, not the river.</p> : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void copy()} className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-2 text-xs font-bold text-textMain hover:border-primary/50">
              <Copy size={14} />{copied ? 'Copied' : 'Copy hand history'}
            </button>
            <p className="min-w-0 flex-1 text-[11px] text-secondary">The review uses typical ranges and how opponents played, not a solver: paste into GTO Wizard's hand analyzer for an exact one.</p>
          </div>
        </div>
      </div>
    </div>
  );
};

// ------------------------------------------------------------------------------------------ import

async function readFiles(list: FileList | File[]) {
  const texts: { name: string; text: string }[] = [];
  for (const file of Array.from(list)) {
    if (/\.zip$/i.test(file.name)) texts.push(...await readZipTexts(await file.arrayBuffer()));
    else texts.push({ name: file.name, text: await file.text() });
  }
  return texts;
}

export const HandImportDialog: React.FC<{ existingIds: Set<string>; onImported: (count: number, notice: string) => void; onClose: () => void }> = ({ existingIds, onImported, onClose }) => {
  const [plan, setPlan] = useState<HandImportPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);

  const load = async (files: FileList | File[]) => {
    if (!files.length) return;
    setBusy(true); setError('');
    try { setPlan(planHandImport(await readFiles(files), existingIds)); }
    catch (failure) { setError(failure instanceof Error ? `Couldn't read those files: ${failure.message}` : 'Couldn\'t read those files.'); }
    finally { setBusy(false); }
  };
  const save = async () => {
    if (!plan?.fresh.length) return;
    setSaving(true); setError('');
    try {
      const notice = await addStoredHands(plan.fresh.map(hand => ({ id: hand.id, tournamentId: hand.tournamentId, playedAt: hand.playedAt, raw: hand.raw })));
      onImported(plan.fresh.length, notice);
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? `Couldn't save the hands: ${failure.message}` : 'Couldn\'t save the hands.');
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-2 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-label="Import GG hand histories" className="my-4 w-full max-w-lg overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl animate-scale-in" onClick={event => event.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-border bg-background p-4">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-textMain">Import GG hand histories</h3>
            <p className="text-[11px] text-secondary">PokerCraft → Tournaments or Cash games → download hand histories (.txt files or the .zip). Both kinds can go in together.</p>
          </div>
          <button type="button" onClick={onClose} className="-mr-1 p-1 text-secondary hover:text-textMain" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="space-y-3 p-4">
          <label
            onDragOver={event => { event.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={event => { event.preventDefault(); setDragging(false); void load(event.dataTransfer.files); }}
            className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed p-6 text-center transition-colors ${dragging ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50'}`}
          >
            {busy ? <Loader2 size={22} className="animate-spin text-primary" /> : <Upload size={22} className="text-primary" />}
            <span className="text-sm font-bold text-textMain">{busy ? 'Reading…' : 'Choose files or drop them here'}</span>
            <span className="text-[11px] text-secondary">Hands are saved to your account when you're signed in. Hands you've already imported are skipped.</span>
            <input type="file" multiple accept=".txt,.zip,text/plain,application/zip" className="sr-only" onChange={event => { if (event.target.files) void load(event.target.files); event.target.value = ''; }} />
          </label>
          {error && <p role="alert" className="rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-500">{error}</p>}
          {plan && (
            <div className="space-y-2 rounded-xl bg-background p-3 text-xs text-secondary">
              <p className="text-sm font-bold text-textMain">{plan.fresh.length.toLocaleString()} new hand{plan.fresh.length === 1 ? '' : 's'}</p>
              {plan.fresh.length > 0 && (
                <p>
                  {[
                    plan.tournamentHands && `${plan.tournamentHands.toLocaleString()} tournament hands from ${plan.tournaments.filter(t => t.game === 'mtt').length} tournament${plan.tournaments.filter(t => t.game === 'mtt').length === 1 ? '' : 's'} (Tournaments → Hands)`,
                    plan.cashHands && `${plan.cashHands.toLocaleString()} cash hands from ${plan.tournaments.filter(t => t.game === 'cash').length} table session${plan.tournaments.filter(t => t.game === 'cash').length === 1 ? '' : 's'} (Cash games → Analysis and Hands)`,
                  ].filter(Boolean).join('; ')}.
                </p>
              )}
              {plan.duplicates > 0 && <p>{plan.duplicates.toLocaleString()} already imported, skipped.</p>}
              {plan.unreadable.length > 0 && <p title={plan.unreadable.join('\n')}>{plan.unreadable.length} file{plan.unreadable.length === 1 ? ' had' : 's had'} no hand histories (tournament summaries go in Import GG under Tournaments).</p>}
              {plan.tournaments.length > 0 && (
                <ul className="max-h-48 divide-y divide-border overflow-y-auto">
                  {plan.tournaments.map(t => (
                    <li key={t.id} className="flex items-center gap-2 py-1.5">
                      {t.game === 'cash' ? <Coins size={12} className="shrink-0" aria-label="Cash" /> : <Trophy size={12} className="shrink-0" aria-label="Tournament" />}
                      <span className="min-w-0 flex-1 truncate text-textMain">{t.name}</span>
                      <span className="shrink-0">{t.first.slice(5, 10)}</span>
                      <span className="w-16 shrink-0 text-right tabular-nums">{t.hands} hands</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="flex gap-2 pt-1">
            <button type="button" onClick={onClose} className="flex-1 rounded-xl border border-border py-3 text-sm font-bold text-secondary hover:text-textMain">Cancel</button>
            <button type="button" disabled={!plan?.fresh.length || saving} onClick={() => void save()} className="flex-1 rounded-xl bg-primary py-3 text-sm font-bold text-white disabled:opacity-40">
              {saving ? 'Saving…' : plan?.fresh.length ? `Import ${plan.fresh.length.toLocaleString()} hands` : 'Import'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// ------------------------------------------------------------------------------------------ view

const PokerHandsView: React.FC<{
  game?: HandGame;
  tournaments: PokerMttTournament[];
  rangeFilter: React.ReactNode;
  inRange: (date: string) => boolean;
  onNotify?: (message: string) => void;
  dark?: boolean;
  focusSession?: string; // cash: open on this session
}> = ({ game: gameProp, tournaments, rangeFilter, inRange, onNotify, dark = false, focusSession }) => {
  const game: HandGame = gameProp === 'cash' ? 'cash' : 'mtt';
  const cash = game === 'cash';
  const { loading, parsed, existingIds, loadError, notice, synced } = usePokerHands(game);
  const [importing, setImporting] = useState(false);
  const [tournamentId, setTournamentId] = useState(focusSession || 'all');
  useEffect(() => { if (focusSession) setTournamentId(focusSession); }, [focusSession]);
  const [filter, setFilter] = useState<KeyFilter>(KEY_FILTERS[game][0].id);
  const [showAllKey, setShowAllKey] = useState(false);
  const [replay, setReplay] = useState<{ list: HandFacts[]; index: number } | null>(null);
  const [keyPosition, setKeyPosition] = useState('all');
  const [keySort, setKeySort] = useState<KeySort | 'default'>('default');
  const [keyQuery, setKeyQuery] = useState('');
  const [analysis, setAnalysis] = useState<HandAnalysis | null>(null);

  const ranged = useMemo(() => parsed.filter(h => inRange(h.playedAt.slice(0, 10))), [parsed, inRange]);
  // Tournaments: one option per tournament. Cash: one per table session.
  const sessionOf = useMemo(() => (cash ? cashSessionIds(ranged) : new Map<string, string>()), [cash, ranged]);
  const groupOf = (hand: ParsedHand) => (cash ? sessionOf.get(hand.id) || hand.tournamentId : hand.tournamentId);
  const tournamentOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string; date: string; hands: number }>();
    for (const hand of ranged) {
      const id = cash ? sessionOf.get(hand.id) || hand.tournamentId : hand.tournamentId;
      const entry = map.get(id) || { id, name: cash ? `${hand.tournamentName.replace('NLH ', '')} · ${hand.table}` : hand.tournamentName, date: hand.playedAt, hands: 0 };
      entry.hands++;
      if (hand.playedAt < entry.date) entry.date = hand.playedAt;
      map.set(id, entry);
    }
    return [...map.values()].sort((a, b) => b.date.localeCompare(a.date));
  }, [ranged, cash, sessionOf]);
  const selected = tournamentId !== 'all' && tournamentOptions.some(t => t.id === tournamentId) ? tournamentId : 'all';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shown = useMemo(() => (selected === 'all' ? ranged : ranged.filter(h => groupOf(h) === selected)), [ranged, selected, sessionOf]);

  // All-in equity takes a moment on big imports: let the page paint first.
  useEffect(() => {
    if (loading) return;
    setAnalysis(null);
    const timer = window.setTimeout(() => setAnalysis(analyzeHands(shown, game)), 0);
    return () => window.clearTimeout(timer);
  }, [shown, loading, game]);

  const record = useMemo(() => {
    if (selected === 'all' || cash) return undefined;
    return tournaments.find(t => ggMeta(t.notes).ggId === selected);
  }, [selected, tournaments, cash]);
  // The decision review of every hand shown, worked out in the background.
  const reviewHands = useMemo(() => analysis?.facts.map(f => f.hand), [analysis]);
  const { reviews, done: reviewsDone, progress: reviewProgress } = useHandReviews(reviewHands);
  const list = useMemo(() => {
    if (!analysis) return [];
    const query = keyQuery.trim().toUpperCase().replace(/\s+/g, '');
    const label = (f: HandFacts) => `${f.hand.tournamentName}${f.hand.table}`.toUpperCase().replace(/\s+/g, '');
    const picked = keyHands(analysis, filter, reviews).filter(f => (keyPosition === 'all' || f.position === keyPosition) && (!query || f.cls.toUpperCase().startsWith(query) || label(f).includes(query)));
    return keySort === 'default' ? picked : sortHands(picked, keySort);
  }, [analysis, filter, keyPosition, keySort, keyQuery, reviews]);
  const visible = showAllKey ? list : list.slice(0, 10);

  const kind = cash ? 'cash' : 'tournament';
  const clearAll = async () => {
    if (!window.confirm(`Delete all ${parsed.length.toLocaleString()} imported ${kind} hands, on every device and from your account? Your ${cash ? 'logged cash sessions' : 'tournament results'} and any ${cash ? 'tournament' : 'cash'} hands are not affected.`)) return;
    try { await clearStoredHands(game); onNotify?.(`Deleted the imported ${kind} hands`); }
    catch (failure) { onNotify?.(failure instanceof Error ? failure.message : 'Could not delete the hands'); }
  };
  const selectedOption = tournamentOptions.find(t => t.id === selected);

  const importButton = (
    <button type="button" onClick={() => setImporting(true)} className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-white shadow-sm hover:opacity-90">
      <Upload size={14} />Import hand histories
    </button>
  );

  return (
    <div className="space-y-4" data-poker-view={cash ? 'cash-hands' : 'hands'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {rangeFilter}
          {tournamentOptions.length > 0 && (
            <select aria-label={cash ? 'Session' : 'Tournament'} value={selected} onChange={event => { setTournamentId(event.target.value); setShowAllKey(false); }} className="min-w-0 max-w-full rounded-xl border border-border bg-background px-3 py-2 text-xs font-semibold text-textMain sm:max-w-xs">
              <option value="all">{cash ? 'All sessions' : 'All tournaments'} ({tournamentOptions.length})</option>
              {tournamentOptions.map(t => <option key={t.id} value={t.id}>{t.date.slice(5, 10)}{cash ? ` ${t.date.slice(11, 16)}` : ''} · {t.name} ({t.hands})</option>)}
            </select>
          )}
        </div>
        {importButton}
      </div>

      {loadError && <p role="alert" className="rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-500">{loadError}</p>}
      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl bg-background p-6 text-xs text-secondary"><Loader2 size={14} className="animate-spin" />Loading hands…</div>
      ) : parsed.length === 0 ? (
        <div className="rounded-xl bg-background p-6 text-center text-xs text-secondary">
          <p className="text-sm font-bold text-textMain">{cash ? 'No cash hand histories yet' : 'No hand histories yet'}</p>
          <p className="mx-auto mt-1 max-w-md">{cash
            ? "In PokerCraft open Cash games, pick the sessions and download their hand histories, then import the .txt files or the .zip here. You'll see your habits by position and stack depth, all-in luck after rake, and every big pot to replay."
            : "In PokerCraft open Tournaments, pick the tournaments and download their hand histories, then import the .txt files or the .zip here. You'll see your habits by position and stack, push/fold checks, all-in luck, and every bust hand to replay."}</p>
        </div>
      ) : shown.length === 0 ? (
        <div className="rounded-xl bg-background p-6 text-center text-xs text-secondary">No hands in this range.</div>
      ) : !analysis ? (
        <div className="flex items-center justify-center gap-2 rounded-xl bg-background p-6 text-xs text-secondary"><Loader2 size={14} className="animate-spin" />Reviewing {shown.length.toLocaleString()} hands…</div>
      ) : (
        <>
          {selected !== 'all' && (
            <div className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-secondary">
              <span className="font-bold text-textMain">{selectedOption?.name}</span>{cash ? <> · {when(selectedOption?.date || '')} · {selectedOption?.hands} hands</> : <> · GG #{selected}</>}
              {cash ? null : record ? <> · {record.placement ? `finished #${record.placement.toLocaleString()}${ggMeta(record.notes).players ? ` of ${ggMeta(record.notes).players!.toLocaleString()}` : ''}` : 'logged'} · <span className={tone(record.cashoutUsd + record.bountyUsd - record.buyInUsd)}>{usd(record.cashoutUsd + record.bountyUsd - record.buyInUsd)}</span></> : ' · import its summary under Tournaments to see the result'}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile Icon={Hand} label="Hands" value={analysis.hands.toLocaleString()} note={cash
              ? `${analysis.tournaments} session${analysis.tournaments === 1 ? '' : 's'} · ${analysis.busts.count} stack${analysis.busts.count === 1 ? '' : 's'} lost`
              : `${analysis.tournaments} tournament${analysis.tournaments === 1 ? '' : 's'} · ${analysis.busts.count} bust${analysis.busts.count === 1 ? '' : 's'}`} />
            <Tile Icon={TrendingUp} label={cash ? 'Win rate' : 'Chips won'} value={analysis.bbPer100 === undefined ? '-' : `${analysis.bbPer100 > 0 ? '+' : ''}${analysis.bbPer100.toFixed(1)}`} note={cash ? `bb per 100 hands · ${centsText(analysis.net, true)} after rake` : `bb per 100 hands · ${bb(analysis.netBb, true)} in all`} valueTone={tone(analysis.bbPer100 || 0)} />
            <Tile Icon={Percent} label="VPIP / PFR" value={`${pct(analysis.habits.find(h => h.id === 'vpip')?.value)} / ${pct(analysis.habits.find(h => h.id === 'pfr')?.value)}`} note={`Typical ${rangeText(game, 'vpip')} / ${rangeText(game, 'pfr')}`} />
            <Tile Icon={Sparkles} label="All-in luck" value={analysis.allIns.count ? bb(analysis.allIns.luckBb, true) : '-'} note={analysis.allIns.count ? `${analysis.allIns.count} all-ins · won ${bb(analysis.allIns.actual)} of ${bb(analysis.allIns.expected)} expected` : 'No all-ins with cards shown'} valueTone={tone(analysis.allIns.luckBb)} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className={BOX}>
              <CardTitle Icon={Info} title="Takeaways" note="From your decisions in these hands, not the results." />
              <ul className="mt-3 space-y-3">
                {analysis.insights.map(insight => {
                  const { Icon, className, label } = INSIGHT_STYLE[insight.tone];
                  return (
                    <li key={insight.title} className="flex gap-2.5">
                      <Icon size={16} className={`mt-0.5 shrink-0 ${className}`} aria-label={label} />
                      <div className="min-w-0"><p className="text-sm font-bold text-textMain">{insight.title}</p><p className="mt-0.5 text-xs leading-relaxed text-secondary">{insight.detail}</p></div>
                    </li>
                  );
                })}
              </ul>
            </div>
            <HabitsCard habits={analysis.habits} game={game} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <SplitCard Icon={MapPin} title="By position" note="VPIP and PFR should widen from UTG to the button. bb/100 is chips won per 100 hands. Tap a column to sort." rows={analysis.byPosition} />
            <SplitCard Icon={Layers} title={cash ? 'By stack depth' : 'By stack size'} note={cash ? 'Your stack in big blinds at the start of the hand. 100 bb is a full buy-in.' : 'Your stack in big blinds at the start of the hand.'} rows={analysis.byStack} />
          </div>

          <DecisionReviewCard hands={reviewHands ?? []} reviews={reviews} done={reviewsDone} progress={reviewProgress}
            onOpen={ids => { const picked = analysis.facts.filter(f => ids.includes(f.hand.id)).sort((a, b) => a.netBb - b.netBb); if (picked.length) setReplay({ list: picked, index: 0 }); }} />

          {selected !== 'all' && analysis.facts.length > 1 && <StackJourney facts={analysis.facts} dark={dark} onOpen={index => setReplay({ list: analysis.facts, index })} />}

          <div className="grid gap-4 lg:grid-cols-2">
            <HandGrid facts={analysis.facts} dark={dark} onOpen={hands => setReplay({ list: hands, index: 0 })} />
            <WhereChipsCard rows={analysis.whereChips} />
          </div>

          <div className={BOX}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle Icon={BarChart3} title="Key hands" note="Tap a hand to replay it street by street." />
              <div role="group" aria-label="Key hands" className="flex flex-wrap gap-1 rounded-xl bg-background p-1">
                {KEY_FILTERS[game].map(option => (
                  <button key={option.id} type="button" aria-pressed={filter === option.id} onClick={() => { setFilter(option.id); setShowAllKey(false); }} className={`rounded-lg px-2.5 py-1.5 text-xs font-bold transition-colors ${filter === option.id ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}>
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <label className="relative min-w-0 flex-1 sm:max-w-[14rem]">
                <span className="sr-only">Search key hands</span>
                <Search size={13} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-secondary" aria-hidden />
                <input type="search" value={keyQuery} onChange={event => { setKeyQuery(event.target.value); setShowAllKey(false); }} placeholder={cash ? 'Hand (AK, QQ) or table' : 'Hand (AK, QQ) or event'} className="w-full rounded-lg border border-border bg-background py-1.5 pl-7 pr-2 text-xs text-textMain placeholder:text-secondary" />
              </label>
              <select aria-label="Key hands position" value={keyPosition} onChange={event => { setKeyPosition(event.target.value); setShowAllKey(false); }} className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-textMain">
                <option value="all">All positions</option>
                {POSITION_ORDER.filter(p => analysis.facts.some(f => f.position === p)).map(p => <option key={p} value={p}>{p}</option>)}
              </select>
              <select aria-label="Sort key hands" value={keySort} onChange={event => setKeySort(event.target.value as KeySort | 'default')} className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-textMain">
                <option value="default">{filter === 'biggest' ? 'Biggest pots' : filter === 'mistakes' ? 'Biggest losses' : 'Newest first'}</option>
                {KEY_SORTS.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </div>
            {filter === 'flagged' && <p className="mt-2 text-[11px] text-secondary">First in with 20 bb or less, checked against an approximate push/fold chart (chip EV, with antes). Near the bubble, at a final table or with bounties the right range changes, so treat these as hands to look at again.</p>}
            {list.length === 0 ? (
              <p className="mt-3 rounded-xl bg-background p-4 text-center text-xs text-secondary">{filter === 'busts' ? (cash ? 'No lost stacks in these hands.' : 'No busts in these hands.') : filter === 'flagged' ? 'No short-stack decisions off the chart.' : filter === 'allins' ? 'No all-ins with cards shown.' : filter === 'mistakes' ? (reviewsDone ? 'No likely mistakes found in these hands.' : 'Reviewing your decisions…') : 'No hands.'}{(keyQuery || keyPosition !== 'all') ? ' Try clearing the search or position.' : ''}</p>
            ) : (
              <ul className="mt-3 divide-y divide-border">
                {visible.map((f, index) => (
                  <li key={f.hand.id}>
                    <button type="button" onClick={() => setReplay({ list: visible, index })} className="flex w-full items-center gap-3 py-2.5 text-left hover:bg-background/60">
                      <Cards cards={f.hand.heroCards} className="shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-textMain" title={f.hand.tournamentName}>{cash ? `${f.hand.tournamentName.replace('NLH ', '')} · ${f.hand.table}` : f.hand.tournamentName}</span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-secondary"><span className="whitespace-nowrap">{when(f.hand.playedAt)} · {f.position} · {bb(f.stackBb)}</span>{tags(f, reviews.get(f.hand.id)).map(tag => <span key={tag.text} className={`whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-bold ${tag.className}`}>{tag.text}</span>)}</span>
                      </span>
                      <span className={`shrink-0 text-right text-sm font-bold tabular-nums ${tone(f.netBb)}`}>{cash ? <>{centsText(f.net, true)}<span className="block text-[10px] font-semibold">{bb(f.netBb, true)}</span></> : bb(f.netBb, true)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {list.length > 10 && <button type="button" onClick={() => setShowAllKey(value => !value)} className="mt-2 text-xs font-semibold text-primary">{showAllKey ? 'Show fewer' : `Show all ${list.length}`}</button>}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-secondary">
            <p data-hands-sync={synced ? 'synced' : 'local'} className="flex items-center gap-1.5">{synced ? <Cloud size={12} className="shrink-0 text-emerald-500" aria-hidden /> : <HardDrive size={12} className="shrink-0" aria-hidden />}{parsed.length.toLocaleString()} hands · {notice}</p>
            <button type="button" onClick={() => void clearAll()} className="inline-flex items-center gap-1 font-semibold text-secondary hover:text-red-500"><Trash2 size={12} />{cash ? 'Delete imported cash hands' : 'Delete imported tournament hands'}</button>
          </div>
        </>
      )}

      {replay && replay.list[replay.index] && (
        <HandReplay
          facts={replay.list[replay.index]}
          onClose={() => setReplay(null)}
          onPrev={replay.index > 0 ? () => setReplay({ ...replay, index: replay.index - 1 }) : undefined}
          onNext={replay.index < replay.list.length - 1 ? () => setReplay({ ...replay, index: replay.index + 1 }) : undefined}
          position={`${replay.index + 1}/${replay.list.length}`}
        />
      )}
      {importing && (
        <HandImportDialog
          existingIds={existingIds}
          onImported={(count, message) => onNotify?.(`Imported ${count.toLocaleString()} hands. ${message}`)}
          onClose={() => setImporting(false)}
        />
      )}
    </div>
  );
};

export default PokerHandsView;
