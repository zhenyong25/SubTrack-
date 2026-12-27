import React, { useEffect, useMemo, useState } from 'react';
import { CurrencyCodeInput } from './CurrencySelect';
import { Check, Clock, ExternalLink, Layers, Loader2, MapPin, Pencil, Plus, RefreshCw, Search, ShieldCheck, Trash2, TrendingDown, TrendingUp, Truck, Wrench, X } from 'lucide-react';
import {
  SUBMISSION_SERVICES, STAGE_PRESETS, isSubmissionComplete, submissionStageIndex, submissionStages, submissionSummary, submissionTiming, withStage,
  type CardSubmission, type PokemonExtras,
} from '../services/pokemonExtrasService';
import type { PokemonTrackedCard } from '../services/pokemonCardService';
import { openPokemonCardStore } from '../services/pokemonCardStorage';
import { loadPptPrices } from '../services/pptPriceStore';
import { singaporeDate } from '../services/pokemonEventService';
import { fetchPokemonMarket, freeMarketDue, saveMarketSnapshot } from '../services/pokemonMarketService';
import { DEFAULT_EXPECTED_GRADE, ESTIMATE_GRADES, estimateSubmission, latestGradePrices, type SubmissionEstimate } from '../services/gradingEstimate';
import { formatMoney, quoteToUsd, useUsdRates, type Fx } from './PokemonPptPrices';
import { useUsdFx } from './usePokemonCollectionValue';

// Cards you've sent out - to a grader, or for pressing, cleaning or repair - shown as
// submissions you move along a progress track yourself.

const input = 'w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-textMain focus:border-primary focus:outline-none';
const Field: React.FC<{ label: string; hint?: string; children: React.ReactNode; className?: string }> = ({ label, hint, children, className = '' }) => (
  <label className={`grid content-start gap-1 text-xs font-bold text-secondary ${className}`}>
    <span>{label}{hint && <span className="font-normal opacity-70"> · {hint}</span>}</span>
    {children}
  </label>
);
const PROVIDERS = ['PSA', 'Beckett (BGS)', 'CGC', 'TAG'];

const blank = (currency: string): CardSubmission => ({
  id: crypto.randomUUID(), card: '', service: 'Grading', provider: 'PSA', sentDate: singaporeDate(), expectedDate: '', returnedDate: '', status: 'Preparing',
  cost: null, currency, tracking: '', result: '', notes: '',
  reference: '', shop: '', tier: '', cardIds: [], stages: [...STAGE_PRESETS[0].stages], stageIndex: 0, paid: false, location: '', latestUpdate: '',
});

const longDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-SG', { weekday: 'short', day: 'numeric', month: 'short' });
const shortDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' });
const money = (amount: number, currency: string) => `${currency === 'SGD' ? 'S$' : `${currency} `}${amount.toLocaleString('en-SG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const cardLabel = (card: PokemonTrackedCard) => [card.set, card.number && `#${card.number}`, card.grade !== 'Raw' ? card.grade : ''].filter(Boolean).join(' · ');

const GraderBadge: React.FC<{ provider: string }> = ({ provider }) => (
  provider ? <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-black tracking-wide text-primary">{provider.replace(/\s*\(.*\)/, '')}</span> : null
);

const StatusPill: React.FC<{ item: CardSubmission }> = ({ item }) => {
  const done = isSubmissionComplete(item);
  const label = item.latestUpdate?.trim() || submissionStages(item)[submissionStageIndex(item)];
  return (
    <span className={`inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${done ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300' : 'bg-primary/10 text-primary'}`}>
      {done ? <Check size={11} className="shrink-0" /> : <Truck size={11} className="shrink-0" />}
      <span className="truncate">{label}</span>
    </span>
  );
};

const Thumbnail: React.FC<{ cards: PokemonTrackedCard[]; className?: string }> = ({ cards, className = '' }) => {
  const image = cards.find(card => card.imageUrl)?.imageUrl;
  return (
    <span className={`relative block shrink-0 overflow-hidden bg-slate-900 ${className}`}>
      {image
        ? <img src={image} alt="" loading="lazy" className="h-full w-full object-cover" />
        : <span className="flex h-full w-full items-center justify-center text-white/40"><Layers size={22} /></span>}
      {cards.length > 1 && <span className="absolute bottom-1.5 right-1.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-bold text-white">+{cards.length - 1}</span>}
    </span>
  );
};

// Tap a step to say that's where the submission is now; earlier steps count as done.
const ProgressTrack: React.FC<{ item: CardSubmission; busy: boolean; onPick: (index: number) => void }> = ({ item, busy, onPick }) => {
  const stages = submissionStages(item);
  const current = submissionStageIndex(item);
  const complete = isSubmissionComplete(item);
  const state = (index: number) => (index < current || (complete && index === current) ? 'done' : index === current ? 'current' : 'todo');
  const dot = (index: number) => {
    const s = state(index);
    return (
      <span className={`relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-colors ${
        s === 'done' ? 'bg-primary text-white' : s === 'current' ? 'bg-primary ring-4 ring-primary/20' : 'border-2 border-border bg-surface group-hover:border-primary/50'
      }`}>
        {s === 'done' && <Check size={13} strokeWidth={3} />}
        {s === 'current' && <span className="h-2 w-2 rounded-full bg-white" />}
      </span>
    );
  };
  const label = (index: number) => `text-xs leading-tight ${state(index) === 'todo' ? 'text-secondary' : 'font-semibold text-textMain'}`;

  return (
    <>
      {/* Wide screens: one row, like a parcel tracker. */}
      <ol className="hidden sm:grid" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }}>
        {stages.map((stage, index) => (
          <li key={stage} className="relative">
            {index > 0 && <span className={`absolute left-0 right-1/2 top-3 h-0.5 -translate-y-1/2 ${index <= current ? 'bg-primary' : 'bg-border'}`} />}
            {index < stages.length - 1 && <span className={`absolute left-1/2 right-0 top-3 h-0.5 -translate-y-1/2 ${index < current ? 'bg-primary' : 'bg-border'}`} />}
            <button type="button" disabled={busy} onClick={() => onPick(index)} aria-current={index === current ? 'step' : undefined} aria-label={`Set progress to ${stage}`}
              className="group relative flex w-full flex-col items-center gap-2 rounded-lg px-1 pb-1 text-center disabled:cursor-wait">
              {dot(index)}
              <span className={label(index)}>{stage}</span>
            </button>
          </li>
        ))}
      </ol>
      {/* Phones: a vertical list that fits any number of steps. */}
      <ol className="sm:hidden">
        {stages.map((stage, index) => (
          <li key={stage} className="relative">
            {index < stages.length - 1 && <span className={`absolute left-[11px] top-[30px] h-[calc(100%-24px)] w-0.5 ${index < current ? 'bg-primary' : 'bg-border'}`} />}
            <button type="button" disabled={busy} onClick={() => onPick(index)} aria-current={index === current ? 'step' : undefined} aria-label={`Set progress to ${stage}`}
              className="group flex w-full items-center gap-3 py-1.5 text-left disabled:cursor-wait">
              {dot(index)}
              <span className={label(index)}>{stage}</span>
              {index === current && !complete && <span className="ml-auto text-[10px] font-bold uppercase tracking-wider text-primary">Now</span>}
            </button>
          </li>
        ))}
      </ol>
    </>
  );
};

const signedMoney = (usd: number, fx: Fx) => `${usd >= 0 ? '+' : '−'}${formatMoney(Math.abs(usd), fx)}`;
const QUICK_GRADES = ['PSA 10', 'PSA 9', 'PSA 8'];

// What grading is likely to do to the value: now vs. slabbed at the expected grade, less the fee.
const EstimatePanel: React.FC<{
  item: CardSubmission; estimate: SubmissionEstimate; cardTotal: number; fx: Fx; busy: boolean; refreshing: boolean;
  onExpected: (grade: string) => void; onRefresh: () => void;
}> = ({ item, estimate, cardTotal, fx, busy, refreshing, onExpected, onRefresh }) => {
  const expected = item.expectedGrade || DEFAULT_EXPECTED_GRADE;
  const mixed = Object.keys(item.cardGrades ?? {}).length > 0;
  const hasGraded = estimate.rows.some(row => row.card.grade !== 'Raw');
  const gain = estimate.net >= 0;
  const refresh = (
    <button type="button" onClick={onRefresh} disabled={refreshing} className="inline-flex items-center gap-1 font-bold text-primary disabled:opacity-60">
      {refreshing ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />} {refreshing ? 'Updating prices…' : 'Update prices'}
    </button>
  );
  return (
    <div className="rounded-2xl border border-border bg-background p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-secondary">Value estimate</p>
          <p className="mt-0.5 text-xs text-secondary">{mixed ? 'Using the grade set on each card below' : hasGraded ? 'Raw cards come back as · graded cards use their grade' : 'If every card comes back as'}</p>
        </div>
        <div role="group" aria-label="Expected grade" className="flex rounded-xl border border-border bg-surface p-0.5">
          {QUICK_GRADES.map(grade => (
            <button key={grade} type="button" disabled={busy} onClick={() => onExpected(grade)} aria-pressed={!mixed && expected === grade}
              className={`rounded-lg px-2.5 py-1 text-xs font-bold transition-colors ${!mixed && expected === grade ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}>
              {grade}
            </button>
          ))}
        </div>
      </div>

      {estimate.priced === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-border px-4 py-5 text-center text-xs text-secondary">
          <p>No saved prices for these cards at {mixed ? 'their grades' : expected} yet.</p>
          <div className="mt-2 flex justify-center">{refresh}</div>
        </div>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              ['Raw value', formatMoney(estimate.current, fx), ''],
              [estimate.priced < cardTotal ? 'Fee (priced cards)' : 'Grading fee', formatMoney(estimate.fee, fx), ''],
              ['Value graded', formatMoney(estimate.graded, fx), ''],
              ['Net', signedMoney(estimate.net, fx), gain ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'],
            ].map(([label, value, tone]) => (
              <div key={label} className="rounded-xl border border-border bg-surface px-3 py-2">
                <p className="text-[10px] font-bold uppercase tracking-wide text-secondary">{label}</p>
                <p className={`mt-0.5 text-sm font-extrabold tabular-nums ${tone}`}>{value}</p>
              </div>
            ))}
          </div>
          <p className={`mt-3 flex items-start gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold ${gain ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-rose-500/10 text-rose-700 dark:text-rose-300'}`}>
            {gain ? <TrendingUp size={16} className="mt-0.5 shrink-0" /> : <TrendingDown size={16} className="mt-0.5 shrink-0" />}
            <span>
              {gain ? 'Worth grading' : 'Grading loses money'}{mixed ? ' at these grades' : ` at ${expected}`}: {signedMoney(estimate.net, fx)}
              {estimate.roi != null && <span className="font-normal opacity-80"> ({estimate.roi >= 0 ? '+' : ''}{Math.round(estimate.roi * 100)}% on value plus fee)</span>}
            </span>
          </p>
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-secondary">
            <span>Priced {estimate.priced} of {cardTotal} card{cardTotal === 1 ? '' : 's'}</span>
            {estimate.rows.length > 0 && estimate.rows[0].feeShare > 0 && <span>Fee split evenly: {formatMoney(estimate.rows[0].feeShare, fx)} each</span>}
            {refresh}
          </p>
        </>
      )}
      <p className="mt-2 text-[10px] leading-relaxed text-secondary/80">An estimate from the latest saved market prices, not a guarantee. Grades vary, and selling a slab has its own fees.</p>
    </div>
  );
};

interface Props {
  extras: PokemonExtras;
  busy: boolean;
  baseCurrency: string;
  onSave: (next: PokemonExtras) => Promise<boolean>;
}

export default function PokemonServicesPanel({ extras, busy, baseCurrency, onSave }: Props) {
  const [draft, setDraft] = useState<CardSubmission | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [collection, setCollection] = useState<PokemonTrackedCard[]>([]);
  const [cardQuery, setCardQuery] = useState('');
  const [showReturned, setShowReturned] = useState(false);
  const [updateText, setUpdateText] = useState('');
  const [priceTick, setPriceTick] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    let active = true;
    openPokemonCardStore().then(async store => {
      if (!active) return;
      setCollection(store.cards);
      await loadPptPrices(store.cards);
      if (active) setCollection([...store.cards]); // read the estimates again with the loaded prices
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  const today = singaporeDate();
  const fx = useUsdFx(baseCurrency);
  const priceCurrencies = useMemo(() => [
    ...collection.flatMap(card => Object.values(latestGradePrices(card)).map(price => price.currency)),
    ...extras.submissions.map(item => item.currency),
  ], [collection, extras.submissions, priceTick]);
  const rates = useUsdRates(priceCurrencies);
  const toUsd = (amount: number, currency: string) => quoteToUsd(amount, currency, fx, rates);
  // A card your collection already lists as graded uses that grade; the rest use the expected grade.
  const gradeFor = (item: CardSubmission) => (card: PokemonTrackedCard) => item.cardGrades?.[card.id] || (card.grade !== 'Raw' ? card.grade : item.expectedGrade || DEFAULT_EXPECTED_GRADE);
  const estimateFor = (item: CardSubmission, cards: PokemonTrackedCard[]) => estimateSubmission(cards, gradeFor(item), item.cost ? toUsd(item.cost, item.currency) : 0, toUsd);

  // Fetches the free market quotes (raw and PSA 8-10) for cards that have none recent.
  const refreshPrices = async (cards: PokemonTrackedCard[], force: boolean) => {
    const due = cards.filter(card => force ? freeMarketDue(card, 60_000) : freeMarketDue(card));
    if (!due.length) return;
    setRefreshing(true);
    try {
      for (let i = 0; i < due.length; i += 3) {
        await Promise.all(due.slice(i, i + 3).map(async card => {
          try { saveMarketSnapshot(card, await fetchPokemonMarket(card)); } catch { /* keep what's saved */ }
        }));
      }
    } finally {
      setRefreshing(false);
      setPriceTick(tick => tick + 1);
    }
  };
  const byId = useMemo(() => new Map(collection.map(card => [card.id, card])), [collection]);
  const cardsOf = (item: CardSubmission) => (item.cardIds ?? []).map(id => byId.get(id)).filter((card): card is PokemonTrackedCard => !!card);
  const cardCount = (item: CardSubmission) => item.cardIds?.length || 1;
  const titleOf = (item: CardSubmission) => item.reference?.trim() || item.card || 'Submission';

  const summary = useMemo(() => submissionSummary(extras.submissions), [extras.submissions]);
  const ordered = useMemo(() => [...extras.submissions].sort((a, b) => (b.sentDate || '').localeCompare(a.sentDate || '')), [extras.submissions]);
  const active = ordered.filter(item => !isSubmissionComplete(item));
  const returned = ordered.filter(isSubmissionComplete);
  const opened = extras.submissions.find(item => item.id === openId) ?? null;

  useEffect(() => { setUpdateText(opened?.latestUpdate ?? ''); }, [opened?.id, opened?.latestUpdate]);
  useEffect(() => {
    if (opened?.service === 'Grading') void refreshPrices(cardsOf(opened), false);
    // Once per opened submission; the button covers manual refreshes.
  }, [opened?.id, collection.length]);
  // Returns across every grading submission, each at its own expected or actual grades.
  const gradingSubmissions = extras.submissions.filter(item => item.service === 'Grading' && cardsOf(item).length > 0);
  const estimates = new Map(gradingSubmissions.map(item => [item.id, estimateFor(item, cardsOf(item))]));
  const returns = [...estimates.values()].reduce((sum, e) => ({
    cards: sum.cards + e.rows.length, priced: sum.priced + e.priced, current: sum.current + e.current,
    graded: sum.graded + e.graded, fee: sum.fee + e.fee, net: sum.net + e.net,
  }), { cards: 0, priced: 0, current: 0, graded: 0, fee: 0, net: 0 });
  const returnsRoi = returns.current + returns.fee > 0 ? returns.net / (returns.current + returns.fee) : null;
  const ranked = gradingSubmissions.filter(item => estimates.get(item.id)!.priced > 0).sort((a, b) => estimates.get(b.id)!.net - estimates.get(a.id)!.net);
  const gradingCardIds = gradingSubmissions.flatMap(item => item.cardIds ?? []).sort().join(',');
  useEffect(() => {
    void refreshPrices(gradingSubmissions.flatMap(cardsOf), false);
    // When the set of submitted cards changes; refreshPrices skips cards priced recently.
  }, [gradingCardIds, collection.length]);

  const openedCards = opened ? cardsOf(opened) : [];
  const openedEstimate = opened && opened.service === 'Grading' && openedCards.length ? estimateFor(opened, openedCards) : null;
  const rowEstimate = new Map(openedEstimate?.rows.map(row => [row.card.id, row]) ?? []);
  const setCardGrade = (item: CardSubmission, cardId: string, grade: string) => {
    const cardGrades = { ...(item.cardGrades ?? {}) };
    const card = byId.get(cardId);
    const fallback = card && card.grade !== 'Raw' ? card.grade : item.expectedGrade || DEFAULT_EXPECTED_GRADE;
    if (grade === fallback) delete cardGrades[cardId]; else cardGrades[cardId] = grade;
    put({ ...item, cardGrades });
  };

  const put = (item: CardSubmission) => onSave({ ...extras, submissions: extras.submissions.some(existing => existing.id === item.id) ? extras.submissions.map(existing => existing.id === item.id ? item : existing) : [...extras.submissions, item] });
  const remove = async (item: CardSubmission) => {
    if (!window.confirm(`Delete ${titleOf(item)}?`)) return;
    if (await onSave({ ...extras, submissions: extras.submissions.filter(existing => existing.id !== item.id) })) setOpenId(null);
  };

  const draftIsNew = !!draft && !extras.submissions.some(item => item.id === draft.id);
  const draftCards = draft ? cardsOf(draft) : [];
  const canSave = !!draft && ((draft.cardIds?.length ?? 0) > 0 || draft.card.trim() !== '');
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft || !canSave) return;
    const picked = cardsOf(draft);
    const card = picked.length ? picked.map(c => c.name).join(', ') : draft.card.trim();
    const next = withStage({ ...draft, card, provider: draft.provider.trim(), reference: draft.reference?.trim(), shop: draft.shop?.trim() }, submissionStageIndex(draft), today);
    if (await put(next)) { setDraft(null); setOpenId(next.id); }
  };
  const toggleCard = (id: string) => draft && setDraft({ ...draft, cardIds: draft.cardIds?.includes(id) ? draft.cardIds.filter(x => x !== id) : [...(draft.cardIds ?? []), id] });
  const filteredCollection = useMemo(() => {
    const q = cardQuery.trim().toLowerCase();
    const list = q ? collection.filter(card => `${card.name} ${card.set} ${card.number} ${card.grade}`.toLowerCase().includes(q)) : collection;
    return [...list].sort((a, b) => Number(b.grade === 'Raw') - Number(a.grade === 'Raw') || a.name.localeCompare(b.name));
  }, [collection, cardQuery]);
  const presetId = draft ? STAGE_PRESETS.find(preset => preset.stages.join('|') === submissionStages(draft).join('|'))?.id ?? 'custom' : 'shop';

  const listItem = (item: CardSubmission) => {
    const stages = submissionStages(item);
    const current = submissionStageIndex(item);
    const complete = isSubmissionComplete(item);
    const timing = submissionTiming(item, today);
    return (
      <li key={item.id}>
        <button type="button" onClick={() => setOpenId(item.id)}
          className="flex w-full overflow-hidden rounded-2xl border border-border bg-background text-left shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md">
          <Thumbnail cards={cardsOf(item)} className="w-20 self-stretch sm:w-24" />
          <div className="min-w-0 flex-1 p-3.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <p className="truncate font-mono text-[15px] font-bold tracking-tight text-textMain">{titleOf(item)}</p>
              <StatusPill item={item} />
            </div>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-secondary">
              <GraderBadge provider={item.provider} />
              {item.tier && <span>{item.tier}</span>}
              {item.tier && <span aria-hidden="true">·</span>}
              <span>{cardCount(item)} card{cardCount(item) === 1 ? '' : 's'}</span>
              {item.sentDate && <><span aria-hidden="true">·</span><span>{shortDate(item.sentDate)}</span></>}
            </p>
            <div className="mt-3 flex gap-1" aria-label={`Step ${current + 1} of ${stages.length}`}>
              {stages.map((stage, index) => (
                <span key={stage} className={`h-1.5 flex-1 rounded-full ${index < current || complete || index === current ? (complete ? 'bg-emerald-500' : 'bg-primary') : 'bg-border'}`} />
              ))}
            </div>
            <p className="mt-2 flex flex-wrap justify-between gap-x-3 text-[11px] text-secondary">
              <span>
                {stages[current]}
                {estimates.get(item.id)?.priced ? (
                  <span className={`ml-1.5 font-bold ${estimates.get(item.id)!.net >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                    · {complete ? '' : 'est. '}{signedMoney(estimates.get(item.id)!.net, fx)}
                  </span>
                ) : null}
              </span>
              {timing?.overdue ? <span className="font-bold text-red-500">{timing.overdue}d past estimate</span>
                : item.expectedDate && !complete ? <span>Est. {shortDate(item.expectedDate)}</span>
                : complete && item.result ? <span className="font-bold text-textMain">{item.result}</span> : null}
            </p>
          </div>
        </button>
      </li>
    );
  };

  return (
    <section className="space-y-5 rounded-3xl border border-border bg-surface p-4 text-textMain sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-extrabold"><Wrench size={20} className="text-primary" /> Grading & repair</h2>
          <p className="mt-1 text-sm text-secondary">Your submissions, where each one is, and what it cost.</p>
        </div>
        <button type="button" onClick={() => { setCardQuery(''); setDraft(blank(baseCurrency)); }} className="inline-flex items-center gap-2 rounded-xl bg-primary px-3 py-2 text-sm font-bold text-white shadow-sm"><Plus size={15} /> Add submission</button>
      </div>

      {extras.submissions.length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            ['Out now', String(summary.active)],
            ['Completed', String(summary.returned)],
            ['Avg. turnaround', summary.averageDays != null ? `${summary.averageDays} days` : '-'],
            ['Spent', summary.spent.length ? summary.spent.map(item => money(item.amount, item.currency)).join(' + ') : '-'],
          ].map(([label, value]) => (
            <div key={label} className="rounded-xl border border-border bg-background px-3 py-2.5">
              <p className="text-[10px] font-bold uppercase tracking-wide text-secondary">{label}</p>
              <p className="mt-0.5 text-base font-extrabold tabular-nums">{value}</p>
            </div>
          ))}
        </div>
      )}

      {returns.priced > 0 && (
        <div className="rounded-2xl border border-border bg-background p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.18em] text-secondary">
                <span aria-hidden="true" className={`rounded-lg p-1.5 ${returns.net >= 0 ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'}`}>
                  {returns.net >= 0 ? <TrendingUp size={17} /> : <TrendingDown size={17} />}
                </span>
                Grading returns
              </p>
              <p className="mt-0.5 text-xs text-secondary">Estimated across {gradingSubmissions.length} submission{gradingSubmissions.length === 1 ? '' : 's'} at each one's expected grades</p>
            </div>
            <div className="text-right">
              <p className={`text-2xl font-extrabold tabular-nums ${returns.net >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>{signedMoney(returns.net, fx)}</p>
              {returnsRoi != null && <p className="text-[11px] font-bold text-secondary">{returnsRoi >= 0 ? '+' : ''}{Math.round(returnsRoi * 100)}% on value plus fees</p>}
            </div>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {[
              ['Raw value', formatMoney(returns.current, fx)],
              ['Fees', formatMoney(returns.fee, fx)],
              ['Value graded', formatMoney(returns.graded, fx)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border border-border bg-surface px-3 py-2">
                <p className="text-[10px] font-bold uppercase tracking-wide text-secondary">{label}</p>
                <p className="mt-0.5 text-sm font-extrabold tabular-nums">{value}</p>
              </div>
            ))}
          </div>
          {/* Where the value comes from: one bar per submission, longest gain first. */}
          {ranked.length > 1 && (
            <ul className="mt-3 space-y-1.5">
              {ranked.map(item => {
                const net = estimates.get(item.id)!.net;
                const widest = Math.max(...ranked.map(other => Math.abs(estimates.get(other.id)!.net)), 1);
                return (
                  <li key={item.id}>
                    <button type="button" onClick={() => setOpenId(item.id)} className="grid w-full grid-cols-[minmax(0,42%)_minmax(0,1fr)_auto] items-center gap-2 text-left text-[11px] hover:opacity-80 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto]">
                      <span className="flex min-w-0 items-center gap-2 text-secondary">
                        <Thumbnail cards={cardsOf(item).filter(card => card.imageUrl).slice(0, 1)} className="h-8 w-6 rounded [&_svg]:size-4" />
                        <span className="truncate">{titleOf(item)}</span>
                      </span>
                      <span className="h-1.5 overflow-hidden rounded-full bg-border/60">
                        <span className={`block h-full rounded-full ${net >= 0 ? 'bg-emerald-500' : 'bg-rose-500'}`} style={{ width: `${(Math.abs(net) / widest) * 100}%` }} />
                      </span>
                      <span className={`font-bold tabular-nums ${net >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>{signedMoney(net, fx)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-secondary">
            <span>Priced {returns.priced} of {returns.cards} card{returns.cards === 1 ? '' : 's'}</span>
            <button type="button" onClick={() => refreshPrices(gradingSubmissions.flatMap(cardsOf), true)} disabled={refreshing} className="inline-flex items-center gap-1 font-bold text-primary disabled:opacity-60">
              {refreshing ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />} {refreshing ? 'Updating prices…' : 'Update prices'}
            </button>
          </p>
        </div>
      )}

      {extras.submissions.length === 0
        ? (
          <div className="rounded-2xl border border-dashed border-border px-6 py-10 text-center">
            <Layers size={26} className="mx-auto text-secondary opacity-60" />
            <p className="mt-3 text-sm font-bold">Nothing sent out yet</p>
            <p className="mx-auto mt-1 max-w-sm text-xs text-secondary">Log a submission when you hand cards to a shop or grader, then tick off each step as it moves along.</p>
            <button type="button" onClick={() => setDraft(blank(baseCurrency))} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-primary/10 px-3 py-2 text-sm font-bold text-primary"><Plus size={15} /> Add your first submission</button>
          </div>
        )
        : (
          <div className="space-y-4">
            {active.length > 0 && (
              <div>
                <p className="mb-2 text-sm text-secondary">{active.length} submission{active.length === 1 ? '' : 's'} in progress</p>
                <ul className="grid gap-3 lg:grid-cols-2">{active.map(listItem)}</ul>
              </div>
            )}
            {returned.length > 0 && (
              <div>
                <button type="button" onClick={() => setShowReturned(value => !value)} className="mb-2 text-sm font-bold text-primary">{showReturned ? 'Hide' : 'Show'} {returned.length} completed</button>
                {showReturned && <ul className="grid gap-3 lg:grid-cols-2">{returned.map(listItem)}</ul>}
              </div>
            )}
          </div>
        )}

      <details className="group rounded-2xl border border-border bg-background p-4 text-xs leading-relaxed text-secondary">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 font-bold text-textMain"><ShieldCheck size={14} className="text-primary" /> Before and after sending<span className="ml-auto text-[10px] font-normal text-secondary group-open:hidden">Show</span></summary>
        <ul className="mt-2 list-disc space-y-1 pl-4">
          <li>Photograph both sides of each card before it leaves, so any damage in transit is on record.</li>
          <li>Ship in a penny sleeve inside a semi-rigid or top-loader, sandwiched between card stock, with tracking.</li>
          <li>Singapore is humid - keep raw cards in a dry box or with silica gel to prevent warping and curling.</li>
          <li>When a slab comes back, check its certificate number on the grader's own site (for PSA: <a href="https://www.psacard.com/cert/" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-bold text-primary">psacard.com/cert <ExternalLink size={10} /></a>).</li>
        </ul>
      </details>

      {/* Submission detail */}
      {opened && !draft && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 backdrop-blur-sm sm:items-center sm:p-4" onClick={() => setOpenId(null)}>
          <div role="dialog" aria-modal="true" aria-label={titleOf(opened)} onClick={e => e.stopPropagation()}
            className="max-h-[92dvh] w-full max-w-3xl overflow-y-auto rounded-t-3xl border border-border bg-surface p-5 shadow-2xl sm:rounded-3xl sm:p-7">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-secondary">Your submission</p>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <h3 className="break-all font-mono text-2xl font-bold tracking-tight sm:text-3xl">{titleOf(opened)}</h3>
                  <StatusPill item={opened} />
                </div>
                {opened.sentDate && <p className="mt-1 text-sm text-secondary">{opened.shop ? `Received by ${opened.shop}` : 'Sent'} {longDate(opened.sentDate)}</p>}
              </div>
              <button type="button" onClick={() => setOpenId(null)} aria-label="Close" className="-mr-2 rounded-xl p-2 text-secondary hover:bg-background hover:text-textMain"><X size={20} /></button>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm text-secondary">
              <GraderBadge provider={opened.provider} />
              <span>{opened.service}</span>
              {opened.tier && <><span aria-hidden="true">·</span><span>{opened.tier}</span></>}
              <span aria-hidden="true">·</span><span>{cardCount(opened)} card{cardCount(opened) === 1 ? '' : 's'}</span>
              {opened.cost != null && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-textMain">{money(opened.cost, opened.currency)}</span>
                  <button type="button" disabled={busy} onClick={() => put({ ...opened, paid: !opened.paid })} title="Tap to change"
                    className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wide ${opened.paid ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300' : 'bg-amber-500/10 text-amber-600 dark:text-amber-300'}`}>
                    {opened.paid ? 'Paid' : 'Unpaid'}
                  </button>
                </>
              )}
            </div>
            {opened.location && <p className="mt-2 flex items-center gap-1.5 text-xs text-secondary"><MapPin size={13} className="shrink-0" /> {opened.location}</p>}

            <div className="mt-6">
              <div className="mb-3 flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-secondary">Progress</p>
                <p className="text-[11px] text-secondary">Tap a step to update</p>
              </div>
              <ProgressTrack item={opened} busy={busy} onPick={index => put(withStage(opened, index, today))} />
            </div>

            {openedEstimate && (
              <div className="mt-6">
                <EstimatePanel item={opened} estimate={openedEstimate} cardTotal={openedCards.length} fx={fx} busy={busy} refreshing={refreshing}
                  onExpected={grade => put({ ...opened, expectedGrade: grade, cardGrades: {} })}
                  onRefresh={() => refreshPrices(openedCards, true)} />
              </div>
            )}

            <div className="mt-5 space-y-3 border-t border-border pt-4">
              <form className="flex items-center gap-2" onSubmit={e => { e.preventDefault(); if (updateText.trim() !== (opened.latestUpdate ?? '')) put({ ...opened, latestUpdate: updateText.trim() }); }}>
                <span className="h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                  <span className="shrink-0 font-bold">Latest update:</span>
                  <input value={updateText} onChange={e => setUpdateText(e.target.value)} placeholder={submissionStages(opened)[submissionStageIndex(opened)]}
                    className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1 text-sm hover:border-border focus:border-primary focus:bg-background focus:outline-none" />
                </label>
                {updateText.trim() !== (opened.latestUpdate ?? '') && <button type="submit" disabled={busy} className="shrink-0 rounded-lg bg-primary px-2.5 py-1 text-xs font-bold text-white disabled:opacity-50">Save</button>}
              </form>
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-secondary">
                {opened.expectedDate && !isSubmissionComplete(opened) && <span className="flex items-center gap-1.5"><Clock size={13} /> Est. ready ~{longDate(opened.expectedDate)}</span>}
                {opened.returnedDate && <span className="flex items-center gap-1.5"><Check size={13} /> Completed {longDate(opened.returnedDate)}</span>}
                {opened.tracking && <span className="flex items-center gap-1.5"><Truck size={13} /> {opened.tracking}</span>}
                {opened.result && <span className="font-bold text-textMain">Result: {opened.result}</span>}
              </div>
              {opened.notes && <p className="text-xs text-secondary">{opened.notes}</p>}
            </div>

            <div className="mt-5 border-t border-border pt-4">
              <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.18em] text-secondary">Cards</p>
              {cardsOf(opened).length > 0 ? (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {openedCards.map(card => {
                    const row = rowEstimate.get(card.id);
                    return (
                      <li key={card.id} className="flex items-center gap-3 rounded-xl border border-border bg-background p-2">
                        <Thumbnail cards={[card]} className="h-14 w-10 rounded-md" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="truncate text-sm font-bold">{card.name}</p>
                              <p className="truncate text-[11px] text-secondary">{cardLabel(card)}</p>
                            </div>
                            {row && (
                              <select value={row.grade} disabled={busy} onChange={e => setCardGrade(opened, card.id, e.target.value)} aria-label={`Expected grade for ${card.name}`}
                                className="shrink-0 rounded-lg border border-border bg-surface px-1.5 py-0.5 text-[11px] font-bold text-textMain">
                                {ESTIMATE_GRADES.map(grade => <option key={grade}>{grade}</option>)}
                              </select>
                            )}
                          </div>
                          {row && (
                            <p className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                              <span className="truncate tabular-nums text-secondary" title={row.sources.join(', ')}>
                                {row.current != null ? `Raw ${formatMoney(row.current, fx)}` : 'No raw price'} → {row.graded != null ? formatMoney(row.graded, fx) : `no ${row.grade} price`}
                              </span>
                              {row.net != null && <span className={`shrink-0 font-bold tabular-nums ${row.net >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>{signedMoney(row.net, fx)}</span>}
                            </p>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : <p className="text-sm">{opened.card}</p>}
            </div>

            <div className="mt-6 flex flex-wrap justify-end gap-2">
              <button type="button" disabled={busy} onClick={() => remove(opened)} className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-bold text-red-500 hover:bg-red-500/10 disabled:opacity-50"><Trash2 size={14} /> Delete</button>
              <button type="button" onClick={() => { setCardQuery(''); setDraft(opened); }} className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-2 text-sm font-bold hover:border-primary/40"><Pencil size={14} /> Edit</button>
            </div>
          </div>
        </div>
      )}

      {/* Add / edit */}
      {draft && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 backdrop-blur-sm sm:items-center sm:p-4">
          <form onSubmit={submit} role="dialog" aria-modal="true" aria-label={draftIsNew ? 'New submission' : 'Edit submission'}
            className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-border bg-surface shadow-2xl sm:rounded-3xl">
            <div className="flex shrink-0 items-center justify-between border-b border-border px-5 py-4">
              <h3 className="text-lg font-bold">{draftIsNew ? 'New submission' : 'Edit submission'}</h3>
              <button type="button" onClick={() => setDraft(null)} aria-label="Close" className="-mr-2 rounded-xl p-2 text-secondary hover:bg-background hover:text-textMain"><X size={18} /></button>
            </div>

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-secondary">Cards <span className="font-normal opacity-70">· from your collection</span></p>
                  {(draft.cardIds?.length ?? 0) > 0 && (
                    <button type="button" onClick={() => setDraft({ ...draft, cardIds: [] })} className="text-xs font-bold text-primary">{draft.cardIds!.length} selected · Clear</button>
                  )}
                </div>
                {draftCards.length > 0 && (
                  <div className="mb-2 flex gap-1.5 overflow-x-auto pb-1">
                    {draftCards.map(card => (
                      <button key={card.id} type="button" onClick={() => toggleCard(card.id)} title={`Remove ${card.name}`} className="relative shrink-0">
                        <Thumbnail cards={[card]} className="h-16 w-12 rounded-md" />
                        <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-surface text-secondary shadow"><X size={10} /></span>
                      </button>
                    ))}
                  </div>
                )}
                {collection.length > 0 ? (
                  <div className="overflow-hidden rounded-xl border border-border">
                    <div className="relative border-b border-border">
                      <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-secondary" />
                      <input value={cardQuery} onChange={e => setCardQuery(e.target.value)} placeholder="Search your cards" className="w-full bg-background py-2 pl-9 pr-3 text-sm focus:outline-none" />
                    </div>
                    <ul className="max-h-56 overflow-y-auto">
                      {filteredCollection.map(card => {
                        const selected = !!draft.cardIds?.includes(card.id);
                        return (
                          <li key={card.id}>
                            <button type="button" onClick={() => toggleCard(card.id)} aria-pressed={selected}
                              className={`flex w-full items-center gap-3 px-3 py-2 text-left transition-colors ${selected ? 'bg-primary/10' : 'hover:bg-background'}`}>
                              <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${selected ? 'border-primary bg-primary text-white' : 'border-border bg-surface'}`}>{selected && <Check size={12} strokeWidth={3} />}</span>
                              <Thumbnail cards={[card]} className="h-10 w-7 rounded" />
                              <span className="min-w-0">
                                <span className="block truncate text-sm font-semibold">{card.name}</span>
                                <span className="block truncate text-[11px] text-secondary">{cardLabel(card)}</span>
                              </span>
                            </button>
                          </li>
                        );
                      })}
                      {filteredCollection.length === 0 && <li className="px-3 py-4 text-center text-xs text-secondary">No cards match "{cardQuery}".</li>}
                    </ul>
                  </div>
                ) : (
                  <input className={input} placeholder="e.g. Charizard ex · 151" value={draft.card} onChange={e => setDraft({ ...draft, card: e.target.value })} />
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Submission no."><input className={`${input} font-mono`} placeholder="e.g. GRADING-0518" value={draft.reference ?? ''} onChange={e => setDraft({ ...draft, reference: e.target.value.toUpperCase() })} /></Field>
                <Field label="Submitted through" hint="optional"><input className={input} placeholder="Shop name, if not direct" value={draft.shop ?? ''} onChange={e => setDraft({ ...draft, shop: e.target.value })} /></Field>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Grader / provider"><input list="submission-providers" className={input} value={draft.provider} onChange={e => setDraft({ ...draft, provider: e.target.value })} /></Field>
                <Field label="Service"><select className={input} value={draft.service} onChange={e => setDraft({ ...draft, service: e.target.value as CardSubmission['service'] })}>{SUBMISSION_SERVICES.map(service => <option key={service}>{service}</option>)}</select></Field>
                <Field label="Tier"><input className={input} placeholder="e.g. Value Bulk" value={draft.tier ?? ''} onChange={e => setDraft({ ...draft, tier: e.target.value })} /></Field>
              </div>
              <datalist id="submission-providers">{PROVIDERS.map(name => <option key={name} value={name} />)}</datalist>

              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Progress steps">
                  <select className={input} value={presetId} onChange={e => {
                    const preset = STAGE_PRESETS.find(p => p.id === e.target.value);
                    if (preset) setDraft({ ...draft, stages: [...preset.stages], stageIndex: Math.min(submissionStageIndex(draft), preset.stages.length - 1) });
                  }}>
                    {STAGE_PRESETS.map(preset => <option key={preset.id} value={preset.id}>{preset.label} ({preset.stages.length} steps)</option>)}
                    {presetId === 'custom' && <option value="custom">Current steps</option>}
                  </select>
                </Field>
                <Field label="Currently at">
                  <select className={input} value={submissionStageIndex(draft)} onChange={e => setDraft({ ...draft, stageIndex: Number(e.target.value) })}>
                    {submissionStages(draft).map((stage, index) => <option key={stage} value={index}>{index + 1}. {stage}</option>)}
                  </select>
                </Field>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <Field label="Handed over on"><input type="date" className={input} value={draft.sentDate} onChange={e => setDraft({ ...draft, sentDate: e.target.value })} /></Field>
                <Field label="Est. ready"><input type="date" className={input} value={draft.expectedDate} onChange={e => setDraft({ ...draft, expectedDate: e.target.value })} /></Field>
              </div>

              <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-3 sm:grid-cols-[minmax(0,1fr)_6rem_auto]">
                <Field label="Total cost"><input type="number" inputMode="decimal" min="0" step="0.01" className={input} value={draft.cost ?? ''} onChange={e => setDraft({ ...draft, cost: e.target.value === '' ? null : Math.max(0, Number(e.target.value)) })} /></Field>
                <Field label="Currency"><CurrencyCodeInput className={input} maxLength={3} value={draft.currency} onChange={e => setDraft({ ...draft, currency: e.target.value.toUpperCase() })} /></Field>
                <label className="col-span-2 flex items-center gap-2 self-end rounded-xl border border-border px-3 py-2 text-sm font-semibold sm:col-span-1">
                  <input type="checkbox" checked={!!draft.paid} onChange={e => setDraft({ ...draft, paid: e.target.checked })} /> Paid
                </label>
              </div>

              {draft.service === 'Grading' && draftCards.length > 0 && (() => {
                const scenarios = QUICK_GRADES.map(grade => ({ grade, estimate: estimateFor({ ...draft, expectedGrade: grade, cardGrades: {} }, draftCards) }));
                if (scenarios.every(s => s.estimate.priced === 0)) return (
                  <p className="rounded-xl border border-dashed border-border px-3 py-2.5 text-[11px] text-secondary">
                    No saved prices for these cards yet. <button type="button" onClick={() => refreshPrices(draftCards, true)} disabled={refreshing} className="font-bold text-primary">{refreshing ? 'Fetching…' : 'Fetch prices'}</button>
                  </p>
                );
                return (
                  <div className="rounded-xl border border-border bg-background p-3">
                    <p className="text-xs font-bold text-secondary">Estimated net after the fee <span className="font-normal opacity-70">· {scenarios[0].estimate.priced} of {draftCards.length} priced</span></p>
                    <div className="mt-2 grid grid-cols-3 gap-2">
                      {scenarios.map(({ grade, estimate }) => (
                        <div key={grade} className="rounded-lg bg-surface px-2 py-1.5 text-center">
                          <p className="text-[10px] font-bold text-secondary">All {grade}</p>
                          <p className={`text-sm font-extrabold tabular-nums ${estimate.priced === 0 ? 'text-secondary' : estimate.net >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                            {estimate.priced === 0 ? '—' : signedMoney(estimate.net, fx)}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              <Field label="Drop-off / pickup address" hint="optional"><input className={input} value={draft.location ?? ''} onChange={e => setDraft({ ...draft, location: e.target.value })} /></Field>

              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Latest update" hint="optional"><input className={input} placeholder="e.g. Sorting at shop" value={draft.latestUpdate ?? ''} onChange={e => setDraft({ ...draft, latestUpdate: e.target.value })} /></Field>
                <Field label="Courier tracking" hint="optional"><input className={input} value={draft.tracking} onChange={e => setDraft({ ...draft, tracking: e.target.value })} /></Field>
              </div>
              <Field label="Result" hint="when it's back"><input className={input} placeholder="e.g. 8× PSA 10, 2× PSA 9" value={draft.result} onChange={e => setDraft({ ...draft, result: e.target.value })} /></Field>
              <Field label="Notes" hint="optional"><textarea rows={2} className={input} value={draft.notes} onChange={e => setDraft({ ...draft, notes: e.target.value })} /></Field>
            </div>

            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-5 py-3" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 0.75rem)' }}>
              <button type="button" onClick={() => setDraft(null)} className="rounded-xl px-4 py-2 text-sm font-bold text-secondary hover:text-textMain">Cancel</button>
              <button type="submit" disabled={busy || !canSave} className="rounded-xl bg-primary px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{busy ? 'Saving…' : draftIsNew ? 'Log submission' : 'Save changes'}</button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
