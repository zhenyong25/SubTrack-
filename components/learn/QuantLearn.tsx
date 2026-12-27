import React, { useMemo, useState } from 'react';
import { CartesianGrid, ComposedChart, Line, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { parameterSweep, runStrategy, splitStats, STRATEGIES, strategyById, sweepValues, defaultParams, type Params, type Stats, type StrategyId } from '../../services/backtestMath';
import { chartChrome, slotColor, Swatch, useDarkMode } from '../SeriesChart';
import { BOX, Formula, H3, LessonList, LoadError, Loading, NOTE, Quiz, Segmented, Slider, Source, Stat, TickerForm, money, pct, signedPct, tone, type Lesson, type Question } from './LearnKit';
import { useDailyCandles } from './useDailyCandles';
import { HBars, Histogram, Legend, ShowTable } from './LearnCharts';

// Quant: how systematic traders build and test strategies, and a backtest lab with honest
// mechanics (next-day fills, costs, in-sample vs out-of-sample, a parameter sweep).

const LESSONS: Lesson[] = [
  {
    id: 'q-what', title: 'What quant trading is', summary: 'Rules, data and statistics instead of gut feel.',
    body: <>
      <p>A <b>quantitative</b> (systematic) trader writes the strategy down as exact rules (what to buy, when, how much, when to exit), tests those rules on historical data, and then lets the rules trade. A <b>discretionary</b> trader decides each trade by judgement.</p>
      <ul>
        <li>The advantage: rules can be <b>tested</b> before risking money, and they don't panic or get greedy.</li>
        <li>The danger: a computer will happily find patterns in noise. Most of a quant's work goes into proving that an edge is real.</li>
        <li>The range is wide: trend-following funds that hold for months, factor funds that rebalance quarterly, and high-frequency firms that hold for milliseconds (that last group competes on speed and infrastructure no individual can match).</li>
      </ul>
    </>,
    takeaway: 'Quant trading means testable rules. The edge has to survive honest testing before it deserves money.',
  },
  {
    id: 'q-process', title: 'The research loop', summary: 'Idea → rules → backtest → validate → paper → small live.',
    body: <>
      <ol className="ml-4 list-decimal space-y-1">
        <li><b>Hypothesis with a reason.</b> Why should this make money, and who is on the other side? "Trends persist because investors under-react to news" is a reason. "This line crossed that line" is not.</li>
        <li><b>Exact rules.</b> Entry, exit, position size and universe, written so a computer could run them with no judgement.</li>
        <li><b>Backtest</b> on data the idea wasn't built from, with realistic costs and next-day fills.</li>
        <li><b>Stress it:</b> nearby parameters, other stocks, other decades, higher costs. A real edge bends; a fake one breaks.</li>
        <li><b>Out-of-sample / walk-forward:</b> judge it on data you never looked at while designing it.</li>
        <li><b>Paper trade</b> it live, to catch errors in the data and the process.</li>
        <li><b>Go live small,</b> and compare live results with the backtest. Retire it if they drift apart.</li>
      </ol>
    </>,
    takeaway: 'Skipping straight from "the backtest looks great" to real money is the most expensive mistake in quant trading.',
  },
  {
    id: 'q-families', title: 'Strategy families', summary: 'Trend, momentum, mean reversion, factors, pairs.',
    body: <>
      <ul>
        <li><b>Trend following / time-series momentum:</b> own what's going up, step aside from what's falling. It loses a little often (whipsaws) and wins big in long trends and crashes. Managed-futures funds run this across dozens of markets.</li>
        <li><b>Cross-sectional momentum:</b> rank stocks by their past 3–12 month return; buy the top, avoid or short the bottom. One of the most-documented effects in finance (Jegadeesh & Titman, 1993).</li>
        <li><b>Mean reversion:</b> short-term overreactions tend to partly reverse. It wins often in small amounts and occasionally takes a large loss when a "dip" keeps falling.</li>
        <li><b>Factor investing:</b> tilt toward traits that have historically earned extra return: <b>value</b> (cheap), <b>quality</b> (profitable, low debt), <b>low volatility</b>, <b>size</b>, <b>momentum</b> (the Fama–French and related research).</li>
        <li><b>Statistical arbitrage / pairs:</b> two related stocks (e.g. Coca-Cola and Pepsi) drift apart; bet on the gap closing, long one and short the other.</li>
      </ul>
      <p>Trend and mean reversion behave like opposites, which is why many quant funds run both: their losing periods rarely line up.</p>
    </>,
    takeaway: 'Each family has a typical shape: trend loses small and often and wins big; mean reversion wins small and often and occasionally loses big.',
  },
  {
    id: 'q-metrics', title: 'Measuring a strategy', summary: 'CAGR, volatility, Sharpe, drawdown and more.',
    body: <>
      <Formula>CAGR = (end ÷ start)^(1 ÷ years) − 1<br />Volatility = standard deviation of daily returns × √252<br />Sharpe = average daily return ÷ its standard deviation × √252 (risk-free rate taken as 0 here)<br />Max drawdown = the largest fall from a peak · Calmar = CAGR ÷ |max drawdown|</Formula>
      <ul>
        <li><b>Sharpe</b> is return per unit of risk. The stock market's long-run Sharpe is roughly 0.3–0.5. A backtest showing 3 is usually a bug or overfitting.</li>
        <li><b>Max drawdown</b> is the pain you would have to sit through. Ask yourself whether you'd really have kept following the rules through it.</li>
        <li><b>Sortino</b> is like Sharpe but only counts downside swings.</li>
        <li><b>Exposure</b> is the share of time invested. A strategy invested 40% of the time that matches buy-and-hold's return used its money more efficiently.</li>
        <li><b>Win rate means little alone.</b> Combine it with the average win and the average loss (expectancy, see Risk & sizing).</li>
      </ul>
    </>,
    takeaway: 'Judge return together with risk: compare Sharpe and drawdown with buy-and-hold, not just the final return.',
  },
  {
    id: 'q-pitfalls', title: 'How backtests lie', summary: 'Look-ahead, survivorship, overfitting, costs.',
    body: <>
      <ul>
        <li><b>Look-ahead bias:</b> using information you wouldn't have had, e.g. trading at today's close on a signal that needs today's close. The lab below trades at the <b>next day's open</b> for this reason.</li>
        <li><b>Survivorship bias:</b> testing only on companies that exist today leaves out everything that went bust, and makes strategies look better. (The lab tests one ticker you chose, which has this bias: you picked a survivor.)</li>
        <li><b>Overfitting:</b> tuning parameters until the past looks perfect. With enough knobs you can fit any history, and the result won't repeat.</li>
        <li><b>Costs and slippage:</b> commissions, the bid-ask spread and price impact. A strategy that trades daily can lose its whole edge to them.</li>
        <li><b>Regime change:</b> markets change (interest rates, structure, who's trading). An edge from the 1990s may be gone.</li>
      </ul>
    </>,
    takeaway: 'If a backtest looks too good, assume there\'s a mistake until you have proved otherwise.',
  },
  {
    id: 'q-validate', title: 'Validating: in-sample vs out-of-sample', summary: 'Keep data back, check stability, count your tries.',
    body: <>
      <ul>
        <li><b>Split the history.</b> Design and tune on the first part (in-sample), then run the result once on the rest (out-of-sample). The lab uses the first 70% and the last 30%.</li>
        <li><b>Walk-forward:</b> repeat that in rolling windows: tune on years 1–3, trade year 4, tune on 2–4, trade year 5, and so on.</li>
        <li><b>Look for plateaus, not peaks.</b> If a 50-day average works but 45 and 55 don't, the 50 was luck. A robust rule works across a range of nearby settings.</li>
        <li><b>Count your tries.</b> Test 20 random rules and one will look significant at the 5% level by chance alone. The more you tried, the higher the bar.</li>
      </ul>
    </>,
    takeaway: 'Out-of-sample results are the only results that count. In-sample results mostly show how hard you searched.',
  },
  {
    id: 'q-sizing', title: 'Sizing and combining strategies', summary: 'Volatility targeting, diversification and Kelly.',
    body: <>
      <ul>
        <li><b>Volatility targeting:</b> size each position so it contributes the same risk, e.g. hold less of a stock that swings twice as much. This keeps one wild position from dominating.</li>
        <li><b>Diversify across strategies</b> whose returns aren't correlated. Two strategies with Sharpe 0.5 and zero correlation combine to about 0.7.</li>
        <li><b>Kelly criterion</b> gives the growth-maximising bet: f = edge ÷ odds. Full Kelly is extremely volatile, and an overestimated edge makes it ruinous. Practitioners use a quarter or half of it at most.</li>
        <li><b>Risk of ruin:</b> sizing that survives a bad streak beats sizing that maximises the average outcome.</li>
      </ul>
      <p><Source href="https://doi.org/10.1016/j.jfineco.2011.11.003">Moskowitz, Ooi & Pedersen (2012): Time-series momentum</Source></p>
    </>,
    takeaway: 'How much you bet matters as much as what you bet on. Survive first, then grow.',
  },
];

const QUESTIONS: Question[] = [
  { q: 'A rule buys at today\'s close when today\'s close is above the 50-day average. What\'s wrong with testing it that way?', options: ['Nothing', 'It\'s slight look-ahead: you only know the close once it has happened, so trade at the next open', 'The 50-day average is too short', 'It ignores dividends'], answer: 1, why: 'You can\'t act on a closing price at that same closing price in practice. Filling at the next open (or modelling a close auction) removes the bias.' },
  { q: 'A strategy has Sharpe 2.1 in-sample and −0.2 out-of-sample. The likeliest explanation is…', options: ['Bad luck out-of-sample', 'Overfitting', 'The costs were too low', 'The market crashed'], answer: 1, why: 'A big drop from in-sample to out-of-sample is the classic sign of a rule tuned to the noise of the past.' },
  { q: 'Two settings: SMA 50/200 earns Sharpe 0.6, and its neighbours 40/180 and 60/220 earn 0.55 and 0.58. SMA 13/77 earns 1.1, but its neighbours earn 0.1. Which is more trustworthy?', options: ['13/77, it\'s higher', '50/200, it sits on a plateau', 'Neither can be judged', 'Whichever traded more'], answer: 1, why: 'Stability across nearby settings is evidence of a real effect. An isolated spike is most likely luck.' },
  { q: 'Mean-reversion strategies typically…', options: ['Win rarely but big', 'Win often in small amounts, with occasional large losses', 'Never lose', 'Only work on crypto'], answer: 1, why: 'Buying dips usually works a little, until a dip turns into a crash. Trend following has the opposite shape.' },
  { q: 'Why do quant funds combine trend and mean-reversion strategies?', options: ['To double the leverage', 'Their returns are weakly or negatively correlated, so the mix is smoother', 'Regulators require it', 'To trade more often'], answer: 1, why: 'Diversifying across uncorrelated return streams raises the combined Sharpe ratio and shrinks drawdowns.' },
];

// ------------------------------------------------------------------------------------------- lab

const date = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', year: '2-digit' });
type Range = '2y' | '5y' | '10y';
const num = (value: number | undefined, digits = 2) => (value === undefined || !Number.isFinite(value) ? '—' : `${value < 0 ? '−' : ''}${Math.abs(value).toFixed(digits)}`);
// Six evenly spaced dates for the time axis, so short histories don't repeat a month label.
const timeTicks = (rows: ReadonlyArray<{ t: number }>) => { const a = rows[0].t, b = rows[rows.length - 1].t; return Array.from({ length: 6 }, (_, i) => a + ((b - a) * i) / 5); };

const BacktestLab: React.FC<{ defaultSymbol: string }> = ({ defaultSymbol }) => {
  const dark = useDarkMode();
  const chrome = chartChrome(dark);
  const [symbol, setSymbol] = useState(defaultSymbol);
  const [range, setRange] = useState<Range>('10y');
  const [strategy, setStrategy] = useState<StrategyId>('sma-cross');
  const [params, setParams] = useState<Params>(() => defaultParams('sma-cross'));
  const [costBps, setCostBps] = useState(5);
  const { data, error, loading } = useDailyCandles(symbol, range);
  const spec = strategyById(strategy);
  const pickStrategy = (id: StrategyId) => { setStrategy(id); setParams(defaultParams(id)); };

  const run = useMemo(() => {
    const candles = data?.candles;
    if (!candles?.length) return undefined;
    try {
      const { result } = runStrategy(strategy, params, candles, costBps);
      const parts = splitStats(result.rows, 0.7);
      const first = spec.params.find(p => !p.toggle)!;
      const sweep = parameterSweep(strategy, params, candles, first.key, sweepValues(first), costBps);
      const best = sweep.reduce<typeof sweep[number] | undefined>((b, s) => (s.inSample !== undefined && (b?.inSample === undefined || s.inSample > b.inSample) ? s : b), undefined);
      const step = Math.max(1, Math.floor(result.rows.length / 600)); // thin the chart, keep every point in the stats
      const rows = result.rows.filter((_, i) => i % step === 0 || i === result.rows.length - 1);
      return { result, parts, sweep, sweepKey: first, best, rows };
    } catch (failure) { return { error: failure instanceof Error ? failure.message : 'Backtest failed' }; }
  }, [data, strategy, params, costBps, spec]);

  const stratColor = slotColor(0, dark), benchColor = slotColor(1, dark);
  const isColor = slotColor(2, dark), oosColor = slotColor(6, dark);
  const axis = { tick: { fontSize: 10, fill: chrome.axis }, tickLine: false, axisLine: false } as const;
  type Row = { t: number; equity: number; bench: number; drawdown: number; benchDrawdown: number };
  const tip = (kind: 'equity' | 'dd') => ({ active, payload }: { active?: boolean; payload?: Array<{ payload: Row }> }) => {
    const row = active ? payload?.[0]?.payload : undefined;
    if (!row) return null;
    const [a, b] = kind === 'equity' ? [money(row.equity, 0), money(row.bench, 0)] : [pct(row.drawdown), pct(row.benchDrawdown)];
    return <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-semibold text-secondary">{new Date(row.t).toLocaleDateString()}</p>
      <p className="flex items-center justify-between gap-4"><span className="inline-flex items-center gap-1.5 text-textMain"><Swatch color={stratColor} />Strategy</span><b className="tabular-nums text-textMain">{a}</b></p>
      <p className="flex items-center justify-between gap-4"><span className="inline-flex items-center gap-1.5 text-textMain"><Swatch color={benchColor} />Buy & hold</span><b className="tabular-nums text-textMain">{b}</b></p>
    </div>;
  };

  const ok = run && !('error' in run) ? run : undefined;
  const metricRows: Array<[string, (s: Stats) => string, string?]> = [
    ['Total return', s => signedPct(s.totalReturn)],
    ['CAGR', s => signedPct(s.cagr), 'Compound annual growth rate'],
    ['Volatility', s => pct(s.volatility), 'Annualised standard deviation of daily returns'],
    ['Sharpe', s => num(s.sharpe), 'Return per unit of volatility, risk-free rate 0'],
    ['Sortino', s => num(s.sortino), 'Like Sharpe, counting only downside swings'],
    ['Max drawdown', s => pct(s.maxDrawdown)],
    ['Calmar', s => num(s.calmar), 'CAGR ÷ max drawdown'],
  ];

  const verdict = ok && (() => {
    const { stats: s, bench: b } = ok.result, { inSample: is, outOfSample: oos } = ok.parts;
    const parts: string[] = [];
    if (s.cagr !== undefined && b.cagr !== undefined) parts.push(`The strategy grew ${s.cagr >= b.cagr ? 'faster' : 'slower'} than buy-and-hold (${signedPct(s.cagr)} vs ${signedPct(b.cagr)} a year)`);
    if (s.sharpe !== undefined && b.sharpe !== undefined) parts.push(`with ${s.sharpe >= b.sharpe ? 'better' : 'worse'} risk-adjusted returns (Sharpe ${num(s.sharpe)} vs ${num(b.sharpe)})`);
    parts.push(`and a ${s.maxDrawdown > b.maxDrawdown ? 'smaller' : 'deeper'} worst fall (${pct(s.maxDrawdown, 0)} vs ${pct(b.maxDrawdown, 0)}).`);
    let text = parts.join(' ');
    if (is.strategy.sharpe !== undefined && oos.strategy.sharpe !== undefined) {
      const drop = is.strategy.sharpe - oos.strategy.sharpe;
      text += drop > 0.5 ? ` Sharpe fell from ${num(is.strategy.sharpe)} in-sample to ${num(oos.strategy.sharpe)} out-of-sample, a warning sign of overfitting or a changed market.` : ` Out-of-sample Sharpe (${num(oos.strategy.sharpe)}) held up against in-sample (${num(is.strategy.sharpe)}).`;
    }
    return text;
  })();

  return (
    <section className={BOX} aria-labelledby="bt-lab" data-backtest-lab>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="bt-lab" className={H3}>Backtest lab</h3>
          <p className={NOTE}>Pick a rule, run it on real daily prices, and compare it with simply buying and holding.</p>
        </div>
        <TickerForm initial={defaultSymbol} onSubmit={setSymbol} label="Run" />
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3" role="radiogroup" aria-label="Strategy">
        {STRATEGIES.map(s => (
          <button key={s.id} type="button" role="radio" aria-checked={strategy === s.id} onClick={() => pickStrategy(s.id)}
            className={`rounded-xl border p-2.5 text-left ${strategy === s.id ? 'border-primary bg-primary/5 ring-1 ring-primary/30' : 'border-border bg-background hover:border-primary/50'}`}>
            <span className="block text-xs font-bold text-textMain">{s.name}</span>
            <span className="block text-[10px] font-semibold uppercase tracking-wide text-secondary">{s.family}</span>
          </button>
        ))}
      </div>
      <p className="mt-3 text-xs text-textMain"><b>Idea:</b> {spec.idea}</p>
      <ul className="ml-4 mt-1 list-disc text-xs text-secondary">{spec.rules(params).map(r => <li key={r}>{r}</li>)}<li>Signals use the close; trades fill at the next day's open, paying {costBps} bp ({(costBps / 100).toFixed(2)}%) each way.</li></ul>

      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {spec.params.map(p => p.toggle
          ? <label key={p.key} className="flex items-center gap-2 self-end text-xs font-semibold text-secondary"><input type="checkbox" checked={!!params[p.key]} onChange={e => setParams({ ...params, [p.key]: e.target.checked ? 1 : 0 })} className="accent-primary" />{p.label}</label>
          : <Slider key={p.key} label={p.label} value={params[p.key]} min={p.min} max={p.max} step={p.step} onChange={v => setParams({ ...params, [p.key]: v })} />)}
        <Slider label="Cost per trade" value={costBps} min={0} max={50} onChange={setCostBps} format={v => `${v} bp`} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Segmented label="History" value={range} onChange={setRange} options={[['2y', '2 years'], ['5y', '5 years'], ['10y', '10 years']]} />
        <button type="button" onClick={() => setParams(defaultParams(strategy))} className="text-xs font-bold text-primary">Reset settings</button>
      </div>

      {loading ? <Loading what={`${symbol} (${range})`} /> : error ? <LoadError error={error} /> : run && 'error' in run ? <p className="mt-4 rounded-xl bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">{run.error}</p> : ok && <>
        <p className="mt-4 text-xs font-bold text-textMain">{symbol}{data?.name ? ` · ${data.name}` : ''} · $10,000 from {new Date(ok.result.rows[0].t).toLocaleDateString()}</p>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-textMain">
          <span className="inline-flex items-center gap-1.5"><Swatch color={stratColor} />{spec.name}</span>
          <span className="inline-flex items-center gap-1.5"><Swatch color={benchColor} />Buy & hold</span>
          <span className="text-secondary">Dashed line: in-sample | out-of-sample</span>
        </div>
        <div className="mt-1 h-60"><ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={ok.rows} syncId="learn-bt" margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
            <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} ticks={timeTicks(ok.rows)} tickFormatter={date} {...axis} />
            <YAxis width={56} domain={['auto', 'auto']} tickFormatter={v => `$${Math.round(Number(v) / 1000)}k`} {...axis} />
            <ReferenceLine x={ok.parts.outOfSample.from} stroke={chrome.axis} strokeDasharray="4 3" />
            <Tooltip content={tip('equity')} cursor={{ stroke: chrome.axis, strokeDasharray: '3 3' }} />
            <Line dataKey="bench" stroke={benchColor} strokeWidth={1.5} dot={false} isAnimationActive={false} />
            <Line dataKey="equity" stroke={stratColor} strokeWidth={2} dot={false} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer></div>
        <p className="mt-3 text-xs font-bold text-textMain">Drawdown <span className="font-normal text-secondary">· how far below its previous peak each one was</span></p>
        <div className="mt-1 h-32"><ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={ok.rows} syncId="learn-bt" margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
            <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} ticks={timeTicks(ok.rows)} tickFormatter={date} {...axis} />
            <YAxis width={56} tickFormatter={v => pct(Number(v), 0)} {...axis} />
            <ReferenceLine y={0} stroke={chrome.zero} />
            <Tooltip content={tip('dd')} cursor={{ stroke: chrome.axis, strokeDasharray: '3 3' }} />
            <Line dataKey="benchDrawdown" stroke={benchColor} strokeWidth={1.5} dot={false} isAnimationActive={false} />
            <Line dataKey="drawdown" stroke={stratColor} strokeWidth={2} dot={false} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer></div>

        {verdict && <p className="mt-3 rounded-xl bg-background p-3 text-xs text-textMain"><b>Result:</b> {verdict}</p>}

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div>
            <p className="text-xs font-bold text-textMain">Return and risk</p>
            <Legend items={[[spec.name, stratColor], ['Buy & hold', benchColor]]} />
            <HBars id="bt-pct" labelWidth={96} format={v => signedPct(v, 0)} series={[{ key: 's', label: spec.name, color: stratColor }, { key: 'b', label: 'Buy & hold', color: benchColor }]}
              rows={([['CAGR', (x: Stats) => x.cagr, 'Growth a year'], ['Volatility', (x: Stats) => x.volatility, 'How much it swings a year: lower is calmer'], ['Max drawdown', (x: Stats) => x.maxDrawdown, 'The worst fall from a peak']] as const).map(([label, f, tip]) => ({ label, s: f(ok.result.stats) ?? 0, b: f(ok.result.bench) ?? 0, tip }))} />
          </div>
          <div>
            <p className="text-xs font-bold text-textMain">Return per unit of risk <span className="font-normal text-secondary">· higher is better</span></p>
            <Legend items={[[spec.name, stratColor], ['Buy & hold', benchColor]]} />
            <HBars id="bt-ratio" labelWidth={96} format={v => num(v)} series={[{ key: 's', label: spec.name, color: stratColor }, { key: 'b', label: 'Buy & hold', color: benchColor }]}
              rows={([['Sharpe', (x: Stats) => x.sharpe, 'Average return ÷ volatility'], ['Sortino', (x: Stats) => x.sortino, 'Like Sharpe, counting only downside swings'], ['Calmar', (x: Stats) => x.calmar, 'CAGR ÷ max drawdown']] as const).map(([label, f, tip]) => ({ label, s: f(ok.result.stats) ?? 0, b: f(ok.result.bench) ?? 0, tip }))} />
          </div>
        </div>
        <ShowTable>
          <table className="w-full text-xs" data-backtest-stats>
            <thead><tr className="border-b border-border text-left text-[10px] uppercase tracking-wide text-secondary"><th className="py-1.5 font-bold">Metric</th><th className="text-right font-bold">Strategy</th><th className="text-right font-bold">Buy & hold</th></tr></thead>
            <tbody>{metricRows.map(([label, f, title]) => (
              <tr key={label} className="border-b border-border/60 last:border-0" title={title}><td className="py-1.5 text-textMain">{label}</td><td className="text-right font-bold tabular-nums text-textMain">{f(ok.result.stats)}</td><td className="text-right tabular-nums text-textMain">{f(ok.result.bench)}</td></tr>))}</tbody>
          </table>
        </ShowTable>

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div>
            <p className="text-xs font-bold text-textMain">Every trade's return</p>
            <p className="text-[11px] text-secondary" data-trade-summary>{ok.result.tradeStats.trades} trades{ok.result.trades.some(t => t.open) ? ' (plus one open)' : ''} · won {pct(ok.result.tradeStats.winRate, 0)} · average {signedPct(ok.result.tradeStats.avgTrade, 2)} over {ok.result.tradeStats.avgDays === undefined ? '—' : Math.round(ok.result.tradeStats.avgDays)} days · profit factor {num(ok.result.tradeStats.profitFactor)} · invested {pct(ok.result.tradeStats.exposure, 0)} of days</p>
            {ok.result.tradeStats.trades ? <Histogram id="bt-trades" format={v => signedPct(v, 0)} bins={[-1, -0.1, -0.05, 0, 0.05, 0.1, 1]}
              series={[{ key: 't', label: 'Trades', color: stratColor, values: ok.result.trades.filter(t => !t.open).map(t => t.returnPct) }]} /> : <p className={`${NOTE} mt-2`}>No closed trades in this period.</p>}
          </div>
          <div>
            <p className="text-xs font-bold text-textMain">In-sample vs out-of-sample Sharpe</p>
            <Legend items={[[spec.name, stratColor], ['Buy & hold', benchColor]]} />
            <HBars id="bt-oos" labelWidth={110} format={v => num(v)} series={[{ key: 's', label: spec.name, color: stratColor }, { key: 'b', label: 'Buy & hold', color: benchColor }]}
              rows={([['First 70%', ok.parts.inSample], ['Last 30%', ok.parts.outOfSample]] as const).map(([label, part]) => ({ label, s: part.strategy.sharpe ?? 0, b: part.bench.sharpe ?? 0, tip: <>{new Date(part.from).toLocaleDateString()} – {new Date(part.to).toLocaleDateString()} · CAGR {signedPct(part.strategy.cagr)} vs {signedPct(part.bench.cagr)}</> }))} />
            <p className={NOTE}>The rule was designed with no knowledge of the last 30%. If its bar shrinks there, be suspicious.</p>
          </div>
        </div>
        <ShowTable label="Show the periods as a table">
          <table className="w-full min-w-[26rem] text-xs" data-oos-table>
            <thead><tr className="border-b border-border text-left text-[10px] uppercase tracking-wide text-secondary"><th className="py-1.5 font-bold">Period</th><th className="text-right font-bold">Strategy CAGR</th><th className="text-right font-bold">Sharpe</th><th className="text-right font-bold">B&H CAGR</th><th className="text-right font-bold">Sharpe</th></tr></thead>
            <tbody>{([['First 70% (in-sample)', ok.parts.inSample], ['Last 30% (out-of-sample)', ok.parts.outOfSample]] as const).map(([label, part]) => (
              <tr key={label} className="border-b border-border/60 last:border-0">
                <td className="py-1.5 text-textMain">{label}<span className="block text-[10px] text-secondary">{new Date(part.from).toLocaleDateString()} – {new Date(part.to).toLocaleDateString()}</span></td>
                <td className="text-right font-bold tabular-nums text-textMain">{signedPct(part.strategy.cagr)}</td><td className="text-right font-bold tabular-nums text-textMain">{num(part.strategy.sharpe)}</td>
                <td className="text-right tabular-nums text-textMain">{signedPct(part.bench.cagr)}</td><td className="text-right tabular-nums text-textMain">{num(part.bench.sharpe)}</td>
              </tr>))}</tbody>
          </table>
        </ShowTable>

        {ok.sweep.length > 1 && <>
          <p className="mt-4 text-xs font-bold text-textMain">Overfitting check: Sharpe across {ok.sweepKey.label} settings</p>
          <Legend items={[['In-sample (first 70%)', isColor], ['Out-of-sample (last 30%)', oosColor]]} />
          <div className="mt-1 h-44" data-sweep-chart><ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={ok.sweep.map(s => ({ value: s.value, inSample: s.inSample ?? null, outOfSample: s.outOfSample ?? null }))} margin={{ top: 14, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
              <XAxis dataKey="value" type="number" domain={['dataMin', 'dataMax']} ticks={ok.sweep.map(s => s.value)} {...axis} />
              <YAxis width={40} tickFormatter={v => num(Number(v), 1)} {...axis} />
              <ReferenceLine y={0} stroke={chrome.zero} />
              <ReferenceLine x={params[ok.sweepKey.key]} stroke={chrome.axis} strokeDasharray="4 3" label={{ value: 'your setting', position: 'top', fontSize: 10, fill: chrome.axis }} />
              <Tooltip cursor={{ stroke: chrome.axis, strokeDasharray: '3 3' }} content={({ active, payload }) => { const row = active ? payload?.[0]?.payload as { value: number; inSample: number | null; outOfSample: number | null } | undefined : undefined; return row ? <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg"><p className="mb-1 font-semibold text-textMain">{ok.sweepKey.label} {row.value}{ok.best?.value === row.value ? ' · best in-sample' : ''}</p><p className="flex items-center justify-between gap-4 text-textMain"><span className="inline-flex items-center gap-1.5"><Swatch color={isColor} />In-sample</span><b className="tabular-nums">{row.inSample === null ? 'no trades' : num(row.inSample)}</b></p><p className="flex items-center justify-between gap-4 text-textMain"><span className="inline-flex items-center gap-1.5"><Swatch color={oosColor} />Out-of-sample</span><b className="tabular-nums">{row.outOfSample === null ? 'no trades' : num(row.outOfSample)}</b></p></div> : null; }} />
              <Line dataKey="inSample" stroke={isColor} strokeWidth={2} dot={{ r: 3, fill: isColor, stroke: chrome.surface, strokeWidth: 1.5 }} isAnimationActive={false} connectNulls={false} />
              <Line dataKey="outOfSample" stroke={oosColor} strokeWidth={2} dot={{ r: 3, fill: oosColor, stroke: chrome.surface, strokeWidth: 1.5 }} isAnimationActive={false} connectNulls={false} />
              {ok.best?.inSample !== undefined && <ReferenceDot x={ok.best.value} y={ok.best.inSample} r={6} fill="none" stroke={isColor} strokeWidth={2} />}
            </ComposedChart>
          </ResponsiveContainer></div>
          {ok.best && <p className={`${NOTE} mt-1`}>The circled setting ({ok.best.value}) had the best in-sample Sharpe; out-of-sample it scored {num(ok.best.outOfSample)}. A trustworthy rule has two lines that stay close and level across settings (a plateau). One spike that the out-of-sample line doesn't share is luck. Gaps mean the setting never traded.</p>}
          <ShowTable>
            <table className="w-full min-w-[26rem] text-xs" data-sweep-table>
              <thead><tr className="border-b border-border text-left text-[10px] uppercase tracking-wide text-secondary"><th className="py-1.5 font-bold">{ok.sweepKey.label}</th>{ok.sweep.map(s => <th key={s.value} className={`text-right font-bold ${s.value === params[ok.sweepKey.key] ? 'text-primary' : ''}`}>{s.value}</th>)}</tr></thead>
              <tbody>
                {(['inSample', 'outOfSample'] as const).map(key => <tr key={key} className="border-b border-border/60 last:border-0">
                  <td className="py-1.5 text-textMain">{key === 'inSample' ? 'In-sample' : 'Out-of-sample'}</td>
                  {ok.sweep.map(s => <td key={s.value} className={`text-right tabular-nums ${ok.best?.value === s.value && key === 'inSample' ? 'font-black text-textMain underline' : 'text-textMain'}`}>{num(s[key])}</td>)}
                </tr>)}
              </tbody>
            </table>
          </ShowTable>
        </>}
        <p className={`${NOTE} mt-3`}>Long only, all-in, fractional shares, prices not adjusted for dividends (buy-and-hold's return is understated by the dividend yield). One ticker you chose today carries survivorship bias. Past results don't predict future ones.</p>
      </>}
    </section>
  );
};

const QuantLearn: React.FC<{ defaultSymbol: string }> = ({ defaultSymbol }) => (
  <div className="space-y-4">
    <LessonList lessons={LESSONS} />
    <BacktestLab defaultSymbol={defaultSymbol} />
    <Quiz id="quant" questions={QUESTIONS} />
  </div>
);

export const QUANT_LESSONS = LESSONS;
export default QuantLearn;
