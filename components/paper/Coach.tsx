import React, { useMemo, useState } from 'react';
import { Bot } from 'lucide-react';
import { averageSeries } from '../../services/tickerTechnicalService';
import { atrSeries, rsiSeries } from '../../services/indicatorMath';
import { defaultParams, latestSignal, runStrategy, STRATEGIES } from '../../services/backtestMath';
import { tradePlan } from '../../services/paperTrading';
import { BOX, H3, LoadError, Loading, NOTE, Slider, Stat, money, pct, signedPct, tone } from '../learn/LearnKit';
import { Figures, HBars, Legend, PlanLadder, ShowTable } from '../learn/LearnCharts';
import { slotColor, useDarkMode } from '../SeriesChart';
import { useDailyCandles } from '../learn/useDailyCandles';

// The strategy coach: runs the six rules from Learn → Quant on five years of a ticker, says where
// each stands today, and drafts a plan sized to your risk. A rules-based read for practice.

const day = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export interface Draft { qty: number; stop: number; target: number; strategy: string }

const Coach: React.FC<{ symbol: string; price?: number; equity: number; cash: number; fee: number; onUse: (draft: Draft) => void }> = ({ symbol, price, equity, cash, fee, onUse }) => {
  const { data, error, loading } = useDailyCandles(symbol, '5y');
  const dark = useDarkMode();
  const investedColor = slotColor(0, dark), cashColor = dark ? '#64748b' : '#94a3b8';
  const [riskPct, setRiskPct] = useState(1);
  const [atrMult, setAtrMult] = useState(2);
  const [reward, setReward] = useState(2);
  const read = useMemo(() => {
    const candles = data?.candles;
    if (!candles || candles.length < 260) return undefined;
    const closes = candles.map(c => c.close);
    const rows = STRATEGIES.map(s => {
      const { targets, result } = runStrategy(s.id, defaultParams(s.id), candles);
      return { s, signal: latestSignal(targets, candles)!, stats: result.stats, bench: result.bench };
    });
    const last = closes[closes.length - 1];
    const sma200 = averageSeries(closes, 200, 'SMA').at(-1) ?? null;
    const rsi = rsiSeries(closes, 14).at(-1) ?? null;
    const atr = atrSeries(candles, 14).at(-1) ?? null;
    const yearAgo = closes[closes.length - 253];
    return { rows, last, sma200, rsi, atr, momentum: yearAgo ? last / yearAgo - 1 : undefined, invested: rows.filter(r => r.signal.invested).length };
  }, [data]);
  const entry = price ?? read?.last;
  const plan = read?.atr && entry ? tradePlan({ price: entry, atr: read.atr, equity, cash, riskPct, atrMult, reward, fee }) : undefined;

  return (
    <section className={BOX} aria-labelledby="coach" data-strategy-coach>
      <h3 id="coach" className={`${H3} flex items-center gap-2`}><Bot size={16} className="text-primary" />Strategy coach: {symbol}</h3>
      <p className={NOTE}>Runs the six rules from Learn → Quant on five years of {symbol}, shows where each stands today, and drafts a plan sized to your risk. It's a rules-based read for practice, not advice.</p>
      {loading ? <Loading what={`${symbol} history`} /> : error ? <LoadError error={error} /> : !read ? <p className={`${NOTE} mt-3`}>Needs at least a year of daily history.</p> : <>
        <p className="mt-3 text-xs font-bold text-textMain">Each rule's yearly growth over 5 years, and where it stands today</p>
        <Legend items={[['Invested today', investedColor], ['In cash today', cashColor]]} />
        <HBars id="coach-cagr" labelWidth={150} format={v => signedPct(v, 0)} series={[{ key: 'cagr', label: 'CAGR', color: investedColor }]}
          colorOf={row => (row.invested ? investedColor : cashColor)}
          reference={{ value: read.rows[0].bench.cagr ?? 0, label: `Buy & hold ${signedPct(read.rows[0].bench.cagr, 0)}` }}
          rows={read.rows.map(({ s, signal, stats }) => ({ label: s.name, cagr: stats.cagr ?? 0, invested: signal.invested, tip: <>{signal.invested ? 'Invested' : 'In cash'}{signal.changedToday ? ' (new today)' : signal.since ? ` since ${day(signal.since)}` : ''} · Sharpe {stats.sharpe === undefined ? '—' : stats.sharpe.toFixed(2)} · worst fall {pct(stats.maxDrawdown, 0)}</> }))} />
        <ShowTable>
          <table className="w-full min-w-[30rem] text-xs" data-coach-table>
            <thead><tr className="border-b border-border text-left text-[10px] uppercase tracking-wide text-secondary"><th className="py-1.5 font-bold">Rule</th><th className="font-bold">Today</th><th className="text-right font-bold">CAGR</th><th className="text-right font-bold">Sharpe</th><th className="text-right font-bold">Max DD</th></tr></thead>
            <tbody>{read.rows.map(({ s, signal, stats }) => (
              <tr key={s.id} className="border-b border-border/60 last:border-0">
                <td className="py-1.5 text-textMain">{s.name}<span className="block text-[10px] text-secondary">{s.family}</span></td>
                <td className="text-textMain"><b className={signal.invested ? 'text-emerald-700 dark:text-emerald-300' : 'text-secondary'}>{signal.invested ? 'Invested' : 'In cash'}</b>{signal.changedToday ? <span className="ml-1 rounded bg-primary/10 px-1 text-[10px] font-bold text-primary">new today</span> : signal.since ? <span className="block text-[10px] text-secondary">since {day(signal.since)}</span> : null}</td>
                <td className="text-right tabular-nums text-textMain">{signedPct(stats.cagr)}</td>
                <td className="text-right tabular-nums text-textMain">{stats.sharpe === undefined ? '—' : stats.sharpe.toFixed(2)}</td>
                <td className="text-right tabular-nums text-textMain">{pct(stats.maxDrawdown, 0)}</td>
              </tr>))}
              <tr><td className="py-1.5 text-secondary">Buy & hold</td><td /><td className="text-right tabular-nums text-secondary">{signedPct(read.rows[0].bench.cagr)}</td><td className="text-right tabular-nums text-secondary">{read.rows[0].bench.sharpe?.toFixed(2) ?? '—'}</td><td className="text-right tabular-nums text-secondary">{pct(read.rows[0].bench.maxDrawdown, 0)}</td></tr>
            </tbody>
          </table>
        </ShowTable>
        <p className="mt-3 rounded-xl bg-background p-3 text-xs leading-relaxed text-textMain" data-coach-read>
          <b>{read.invested} of {STRATEGIES.length} rules are invested.</b>{' '}
          {read.sma200 !== null && <>The price is {read.last > read.sma200 ? 'above' : 'below'} its 200-day average ({read.last > read.sma200 ? 'long-term uptrend' : 'long-term downtrend'}). </>}
          {read.momentum !== undefined && <>Over the past year it's {signedPct(read.momentum)}. </>}
          {read.rsi !== null && <>RSI(14) is {read.rsi.toFixed(0)}{read.rsi > 70 ? ', overbought after a strong run' : read.rsi < 30 ? ', oversold after a sharp fall' : ''}. </>}
          {read.invested >= 4 ? 'Most trend and momentum rules agree: a rules-based trader would look for a long entry, with a stop.' : read.invested <= 1 ? 'Most rules are in cash: a rules-based trader would wait.' : 'The rules are split: no clear edge either way. Waiting, or trading smaller, is reasonable.'}
        </p>
        {plan && <>
          <p className="mt-4 text-xs font-bold text-textMain">Draft plan</p>
          <div className="mt-2 grid gap-3 sm:grid-cols-3">
            <Slider label="Risk per trade" value={riskPct} min={0.25} max={3} step={0.25} onChange={setRiskPct} format={v => `${v}% of equity`} />
            <Slider label="Stop distance" value={atrMult} min={1} max={4} step={0.5} onChange={setAtrMult} format={v => `${v} × ATR`} />
            <Slider label="Target" value={reward} min={1} max={5} step={0.5} onChange={setReward} format={v => `${v}R`} />
          </div>
          <PlanLadder entry={plan.entry} stop={plan.stop} target={plan.target} risk={plan.risk} reward={plan.risk * reward} unit="$" />
          <Figures className="mt-2">
            <Stat label="Buy" value={`${plan.shares.toLocaleString()} sh`} note={`≈ ${money(plan.positionValue, 0)} at ${money(plan.entry)}`} />
            <Stat label="Stop" value={money(plan.stop)} note={`${atrMult} × ATR ${money(read.atr!)} below`} />
            <Stat label="Target" value={money(plan.target)} note={`${reward}R above`} />
            <Stat label="Risk if stopped" value={<span className={tone(-1)}>{money(-plan.risk, 0)}</span>} note={`${pct(plan.risk / equity, 2)} of equity`} />
          </Figures>
          {plan.cappedByCash && <p className={`${NOTE} mt-1`}>Capped by your cash: the risk budget would allow more shares.</p>}
          {plan.fractional && <p className={`${NOTE} mt-1`}>Fractional shares: whole shares would risk more than {riskPct}% of a {money(equity, 0)} account. Most brokers now sell fractions.</p>}
          <button type="button" disabled={!(plan.shares > 0)} onClick={() => onUse({ qty: plan.shares, stop: +plan.stop.toFixed(2), target: +plan.target.toFixed(2), strategy: `Coach: ${read.invested}/${STRATEGIES.length} rules invested` })}
            className="mt-3 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">Put this plan on the ticket</button>
        </>}
      </>}
    </section>
  );
};


export default Coach;
