import React, { useMemo, useState } from 'react';
import { Area, CartesianGrid, ComposedChart, Line, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { atrSeries, bollingerSeries, signalOutcomes, type Cross } from '../../services/indicatorMath';
import { chartChrome, slotColor, Swatch, useDarkMode } from '../SeriesChart';
import { BOX, H3, LoadError, Loading, NOTE, Segmented, Slider, Stat, TickerForm, money, pct, signedPct } from './LearnKit';
import { useDailyCandles } from './useDailyCandles';
import { OutcomeDots } from './LearnCharts';

// Bollinger Bands on a year of real daily closes: the bands, %B, bandwidth (squeezes), ATR, and
// what the price did after each close outside the bands.

const date = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

const BollingerLab: React.FC<{ defaultSymbol: string }> = ({ defaultSymbol }) => {
  const dark = useDarkMode();
  const chrome = chartChrome(dark);
  const [symbol, setSymbol] = useState(defaultSymbol);
  const [period, setPeriod] = useState(20);
  const [k, setK] = useState(2);
  const [horizon, setHorizon] = useState<'5' | '10' | '20'>('10');
  const { data, error, loading, stale } = useDailyCandles(symbol, '2y');
  const history = data ?? stale;

  const view = useMemo(() => {
    const all = history?.candles;
    if (!all || all.length < period + 30) return undefined;
    const closes = all.map(c => c.close);
    const bands = bollingerSeries(closes, period, k);
    const atr = atrSeries(all, 14);
    // Show the last year; the year before only warms up the indicators and the squeeze baseline.
    const from = Math.max(period - 1, all.length - 252);
    const rows = all.slice(from).map((c, j) => {
      const i = from + j, b = bands[i];
      return { t: c.timestamp, close: c.close, middle: b.middle, upper: b.upper, lower: b.lower, band: b.lower !== null ? [b.lower, b.upper] as [number, number] : null, percentB: b.percentB, bandwidth: b.bandwidth, atr: atr[i] };
    });
    // A squeeze: bandwidth at its lowest in the previous 120 sessions.
    const widths = bands.map(b => b.bandwidth);
    const squeeze = new Set<number>();
    rows.forEach((row, j) => {
      const i = from + j, prior = widths.slice(Math.max(0, i - 120), i).filter((w): w is number => w !== null);
      if (row.bandwidth !== null && prior.length >= 60 && row.bandwidth <= Math.min(...prior)) squeeze.add(row.t);
    });
    // Closes outside the bands, counted once per excursion (the first day out).
    const events: Cross[] = [];
    for (let i = from; i < all.length; i++) {
      const b = bands[i], p = bands[i - 1];
      if (b.lower === null || p.lower === null) continue;
      if (closes[i] < b.lower && !(closes[i - 1] < p.lower!)) events.push({ index: i, kind: 'bullish' });
      if (closes[i] > b.upper! && !(closes[i - 1] > p.upper!)) events.push({ index: i, kind: 'bearish' });
    }
    const outcomes = signalOutcomes(events, closes, Number(horizon));
    // "Did it snap back?": after a close below the lower band, was the price higher N days later;
    // after one above the upper band, was it lower. That's the mean-reversion reading.
    const last = rows[rows.length - 1];
    return { rows, squeeze, events: events.map(e => ({ ...e, t: all[e.index].timestamp, close: closes[e.index] })), outcomes, last };
  }, [history, period, k, horizon]);

  const axis = { tick: { fontSize: 10, fill: chrome.axis }, tickLine: false, axisLine: false } as const;
  const priceColor = slotColor(0, dark), midColor = slotColor(1, dark), bandColor = slotColor(2, dark);
  const below = slotColor(6, dark), above = slotColor(7, dark); // markers: distinct from the teal bands
  type Row = NonNullable<typeof view>['rows'][number];
  const tip = ({ active, payload }: { active?: boolean; payload?: Array<{ payload: Row }> }) => {
    const row = active ? payload?.[0]?.payload : undefined;
    if (!row) return null;
    const lines: Array<[string, number | null, (v: number) => string]> = [['Close', row.close, v => v.toFixed(2)], ['Upper band', row.upper, v => v.toFixed(2)], [`SMA ${period}`, row.middle, v => v.toFixed(2)], ['Lower band', row.lower, v => v.toFixed(2)], ['%B', row.percentB, v => v.toFixed(2)], ['Bandwidth', row.bandwidth, v => pct(v, 1)], ['ATR 14', row.atr, v => v.toFixed(2)]];
    return <div className="min-w-[170px] rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-semibold text-secondary">{new Date(row.t).toLocaleDateString()}</p>
      {lines.map(([label, value, f]) => <p key={label} className="flex justify-between gap-4"><span className="text-textMain">{label}</span><span className="tabular-nums text-textMain">{value === null || value === undefined ? '—' : f(value)}</span></p>)}
      {view?.squeeze.has(row.t) && <p className="mt-1 font-bold text-textMain">Squeeze: narrowest bands in 6 months</p>}
    </div>;
  };

  const reading = view && (() => {
    const { last } = view;
    const parts: string[] = [];
    if (last.percentB !== null) parts.push(`%B is ${last.percentB.toFixed(2)}: the close is ${last.percentB > 1 ? 'above the upper band (a strong push; in a trend this can continue)' : last.percentB < 0 ? 'below the lower band (stretched to the downside)' : last.percentB > 0.8 ? 'near the upper band' : last.percentB < 0.2 ? 'near the lower band' : 'inside the bands, near the middle'}.`);
    if (last.bandwidth !== null) parts.push(`The bands are ${pct(last.bandwidth, 1)} of the price wide${view.squeeze.has(last.t) ? ', the narrowest in six months: a squeeze. Quiet spells like this often come before a big move, in either direction' : ''}.`);
    if (last.atr !== null && last.atr !== undefined) parts.push(`ATR(14) is ${money(last.atr)} (${pct(last.atr / last.close, 1)} of the price), so a stop 2 ATRs away sits about ${money(2 * last.atr)} from here.`);
    return parts.join(' ');
  })();

  return (
    <section className={BOX} aria-labelledby="bb-lab" data-bollinger-lab>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="bb-lab" className={H3}>Bollinger Bands & ATR lab</h3>
          <p className={NOTE}>A year of real daily closes. Widen or narrow the bands and see how often price escapes them.</p>
        </div>
        <TickerForm initial={defaultSymbol} onSubmit={setSymbol} />
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Slider label="Period (days)" value={period} min={10} max={50} onChange={setPeriod} />
        <Slider label="Band width" value={k} min={1} max={3} step={0.25} onChange={setK} format={v => `${v} σ`} />
      </div>

      {loading && !view ? <Loading what={symbol} /> : error ? <LoadError error={error} /> : !view ? <LoadError error="Not enough history for these settings." /> : <>
        <p className="mt-4 text-xs font-bold text-textMain">{symbol}{history?.name ? ` · ${history.name}` : ''}</p>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-textMain">
          <span className="inline-flex items-center gap-1.5"><Swatch color={priceColor} />Close</span>
          <span className="inline-flex items-center gap-1.5"><Swatch color={midColor} />SMA {period} (middle)</span>
          <span className="inline-flex items-center gap-1.5"><Swatch color={bandColor} />Bands ±{k} σ</span>
          <span className="inline-flex items-center gap-1.5"><Swatch color={below} />close below / <Swatch color={above} />above the bands</span>
        </div>
        <div className="mt-1 h-60"><ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={view.rows} syncId="learn-bb" margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
            <XAxis dataKey="t" tickFormatter={date} minTickGap={40} {...axis} />
            <YAxis width={52} domain={['auto', 'auto']} tickFormatter={v => Number(v).toLocaleString(undefined, { maximumFractionDigits: 0 })} {...axis} />
            <Tooltip content={tip} cursor={{ stroke: chrome.axis, strokeDasharray: '3 3' }} />
            <Area dataKey="band" stroke="none" fill={bandColor} fillOpacity={0.12} isAnimationActive={false} />
            <Line dataKey="upper" stroke={bandColor} strokeWidth={1.25} dot={false} isAnimationActive={false} />
            <Line dataKey="lower" stroke={bandColor} strokeWidth={1.25} dot={false} isAnimationActive={false} />
            <Line dataKey="middle" stroke={midColor} strokeWidth={1.25} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
            <Line dataKey="close" stroke={priceColor} strokeWidth={2} dot={false} isAnimationActive={false} />
            {view.events.map(e => <ReferenceDot key={e.index} x={e.t} y={e.close} r={4} fill={e.kind === 'bullish' ? below : above} stroke={chrome.surface} strokeWidth={2} />)}
          </ComposedChart>
        </ResponsiveContainer></div>

        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <div>
            <p className="text-xs font-bold text-textMain">%B <span className="font-normal text-secondary">· 1 = upper band, 0 = lower band</span></p>
            <div className="mt-1 h-28"><ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={view.rows} syncId="learn-bb" margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
                <XAxis dataKey="t" tickFormatter={date} minTickGap={40} {...axis} />
                <YAxis width={40} ticks={[0, 0.5, 1]} domain={[(min: number) => Math.min(-0.2, min), (max: number) => Math.max(1.2, max)]} tickFormatter={v => Number(v).toFixed(1)} {...axis} />
                <ReferenceLine y={1} stroke={chrome.axis} strokeDasharray="4 3" />
                <ReferenceLine y={0} stroke={chrome.axis} strokeDasharray="4 3" />
                <Tooltip content={tip} cursor={{ stroke: chrome.axis, strokeDasharray: '3 3' }} />
                <Line dataKey="percentB" stroke={priceColor} strokeWidth={1.5} dot={false} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer></div>
          </div>
          <div>
            <p className="text-xs font-bold text-textMain">Bandwidth <span className="font-normal text-secondary">· dots mark squeezes</span></p>
            <div className="mt-1 h-28"><ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={view.rows} syncId="learn-bb" margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={chrome.grid} strokeOpacity={0.6} vertical={false} />
                <XAxis dataKey="t" tickFormatter={date} minTickGap={40} {...axis} />
                <YAxis width={40} domain={[0, 'auto']} tickFormatter={v => `${Math.round(Number(v) * 100)}%`} {...axis} />
                <Tooltip content={tip} cursor={{ stroke: chrome.axis, strokeDasharray: '3 3' }} />
                <Line dataKey="bandwidth" stroke={priceColor} strokeWidth={1.5} dot={false} isAnimationActive={false} />
                {view.rows.filter(r => view.squeeze.has(r.t)).map(r => <ReferenceDot key={r.t} x={r.t} y={r.bandwidth!} r={3} fill={midColor} stroke={chrome.surface} strokeWidth={1.5} />)}
              </ComposedChart>
            </ResponsiveContainer></div>
          </div>
        </div>

        {reading && <p className="mt-3 rounded-xl bg-background p-3 text-xs text-textMain"><b>Reading today:</b> {reading}</p>}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold text-textMain">After a close outside the bands, did {symbol} snap back?</p>
          <Segmented label="Look ahead" value={horizon} onChange={setHorizon} options={[['5', '5 days'], ['10', '10 days'], ['20', '20 days']]} />
        </div>
        <p className="mt-2 text-xs text-textMain">{view.outcomes.bullish.count ? <>After a close below the lower band, the price was higher {horizon} days later <b>{view.outcomes.bullish.worked} of {view.outcomes.bullish.count}</b> times. </> : ''}{view.outcomes.bearish.count ? <>After one above the upper band, it was lower <b>{view.outcomes.bearish.worked} of {view.outcomes.bearish.count}</b> times.</> : ''}</p>
        <OutcomeDots id="bollinger" xLabel={`Move over ${horizon} days`} format={v => signedPct(v, 0)} groups={(['bullish', 'bearish'] as const).map(kind => ({
          label: kind === 'bullish' ? 'Below lower band' : 'Above upper band', color: kind === 'bullish' ? below : above,
          points: view.outcomes.outcomes.filter(o => o.kind === kind && o.change !== undefined).map(o => ({ value: o.change!, note: new Date(history!.candles[o.index].timestamp).toLocaleDateString() })),
        }))} />
        <p className={`${NOTE} mt-2`}>Each excursion is counted once, on its first day outside. If closes above the upper band mostly kept rising, this stock trended ("walking the band") and fading it would have lost money.</p>
      </>}
    </section>
  );
};

export default BollingerLab;
