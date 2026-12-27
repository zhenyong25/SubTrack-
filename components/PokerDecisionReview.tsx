import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, CircleDot, Info, Loader2, Scale } from 'lucide-react';
import { CardTitle } from './PokerHandsCharts';
import { STREET_NAMES, type ParsedHand } from '../services/ggHandHistory';
import { reviewOf, summarizeReviews, type Decision, type HandReview, type Verdict } from '../services/pokerHandReview';

// Poker > Hands: the decision review. Each of your actions judged against what was known at the
// time (typical ranges, how opponents played, pot odds) - an estimate, not a solver.

export const VERDICT_STYLE: Record<Verdict, { label: string; Icon: React.ElementType; chip: string; box: string }> = {
  good: { label: 'Good', Icon: CheckCircle2, chip: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400', box: 'border-emerald-500/25' },
  close: { label: 'Close', Icon: Scale, chip: 'bg-amber-500/15 text-amber-700 dark:text-amber-400', box: 'border-amber-500/30' },
  mistake: { label: 'Likely mistake', Icon: AlertTriangle, chip: 'bg-red-500/15 text-red-700 dark:text-red-400', box: 'border-red-500/35' },
  info: { label: 'Note', Icon: Info, chip: 'bg-background text-secondary', box: 'border-border' },
};
const pct = (value: number) => `${Math.round(value * 100)}%`;

export const VerdictChip: React.FC<{ verdict: Verdict; text?: string }> = ({ verdict, text }) => {
  const { label, Icon, chip } = VERDICT_STYLE[verdict];
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-bold ${chip}`}><Icon size={11} aria-hidden />{text ?? label}</span>;
};

// One decision: verdict, why, and the numbers behind it.
export const DecisionNote: React.FC<{ decision: Decision }> = ({ decision }) => {
  const style = VERDICT_STYLE[decision.verdict];
  const facts = [
    decision.holding && decision.street > 0 ? decision.holding : '',
    decision.equity !== undefined ? `Equity ${pct(decision.equity)}` : '',
    decision.needed !== undefined ? `Needed ${pct(decision.needed)}` : '',
    decision.spr !== undefined && decision.street > 0 ? `SPR ${decision.spr < 10 ? decision.spr.toFixed(1) : Math.round(decision.spr)}` : '',
  ].filter(Boolean);
  return (
    <div data-decision={decision.verdict} className={`mt-1 rounded-lg border bg-background px-2.5 py-2 font-normal ${style.box}`}>
      <p className="flex flex-wrap items-center gap-1.5"><VerdictChip verdict={decision.verdict} /><span className="text-xs font-bold text-textMain">{decision.title}</span></p>
      {facts.length > 0 && (
        <p className="mt-1 flex flex-wrap gap-1">
          {facts.map(fact => <span key={fact} className="rounded bg-surface px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-textMain">{fact}</span>)}
        </p>
      )}
      <p className="mt-1 text-[11px] leading-relaxed text-secondary">{decision.detail}</p>
      {decision.versus && decision.street > 0 && <p className="mt-0.5 text-[10px] text-secondary">Their likely range: {decision.versus}.</p>}
    </div>
  );
};

// Reviews every hand in the background, a batch at a time, so the page stays responsive.
export function useHandReviews(hands: ParsedHand[] | undefined) {
  const [state, setState] = useState<{ hands?: ParsedHand[]; reviews: Map<string, HandReview | null>; done: boolean }>({ reviews: new Map(), done: false });
  useEffect(() => {
    if (!hands) return;
    let cancelled = false;
    const reviews = new Map<string, HandReview | null>();
    let index = 0;
    setState({ hands, reviews, done: false });
    const step = () => {
      if (cancelled) return;
      const started = performance.now();
      while (index < hands.length && performance.now() - started < 30) { reviews.set(hands[index].id, reviewOf(hands[index])); index++; }
      if (index < hands.length) { setState({ hands, reviews: new Map(reviews), done: false }); window.setTimeout(step, 0); }
      else setState({ hands, reviews, done: true });
    };
    const timer = window.setTimeout(step, 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [hands]);
  const current = state.hands === hands;
  return { reviews: current ? state.reviews : new Map<string, HandReview | null>(), done: current && state.done, progress: current && hands?.length ? state.reviews.size / hands.length : 0 };
}

// The summary: how decisions went on each street, and the most common likely mistakes.
export const DecisionReviewCard: React.FC<{ hands: ParsedHand[]; reviews: Map<string, HandReview | null>; done: boolean; progress: number; onOpen: (handIds: string[]) => void }> = ({ hands, reviews, done, progress, onOpen }) => {
  const summary = useMemo(() => summarizeReviews(hands.filter(h => reviews.has(h.id)).map(h => ({ id: h.id, review: reviews.get(h.id) ?? null }))), [hands, reviews]);
  const mistakes = summary.byStreet.reduce((sum, s) => sum + s.mistake, 0);
  return (
    <div className="min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-sm" data-decision-review>
      <CardTitle Icon={CircleDot} title="Decision review" note="Each of your actions against typical ranges, how opponents played and the pot odds. Estimates, not a solver: tap a leak to replay those hands.">
        {!done && <span role="status" className="inline-flex items-center gap-1.5 text-[11px] text-secondary"><Loader2 size={12} className="animate-spin" />Reviewing {pct(progress)}</span>}
      </CardTitle>
      <div className="mt-3 space-y-2">
        {summary.byStreet.map(row => {
          const total = row.good + row.close + row.mistake;
          return (
            <div key={row.street} className="grid grid-cols-[3.5rem_1fr_auto] items-center gap-2 text-xs">
              <span className="font-semibold text-textMain">{STREET_NAMES[row.street]}</span>
              <span className="flex h-2.5 gap-[2px] overflow-hidden rounded-full bg-background" aria-hidden>
                {total > 0 && (['good', 'close', 'mistake'] as const).map(v => row[v] > 0 && (
                  <span key={v} style={{ width: `${(row[v] / total) * 100}%` }} className={v === 'good' ? 'bg-emerald-500' : v === 'close' ? 'bg-amber-400' : 'bg-red-500'} />
                ))}
              </span>
              <span className="whitespace-nowrap text-right tabular-nums text-secondary">{total ? <><span className="font-bold text-textMain">{row.mistake}</span> of {total} likely mistakes</> : 'no decisions'}</span>
            </div>
          );
        })}
        <p className="flex flex-wrap gap-x-3 gap-y-1 pt-1 text-[10px] text-secondary">
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" />Good</span>
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-400" />Close</span>
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-red-500" />Likely mistake</span>
        </p>
      </div>
      <h5 className="mt-3 text-[11px] font-bold uppercase tracking-wider text-secondary">Most common leaks</h5>
      {summary.leaks.length ? (
        <ol className="mt-1.5 divide-y divide-border" aria-label="Most common leaks">
          {summary.leaks.slice(0, 6).map(leak => (
            <li key={leak.title}>
              <button type="button" onClick={() => onOpen(leak.handIds)} className="flex w-full items-center justify-between gap-2 py-2 text-left text-xs hover:text-primary">
                <span className="font-semibold text-textMain">{leak.title}</span>
                <span className="shrink-0 tabular-nums text-secondary">{leak.count}× · replay</span>
              </button>
            </li>
          ))}
        </ol>
      ) : <p className="mt-1.5 text-xs text-secondary">{done ? (summary.reviewed ? 'No likely mistakes found in these hands.' : 'No hands to review.') : 'Looking…'}</p>}
      {done && mistakes > 0 && <p className="mt-2 text-[10px] text-secondary">Reviewed {summary.reviewed.toLocaleString()} hands. Opponents' ranges are modelled from their actions, so postflop verdicts are best guesses; tournament spots are judged in chips (no bubble or bounty maths).</p>}
    </div>
  );
};
