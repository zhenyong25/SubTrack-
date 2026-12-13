import React, { useEffect, useState } from 'react';
import { CheckCircle2, Circle, ExternalLink, Lightbulb, Loader2, RotateCcw, Search, XCircle } from 'lucide-react';
import { normalizeTickerSymbol } from '../../services/stockQuoteService';
import { useInFigures } from './LearnCharts';

// Shared pieces of the stock Learn tab: lesson cards you can tick off, quizzes that explain each
// answer, number fields and saved progress (this browser only).

export const BOX = 'rounded-2xl border border-border bg-surface p-4 sm:p-5';
export const H3 = 'text-sm font-bold text-textMain';
export const NOTE = 'text-[11px] text-secondary';

// ------------------------------------------------------------------------------------- progress

const KEY = 'subtrack.stockLearn.v1';
interface Progress { read: string[]; quiz: Record<string, { best: number; total: number }> }
const load = (): Progress => {
  try { const p = JSON.parse(localStorage.getItem(KEY) || ''); return { read: Array.isArray(p.read) ? p.read : [], quiz: p.quiz && typeof p.quiz === 'object' ? p.quiz : {} }; } catch { return { read: [], quiz: {} }; }
};
const listeners = new Set<() => void>();
const save = (p: Progress) => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* private mode: progress lasts this visit */ } listeners.forEach(fn => fn()); };

export function useLearnProgress() {
  const [progress, setProgress] = useState(load);
  useEffect(() => { const fn = () => setProgress(load()); listeners.add(fn); return () => { listeners.delete(fn); }; }, []);
  return {
    progress,
    isRead: (id: string) => progress.read.includes(id),
    toggleRead: (id: string) => { const p = load(); save({ ...p, read: p.read.includes(id) ? p.read.filter(r => r !== id) : [...p.read, id] }); },
    recordQuiz: (id: string, score: number, total: number) => { const p = load(); const best = Math.max(score, p.quiz[id]?.best ?? 0); save({ ...p, quiz: { ...p.quiz, [id]: { best, total } } }); },
    reset: () => save({ read: [], quiz: {} }),
  };
}

// --------------------------------------------------------------------------------------- lessons

export interface Lesson {
  id: string;
  title: string;
  summary: string; // one line, shown closed
  body: React.ReactNode;
  takeaway?: string;
}

export const LessonCard: React.FC<{ lesson: Lesson; index: number }> = ({ lesson, index }) => {
  const { isRead, toggleRead } = useLearnProgress();
  const done = isRead(lesson.id);
  return (
    <details className="group rounded-2xl border border-border bg-surface open:shadow-sm" data-lesson={lesson.id}>
      <summary className="flex cursor-pointer list-none items-start gap-3 p-4">
        <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-black ${done ? 'bg-emerald-500 text-white' : 'bg-background text-secondary ring-1 ring-border'}`}>{done ? '✓' : index + 1}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold text-textMain">{lesson.title}</span>
          <span className="block text-xs text-secondary">{lesson.summary}</span>
        </span>
        <span className="mt-1 text-xs text-secondary transition-transform group-open:rotate-90" aria-hidden>›</span>
      </summary>
      <div className="space-y-3 border-t border-border px-4 pb-4 pt-3 text-sm leading-relaxed text-textMain [&_b]:font-bold [&_li]:ml-4 [&_li]:list-disc [&_ul]:space-y-1">
        {lesson.body}
        {lesson.takeaway && <p className="flex gap-2 rounded-xl bg-primary/5 p-3 text-xs text-textMain ring-1 ring-primary/15"><Lightbulb size={14} className="mt-0.5 shrink-0 text-primary" /><span><b>Key point:</b> {lesson.takeaway}</span></p>}
        <button type="button" onClick={() => toggleRead(lesson.id)}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold ${done ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-primary text-white'}`}>
          {done ? <><CheckCircle2 size={14} />Learned</> : <><Circle size={14} />Mark as learned</>}
        </button>
      </div>
    </details>
  );
};

export const LessonList: React.FC<{ lessons: Lesson[] }> = ({ lessons }) => (
  <div className="space-y-2">{lessons.map((lesson, i) => <LessonCard key={lesson.id} lesson={lesson} index={i} />)}</div>
);

// Formula display: monospace, wraps on phones.
export const Formula: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="overflow-x-auto rounded-lg bg-background px-3 py-2 font-mono text-xs text-textMain ring-1 ring-border">{children}</p>
);

// ------------------------------------------------------------------------------------------ quiz

export interface Question { q: string; options: string[]; answer: number; why: string }

export const Quiz: React.FC<{ id: string; title?: string; questions: Question[] }> = ({ id, title = 'Check your understanding', questions }) => {
  const { progress, recordQuiz } = useLearnProgress();
  const [picked, setPicked] = useState<Array<number | undefined>>(() => questions.map(() => undefined));
  const answered = picked.filter(p => p !== undefined).length;
  const score = picked.filter((p, i) => p === questions[i].answer).length;
  useEffect(() => { if (answered === questions.length) recordQuiz(id, score, questions.length); }, [answered]); // eslint-disable-line react-hooks/exhaustive-deps
  const best = progress.quiz[id];
  return (
    <section className={BOX} aria-labelledby={`${id}-quiz`} data-quiz={id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${id}-quiz`} className={H3}>{title}</h3>
        <span className={NOTE}>{answered === questions.length ? <b className="text-textMain">You scored {score} / {questions.length}</b> : `${answered} of ${questions.length} answered`}{best ? ` · best ${best.best}/${best.total}` : ''}</span>
      </div>
      <ol className="mt-3 space-y-4">
        {questions.map((question, qi) => {
          const choice = picked[qi];
          return (
            <li key={qi}>
              <p className="text-sm font-semibold text-textMain">{qi + 1}. {question.q}</p>
              <div className="mt-2 grid gap-1.5 sm:grid-cols-2" role="group" aria-label={`Question ${qi + 1}`}>
                {question.options.map((option, oi) => {
                  const chosen = choice === oi, right = oi === question.answer, revealed = choice !== undefined;
                  return (
                    <button key={oi} type="button" disabled={revealed} onClick={() => setPicked(p => p.map((v, i) => (i === qi ? oi : v)))}
                      className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-left text-xs ${!revealed ? 'border-border bg-background text-textMain hover:border-primary' : right ? 'border-emerald-500/60 bg-emerald-500/10 text-textMain' : chosen ? 'border-red-500/60 bg-red-500/10 text-textMain' : 'border-border bg-background text-secondary'}`}>
                      {revealed && right ? <CheckCircle2 size={14} className="mt-px shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="Correct answer" />
                        : revealed && chosen ? <XCircle size={14} className="mt-px shrink-0 text-red-600 dark:text-red-400" aria-label="Your answer" />
                          : <Circle size={14} className="mt-px shrink-0 text-secondary" aria-hidden />}
                      {option}
                    </button>
                  );
                })}
              </div>
              {choice !== undefined && <p className="mt-2 rounded-lg bg-background px-3 py-2 text-xs text-secondary"><b className={choice === question.answer ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}>{choice === question.answer ? 'Correct. ' : 'Not quite. '}</b>{question.why}</p>}
            </li>
          );
        })}
      </ol>
      {answered > 0 && <button type="button" onClick={() => setPicked(questions.map(() => undefined))} className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-primary"><RotateCcw size={13} />Try again</button>}
    </section>
  );
};

// ---------------------------------------------------------------------------------------- inputs

export const NumberField: React.FC<{ label: string; value: number; onChange: (value: number) => void; step?: number; min?: number; max?: number; suffix?: string; hint?: string }> = ({ label, value, onChange, step = 1, min, max, suffix, hint }) => {
  const [text, setText] = useState(String(value));
  useEffect(() => { if (Number(text) !== value) setText(String(value)); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <label className="block text-xs text-secondary">
      <span className="font-semibold">{label}</span>
      <span className="mt-1 flex items-center rounded-lg border border-border bg-background focus-within:ring-2 focus-within:ring-primary/30">
        <input type="number" inputMode="decimal" value={text} step={step} min={min} max={max}
          onChange={e => { setText(e.target.value); const n = Number(e.target.value); if (e.target.value.trim() !== '' && Number.isFinite(n)) onChange(min !== undefined && n < min ? min : max !== undefined && n > max ? max : n); }}
          className="w-full min-w-0 bg-transparent px-2.5 py-1.5 text-sm tabular-nums text-textMain outline-none" />
        {suffix && <span className="pr-2.5 text-xs text-secondary">{suffix}</span>}
      </span>
      {hint && <span className="mt-0.5 block text-[10px]">{hint}</span>}
    </label>
  );
};

export const Slider: React.FC<{ label: string; value: number; onChange: (value: number) => void; min: number; max: number; step?: number; format?: (value: number) => string }> = ({ label, value, onChange, min, max, step = 1, format = String }) => (
  <label className="block text-xs text-secondary">
    <span className="flex justify-between font-semibold"><span>{label}</span><b className="tabular-nums text-textMain">{format(value)}</b></span>
    <input type="range" min={min} max={max} step={step} value={value} onChange={e => onChange(Number(e.target.value))} className="mt-1 w-full accent-primary" aria-label={label} />
  </label>
);

export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (value: T) => void; options: Array<[T, string]>; label: string }) {
  return (
    <div className="flex w-fit max-w-full flex-wrap gap-1 rounded-xl border border-border bg-background p-1" role="group" aria-label={label}>
      {options.map(([id, text]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}
        className={`rounded-lg px-3 py-1 text-xs font-bold ${value === id ? 'bg-surface text-textMain shadow-sm ring-1 ring-border' : 'text-secondary hover:text-textMain'}`}>{text}</button>)}
    </div>
  );
}

export const Source: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => (
  <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">{children}<ExternalLink size={11} /></a>
);

export const Stat: React.FC<{ label: string; value: React.ReactNode; note?: React.ReactNode; title?: string }> = ({ label, value, note, title }) => (
  <div className={`min-w-0 ${useInFigures() ? 'px-3 py-2' : 'rounded-xl bg-background p-3'}`} title={title}>
    <p className="text-[10px] font-bold uppercase tracking-wide text-secondary">{label}</p>
    <p className="mt-0.5 truncate text-base font-extrabold tabular-nums text-textMain">{value}</p>
    {note && <p className="text-[10px] text-secondary">{note}</p>}
  </div>
);

export const money = (value: number | undefined, digits = 2) => (value === undefined || !Number.isFinite(value) ? '—' : `${value < 0 ? '−' : ''}$${Math.abs(value).toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`);
export const pct = (value: number | undefined, digits = 1) => (value === undefined || !Number.isFinite(value) ? '—' : `${value < 0 && Math.abs(value * 100).toFixed(digits) !== (0).toFixed(digits) ? '−' : ''}${Math.abs(value * 100).toFixed(digits)}%`);
export const signedPct = (value: number | undefined, digits = 1) => (value === undefined || !Number.isFinite(value) ? '—' : `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value * 100).toFixed(digits)}%`);
export const tone = (value?: number) => (value === undefined || Math.abs(value) < 1e-9 ? 'text-textMain' : value > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400');

// Ticker box used by the labs: normalises HK codes etc. the same way the rest of the app does.
export const TickerForm: React.FC<{ initial: string; onSubmit: (symbol: string) => void; label?: string }> = ({ initial, onSubmit, label = 'Load' }) => {
  const [input, setInput] = useState(initial);
  return (
    <form className="flex gap-2" onSubmit={e => { e.preventDefault(); const s = normalizeTickerSymbol(input); if (s) onSubmit(s); }}>
      <label className="relative"><span className="sr-only">Ticker</span><Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-secondary" />
        <input value={input} onChange={e => setInput(e.target.value)} placeholder="Ticker, e.g. AAPL" className="w-36 rounded-lg border border-border bg-background py-1.5 pl-7 pr-2 text-sm uppercase text-textMain" /></label>
      <button type="submit" className="rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-white">{label}</button>
    </form>
  );
};

export const Loading: React.FC<{ what: string }> = ({ what }) => <p className="mt-4 flex items-center gap-2 text-xs text-secondary"><Loader2 size={14} className="animate-spin" />Loading {what}…</p>;
export const LoadError: React.FC<{ error: string }> = ({ error }) => <p className="mt-4 rounded-xl border border-dashed border-border p-4 text-center text-xs text-red-600 dark:text-red-300">{error} Try another ticker (US: AAPL, SPY · HK: 700 · SG: D05.SI).</p>;
