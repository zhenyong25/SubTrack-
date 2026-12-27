import React, { useCallback, useMemo, useState } from 'react';
import { ChevronsRight, Eye, EyeOff, Flag, Lightbulb, Play, StepForward } from 'lucide-react';
import { averageSeries } from '../../services/tickerTechnicalService';
import { atrSeries, bollingerSeries, macdSeries, rsiSeries } from '../../services/indicatorMath';
import { findPatterns, CANDLESTICK_PATTERNS } from '../../services/candlestickPatterns';
import { defaultParams, STRATEGIES, strategyTargets } from '../../services/backtestMath';
import { cursorIndex, endReplay, parseReplay, REPLAY_KEY, replaySummary, startReplay, step, type ReplayOrder, type ReplayState } from '../../services/paperReplay';
import type { Bar, PaperAccount, PaperClosed } from '../../services/paperTrading';
import { normalizeTickerSymbol } from '../../services/stockQuoteService';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { chartChrome, slotColor, Swatch, useDarkMode } from '../SeriesChart';
import { BOX, H3, LoadError, Loading, NOTE, NumberField, Segmented, Stat, money, pct, signedPct, tone } from '../learn/LearnKit';
import { Figures, Legend } from '../learn/LearnCharts';
import { loadDailyCandles, useDailyCandles } from '../learn/useDailyCandles';
import ReplayChart, { type Level, type Marker, type Overlay } from './ReplayChart';
import { EMPTY_TAGS, TradeTags, type Tags } from './TradeTags';

// Replay: trade real past charts one day at a time. A random past date (hidden by default) means
// you can't lean on what you remember happened; each trade lands in your scorecard as "replay".

// Session equity against simply holding the stock from the first replay day, on one $ axis.
const SessionCurve: React.FC<{ session: ReplayState; bars: readonly Bar[]; startIndex: number }> = ({ session, bars, startIndex }) => {
  const dark = useDarkMode();
  const chrome = chartChrome(dark);
  const you = slotColor(0, dark), hold = slotColor(1, dark);
  const base = bars[startIndex]?.close;
  const data = session.equity.map(s => {
    const k = cursorIndex({ cursorT: s.t }, bars);
    return { d: k - startIndex, you: s.equity, hold: base ? session.startCash * (bars[k].close / base) : undefined };
  });
  if (data.length < 2) return <p className={`${NOTE} self-center`}>Step forward a day or two and your session's value is drawn here against buy &amp; hold.</p>;
  return (
    <div>
      <Legend items={[['Your session', you], ['Buy & hold', hold]]} />
      <div className="mt-1 h-36"><ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
          <XAxis dataKey="d" type="number" domain={['dataMin', 'dataMax']} allowDecimals={false} tickFormatter={v => `Day ${v}`} minTickGap={30} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
          <YAxis width={56} domain={['auto', 'auto']} tickFormatter={v => money(Number(v), 0)} tick={{ fontSize: 10, fill: chrome.axis }} tickLine={false} axisLine={false} />
          <ReferenceLine y={session.startCash} stroke={chrome.zero} strokeDasharray="4 3" />
          <Tooltip cursor={{ stroke: chrome.axis, strokeDasharray: '3 3' }} content={({ active, payload }) => { const row = active ? payload?.[0]?.payload as typeof data[number] | undefined : undefined; return row ? <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg"><p className="mb-1 font-semibold text-textMain">Day {row.d}</p><p className="flex justify-between gap-4 text-textMain"><span className="inline-flex items-center gap-1.5"><Swatch color={you} />You</span><b className="tabular-nums">{money(row.you)}</b></p>{row.hold !== undefined && <p className="flex justify-between gap-4 text-textMain"><span className="inline-flex items-center gap-1.5"><Swatch color={hold} />Buy &amp; hold</span><b className="tabular-nums">{money(row.hold)}</b></p>}</div> : null; }} />
          <Line dataKey="hold" stroke={hold} strokeWidth={1.5} strokeDasharray="5 3" dot={false} isAnimationActive={false} />
          <Line dataKey="you" stroke={you} strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer></div>
    </div>
  );
};

const WINDOW = 90;
type Start = 'random' | '1' | '2' | '3';
const loadSaved = () => { try { return parseReplay(localStorage.getItem(REPLAY_KEY)); } catch { return undefined; } };
const persist = (s: ReplayState | undefined) => { try { if (s) localStorage.setItem(REPLAY_KEY, JSON.stringify(s)); else localStorage.removeItem(REPLAY_KEY); } catch { /* this visit only */ } };
const parseOptional = (text: string) => (text.trim() === '' ? undefined : Number(text));

const ReplayDesk: React.FC<{ account: PaperAccount; update: (fn: (a: PaperAccount | undefined) => PaperAccount | undefined) => void; defaultSymbol: string }> = ({ account, update, defaultSymbol }) => {
  const [session, setSessionState] = useState<ReplayState | undefined>(loadSaved);
  const setSession = useCallback((s: ReplayState | undefined) => { setSessionState(s); persist(s); }, []);
  const [input, setInput] = useState(defaultSymbol);
  const [start, setStart] = useState<Start>('random');
  const [blind, setBlind] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string>();

  const begin = async () => {
    const symbol = normalizeTickerSymbol(input);
    if (!symbol) return;
    setStarting(true); setError(undefined);
    try {
      const h = await loadDailyCandles(symbol, '5y');
      const n = h.candles.length;
      if (n < 320) throw new Error(`${symbol} has under ${Math.round(n / 252 * 10) / 10} years of history; replay needs at least about 1.3 years.`);
      // Leave 200 days behind the start (for the 200-day average) and at least 60 ahead.
      const lo = 200, hi = n - 60;
      const index = start === 'random' ? lo + Math.floor(Math.random() * (hi - lo)) : Math.max(lo, Math.min(hi, n - 252 * Number(start)));
      setSession(startReplay({ symbol, name: h.name ?? undefined, bars: h.candles, startIndex: index, cash: account.startCash, fee: account.fee, hidden: blind }));
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not load the history'); }
    finally { setStarting(false); }
  };

  if (!session) return (
    <section className={BOX} aria-labelledby="replay-start" data-replay-setup>
      <h3 id="replay-start" className={`${H3} flex items-center gap-2`}><Play size={16} className="text-primary" />Replay a real chart</h3>
      <p className={NOTE}>Practise on history before risking anything live. You see the chart up to one day, decide, then step forward a day at a time. Orders fill at the next day's open, so you can't trade on what you haven't seen yet.</p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="block text-xs text-secondary"><span className="font-semibold">Ticker</span>
          <input value={input} onChange={e => setInput(e.target.value)} placeholder="e.g. AAPL" className="mt-1 block w-36 rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm uppercase text-textMain" /></label>
        <div className="text-xs text-secondary"><span className="font-semibold">Start</span><div className="mt-1"><Segmented label="Start" value={start} onChange={setStart} options={[['random', 'Random date'], ['1', '1 year ago'], ['2', '2 years ago'], ['3', '3 years ago']]} /></div></div>
        <label className="flex items-center gap-2 pb-1.5 text-xs font-semibold text-secondary"><input type="checkbox" checked={blind} onChange={e => setBlind(e.target.checked)} className="accent-primary" />Hide dates (blind)</label>
      </div>
      <p className={`${NOTE} mt-2`}>Each session starts with {money(account.startCash, 0)}, separate from your live account. Its trades count toward your scorecard as practice.</p>
      {error && <p className="mt-2 text-xs text-red-600 dark:text-red-300">{error}</p>}
      <button type="button" disabled={starting} onClick={() => void begin()} className="mt-3 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">{starting ? 'Loading…' : 'Start replay'}</button>
    </section>
  );
  // This session's trades, from the saved account, so they survive a reload.
  const trades = account.closed.filter(c => c.mode === 'replay' && c.symbol === session.symbol && c.openedAt >= session.startT && c.closedAt <= session.cursorT);
  return <ReplaySession key={`${session.symbol}${session.startT}`} session={session} trades={trades} setSession={setSession} onClosed={closed => update(a => a && { ...a, closed: [...a.closed, ...closed] })} />;
};

const ReplaySession: React.FC<{ session: ReplayState; trades: PaperClosed[]; setSession: (s: ReplayState | undefined) => void; onClosed: (closed: PaperClosed[]) => void }> = ({ session, trades, setSession, onClosed }) => {
  const dark = useDarkMode();
  const { data, error, loading } = useDailyCandles(session.symbol, '5y');
  const [sma, setSma] = useState<Record<number, boolean>>({ 20: false, 50: true, 200: false });
  const [bands, setBands] = useState(false);
  const [paneKind, setPaneKind] = useState<'none' | 'rsi' | 'macd'>('rsi');
  const [hints, setHints] = useState(false);
  const [qty, setQty] = useState(1);
  const [stop, setStop] = useState('');
  const [target, setTarget] = useState('');
  const [tags, setTags] = useState<Tags>(EMPTY_TAGS);
  const [messages, setMessages] = useState<string[]>([]);
  const bars = data?.candles;

  // Every indicator at day i uses only days up to i, so computing them on the full history is
  // safe; only the visible slice (up to the cursor) is ever shown.
  const series = useMemo(() => {
    if (!bars) return undefined;
    const closes = bars.map(b => b.close);
    return {
      sma: Object.fromEntries([20, 50, 200].map(p => [p, averageSeries(closes, p, 'SMA')])) as Record<number, Array<number | null>>,
      bb: bollingerSeries(closes, 20, 2), rsi: rsiSeries(closes, 14), macd: macdSeries(closes), atr: atrSeries(bars, 14),
      rules: STRATEGIES.map(s => strategyTargets(s.id, defaultParams(s.id), bars)),
    };
  }, [bars]);

  if (loading) return <section className={BOX}><Loading what={`${session.hidden ? 'the chart' : session.symbol}`} /></section>;
  if (error || !bars || !series) return <section className={BOX}><LoadError error={error ?? 'No history'} /><button type="button" onClick={() => setSession(undefined)} className="mt-3 text-xs font-bold text-primary">Start a different replay</button></section>;

  const i = cursorIndex(session, bars);
  const from = Math.max(0, i - WINDOW + 1);
  const visible = bars.slice(from, i + 1);
  const startIndex = cursorIndex({ cursorT: session.startT }, bars);
  const labels = visible.map((b, k) => (session.hidden ? `Day ${from + k - startIndex >= 0 ? '+' : ''}${from + k - startIndex}` : new Date(b.timestamp).toLocaleDateString()));
  const today = bars[i];
  const pos = session.position;
  const sum = replaySummary(session, bars);
  const slice = (list: ReadonlyArray<number | null>): Array<number | null> => list.slice(from, i + 1);

  const overlays: Overlay[] = [
    ...([20, 50, 200] as const).filter(p => sma[p]).map((p, k) => ({ key: `sma${p}`, label: `SMA ${p}`, color: slotColor([1, 3, 6][[20, 50, 200].indexOf(p)] ?? k, dark), values: slice(series.sma[p]) })),
    ...(bands ? [{ key: 'bbm', label: 'BB middle', color: slotColor(2, dark), values: slice(series.bb.map(b => b.middle)), dashed: true }] : []),
  ];
  const markers: Marker[] = trades.flatMap(t => [{ t: t.openedAt, kind: 'buy' as const, label: `Bought ${t.qty} at ${t.entry.toFixed(2)}` }, { t: t.closedAt, kind: 'sell' as const, label: `Sold at ${t.exit.toFixed(2)} (${t.reason})` }])
    .concat(pos ? [{ t: pos.openedAt, kind: 'buy' as const, label: `Bought ${pos.qty} at ${pos.entry.toFixed(2)}` }] : [])
    .map(m => ({ index: visible.findIndex(b => b.timestamp === m.t), kind: m.kind, label: m.label })).filter(m => m.index >= 0);
  const levels: Level[] = pos ? [
    ...(pos.stop !== undefined ? [{ price: pos.stop, label: 'Stop', color: '#ef4444' }] : []),
    ...(pos.target !== undefined ? [{ price: pos.target, label: 'Target', color: '#10b981' }] : []),
    { price: pos.entry, label: 'Entry', color: slotColor(0, dark) },
  ] : [];
  const pane = paneKind === 'rsi' ? { label: 'RSI (14)', min: 0, max: 100, guides: [30, 70], lines: [{ key: 'rsi', label: 'RSI', color: slotColor(0, dark), values: slice(series.rsi) }] }
    : paneKind === 'macd' ? { label: 'MACD (12, 26, 9)', guides: [0], lines: [{ key: 'macd', label: 'MACD', color: slotColor(0, dark), values: slice(series.macd.map(p => p.macd)) }, { key: 'sig', label: 'Signal', color: slotColor(1, dark), values: slice(series.macd.map(p => p.signal)) }], bars: slice(series.macd.map(p => p.histogram)) }
      : undefined;

  const go = (days: number, order?: ReplayOrder) => {
    let s = session; const closed: PaperClosed[] = []; const notes: string[] = [];
    for (let k = 0; k < days; k++) {
      const r = step(s, bars, k === 0 ? order : undefined);
      s = r.state; closed.push(...r.closed); notes.push(...r.messages);
      if (s.ended || r.closed.length) break; // stop fast-forwarding when something happens
    }
    setSession(s); setMessages(notes);
    if (closed.length) onClosed(closed);
  };
  const stopN = parseOptional(stop), targetN = parseOptional(target);
  const equityNow = sum.equity;
  const riskNow = stopN !== undefined && stopN < today.close ? qty * (today.close - stopN) : undefined;
  const sizeByRisk = () => { if (stopN !== undefined && stopN < today.close) setQty(Math.max(0.001, Math.floor((equityNow * 0.01) / (today.close - stopN) * 1000) / 1000)); };
  const atr = series.atr[i];
  const finish = () => { const r = endReplay(session, bars); if (r.closed.length) onClosed(r.closed); setSession(r.state); };

  // What the lessons say about today, for learners who want a nudge.
  const hintText = (() => {
    const parts: string[] = [];
    const p = findPatterns(bars.slice(Math.max(0, i - 30), i + 1), CANDLESTICK_PATTERNS).filter(m => m.index === Math.min(i, 30));
    if (p.length) parts.push(`Candles: ${p.map(m => CANDLESTICK_PATTERNS.find(c => c.id === m.patternId)!.name).join(', ')} completed today.`);
    const r = series.rsi[i]; if (r !== null) parts.push(`RSI ${r.toFixed(0)}${r > 70 ? ' (overbought)' : r < 30 ? ' (oversold)' : ''}.`);
    const m = series.macd[i]; if (m.histogram !== null) parts.push(`MACD is ${m.histogram > 0 ? 'above' : 'below'} its signal${series.macd[i - 1]?.histogram !== null && Math.sign(series.macd[i - 1].histogram!) !== Math.sign(m.histogram) ? ' (crossed today)' : ''}.`);
    const b = series.bb[i]; if (b.percentB !== null) parts.push(`Bollinger %B ${b.percentB.toFixed(2)}.`);
    const s200 = series.sma[200][i]; if (s200 !== null) parts.push(`Price is ${today.close > s200 ? 'above' : 'below'} the 200-day average.`);
    parts.push(`${series.rules.filter(t => t[i] === 1).length} of ${STRATEGIES.length} quant rules are invested.`);
    if (atr !== null) parts.push(`ATR ${atr.toFixed(2)}: a 2-ATR stop would sit near ${(today.close - 2 * atr).toFixed(2)}.`);
    return parts.join(' ');
  })();
  const chip = (on: boolean) => `rounded-full border px-2.5 py-1 text-[11px] font-bold ${on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-secondary hover:text-textMain'}`;

  return (
    <div className="space-y-4" data-replay-session>
      <section className={BOX} aria-labelledby="replay-head">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 id="replay-head" className={H3}>Replay · {session.symbol}{session.name ? ` · ${session.name}` : ''}</h3>
            <p className={NOTE}>{session.hidden ? 'Dates hidden' : `Today in the replay: ${new Date(today.timestamp).toLocaleDateString()}`} · day {sum.days} of the session{session.ended ? ' · ended' : ''}</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[20, 50, 200].map(p => <button key={p} type="button" aria-pressed={!!sma[p]} onClick={() => setSma(s => ({ ...s, [p]: !s[p] }))} className={chip(!!sma[p])}>SMA {p}</button>)}
            <button type="button" aria-pressed={bands} onClick={() => setBands(b => !b)} className={chip(bands)}>Bollinger</button>
            <Segmented label="Lower pane" value={paneKind} onChange={setPaneKind} options={[['rsi', 'RSI'], ['macd', 'MACD'], ['none', 'None']]} />
          </div>
        </div>
        <div className="mt-3">
          <ReplayChart bars={visible} labels={labels} overlays={overlays} band={bands ? { upper: slice(series.bb.map(b => b.upper)), lower: slice(series.bb.map(b => b.lower)), color: slotColor(2, dark) } : undefined} markers={markers} levels={levels} pane={pane} />
        </div>
        <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1fr)_16rem]" data-replay-stats>
          <SessionCurve session={session} bars={bars} startIndex={startIndex} />
          <Figures className="self-start lg:grid-cols-2">
            <Stat label="Session equity" value={money(sum.equity)} note={<span className={tone(sum.ret)}>{signedPct(sum.ret)}</span>} />
            <Stat label="Buy & hold" value={signedPct(sum.buyHold)} note="same days" />
            <Stat label="Last close" value={money(today.close)} note={atr !== null ? `ATR ${atr.toFixed(2)}` : undefined} />
            <Stat label="Trades" value={trades.length} note={trades.length ? `${trades.filter(t => t.pnl > 0).length} won` : 'this session'} />
          </Figures>
        </div>
        {messages.length > 0 && <div className="mt-3 space-y-1 rounded-xl bg-primary/5 p-3 text-xs text-textMain ring-1 ring-primary/15" role="status">{messages.map(m => <p key={m}>{m}</p>)}</div>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" disabled={session.ended} onClick={() => go(1)} className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"><StepForward size={13} />Next day</button>
          <button type="button" disabled={session.ended} onClick={() => go(5)} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-bold text-textMain disabled:opacity-50"><ChevronsRight size={13} />5 days</button>
          <button type="button" disabled={session.ended} onClick={() => go(20)} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-bold text-textMain disabled:opacity-50"><ChevronsRight size={13} />20 days</button>
          <button type="button" onClick={() => setHints(h => !h)} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-bold text-secondary hover:text-textMain">{hints ? <EyeOff size={13} /> : <Lightbulb size={13} />}{hints ? 'Hide hints' : 'Show hints'}</button>
          {!session.ended ? <button type="button" onClick={finish} className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-bold text-secondary hover:text-textMain"><Flag size={13} />End session</button>
            : <button type="button" onClick={() => setSession(undefined)} className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-white"><Eye size={13} />New replay</button>}
        </div>
        <p className={`${NOTE} mt-1`}>Fast-forward stops early when a trade closes.</p>
        {hints && <p className="mt-3 rounded-xl bg-background p-3 text-xs leading-relaxed text-textMain" data-replay-hints><b>What the lessons see today:</b> {hintText}</p>}
        {session.ended && <p className="mt-3 rounded-xl bg-background p-3 text-xs text-textMain" data-replay-summary><b>Session over{session.hidden ? ` (it started ${new Date(session.startT).toLocaleDateString()})` : ''}.</b> You {sum.ret >= (sum.buyHold ?? 0) ? 'beat' : 'trailed'} buy-and-hold: {signedPct(sum.ret)} vs {signedPct(sum.buyHold)} over {sum.days} trading days, with {trades.length} trade{trades.length === 1 ? '' : 's'}. They're in your scorecard and journal as replay trades.</p>}
      </section>

      {!session.ended && <section className={BOX} aria-labelledby="replay-order" data-replay-order>
        {pos ? <>
          <h3 id="replay-order" className={H3}>Your position</h3>
          <Figures className="mt-2">
            <Stat label="Shares" value={pos.qty.toLocaleString()} note={`bought at ${money(pos.entry)}`} />
            <Stat label="Open P/L" value={<span className={tone(today.close - pos.entry)}>{money(pos.qty * (today.close - pos.entry))}</span>} note={signedPct(today.close / pos.entry - 1)} />
            <Stat label="Stop" value={pos.stop !== undefined ? money(pos.stop) : '—'} />
            <Stat label="Target" value={pos.target !== undefined ? money(pos.target) : '—'} />
          </Figures>
          <button type="button" onClick={() => go(1, { type: 'sell' })} className="mt-3 rounded-lg bg-red-600 px-4 py-2 text-xs font-bold text-white">Sell at the next open</button>
        </> : <>
          <h3 id="replay-order" className={H3}>Place a trade</h3>
          <p className={NOTE}>Decide on today's close. The order fills at the next day's open; if the price gaps past your stop or target there, the order is cancelled.</p>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <NumberField label="Shares" value={qty} onChange={v => setQty(Math.max(0, Math.round(v * 1000) / 1000))} min={0} step={0.001} />
            <label className="block text-xs text-secondary"><span className="font-semibold">Stop loss</span><input type="number" step="0.01" value={stop} onChange={e => setStop(e.target.value)} placeholder={atr !== null ? (today.close - 2 * atr).toFixed(2) : 'optional'} className="mt-1 w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm tabular-nums text-textMain" /></label>
            <label className="block text-xs text-secondary"><span className="font-semibold">Target</span><input type="number" step="0.01" value={target} onChange={e => setTarget(e.target.value)} placeholder="optional" className="mt-1 w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm tabular-nums text-textMain" /></label>
            <div className="self-end"><button type="button" disabled={riskNow === undefined} onClick={sizeByRisk} className="w-full rounded-lg border border-border px-2.5 py-1.5 text-xs font-bold text-textMain disabled:opacity-50">Size to 1% risk</button></div>
          </div>
          <div className="mt-3"><TradeTags value={tags} onChange={setTags} /></div>
          <p className={`${NOTE} mt-2`}>About {money(qty * today.close)} at today's close{riskNow !== undefined ? `, risking ${money(riskNow)} (${pct(riskNow / equityNow, 2)} of the session's equity)` : ', with no stop'}.</p>
          <button type="button" disabled={!(qty > 0) || (stopN !== undefined && stopN >= today.close) || (targetN !== undefined && targetN <= today.close)}
            onClick={() => { go(1, { type: 'buy', qty, stop: stopN, target: targetN, method: tags.method, setup: tags.setup, note: tags.note }); setStop(''); setTarget(''); setTags(EMPTY_TAGS); }}
            className="mt-3 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">Buy at the next open</button>
        </>}
      </section>}
    </div>
  );
};

export default ReplayDesk;
