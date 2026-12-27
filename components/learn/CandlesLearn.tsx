import React, { useMemo, useState } from 'react';
import { CheckCircle2, Shuffle, XCircle } from 'lucide-react';
import { CANDLESTICK_PATTERNS, exampleWithContext, findPatterns, patternSize, type CandlestickPattern } from '../../services/candlestickPatterns';
import CandleChart from '../CandleChart';
import { BOX, Formula, H3, LessonList, LoadError, Loading, NOTE, Quiz, Segmented, Stat, TickerForm, pct, signedPct, tone, type Lesson, type Question } from './LearnKit';
import { useDailyCandles } from './useDailyCandles';
import { HBars, Legend, ShowTable } from './LearnCharts';
import { slotColor, useDarkMode } from '../SeriesChart';

// Candlesticks: how to read one candle, the patterns worth knowing, a "spot the pattern" trainer
// and a check of how each pattern actually did on a real stock compared with an ordinary day.

const byId = new Map(CANDLESTICK_PATTERNS.map(p => [p.id, p]));
const CORE = ['doji', 'hammer', 'inverted-hammer', 'hanging-man', 'shooting-star', 'bullish-marubozu', 'bearish-marubozu', 'spinning-top', 'dragonfly-doji', 'gravestone-doji',
  'bullish-engulfing', 'bearish-engulfing', 'bullish-harami', 'bearish-harami', 'piercing-line', 'dark-cloud-cover', 'tweezer-bottom', 'tweezer-top',
  'morning-star', 'evening-star', 'three-white-soldiers', 'three-black-crows', 'three-inside-up', 'three-inside-down'].filter(id => byId.has(id));

const SIGNAL_TEXT = { bullish: 'text-emerald-700 dark:text-emerald-300', bearish: 'text-red-700 dark:text-red-300', neutral: 'text-secondary' } as const;

const Mini: React.FC<{ pattern: CandlestickPattern; height?: number }> = ({ pattern, height = 70 }) => {
  const bars = exampleWithContext(pattern);
  const focus = new Set(bars.map((_, i) => i).slice(-patternSize(pattern)));
  return <CandleChart bars={bars} focus={focus} height={height} label={`${pattern.name} example`} />;
};

const PatternStrip: React.FC<{ ids: string[] }> = ({ ids }) => (
  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
    {ids.map(id => byId.get(id)).filter((p): p is CandlestickPattern => !!p).map(p => (
      <figure key={p.id} className="rounded-xl bg-background p-2 ring-1 ring-border">
        <Mini pattern={p} />
        <figcaption className="mt-1 text-[11px] font-bold text-textMain">{p.name} <span className={`font-semibold ${SIGNAL_TEXT[p.signal]}`}>· {p.signal}</span></figcaption>
        <p className="text-[10px] leading-snug text-secondary">{p.identify[0]}</p>
      </figure>
    ))}
  </div>
);

const LESSONS: Lesson[] = [
  {
    id: 'cs-anatomy', title: 'Reading one candle', summary: 'Open, high, low, close: the body, the wicks and who won the day.',
    body: <>
      <p>Each candle is one period (here, one day). The <b>body</b> spans the open and the close; the <b>wicks</b> (shadows) reach the high and the low.</p>
      <ul>
        <li><b>Green / hollow:</b> closed above the open, so buyers won the day. <b>Red / filled:</b> closed below it.</li>
        <li><b>Long body:</b> one side was in control all day. <b>Small body:</b> a stand-off.</li>
        <li><b>Long lower wick:</b> sellers pushed it down but buyers pushed it back, so the lows were rejected. A long upper wick means the highs were rejected.</li>
        <li>Size is relative: compare a candle with the last 10 or so, not with a fixed number.</li>
      </ul>
      <Formula>Body = |close − open| · Upper wick = high − max(open, close) · Lower wick = min(open, close) − low</Formula>
    </>,
    takeaway: 'A candle tells the story of a fight: where it opened, how far each side pushed, and who held the ground at the close.',
  },
  {
    id: 'cs-single', title: 'Single-candle patterns', summary: 'Doji, hammer, shooting star, marubozu.',
    body: <>
      <PatternStrip ids={['doji', 'hammer', 'shooting-star', 'bullish-marubozu']} />
      <ul>
        <li><b>Doji:</b> open ≈ close, indecision. Meaningful after a long run; noise in a range.</li>
        <li><b>Hammer</b> (after a fall) and <b>hanging man</b> (after a rise) are the same shape: a small body on top of a long lower wick. The trend before it decides the name.</li>
        <li><b>Shooting star</b> (after a rise): a long upper wick, so buyers were rejected at the highs. After a fall the same shape is an <b>inverted hammer</b>.</li>
        <li><b>Marubozu:</b> a body with almost no wicks. One side controlled the whole day, which usually signals continuation.</li>
      </ul>
    </>,
    takeaway: 'Single candles are the weakest signals. They need the right trend before them and a confirming candle after.',
  },
  {
    id: 'cs-two', title: 'Two-candle patterns', summary: 'Engulfing, harami, piercing line, dark cloud cover, tweezers.',
    body: <>
      <PatternStrip ids={['bullish-engulfing', 'bearish-engulfing', 'bullish-harami', 'piercing-line']} />
      <ul>
        <li><b>Engulfing:</b> the second body completely covers the first, in the opposite colour, so control flipped in one day. One of the more reliable reversal shapes.</li>
        <li><b>Harami</b> ("pregnant"): a small body inside the previous large one. Momentum stalled; it's weaker than engulfing and needs confirmation.</li>
        <li><b>Piercing line / dark cloud cover:</b> the second candle opens beyond the first and closes past its midpoint. These are partial engulfings.</li>
        <li><b>Tweezers:</b> two candles with matching lows (bottom) or highs (top), the same level rejected twice.</li>
      </ul>
    </>,
    takeaway: 'The bigger and more decisive the second candle, the stronger the message.',
  },
  {
    id: 'cs-three', title: 'Three-candle patterns', summary: 'Morning and evening stars, three soldiers and three crows.',
    body: <>
      <PatternStrip ids={['morning-star', 'evening-star', 'three-white-soldiers', 'three-black-crows']} />
      <ul>
        <li><b>Morning star</b> (bottom): a big red candle, a small indecisive one, then a big green candle closing well into the first. <b>Evening star</b> is the top version.</li>
        <li><b>Three white soldiers:</b> three strong green candles, each closing near its high, after a decline. <b>Three black crows</b> is the bearish twin.</li>
        <li><b>Three inside up / down:</b> a harami followed by a confirming candle. It's the harami with confirmation built in.</li>
      </ul>
    </>,
    takeaway: 'Three-candle patterns include their own confirmation, which is why they tend to be more reliable than one or two candles.',
  },
  {
    id: 'cs-context', title: 'Context beats the pattern', summary: 'Trend, location, volume and confirmation.',
    body: <>
      <ul>
        <li><b>Trend first:</b> a reversal pattern needs something to reverse. A "hammer" in the middle of a range is just a candle.</li>
        <li><b>Location:</b> a bullish engulfing at a support level, at the lower Bollinger Band or at the 200-day average is worth far more than one in mid-air.</li>
        <li><b>Volume:</b> a reversal on heavy volume shows real participation.</li>
        <li><b>Confirmation:</b> wait for the next candle to close in the pattern's direction. You give up some of the move and avoid many false starts.</li>
        <li><b>Plan the trade from the pattern:</b> for a bullish one, the stop usually goes below the pattern's low. If that's too far away for your risk, skip it.</li>
      </ul>
    </>,
    takeaway: 'Ask "where is this pattern?" before "what is this pattern?".',
  },
  {
    id: 'cs-evidence', title: 'Do patterns actually work?', summary: 'Compare with the base rate before trusting any signal.',
    body: <>
      <p>Most stocks rise on slightly more than half of all days and weeks. So "the price was higher 10 days after a hammer 55% of the time" may be no better than picking a <b>random day</b>. That random-day figure is the <b>base rate</b>.</p>
      <ul>
        <li>A pattern has an edge only if it beats the base rate, by enough to cover costs, on enough examples (dozens, not three).</li>
        <li>Academic tests of candlestick patterns on US stocks mostly find small or no edges once costs are included. They're more useful as a way to <b>read</b> the market and place stops than as a stand-alone system.</li>
        <li>The lab below measures this on any ticker you choose. That's the quant habit: test, don't assume.</li>
      </ul>
    </>,
    takeaway: 'Always compare a signal\'s hit rate with the hit rate of doing nothing special.',
  },
];

const QUESTIONS: Question[] = [
  { q: 'A small body at the top of a long lower wick appears after a strong rally. It is called…', options: ['A hammer', 'A hanging man', 'A shooting star', 'A marubozu'], answer: 1, why: 'Same shape as a hammer, but after a rise it is a hanging man, a bearish warning. The trend before the candle sets its name.' },
  { q: 'Which shows the strongest shift of control in one day?', options: ['Harami', 'Doji', 'Engulfing', 'Spinning top'], answer: 2, why: 'In an engulfing pattern the second body completely covers the first, in the opposite direction. A harami is the reverse: a small body inside a large one.' },
  { q: 'A long upper wick means…', options: ['Buyers held the highs', 'Prices traded high but were pushed back down before the close', 'Volume was low', 'The stock gapped up'], answer: 1, why: 'The wick shows prices that were reached and then rejected. A long upper wick means sellers pushed the price back down from the high.' },
  { q: 'A bullish pattern beat the base rate by 1% on 4 examples. You should…', options: ['Trade it with full size', 'Treat it as unproven: 4 examples is noise', 'Short it', 'Ignore the base rate'], answer: 1, why: 'Four samples can easily come out that way by luck. Look for many examples and an edge big enough to survive costs.' },
  { q: 'Where would a stop usually go on a long trade taken from a morning star?', options: ['Just below the pattern\'s low', 'At the entry price', '1% above the entry', 'There\'s no need for a stop'], answer: 0, why: 'If the price falls back below the pattern\'s low, the reversal failed, so the stop goes just under it.' },
];

// --------------------------------------------------------------------------------------- trainer

const shuffle = <T,>(list: T[]) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const newRound = () => {
  const answer = CORE[Math.floor(Math.random() * CORE.length)];
  const others = shuffle(CORE.filter(id => id !== answer)).slice(0, 3);
  return { answer, options: shuffle([answer, ...others]) };
};

const PatternTrainer: React.FC = () => {
  const [round, setRound] = useState(newRound);
  const [picked, setPicked] = useState<string>();
  const [score, setScore] = useState({ right: 0, total: 0, streak: 0 });
  const pattern = byId.get(round.answer)!;
  const pick = (id: string) => {
    if (picked) return;
    setPicked(id);
    const right = id === round.answer;
    setScore(s => ({ right: s.right + (right ? 1 : 0), total: s.total + 1, streak: right ? s.streak + 1 : 0 }));
  };
  return (
    <section className={BOX} aria-labelledby="cs-trainer" data-pattern-trainer>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id="cs-trainer" className={H3}>Spot the pattern</h3>
          <p className={NOTE}>The highlighted candles form a pattern; the faded ones show the trend before it. Name it.</p>
        </div>
        <p className="text-xs text-secondary" aria-live="polite"><b className="text-textMain">{score.right} / {score.total}</b> right{score.streak > 1 ? ` · streak ${score.streak}` : ''}</p>
      </div>
      <div className="mt-3 rounded-xl bg-background p-3 ring-1 ring-border"><div className="mx-auto max-w-md"><Mini pattern={pattern} height={150} /></div></div>
      <div className="mt-3 grid gap-1.5 sm:grid-cols-2" role="group" aria-label="Which pattern is this?">
        {round.options.map(id => {
          const p = byId.get(id)!, right = id === round.answer, chosen = picked === id;
          return <button key={id} type="button" disabled={!!picked} onClick={() => pick(id)}
            className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold ${!picked ? 'border-border bg-background text-textMain hover:border-primary' : right ? 'border-emerald-500/60 bg-emerald-500/10 text-textMain' : chosen ? 'border-red-500/60 bg-red-500/10 text-textMain' : 'border-border bg-background text-secondary'}`}>
            {picked && right && <CheckCircle2 size={14} className="shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="Correct answer" />}
            {picked && chosen && !right && <XCircle size={14} className="shrink-0 text-red-600 dark:text-red-400" aria-label="Your answer" />}
            {p.name}
          </button>;
        })}
      </div>
      {picked && <div className="mt-3 space-y-1.5 rounded-xl bg-background p-3 text-xs text-textMain">
        <p><b>{pattern.name}</b> <span className={SIGNAL_TEXT[pattern.signal]}>· {pattern.signal} {pattern.kind.toLowerCase()}</span> · reliability {pattern.reliability.toLowerCase()}</p>
        <ul className="ml-4 list-disc text-secondary">{pattern.identify.map(line => <li key={line}>{line}</li>)}</ul>
        <p><b>Means:</b> {pattern.meaning}</p>
        <p><b>Confirm:</b> {pattern.confirm}</p>
        <p className="text-secondary"><b className="text-textMain">Watch out:</b> {pattern.watchOut}</p>
      </div>}
      <button type="button" onClick={() => { setRound(newRound()); setPicked(undefined); }} className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-white"><Shuffle size={13} />{picked ? 'Next pattern' : 'Skip'}</button>
      <p className={`${NOTE} mt-2`}>The trainer uses the {CORE.length} most common patterns. All {CANDLESTICK_PATTERNS.length} are in Trade → Patterns.</p>
    </section>
  );
};

// -------------------------------------------------------------------------------- real-stock test

const PatternTest: React.FC<{ defaultSymbol: string }> = ({ defaultSymbol }) => {
  const [symbol, setSymbol] = useState(defaultSymbol);
  const [horizon, setHorizon] = useState<'5' | '10' | '20'>('10');
  const { data, error, loading } = useDailyCandles(symbol, '5y');
  const dark = useDarkMode();
  const bullColor = slotColor(0, dark), bearColor = slotColor(1, dark), fewColor = dark ? '#475569' : '#cbd5e1';
  const view = useMemo(() => {
    const candles = data?.candles;
    if (!candles || candles.length < 60) return undefined;
    const days = Number(horizon);
    const closes = candles.map(c => c.close);
    const fwd = (i: number) => (closes[i + days] === undefined ? undefined : closes[i + days] / closes[i] - 1);
    // Base rate: every day with a known future.
    const all = closes.map((_, i) => fwd(i)).filter((v): v is number => v !== undefined);
    const base = { up: all.filter(v => v > 0).length / all.length, avg: all.reduce((s, v) => s + v, 0) / all.length };
    const patterns = CORE.map(id => byId.get(id)!).filter(p => p.signal !== 'neutral');
    const matches = findPatterns(candles, patterns);
    const rows = patterns.map(p => {
      const moves = matches.filter(m => m.patternId === p.id).map(m => fwd(m.index)).filter((v): v is number => v !== undefined);
      const up = moves.filter(v => v > 0).length;
      const hit = p.signal === 'bullish' ? up : moves.length - up;
      const avg = moves.length ? moves.reduce((s, v) => s + v, 0) / moves.length : undefined;
      return { p, count: moves.length, hitRate: moves.length ? hit / moves.length : undefined, avg, edge: avg === undefined ? undefined : (p.signal === 'bullish' ? avg - base.avg : base.avg - avg) };
    }).filter(r => r.count > 0).sort((a, b) => b.count - a.count);
    const recent = matches.filter(m => m.index >= candles.length - 10).slice(0, 6).map(m => ({ p: byId.get(m.patternId)!, t: candles[m.index].timestamp }));
    return { base, rows, recent, from: candles[0].timestamp, sample: all.length };
  }, [data, horizon]);

  return (
    <section className={BOX} aria-labelledby="cs-test" data-pattern-test>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="cs-test" className={H3}>Do candlestick patterns work on this stock?</h3>
          <p className={NOTE}>Five years of daily candles: every time a pattern appeared, what the price did next, compared with an ordinary day.</p>
        </div>
        <TickerForm initial={defaultSymbol} onSubmit={setSymbol} label="Test" />
      </div>
      <div className="mt-3"><Segmented label="Look ahead" value={horizon} onChange={setHorizon} options={[['5', '5 days'], ['10', '10 days'], ['20', '20 days']]} /></div>
      {loading ? <Loading what={symbol} /> : error ? <LoadError error={error} /> : view && <>
        <p className="mt-3 text-xs text-textMain" data-base-rate>Base rate: on an ordinary day, <b>{symbol} was higher {horizon} days later {pct(view.base.up, 0)} of the time</b>, by {signedPct(view.base.avg)} on average ({view.sample.toLocaleString()} days since {new Date(view.from).getFullYear()}). A pattern only helps if it beats that.</p>
        {view.rows.length === 0 ? <p className={`${NOTE} mt-3`}>None of the common patterns appeared in this history.</p> : <>
          <p className="mt-3 text-xs font-bold text-textMain">Edge over an ordinary day, {horizon} days later</p>
          <Legend items={[['Bullish pattern', bullColor], ['Bearish pattern', bearColor], ['Under 20 examples (too few to judge)', fewColor]]} />
          <HBars id="pattern-edge" labelWidth={150} format={v => signedPct(v, 1)} series={[{ key: 'edge', label: 'Edge vs base', color: bullColor }]}
            colorOf={row => (row.count as number) < 20 ? fewColor : row.signal === 'bullish' ? bullColor : bearColor}
            rows={view.rows.map(r => ({ label: `${r.p.name} (${r.count})`, edge: r.edge ?? 0, count: r.count, signal: r.p.signal, tip: <>{r.count} times · went its way {pct(r.hitRate, 0)} · average move {signedPct(r.avg)}</> }))} />
          <ShowTable>
            <table className="w-full min-w-[30rem] text-xs">
              <thead><tr className="border-b border-border text-left text-[10px] uppercase tracking-wide text-secondary">
                <th className="py-1.5 pr-2 font-bold">Pattern</th><th className="px-2 text-right font-bold">Times</th><th className="px-2 text-right font-bold">Went its way</th><th className="px-2 text-right font-bold">Avg move after</th><th className="pl-2 text-right font-bold">Edge vs base</th>
              </tr></thead>
              <tbody>{view.rows.map(r => (
                <tr key={r.p.id} className="border-b border-border/60 last:border-0">
                  <td className="py-1.5 pr-2 font-semibold text-textMain">{r.p.name} <span className={`font-normal ${SIGNAL_TEXT[r.p.signal]}`}>{r.p.signal}</span></td>
                  <td className="px-2 text-right tabular-nums text-textMain">{r.count}</td>
                  <td className="px-2 text-right tabular-nums text-textMain">{pct(r.hitRate, 0)}</td>
                  <td className="px-2 text-right tabular-nums text-textMain">{signedPct(r.avg)}</td>
                  <td className={`pl-2 text-right tabular-nums font-bold ${r.count < 20 ? 'text-secondary' : tone(r.edge)}`}>{signedPct(r.edge)}{r.count < 20 && <span className="font-normal"> · few</span>}</td>
                </tr>))}</tbody>
            </table>
          </ShowTable>
        </>}
        <p className={`${NOTE} mt-2`}>"Went its way" means up after a bullish pattern and down after a bearish one. "Edge vs base" is the pattern's average move in its own direction minus the average {horizon}-day move. Fewer than 20 examples is greyed out as too few to judge. No costs are included.</p>
        {view.recent.length > 0 && <p className="mt-3 rounded-xl bg-background p-3 text-xs text-textMain"><b>In the last 10 sessions:</b> {view.recent.map(r => `${r.p.name} (${new Date(r.t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })})`).join(', ')}.</p>}
      </>}
    </section>
  );
};

const CandlesLearn: React.FC<{ defaultSymbol: string }> = ({ defaultSymbol }) => (
  <div className="space-y-4">
    <LessonList lessons={LESSONS} />
    <PatternTrainer />
    <PatternTest defaultSymbol={defaultSymbol} />
    <Quiz id="candles" questions={QUESTIONS} />
  </div>
);

export const CANDLE_LESSONS = LESSONS;
export default CandlesLearn;
