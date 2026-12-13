import React, { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CheckCircle2, Circle, ClipboardList, Gauge, History, LineChart, RotateCcw, Target, Wallet } from 'lucide-react';
import { maxDrawdown, methodBreakdown, METHODS, newAccount, readiness, tradeStats, type Method, type Mode, type PaperAccount, type PaperClosed } from '../../services/paperTrading';
import { REPLAY_KEY } from '../../services/paperReplay';
import { chartChrome, slotColor, Swatch, useDarkMode } from '../SeriesChart';
import { HBars, Histogram, Legend, ShowTable } from '../learn/LearnCharts';
import { BOX, H3, LessonList, NOTE, NumberField, Segmented, Stat, money, pct, signedPct, tone, useLearnProgress, type Lesson } from '../learn/LearnKit';
import { usePaperAccount } from './usePaperAccount';
import LiveDesk, { lotLabel } from './LiveDesk';
import ReplayDesk from './ReplayDesk';

// Investments → Stocks → Paper trade: apply what Learn teaches with pretend money. Replay past
// charts, trade today's market, and a scorecard that tracks each method and tells you whether
// your record says you're ready for real money.

const QUIZZES = ['technical', 'candles', 'options', 'fundamentals', 'risk', 'quant'];
type View = 'score' | 'replay' | 'live' | 'journal';
const VIEW_KEY = 'subtrack.paper.view';
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const rText = (r?: number) => (r === undefined ? '—' : `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(2)}R`);
const pf = (v?: number) => (v === undefined ? '—' : Number.isFinite(v) ? v.toFixed(2) : '∞');

const GUIDE: Lesson[] = [
  {
    id: 'pt-how', title: 'How to practise with paper trading', summary: 'Treat it like real money, or it teaches the wrong habits.',
    body: <>
      <ul>
        <li><b>Use a realistic balance.</b> $1,000 is a sensible start: it makes position sizing and fees feel real.</li>
        <li><b>Replay first, then live.</b> Replay lets you take dozens of trades in an evening on real past charts. Live paper trades take weeks, but nobody, including you, knows the outcome in advance.</li>
        <li><b>Plan every trade:</b> the method and setup you're using, where you're wrong (the stop), the target, and a size that risks 1–2% of the account.</li>
        <li><b>Judge yourself on 30+ trades,</b> in R, not on one big win.</li>
        <li><b>Know what paper can't teach:</b> fills here are perfect and fake money doesn't hurt. When you go live, start small: the same $1,000, not more.</li>
      </ul>
    </>,
    takeaway: 'Paper trading is for practising the process (plan, size, exit, review), not for proving you can get rich.',
  },
  {
    id: 'pt-r', title: 'Measuring yourself in R', summary: 'Every trade as a multiple of what you risked.',
    body: <>
      <p><b>R</b> is the amount you planned to lose: entry minus stop (for a bought option with no stop, the premium). A trade that makes twice that is <b>+2R</b>; one stopped out is <b>−1R</b>.</p>
      <ul>
        <li>R makes trades of different sizes comparable, and shows whether you cut losses at −1R or let them run to −3R.</li>
        <li>Average R per trade is your edge. Above about +0.2R over 30+ trades, with losses kept near −1R, is a record worth building on.</li>
      </ul>
    </>,
    takeaway: 'Aim for losses near −1R and winners that average well above +1R.',
  },
];

const VERDICT = {
  ready: { title: 'Your record says you\'re ready to start small', text: 'Every check passes. Start real trading with a small amount (no more than your paper fund of {fund}), keep the same rules, and compare real results with this record after 30 trades.', style: 'bg-emerald-500/10 ring-emerald-500/30 text-emerald-800 dark:text-emerald-200' },
  close: { title: 'Close: the core is there', text: 'You have enough trades, a positive edge, stops and discipline. Fix the remaining checks before risking money.', style: 'bg-amber-500/10 ring-amber-500/30 text-amber-800 dark:text-amber-200' },
  'not-yet': { title: 'Not ready for real money yet', text: 'Keep practising. The checks below show what to work on next.', style: 'bg-background ring-border text-textMain' },
} as const;

const Scorecard: React.FC<{ account: PaperAccount; onGo: (view: View) => void }> = ({ account, onGo }) => {
  const dark = useDarkMode();
  const chrome = chartChrome(dark);
  const { progress } = useLearnProgress();
  const knowledge = { quizzesPassed: QUIZZES.filter(id => { const q = progress.quiz[id]; return q && q.best / q.total >= 0.8; }).length, quizzesTotal: QUIZZES.length, lessonsRead: progress.read.length };
  const ready = readiness(account, knowledge);
  const verdict = VERDICT[ready.verdict];
  const live = account.closed.filter(c => c.mode === 'live'), replay = account.closed.filter(c => c.mode === 'replay');
  const ls = tradeStats(live), rs = tradeStats(replay);
  const methods = methodBreakdown(account.closed);
  const best = methods.filter(m => m.method && m.trades >= 5 && (m.avgR ?? -Infinity) > 0).sort((a, b) => (b.avgR ?? 0) - (a.avgR ?? 0))[0];
  const worst = methods.filter(m => m.method && m.trades >= 5 && (m.avgR ?? 0) < 0).sort((a, b) => (a.avgR ?? 0) - (b.avgR ?? 0))[0];
  const curve = account.snapshots.length ? account.snapshots : [{ t: account.createdAt, equity: account.startCash }];
  const last = curve[curve.length - 1].equity;
  const next = ready.checks.find(c => !c.pass);
  const liveColor = slotColor(0, dark), replayColor = slotColor(2, dark);
  const cumR = useMemo(() => {
    const out: Array<{ n: number; live?: number; replay?: number }> = [{ n: 0, live: live.length ? 0 : undefined, replay: replay.length ? 0 : undefined }];
    (['live', 'replay'] as const).forEach(mode => {
      let total = 0;
      [...(mode === 'live' ? live : replay)].sort((a, b) => a.closedAt - b.closedAt).forEach((c, i) => { total += c.r ?? 0; (out[i + 1] ??= { n: i + 1 })[mode] = total; });
    });
    return out;
  }, [account.closed]);
  const rows: Array<[string, (s: ReturnType<typeof tradeStats>) => React.ReactNode]> = [
    ['Closed trades', s => s.trades],
    ['Win rate', s => pct(s.winRate, 0)],
    ['Average R', s => <span className={tone(s.avgR)}>{rText(s.avgR)}</span>],
    ['Expectancy', s => <span className={tone(s.expectancy)}>{money(s.expectancy)}</span>],
    ['Profit factor', s => pf(s.profitFactor)],
    ['Net P/L', s => <span className={tone(s.net)}>{money(s.net)}</span>],
  ];

  return (
    <div className="space-y-4">
      <section className={BOX} aria-labelledby="ready" data-readiness>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h3 id="ready" className={`${H3} flex items-center gap-2`}><Gauge size={16} className="text-primary" />Ready for real trading?</h3>
          <p className="text-xs text-secondary"><b className="text-textMain">{ready.passed} of {ready.checks.length}</b> checks passed</p>
        </div>
        <div className={`mt-3 rounded-xl p-3 ring-1 ${verdict.style}`} data-verdict={ready.verdict}><p className="text-sm font-bold">{verdict.title}</p><p className="text-xs">{verdict.text.replace('{fund}', money(account.startCash, 0))}</p></div>
        <ul className="mt-3 divide-y divide-border/60" data-readiness-bars>
          {ready.checks.map(c => <li key={c.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] items-center gap-x-3 gap-y-0.5 py-2 sm:grid-cols-[12rem_minmax(0,1fr)_minmax(0,15rem)]" data-check={c.id} data-pass={c.pass}>
            <p className="flex items-center gap-2 text-xs font-bold text-textMain">{c.pass ? <CheckCircle2 size={14} className="shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="Passed" /> : <Circle size={14} className="shrink-0 text-secondary" aria-label="Not yet" />}{c.label}</p>
            <div className="h-2.5 overflow-hidden rounded-full bg-background ring-1 ring-border" role="img" aria-label={`${Math.round(c.progress * 100)}% of the way`}><div className="h-full rounded-full" style={{ width: `${Math.max(2, Math.round(c.progress * 100))}%`, background: c.pass ? '#10b981' : slotColor(0, dark) }} /></div>
            <p className="col-span-2 text-[11px] text-secondary sm:col-span-1">{c.detail}</p>
          </li>)}
        </ul>
        {next && <p className="mt-3 text-xs text-textMain"><b>Next step:</b> {next.id === 'knowledge' ? 'finish the Learn quizzes (Stocks → Learn) with 80% or better.' : next.id === 'practice' ? <>take more trades in <button type="button" className="font-bold text-primary underline" onClick={() => onGo('replay')}>Replay</button>.</> : next.id === 'sample' ? <>keep trading the <button type="button" className="font-bold text-primary underline" onClick={() => onGo('live')}>live market</button> until you have 30 closed trades.</> : `work on "${next.label.toLowerCase()}".`}</p>}
        <p className={`${NOTE} mt-2`}>Checks 3–10 use live paper trades only, because replay trades can be influenced by remembering what happened. These are common rules of thumb, not a guarantee: real money adds emotion, slippage and fees that paper can't.</p>
      </section>

      <section className={BOX} aria-labelledby="equity" data-equity-chart>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="equity" className={H3}>Live account value</h3>
          <p className="text-xs text-secondary"><b className="text-textMain">{money(last)}</b> <span className={tone(last / account.startCash - 1)}>{signedPct(last / account.startCash - 1)}</span> · worst fall {pct(maxDrawdown(curve.map(c => c.equity)), 0)}</p>
        </div>
        {curve.length < 2 ? <p className={`${NOTE} mt-2`}>The chart fills in as you trade and refresh the live desk: one point a day.</p> :
          <div className="mt-2 h-48"><ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={curve} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
              <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} minTickGap={40} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
              <YAxis width={60} domain={['auto', 'auto']} tickFormatter={v => money(Number(v), 0)} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
              <ReferenceLine y={account.startCash} stroke={chrome.zero} strokeDasharray="4 3" />
              <Tooltip cursor={{ stroke: chrome.axis, strokeDasharray: '3 3' }} content={({ active, payload }) => { const row = active ? payload?.[0]?.payload as { t: number; equity: number } | undefined : undefined; return row ? <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg"><p className="font-semibold text-secondary">{day(row.t)}</p><p className="text-textMain">Account value <b className="tabular-nums">{money(row.equity)}</b></p></div> : null; }} />
              <Line dataKey="equity" stroke={slotColor(0, dark)} strokeWidth={2} dot={curve.length < 40 ? { r: 3, fill: slotColor(0, dark), stroke: chrome.surface, strokeWidth: 1.5 } : false} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer></div>}
        <p className={`${NOTE} mt-1`}>Dashed line: your starting {money(account.startCash, 0)}.</p>
      </section>

      <section className={BOX} aria-labelledby="by-mode">
        <h3 id="by-mode" className={H3}>Your results</h3>
        {account.closed.length === 0 ? <p className={`${NOTE} mt-2`}>No closed trades yet. Each one you close adds to these charts.</p> : <>
          <p className="mt-1 text-xs text-secondary" data-results-read>Live: <b className="text-textMain">{ls.trades}</b> trades, won {pct(ls.winRate, 0)}, average {rText(ls.avgR)}, <span className={tone(ls.net)}>{money(ls.net)}</span>. Replay: <b className="text-textMain">{rs.trades}</b> trades, won {pct(rs.winRate, 0)}, average {rText(rs.avgR)}.</p>
          <div className="mt-3 grid gap-4 lg:grid-cols-2">
            <div>
              <p className="text-xs font-bold text-textMain">Running total in R <span className="font-normal text-secondary">· a line that climbs means an edge</span></p>
              <Legend items={[['Live market', liveColor], ['Replay practice', replayColor]]} />
              <div className="mt-1 h-48" data-cum-r><ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={cumR} margin={{ top: 6, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
                  <XAxis dataKey="n" type="number" domain={[0, 'dataMax']} allowDecimals={false} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
                  <YAxis width={40} tickFormatter={v => rText(Number(v)).replace('.00', '')} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
                  <ReferenceLine y={0} stroke={chrome.zero} />
                  <Tooltip cursor={{ stroke: chrome.axis, strokeDasharray: '3 3' }} content={({ active, payload }) => { const row = active ? payload?.[0]?.payload as { n: number; live?: number; replay?: number } | undefined : undefined; return row ? <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg"><p className="mb-1 font-semibold text-textMain">After trade {row.n}</p>{row.live !== undefined && <p className="flex justify-between gap-4 text-textMain"><span className="inline-flex items-center gap-1.5"><Swatch color={liveColor} />Live</span><b className="tabular-nums">{rText(row.live)}</b></p>}{row.replay !== undefined && <p className="flex justify-between gap-4 text-textMain"><span className="inline-flex items-center gap-1.5"><Swatch color={replayColor} />Replay</span><b className="tabular-nums">{rText(row.replay)}</b></p>}</div> : null; }} />
                  <Line dataKey="live" stroke={liveColor} strokeWidth={2} dot={cumR.length < 40 ? { r: 3, fill: liveColor, stroke: chrome.surface, strokeWidth: 1.5 } : false} connectNulls isAnimationActive={false} />
                  <Line dataKey="replay" stroke={replayColor} strokeWidth={2} dot={cumR.length < 40 ? { r: 3, fill: replayColor, stroke: chrome.surface, strokeWidth: 1.5 } : false} connectNulls isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer></div>
            </div>
            <div>
              <p className="text-xs font-bold text-textMain">How big your wins and losses are</p>
              <Histogram id="paper-r" format={v => `${v < 0 ? '−' : ''}${Math.abs(v)}R`} bins={[-2, -1, 0, 1, 2, 3]}
                series={[{ key: 'live', label: 'Live market', color: liveColor, values: live.map(c => c.r ?? 0) }, { key: 'replay', label: 'Replay practice', color: replayColor, values: replay.map(c => c.r ?? 0) }]} />
              <p className={NOTE}>Losses should pile up just under −1R (the stop did its job). Anything far left of that is a stop you ignored or a gap.</p>
            </div>
          </div>
        </>}
        <ShowTable>
          <table className="w-full min-w-[22rem] text-xs" data-results-table>
            <thead><tr className="border-b border-border text-left text-[10px] uppercase tracking-wide text-secondary"><th className="py-1.5 font-bold" /><th className="text-right font-bold">Live market</th><th className="text-right font-bold">Replay practice</th></tr></thead>
            <tbody>{rows.map(([label, f]) => <tr key={label} className="border-b border-border/60 last:border-0"><td className="py-1.5 text-textMain">{label}</td><td className="text-right font-bold tabular-nums text-textMain">{f(ls)}</td><td className="text-right tabular-nums text-textMain">{f(rs)}</td></tr>)}</tbody>
          </table>
        </ShowTable>
      </section>

      <section className={BOX} aria-labelledby="by-method" data-method-table>
        <h3 id="by-method" className={H3}>Which of your skills work?</h3>
        <p className={NOTE}>Every closed trade (live and replay), grouped by the method you tagged it with.</p>
        {methods.length === 0 ? <p className={`${NOTE} mt-2`}>No closed trades yet. Tag each trade with a method and setup, and this table shows which of the things you learned make money for you.</p> : <>
          <p className="mt-3 text-xs font-bold text-textMain">Average R per trade, by method</p>
          <HBars id="paper-methods" labelWidth={120} format={v => rText(v)} series={[{ key: 'avgR', label: 'Average R', color: slotColor(0, dark) }]}
            colorOf={row => ((row.avgR as number) < 0 ? slotColor(1, dark) : slotColor(0, dark))}
            rows={methods.map(m => ({ label: m.label, avgR: m.avgR ?? 0, tip: <>{m.trades} trades ({m.live} live · {m.replay} replay) · won {pct(m.winRate, 0)} · <span className={tone(m.net)}>{money(m.net)}</span>{m.bestSetup ? <><br />Best setup: {m.bestSetup.setup} ({m.bestSetup.trades})</> : null}</> }))} />
          <ShowTable>
            <table className="w-full min-w-[36rem] text-xs">
              <thead><tr className="border-b border-border text-left text-[10px] uppercase tracking-wide text-secondary"><th className="py-1.5 font-bold">Method</th><th className="text-right font-bold">Trades</th><th className="text-right font-bold">Win rate</th><th className="text-right font-bold">Avg R</th><th className="text-right font-bold">Net P/L</th><th className="pl-3 font-bold">Best setup</th></tr></thead>
              <tbody>{methods.map(m => <tr key={m.label} className="border-b border-border/60 last:border-0">
                <td className="py-1.5 font-semibold text-textMain">{m.label}</td>
                <td className="text-right tabular-nums text-textMain">{m.trades}<span className="block text-[10px] text-secondary">{m.live} live · {m.replay} replay</span></td>
                <td className="text-right tabular-nums text-textMain">{pct(m.winRate, 0)}</td>
                <td className={`text-right font-bold tabular-nums ${tone(m.avgR)}`}>{rText(m.avgR)}</td>
                <td className={`text-right tabular-nums ${tone(m.net)}`}>{money(m.net)}</td>
                <td className="pl-3 text-secondary">{m.bestSetup ? `${m.bestSetup.setup} (${m.bestSetup.trades})` : '—'}</td>
              </tr>)}</tbody>
            </table>
          </ShowTable>
          {(best || worst) && <p className="mt-3 rounded-xl bg-background p-3 text-xs text-textMain">{best && <><b>Strongest so far:</b> {best.label}, averaging {rText(best.avgR)} over {best.trades} trades. </>}{worst && <><b>Weakest:</b> {worst.label}, averaging {rText(worst.avgR)}. Review those trades in the Journal, or drop that method for now.</>}</p>}
          {!best && !worst && <p className={`${NOTE} mt-2`}>A method needs at least 5 trades before it's called strongest or weakest.</p>}
        </>}
      </section>

      <LessonList lessons={GUIDE} />
    </div>
  );
};

const JournalBars: React.FC<{ list: PaperClosed[] }> = ({ list }) => {
  const dark = useDarkMode();
  const chrome = chartChrome(dark);
  const win = slotColor(0, dark), loss = slotColor(1, dark);
  const data = [...list].reverse().map((c, i) => ({ n: i + 1, r: c.r ?? 0, c }));
  return (
    <div className="mt-3" data-journal-bars>
      <p className="text-xs font-bold text-textMain">Each trade's result in R, oldest first</p>
      <Legend items={[['Win', win], ['Loss', loss]]} />
      <div className="mt-1 h-40"><ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 6, right: 8, left: 0, bottom: 0 }} barCategoryGap={data.length > 40 ? 1 : 3}>
          <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
          <XAxis dataKey="n" tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} minTickGap={16} />
          <YAxis width={40} domain={[(min: number) => Math.min(-1.5, Math.floor(min)), (max: number) => Math.max(1, Math.ceil(max))]} allowDecimals={false} tickFormatter={v => rText(Number(v)).replace('.00', '')} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
          <ReferenceLine y={0} stroke={chrome.zero} />
          <ReferenceLine y={-1} stroke={chrome.axis} strokeDasharray="4 3" label={{ value: '−1R (stop)', position: 'insideBottomRight', fontSize: 10, fill: chrome.axis }} />
          <Tooltip cursor={{ fill: chrome.grid, fillOpacity: 0.3 }} content={({ active, payload }) => { const row = active ? payload?.[0]?.payload as typeof data[number] | undefined : undefined; return row ? <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg"><p className="font-semibold text-textMain">#{row.n} · {lotLabel(row.c)} <span className="font-normal text-secondary">({row.c.mode})</span></p><p className="text-secondary">{day(row.c.openedAt)} → {day(row.c.closedAt)}{row.c.method ? ` · ${METHODS.find(m => m.id === row.c.method)?.label}` : ''}</p><p className="text-textMain"><b className="tabular-nums">{rText(row.c.r)}</b> · <span className={tone(row.c.pnl)}>{money(row.c.pnl)}</span></p></div> : null; }} />
          <Bar dataKey="r" radius={[4, 4, 4, 4]} maxBarSize={24} isAnimationActive={false}>{data.map(d => <Cell key={d.n} fill={d.r < 0 ? loss : win} />)}</Bar>
        </BarChart>
      </ResponsiveContainer></div>
    </div>
  );
};

const Journal: React.FC<{ account: PaperAccount }> = ({ account }) => {
  const [mode, setMode] = useState<'all' | Mode>('all');
  const [method, setMethod] = useState<'all' | Method | 'none'>('all');
  const list = useMemo(() => [...account.closed].filter(c => (mode === 'all' || c.mode === mode) && (method === 'all' || (method === 'none' ? !c.method : c.method === method))).sort((a, b) => b.closedAt - a.closedAt), [account.closed, mode, method]);
  const s = tradeStats(list);
  const reason: Record<PaperClosed['reason'], string> = { manual: 'Sold', stop: 'Stop hit', target: 'Target hit', expiry: 'Expired', end: 'Replay ended' };
  return (
    <section className={BOX} aria-labelledby="journal" data-paper-journal>
      <h3 id="journal" className={H3}>Trade journal</h3>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Segmented label="Where" value={mode} onChange={setMode} options={[['all', 'All'], ['live', 'Live'], ['replay', 'Replay']]} />
        <select aria-label="Method" value={method} onChange={e => setMethod(e.target.value as typeof method)} className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-textMain">
          <option value="all">Every method</option>{METHODS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}<option value="none">Untagged</option>
        </select>
        <p className="text-xs text-secondary">{s.trades} trade{s.trades === 1 ? '' : 's'} · win rate {pct(s.winRate, 0)} · avg {rText(s.avgR)} · <span className={tone(s.net)}>{money(s.net)}</span></p>
      </div>
      {list.length > 0 && <JournalBars list={list} />}
      {list.length === 0 ? <p className={`${NOTE} mt-3`}>No closed trades match.</p> :
        <ShowTable label={list.length === 1 ? 'Show the trade as a table' : `Show all ${list.length} trades as a table`}>
          <table className="w-full min-w-[44rem] text-xs">
            <thead><tr className="border-b border-border text-left text-[10px] uppercase tracking-wide text-secondary"><th className="py-1.5 font-bold">Position</th><th className="font-bold">Method · setup</th><th className="text-right font-bold">Entry → exit</th><th className="text-right font-bold">P/L</th><th className="text-right font-bold">R</th><th className="text-right font-bold">Risk</th><th className="pl-3 font-bold">Exit</th></tr></thead>
            <tbody>{list.map(c => <tr key={c.id} className="border-b border-border/60 last:border-0 align-top">
              <td className="py-1.5 text-textMain"><b>{lotLabel(c)}</b> <span className={`rounded px-1 text-[9px] font-bold uppercase ${c.mode === 'live' ? 'bg-primary/10 text-primary' : 'bg-background text-secondary ring-1 ring-border'}`}>{c.mode}</span><span className="block text-[10px] text-secondary">{c.qty.toLocaleString()} · {day(c.openedAt)} → {day(c.closedAt)}</span></td>
              <td className="text-textMain">{c.method ? METHODS.find(m => m.id === c.method)?.label : <span className="text-secondary">Untagged</span>}{c.setup && <span className="block text-[10px] text-secondary">{c.setup}</span>}{c.note && <span className="block text-[10px] italic text-secondary">“{c.note}”</span>}</td>
              <td className="text-right tabular-nums text-textMain">{money(c.entry)} → {money(c.exit)}</td>
              <td className={`text-right font-bold tabular-nums ${tone(c.pnl)}`}>{money(c.pnl)}<span className="block text-[10px] font-normal">{signedPct(c.returnPct)}</span></td>
              <td className={`text-right tabular-nums ${tone(c.r)}`}>{rText(c.r)}</td>
              <td className="text-right tabular-nums text-secondary">{c.riskPct !== undefined ? pct(c.riskPct, 1) : '—'}</td>
              <td className="pl-3 text-secondary">{reason[c.reason]}</td>
            </tr>)}</tbody>
          </table>
        </ShowTable>}
    </section>
  );
};

const PaperTradingTab: React.FC<{ holdingSymbols?: string[] }> = ({ holdingSymbols = [] }) => {
  const { account, update } = usePaperAccount();
  const [view, setViewState] = useState<View>(() => { try { const v = localStorage.getItem(VIEW_KEY); return (['score', 'replay', 'live', 'journal'] as const).find(x => x === v) ?? 'score'; } catch { return 'score'; } });
  const setView = (v: View) => { setViewState(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* ignore */ } };
  const [startCash, setStartCash] = useState(1_000);
  const [fee, setFee] = useState(0);
  const defaultSymbol = holdingSymbols[0] || 'SPY';

  if (!account) return (
    <div className="space-y-4" data-paper-tab>
      <section className={BOX} aria-labelledby="paper-open" data-paper-setup>
        <h3 id="paper-open" className={`${H3} flex items-center gap-2`}><Wallet size={16} className="text-primary" />Start paper trading</h3>
        <p className={NOTE}>Put what you learned to work with pretend US dollars on real prices: replay past charts, trade today's market, and track whether your record is good enough for real money. Saved in this browser only.</p>
        <div className="mt-3 grid max-w-md grid-cols-2 gap-3">
          <NumberField label="Starting fund" value={startCash} onChange={setStartCash} step={100} min={100} suffix="$" hint="What you'd really start with" />
          <NumberField label="Fee per order" value={fee} onChange={setFee} step={0.5} min={0} suffix="$" hint="Your broker's commission" />
        </div>
        <button type="button" onClick={() => update(() => newAccount(startCash, fee))} className="mt-3 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-white">Open paper account</button>
      </section>
      <LessonList lessons={GUIDE} />
    </div>
  );

  const views: Array<[View, string, typeof Gauge]> = [['score', 'Scorecard', Gauge], ['replay', 'Replay', History], ['live', 'Live market', LineChart], ['journal', 'Journal', ClipboardList]];
  return (
    <div className="space-y-4" data-paper-tab>
      <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Target size={20} /></span>
            <div>
              <h2 className="text-base font-bold text-textMain">Paper trading</h2>
              <p className="text-xs text-secondary">Started {day(account.createdAt)} with {money(account.startCash, 0)}{account.fee ? ` · ${money(account.fee)} per order` : ''} · cash {money(account.cash)}</p>
            </div>
          </div>
          <button type="button" onClick={() => { if (window.confirm('Reset the paper account? Positions, the journal, the scorecard and any replay will be erased.')) { update(() => undefined); try { localStorage.removeItem(REPLAY_KEY); } catch { /* ignore */ } } }} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-bold text-secondary hover:text-textMain"><RotateCcw size={13} />Reset</button>
        </div>
        <div role="tablist" aria-label="Paper trading" className="mt-4 grid grid-cols-2 gap-1 rounded-xl border border-border bg-background p-1 sm:flex sm:w-fit">
          {views.map(([id, label, Icon]) => <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)}
            className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold ${view === id ? 'bg-surface text-textMain shadow-sm ring-1 ring-border' : 'text-secondary hover:text-textMain'}`}><Icon size={14} className={view === id ? 'text-primary' : ''} />{label}</button>)}
        </div>
      </section>
      <div role="tabpanel" aria-label={views.find(v => v[0] === view)![1]}>
        {view === 'score' && <Scorecard account={account} onGo={setView} />}
        {view === 'replay' && <ReplayDesk account={account} update={update} defaultSymbol={defaultSymbol} />}
        {view === 'live' && <LiveDesk account={account} update={update} defaultSymbol={defaultSymbol} />}
        {view === 'journal' && <Journal account={account} />}
      </div>
    </div>
  );
};

export default PaperTradingTab;
