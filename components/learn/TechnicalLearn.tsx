import React, { useEffect, useMemo, useState } from 'react';
import { Bar, CartesianGrid, Cell, ComposedChart, Line, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Loader2, Search } from 'lucide-react';
import { fetchStockIntradayHistory, normalizeTickerSymbol, type StockCandle } from '../../services/stockQuoteService';
import { averageSeries, cleanCandles } from '../../services/tickerTechnicalService';
import { macdCrosses, macdSeries, rsiSeries, signalOutcomes } from '../../services/indicatorMath';
import { chartChrome, slotColor, Swatch, useDarkMode } from '../SeriesChart';
import { BOX, Formula, H3, LessonList, NOTE, Quiz, Segmented, Slider, Stat, signedPct, type Lesson, type Question } from './LearnKit';
import BollingerLab from './BollingerLab';
import { OutcomeDots } from './LearnCharts';

const LESSONS: Lesson[] = [
  {
    id: 'ta-what', title: 'What technical analysis is (and isn\'t)', summary: 'Reading price and volume to judge trend, momentum and risk.',
    body: <>
      <p>Technical analysis studies <b>price and volume history</b>. Fundamental analysis asks what a business is worth. Technical analysis asks how the market is behaving right now: is the price trending, is momentum building or fading, and where have buyers and sellers stepped in before?</p>
      <ul>
        <li><b>Trend:</b> a run of higher highs and higher lows (uptrend), or the reverse (downtrend).</li>
        <li><b>Momentum:</b> how fast the price is moving. Momentum often fades before a trend turns.</li>
        <li><b>Indicators</b> such as moving averages, MACD and RSI are formulas applied to past prices. They summarise what already happened; they don't predict.</li>
      </ul>
      <p>Indicators work best as a <b>checklist and a risk tool</b>: they help you decide when to enter and where you're wrong. They aren't a reason to buy on their own.</p>
    </>,
    takeaway: 'Every indicator is calculated from past prices, so it lags. Use it to confirm and to manage risk, not as a crystal ball.',
  },
  {
    id: 'ta-ma', title: 'Moving averages: SMA and EMA', summary: 'Smoothing the noise to see the trend.',
    body: <>
      <p>A <b>simple moving average (SMA)</b> is the average close over the last N days. An <b>exponential moving average (EMA)</b> gives recent days more weight, so it reacts faster.</p>
      <Formula>EMA today = EMA yesterday + α × (close − EMA yesterday), α = 2 ÷ (N + 1)</Formula>
      <ul>
        <li>Price above a rising 50- or 200-day average is a common definition of an uptrend.</li>
        <li>A <b>golden cross</b> is the 50-day crossing above the 200-day; a <b>death cross</b> is the reverse. Both are slow, lagging signals.</li>
        <li>Short averages (10–20 days) suit swing trades; long ones (100–200) suit the bigger trend.</li>
      </ul>
    </>,
    takeaway: 'Shorter averages react faster but give more false signals; longer ones are steadier but late.',
  },
  {
    id: 'ta-macd', title: 'MACD: how it\'s built', summary: 'The gap between a fast and a slow EMA, and its own average.',
    body: <>
      <p><b>MACD</b> (Moving Average Convergence Divergence), created by Gerald Appel, has three parts:</p>
      <Formula>MACD line = EMA(12) − EMA(26)<br />Signal line = EMA(9) of the MACD line<br />Histogram = MACD line − signal line</Formula>
      <ul>
        <li>When the 12-day EMA is above the 26-day, recent prices are stronger than older ones, so MACD is <b>positive</b>.</li>
        <li>The <b>histogram</b> shows whether that gap is widening (momentum building) or narrowing (momentum fading).</li>
        <li>12, 26 and 9 are the classic settings, often said to come from the old six-day trading week (two weeks, a month). Faster settings such as 5/35/5 react sooner but whipsaw more.</li>
      </ul>
    </>,
    takeaway: 'MACD measures momentum: it compares a fast and a slow average, then smooths that difference.',
  },
  {
    id: 'ta-macd-signals', title: 'Reading MACD signals', summary: 'Crossovers, the zero line, divergence and the histogram.',
    body: <>
      <ul>
        <li><b>Signal-line crossover:</b> MACD crossing above its signal line is called bullish; crossing below is bearish. This is the most common signal and also the noisiest.</li>
        <li><b>Zero-line cross:</b> MACD turning positive means the 12-day EMA has moved above the 26-day, a slower trend confirmation.</li>
        <li><b>Divergence:</b> the price makes a new high but MACD makes a lower high, so momentum is weakening (a bearish divergence). The bullish version is the reverse. Divergences can last a long time before the price turns.</li>
        <li><b>Histogram shrinking:</b> momentum is slowing. It's often the earliest hint, and also the least reliable.</li>
      </ul>
      <p>In a <b>sideways market</b>, MACD crosses back and forth and most signals fail. MACD works best when a real trend develops. Try the lab below on a stock that has trended and on one that has gone sideways.</p>
    </>,
    takeaway: 'A crossover in the direction of the bigger trend (e.g. a bullish cross while price is above its 200-day average) is more meaningful than one against it.',
  },
  {
    id: 'ta-rsi', title: 'RSI: overbought and oversold', summary: 'A 0–100 gauge of how one-sided recent moves have been.',
    body: <>
      <p>The <b>Relative Strength Index</b> (J. Welles Wilder, 1978) compares average gains with average losses over 14 days:</p>
      <Formula>RSI = 100 − 100 ÷ (1 + average gain ÷ average loss)</Formula>
      <ul>
        <li>Above <b>70</b> is called overbought; below <b>30</b>, oversold.</li>
        <li>In a strong uptrend RSI can stay above 70 for weeks. "Overbought" is not a sell signal on its own.</li>
        <li>Many traders read RSI with the trend: in an uptrend, dips to 40–50 that hold can be buying areas.</li>
        <li>Divergence works the same way as with MACD: a new price high with a lower RSI high means momentum is fading.</li>
      </ul>
    </>,
    takeaway: 'Overbought means a strong recent run, not "about to fall".',
  },
  {
    id: 'ta-confirm', title: 'Support, resistance and volume', summary: 'Where buyers and sellers have shown up before.',
    body: <>
      <ul>
        <li><b>Support</b> is a price area where falls have stopped before (buyers stepped in). <b>Resistance</b> is where rises have stalled.</li>
        <li>Once broken, resistance often becomes support (and the reverse), as traders who missed the move act there.</li>
        <li><b>Volume confirms:</b> a breakout on high volume is more convincing than one on light volume.</li>
        <li>Combine signals that measure <b>different things</b> (trend + momentum + volume). MACD and RSI both measure momentum, so two signals from them are not independent confirmation.</li>
      </ul>
    </>,
    takeaway: 'Look for agreement between different kinds of evidence, then decide in advance where you\'re wrong (your stop).',
  },
  {
    id: 'ta-bollinger', title: 'Bollinger Bands', summary: 'A moving average with a volatility envelope around it.',
    body: <>
      <p>John Bollinger's bands put an envelope around a 20-day simple moving average, <b>2 standard deviations</b> above and below it. When the price is calm the bands narrow; when it swings they widen.</p>
      <Formula>Middle = SMA(20) · Upper = SMA + 2σ · Lower = SMA − 2σ<br />%B = (close − lower) ÷ (upper − lower) · Bandwidth = (upper − lower) ÷ middle</Formula>
      <ul>
        <li><b>%B</b> tells you where the close sits: 1 is the upper band, 0 the lower, above 1 or below 0 is outside.</li>
        <li>In a <b>range</b>, closes outside the bands tend to snap back to the middle. That's the mean-reversion use.</li>
        <li>In a <b>trend</b>, price can "walk the band": close after close along the upper band. Selling every touch of the upper band then loses money.</li>
        <li>A <b>squeeze</b> (the narrowest bands in months) means volatility has dried up. Big moves often follow, but the squeeze doesn't say which way.</li>
      </ul>
    </>,
    takeaway: 'The bands measure volatility, not value. A touch of the upper band is strength, not automatically "too high".',
  },
  {
    id: 'ta-atr', title: 'ATR: how much a stock normally moves', summary: 'Average True Range, the yardstick for stops and position size.',
    body: <>
      <p>Wilder's <b>Average True Range</b> is the average daily range, counting gaps. The true range of a day is the largest of: high − low, |high − yesterday's close| and |low − yesterday's close|.</p>
      <Formula>ATR(14) = Wilder average of the true range over 14 days</Formula>
      <ul>
        <li>A stock with a $2 ATR routinely moves $2 a day. A $0.50 stop on it will be hit by normal noise.</li>
        <li>Many traders put stops <b>1.5–3 ATRs</b> from the entry, then size the position so that distance equals their fixed risk (see Risk & sizing).</li>
        <li>ATR has no direction. Rising ATR means bigger swings, which is common in sell-offs.</li>
      </ul>
    </>,
    takeaway: 'Set stops in ATRs, not in round dollars or percentages, so they respect how much this stock actually moves.',
  },
  {
    id: 'ta-stoch', title: 'Stochastic oscillator', summary: 'Where the close sits in its recent high–low range.',
    body: <>
      <p>George Lane's stochastic asks: is the price closing near the top or the bottom of its recent range?</p>
      <Formula>%K = (close − lowest low of 14 days) ÷ (highest high − lowest low) × 100<br />%D = 3-day average of %K</Formula>
      <ul>
        <li>Above <b>80</b> is overbought and below <b>20</b> oversold. As with RSI, strong trends can stay there.</li>
        <li>%K crossing %D is a short-term signal; it fires often, so most traders only take it in the direction of the trend.</li>
        <li>RSI measures the size of gains against losses; the stochastic measures position in the range. They often agree because both are momentum.</li>
      </ul>
    </>,
    takeaway: 'Stochastic is fast and noisy: useful for timing entries inside a trend you have already identified.',
  },
  {
    id: 'ta-fib', title: 'Pullbacks and Fibonacci retracements', summary: 'Where trends often pause: 38.2%, 50%, 61.8%.',
    body: <>
      <p>After a move from a low to a high, traders mark how much of it a pullback gives back. The popular levels are <b>38.2%, 50% and 61.8%</b> (from the Fibonacci ratio).</p>
      <Formula>Level = high − (high − low) × ratio, e.g. move 100 → 150: 61.8% retracement = 150 − 50 × 0.618 ≈ 119.1</Formula>
      <ul>
        <li>There's no law of nature here. The levels work, when they do, partly because many people watch them.</li>
        <li>They're more useful when they line up with something else: an old support level, a rising 50-day average, or a lower Bollinger Band.</li>
        <li>A pullback that breaks well past 61.8% suggests the trend may be over.</li>
      </ul>
    </>,
    takeaway: 'Treat retracement levels as areas to watch for a reaction, not exact prices to buy at.',
  },
];

const QUESTIONS: Question[] = [
  { q: 'The MACD line is…', options: ['EMA(12) − EMA(26)', 'SMA(50) − SMA(200)', 'The 9-day average of price', 'Average gain ÷ average loss'], answer: 0, why: 'MACD = 12-day EMA minus 26-day EMA. The 9-day EMA of that line is the signal line.' },
  { q: 'The MACD histogram is shrinking while still above zero. What does that tell you?', options: ['The price is falling', 'Upward momentum is slowing', 'A bearish crossover has happened', 'RSI is overbought'], answer: 1, why: 'The histogram is MACD minus its signal. Shrinking means MACD is converging on the signal line: momentum is still up but fading. No crossover has happened yet.' },
  { q: 'RSI has been above 70 for three weeks during a strong rally. The best reading is…', options: ['Sell now, it must fall', 'Strong trend; overbought can persist', 'The indicator is broken', 'Buy more because RSI is high'], answer: 1, why: 'In strong trends RSI can stay overbought for a long time. It describes recent strength; on its own it is not a timing signal.' },
  { q: 'Price makes a higher high, but MACD makes a lower high. This is…', options: ['A bullish divergence', 'A golden cross', 'A bearish divergence', 'A zero-line cross'], answer: 2, why: 'A higher price high with weaker momentum is a bearish divergence: the move is losing strength. It is a warning, not a guarantee.' },
  { q: 'The close is above the upper Bollinger Band for five days in a row. The best reading is…', options: ['It must fall back to the middle', 'A strong trend can walk the band; it isn\'t a sell signal by itself', 'The bands are calculated wrong', 'Volatility is shrinking'], answer: 1, why: 'Closes outside the bands are common in strong trends ("walking the band"). Mean reversion works in ranges, not in every market.' },
  { q: 'A stock has a 14-day ATR of $3. Where would a typical volatility-based stop for a long at $100 go?', options: ['$99.50', 'Around $94 (2 ATRs below)', '$100.03', '$70'], answer: 1, why: '1.5–3 ATRs is a common distance: far enough that normal daily noise ($3 a day) doesn\'t hit it. 2 × $3 = $6 below the entry.' },
  { q: 'What does a Bollinger "squeeze" tell you?', options: ['The price will rise', 'The price will fall', 'Volatility is unusually low, and a big move often follows, in either direction', 'Volume is high'], answer: 2, why: 'Narrow bands mean the price has been quiet. Quiet spells often end in a sharp move, but the squeeze itself has no direction.' },
  { q: 'Why do MACD crossovers often fail in a sideways market?', options: ['MACD only works on crypto', 'With no trend, the averages keep crossing back and forth', 'The 9-day signal is too slow', 'Volume is always low'], answer: 1, why: 'MACD is a trend-following momentum tool. In a range the fast and slow averages weave around each other, producing many short-lived crosses ("whipsaws").' },
];

// ------------------------------------------------------------------------------------------- lab

const date = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const PRESETS: Array<[string, [number, number, number]]> = [['12/26/9 classic', [12, 26, 9]], ['5/35/5 fast', [5, 35, 5]], ['8/17/9 short-term', [8, 17, 9]]];

const MacdLab: React.FC<{ defaultSymbol: string }> = ({ defaultSymbol }) => {
  const dark = useDarkMode();
  const chrome = chartChrome(dark);
  const [input, setInput] = useState(defaultSymbol);
  const [symbol, setSymbol] = useState(defaultSymbol);
  const [candles, setCandles] = useState<StockCandle[]>();
  const [name, setName] = useState<string | null>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [[fast, slow, signal], setParams] = useState<[number, number, number]>([12, 26, 9]);
  const [horizon, setHorizon] = useState<'10' | '20' | '60'>('20');

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true); setError(undefined);
    fetchStockIntradayHistory(symbol, '1d', abort.signal, '1y')
      .then(history => { setCandles(cleanCandles(history.candles)); setName(history.name); })
      .catch(failure => { if ((failure as Error)?.name !== 'AbortError') { setCandles(undefined); setError(failure instanceof Error ? failure.message : 'Could not load prices'); } })
      .finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [symbol]);

  const view = useMemo(() => {
    if (!candles?.length) return undefined;
    const closes = candles.map(c => c.close);
    const emaFast = averageSeries(closes, fast, 'EMA'), emaSlow = averageSeries(closes, slow, 'EMA');
    const macd = macdSeries(closes, fast, slow, signal);
    const rsi = rsiSeries(closes, 14);
    const crosses = macdCrosses(macd);
    const outcomes = signalOutcomes(crosses, closes, Number(horizon));
    const rows = candles.map((c, i) => ({ t: c.timestamp, close: c.close, emaFast: emaFast[i], emaSlow: emaSlow[i], macd: macd[i].macd, signal: macd[i].signal, hist: macd[i].histogram, rsi: rsi[i] }));
    const last = rows[rows.length - 1];
    // One number of decimals for the whole MACD axis, from the size of its values.
    const macdMax = Math.max(0, ...macd.map(p => Math.abs(p.macd ?? 0)));
    const macdDigits = macdMax >= 10 ? 0 : macdMax >= 1 ? 1 : 2;
    return { rows, crosses, outcomes, last, lastCross: crosses[crosses.length - 1], macdDigits };
  }, [candles, fast, slow, signal, horizon]);

  const tip = ({ active, payload }: { active?: boolean; payload?: Array<{ payload: NonNullable<typeof view>['rows'][number] }> }) => {
    const row = active ? payload?.[0]?.payload : undefined;
    if (!row) return null;
    const cross = view?.crosses.find(c => view.rows[c.index].t === row.t);
    return <div className="min-w-[180px] rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-semibold text-secondary">{new Date(row.t).toLocaleDateString()}</p>
      {([['Close', row.close, 2], [`EMA ${fast}`, row.emaFast, 2], [`EMA ${slow}`, row.emaSlow, 2], ['MACD', row.macd, 3], ['Signal', row.signal, 3], ['Histogram', row.hist, 3], ['RSI 14', row.rsi, 1]] as Array<[string, number | null, number]>).map(([label, value, digits]) =>
        <p key={label} className="flex justify-between gap-4"><span className="text-textMain">{label}</span><span className="tabular-nums text-textMain">{value === null || value === undefined ? '—' : value.toFixed(digits)}</span></p>)}
      {cross && <p className="mt-1 font-bold text-textMain">{cross.kind === 'bullish' ? '▲ Bullish crossover' : '▼ Bearish crossover'}</p>}
    </div>;
  };
  const axis = { tick: { fontSize: 10, fill: chrome.axis }, tickLine: false, axisLine: false } as const;
  const priceColor = slotColor(0, dark), fastColor = slotColor(1, dark), slowColor = slotColor(2, dark);
  const up = slotColor(2, dark), down = slotColor(7, dark);

  const reading = view && (() => {
    const { last, lastCross } = view;
    const parts: string[] = [];
    // Equal within rounding reads as level, not as a signal either way.
    const level = last.macd !== null && last.signal !== null && Math.abs(last.macd - last.signal) <= 1e-6 * Math.max(1, Math.abs(last.macd));
    if (last.macd !== null && last.signal !== null) parts.push(`MACD is ${level ? 'level with its signal line (momentum steady)' : `${last.macd > last.signal ? 'above' : 'below'} its signal line (${last.macd > last.signal ? 'bullish' : 'bearish'} momentum)`} and ${last.macd > 0 ? 'above' : 'below'} zero (the ${fast}-day EMA is ${last.macd > 0 ? 'above' : 'below'} the ${slow}-day).`);
    if (lastCross) parts.push(`The last crossover was ${lastCross.kind} on ${new Date(view.rows[lastCross.index].t).toLocaleDateString()}.`);
    if (last.rsi !== null) parts.push(`RSI is ${last.rsi.toFixed(0)}${last.rsi > 70 ? ' (overbought: a strong recent run)' : last.rsi < 30 ? ' (oversold: a sharp recent fall)' : ' (neutral range)'}.`);
    return parts.join(' ');
  })();

  return (
    <section className={BOX} aria-labelledby="macd-lab" data-macd-lab>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="macd-lab" className={H3}>MACD & RSI lab</h3>
          <p className={NOTE}>A year of real daily closes. Change the settings and watch how the signals change.</p>
        </div>
        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); const s = normalizeTickerSymbol(input); if (s) setSymbol(s); }}>
          <label className="relative"><span className="sr-only">Ticker</span><Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-secondary" />
            <input value={input} onChange={e => setInput(e.target.value)} placeholder="Ticker, e.g. AAPL" className="w-36 rounded-lg border border-border bg-background py-1.5 pl-7 pr-2 text-sm uppercase text-textMain" /></label>
          <button type="submit" className="rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-white">Load</button>
        </form>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <Slider label="Fast EMA" value={fast} min={2} max={Math.min(50, slow - 1)} onChange={v => setParams([v, slow, signal])} />
        <Slider label="Slow EMA" value={slow} min={fast + 1} max={100} onChange={v => setParams([fast, v, signal])} />
        <Slider label="Signal EMA" value={signal} min={2} max={30} onChange={v => setParams([fast, slow, v])} />
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">{PRESETS.map(([label, values]) => <button key={label} type="button" onClick={() => setParams(values)} aria-pressed={values.join() === [fast, slow, signal].join()}
        className={`rounded-full border px-2.5 py-1 text-[11px] font-bold ${values.join() === [fast, slow, signal].join() ? 'border-primary bg-primary/10 text-primary' : 'border-border text-secondary hover:text-textMain'}`}>{label}</button>)}</div>

      {loading && !view ? <p className="mt-4 flex items-center gap-2 text-xs text-secondary"><Loader2 size={14} className="animate-spin" />Loading {symbol}…</p>
        : error ? <p className="mt-4 rounded-xl border border-dashed border-border p-4 text-center text-xs text-red-600 dark:text-red-300">{error} Try another ticker (US: AAPL, SPY · HK: 700 · SG: D05.SI).</p>
          : view && <>
            <p className="mt-4 text-xs font-bold text-textMain">{symbol}{name ? ` · ${name}` : ''}{loading && <Loader2 size={12} className="ml-2 inline animate-spin" />}</p>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-textMain">
              <span className="inline-flex items-center gap-1.5"><Swatch color={priceColor} />Close</span>
              <span className="inline-flex items-center gap-1.5"><Swatch color={fastColor} />EMA {fast}</span>
              <span className="inline-flex items-center gap-1.5"><Swatch color={slowColor} />EMA {slow}</span>
              <span className="inline-flex items-center gap-1.5">▲ ▼ crossovers</span>
            </div>
            <div className="mt-1 h-56"><ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={view.rows} syncId="learn-ta" margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
                <XAxis dataKey="t" tickFormatter={date} minTickGap={40} {...axis} />
                <YAxis width={52} domain={['auto', 'auto']} tickFormatter={v => Number(v).toLocaleString(undefined, { maximumFractionDigits: 0 })} {...axis} />
                <Tooltip content={tip} cursor={{ stroke: chrome.axis, strokeDasharray: '3 3' }} />
                <Line dataKey="close" stroke={priceColor} strokeWidth={2} dot={false} isAnimationActive={false} />
                <Line dataKey="emaFast" stroke={fastColor} strokeWidth={1.5} dot={false} isAnimationActive={false} connectNulls={false} />
                <Line dataKey="emaSlow" stroke={slowColor} strokeWidth={1.5} dot={false} isAnimationActive={false} connectNulls={false} />
                {view.crosses.map(c => <ReferenceDot key={c.index} x={view.rows[c.index].t} y={view.rows[c.index].close} r={4} fill={c.kind === 'bullish' ? up : down} stroke={chrome.surface} strokeWidth={2} />)}
              </ComposedChart>
            </ResponsiveContainer></div>

            <p className="mt-3 text-xs font-bold text-textMain">MACD ({fast}, {slow}, {signal})</p>
            <div className="mt-0.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-textMain">
              <span className="inline-flex items-center gap-1.5"><Swatch color={priceColor} />MACD line</span>
              <span className="inline-flex items-center gap-1.5"><Swatch color={fastColor} />Signal line</span>
              <span className="inline-flex items-center gap-1.5"><Swatch color={up} />Histogram above / <Swatch color={down} />below zero</span>
            </div>
            <div className="mt-1 h-40"><ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={view.rows} syncId="learn-ta" margin={{ top: 6, right: 8, left: 0, bottom: 0 }} barCategoryGap={1}>
                <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
                <XAxis dataKey="t" tickFormatter={date} minTickGap={40} {...axis} />
                <YAxis width={52} tickFormatter={v => Number(v).toFixed(view.macdDigits)} {...axis} />
                <ReferenceLine y={0} stroke={chrome.zero} />
                <Tooltip content={tip} cursor={{ fill: chrome.grid, fillOpacity: 0.3 }} />
                <Bar dataKey="hist" isAnimationActive={false}>{view.rows.map(row => <Cell key={row.t} fill={(row.hist ?? 0) >= 0 ? up : down} fillOpacity={0.7} />)}</Bar>
                <Line dataKey="macd" stroke={priceColor} strokeWidth={2} dot={false} isAnimationActive={false} />
                <Line dataKey="signal" stroke={fastColor} strokeWidth={1.5} dot={false} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer></div>

            <p className="mt-3 text-xs font-bold text-textMain">RSI (14) <span className="font-normal text-secondary">· dashed lines at 70 and 30</span></p>
            <div className="mt-1 h-28"><ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={view.rows} syncId="learn-ta" margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
                <XAxis dataKey="t" tickFormatter={date} minTickGap={40} {...axis} />
                <YAxis width={52} domain={[0, 100]} ticks={[0, 30, 50, 70, 100]} {...axis} />
                <ReferenceLine y={70} stroke={chrome.axis} strokeDasharray="4 3" />
                <ReferenceLine y={30} stroke={chrome.axis} strokeDasharray="4 3" />
                <Tooltip content={tip} cursor={{ stroke: chrome.axis, strokeDasharray: '3 3' }} />
                <Line dataKey="rsi" stroke={priceColor} strokeWidth={2} dot={false} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer></div>

            {reading && <p className="mt-3 rounded-xl bg-background p-3 text-xs text-textMain"><b>Reading today:</b> {reading}</p>}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-textMain">Did the crossovers work on {symbol}?</p>
              <Segmented label="Look ahead" value={horizon} onChange={setHorizon} options={[['10', '10 days'], ['20', '20 days'], ['60', '60 days']]} />
            </div>
            <p className="mt-2 text-xs text-textMain" data-cross-summary>{view.outcomes.bullish.count ? <>The price was higher {horizon} days after <b>{view.outcomes.bullish.worked} of {view.outcomes.bullish.count}</b> bullish crosses (average {signedPct(view.outcomes.bullish.avgChange)}). </> : 'No bullish crosses with enough days after them. '}{view.outcomes.bearish.count ? <>It was lower after <b>{view.outcomes.bearish.worked} of {view.outcomes.bearish.count}</b> bearish ones (average {signedPct(view.outcomes.bearish.avgChange)}).</> : ''}</p>
            <OutcomeDots id="macd" xLabel={`Move over ${horizon} days`} format={v => signedPct(v, 0)} groups={(['bullish', 'bearish'] as const).map(kind => ({
              label: kind === 'bullish' ? 'Bullish crosses' : 'Bearish crosses', color: kind === 'bullish' ? up : down,
              points: view.outcomes.outcomes.filter(o => o.kind === kind && o.change !== undefined).map(o => ({ value: o.change!, note: `${kind === 'bullish' ? '▲' : '▼'} ${new Date(view.rows[o.index].t).toLocaleDateString()}` })),
            }))} />
            <p className={`${NOTE} mt-2`}>Crosses too recent to have {horizon} days after them aren't counted. One stock over one year is a small sample: treat this as a feel for how noisy the signal is, not as a tested strategy.</p>
          </>}
    </section>
  );
};

const TechnicalLearn: React.FC<{ defaultSymbol: string }> = ({ defaultSymbol }) => (
  <div className="space-y-4">
    <LessonList lessons={LESSONS} />
    <MacdLab defaultSymbol={defaultSymbol} />
    <BollingerLab defaultSymbol={defaultSymbol} />
    <Quiz id="technical" questions={QUESTIONS} />
  </div>
);

export const TECHNICAL_LESSONS = LESSONS;
export default TechnicalLearn;
