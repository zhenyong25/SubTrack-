import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Loader2, X } from 'lucide-react';
import { fetchStockInsights, type StockInsights } from '../services/stockInsightsService';
import { incomeIdeas, kellyLeverage, leverageBacktest, leverageScenarios, type IncomeIdea, type RiskMetrics } from '../services/marketResearchMath';
import { fetchOptionChain, pickExpiration, type ResearchSettings, type StockOptionChain } from '../services/marketResearchService';
import { INPUT_CLASS, Panel, Stat } from './tradeUi';
import { RISK_BADGE, type ResearchRow } from './MarketResearchPanel';

const signed = (value: number | undefined | null, digits = 1) =>
  value === undefined || value === null || !Number.isFinite(value) ? '—' : `${value > 0 ? '+' : ''}${(value * 100).toFixed(digits)}%`;
const plain = (value: number | undefined | null, digits = 1) =>
  value === undefined || value === null || !Number.isFinite(value) ? '—' : `${(value * 100).toFixed(digits)}%`;
const money = (value: number, currency?: string | null) =>
  `${value < 0 ? '-' : ''}${Math.abs(value).toLocaleString(undefined, { maximumFractionDigits: 0 })}${currency ? ` ${currency}` : ''}`;
const tone = (value: number | undefined | null) => (value === undefined || value === null ? 'text-secondary' : value > 0 ? 'text-emerald-500' : value < 0 ? 'text-red-500' : 'text-textMain');

interface Props {
  row: ResearchRow;
  settings: ResearchSettings;
  onSettings: (settings: ResearchSettings) => void;
  onClose: () => void;
}

const ResearchDeepDive: React.FC<Props> = ({ row, settings, onSettings, onClose }) => {
  const m = row.metrics!;
  const [insights, setInsights] = useState<StockInsights | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchStockInsights(row.symbol, controller.signal).then(setInsights).catch(() => setInsights(null));
    return () => controller.abort();
  }, [row.symbol]);

  const targetUpside = insights?.analysts?.targetMean && m.price > 0 ? insights.analysts.targetMean / m.price - 1 : undefined;
  const dividendYield = insights?.stats?.dividendYield ?? undefined;

  return (
    <Panel
      eyebrow={`Deep dive · beta vs ${row.benchmark}`}
      title={`${row.symbol}${row.name ? ` · ${row.name}` : ''}`}
      action={<button type="button" onClick={onClose} aria-label="Close deep dive" className="rounded-lg border border-border p-1.5 text-secondary hover:text-textMain"><X size={16} /></button>}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${RISK_BADGE[m.riskLevel]}`}>{m.riskLevel} risk</span>
        <span className="text-secondary">Price {m.price.toLocaleString(undefined, { maximumFractionDigits: 2 })} {row.currency || ''} · {m.years.toFixed(1)} years of data</span>
      </div>
      <p className="mt-3 text-sm text-textMain">{verdict(m)}</p>

      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Expected return (1 yr)" value={plain(m.expectedReturn)} note={m.range1y ? `Likely range ${signed(m.range1y.low, 0)} to ${signed(m.range1y.high, 0)}` : undefined} />
        <Stat label="Chance of a losing year" value={plain(m.lossProbability1y, 0)} tone={(m.lossProbability1y ?? 0) > 0.4 ? 'text-red-500' : 'text-textMain'} note="From expected return and volatility" />
        <Stat label="Beta / Alpha" value={`${m.beta?.toFixed(2) ?? '—'} / ${signed(m.alpha)}`} tone={tone(m.alpha)} note={m.correlation !== undefined ? `Correlation with the index ${m.correlation.toFixed(2)}` : 'No benchmark data'} />
        <Stat label="Sharpe / Sortino" value={`${m.sharpe?.toFixed(2) ?? '—'} / ${m.sortino?.toFixed(2) ?? '—'}`} note="Above 1 is good, above 2 is rare" />
        <Stat label="Volatility" value={plain(m.volatility, 0)} note={`Downside only ${plain(m.downsideVol, 0)}`} />
        <Stat label="Worst drop (2 yrs)" value={plain(m.maxDrawdown, 0)} tone="text-red-500" note={`Now ${plain(-m.drawdownNow, 0)} below its high`} />
        <Stat label="Bad day (1 in 20)" value={plain(m.var95)} tone="text-red-500" note={`${money(settings.capital * m.var95, row.currency)} on ${money(settings.capital, row.currency)} · worse days average ${plain(m.cvar95)}`} />
        <Stat label="Momentum (12-1 mo)" value={signed(m.momentum)} tone={tone(m.momentum)} note={m.aboveMa200 === undefined ? undefined : m.aboveMa200 ? 'Above its 200-day average' : 'Below its 200-day average'} />
      </div>

      <h4 className="mt-6 text-sm font-extrabold text-textMain">Expected return - three lenses</h4>
      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Lens title="Risk model (CAPM)" value={plain(m.expectedReturn)} note={`${plain(settings.riskFree)} cash + beta ${(m.beta ?? 0).toFixed(2)} × ${plain(settings.marketPremium)} market premium. What you should demand for the risk.`} />
        <Lens title="Past 2 years, compounded" value={signed(m.cagr)} tone={tone(m.cagr)} note="What it actually did. Strong past runs rarely repeat at the same pace." />
        <Lens title="Analysts' 12-month target" value={targetUpside === undefined ? (insights ? 'No target' : 'Loading…') : signed(targetUpside + (dividendYield ?? 0))}
          tone={tone(targetUpside)} note={targetUpside === undefined ? 'Usually only for individual stocks, not ETFs.'
            : `${signed(targetUpside)} to the ${insights!.analysts!.targetMean!.toFixed(2)} average target${dividendYield ? ` + ${plain(dividendYield)} dividend` : ''}${insights!.analysts!.count ? `, ${insights!.analysts!.count} analysts` : ''}. Analysts lean optimistic.`} />
      </div>
      <p className="mt-2 text-[11px] text-secondary">
        Expected return on {money(settings.capital, row.currency)}: about {money(settings.capital * (m.expectedReturn ?? 0), row.currency)} a year by the risk model,
        with a one-in-six chance of doing worse than {money(settings.capital * (m.range1y?.low ?? 0), row.currency)}.
      </p>

      <LeverageSection row={row} settings={settings} onSettings={onSettings} />
      <OptionsSection row={row} settings={settings} />
    </Panel>
  );
};

const Lens: React.FC<{ title: string; value: string; note: string; tone?: string }> = ({ title, value, note, tone: t = 'text-textMain' }) => (
  <div className="rounded-2xl border border-border bg-background p-4">
    <p className="text-[10px] font-bold uppercase tracking-wider text-secondary">{title}</p>
    <p className={`mt-1 text-lg font-extrabold tabular-nums ${t}`}>{value}</p>
    <p className="mt-1 text-[11px] text-secondary">{note}</p>
  </div>
);

function verdict(m: RiskMetrics): string {
  const parts: string[] = [];
  parts.push(m.riskLevel === 'Low' ? 'A lower-risk holding: it moves gently and its past drops were shallow.'
    : m.riskLevel === 'High' ? 'A high-risk holding: expect big swings, and past falls were deep.'
      : 'A middle-of-the-road risk profile.');
  if (m.beta !== undefined) parts.push(m.beta < 0.6 ? `It barely follows the index (beta ${m.beta.toFixed(2)}), which makes it a diversifier.`
    : m.beta > 1.3 ? `It amplifies index moves (beta ${m.beta.toFixed(2)}): it tends to rise more in rallies and fall more in selloffs.`
      : `It moves roughly with the index (beta ${m.beta.toFixed(2)}).`);
  if (m.alpha !== undefined) parts.push(m.alpha > 0.05 ? `It beat what its risk level predicted by ${signed(m.alpha, 0)} a year - real outperformance, though alpha fades more often than it persists.`
    : m.alpha < -0.05 ? `It lagged what its risk level predicted by ${signed(m.alpha, 0)} a year.` : 'Its return was about what its risk level predicted.');
  if (m.sharpe !== undefined) parts.push(m.sharpe >= 1 ? 'Return per unit of risk has been strong.' : m.sharpe < 0.3 ? 'Return per unit of risk has been weak - cash or an index fund did as well for less stress.' : '');
  if (m.aboveMa200 === false) parts.push('It is below its 200-day average, so the trend is against you for now.');
  return parts.filter(Boolean).join(' ');
}

// ------------------------------------------------------------------------------------ leverage

const LEVERAGES = [1, 1.25, 1.5, 2, 3];

const LeverageSection: React.FC<{ row: ResearchRow; settings: ResearchSettings; onSettings: (s: ResearchSettings) => void }> = ({ row, settings, onSettings }) => {
  const m = row.metrics!;
  const mu = m.expectedReturn ?? 0;
  const scenarios = useMemo(() => leverageScenarios({ expectedReturn: mu, volatility: m.volatility, borrowRate: settings.borrowRate, maintenance: settings.maintenance, horizonYears: 1 }, LEVERAGES), [mu, m.volatility, settings.borrowRate, settings.maintenance]);
  const backtests = useMemo(() => LEVERAGES.map(l => leverageBacktest(row.candles, l, settings.borrowRate, settings.maintenance)), [row.candles, settings.borrowRate, settings.maintenance]);
  const kelly = kellyLeverage(mu, m.volatility, settings.borrowRate);
  const halfKelly = kelly !== undefined ? kelly / 2 : undefined;
  // The most leverage where a margin call within a year is unlikely by both the model and history,
  // and no more than half-Kelly.
  const safe = scenarios.filter((s, i) => s.openable && (s.marginCallProbability ?? 0) < 0.05 && (backtests[i]?.marginCallRate ?? 0) < 0.05 && (halfKelly === undefined || s.leverage <= Math.max(1, halfKelly)));
  const suggested = safe.length ? safe[safe.length - 1].leverage : 1;
  const borrowBeatsReturn = settings.borrowRate >= mu;

  const pctInput = (key: 'borrowRate' | 'maintenance', label: string, hint: string, min: number, max: number) => (
    <label className="block">
      <span className="block text-[10px] font-bold uppercase tracking-wide text-secondary">{label}</span>
      <input type="number" inputMode="decimal" step="0.25" min={min} max={max} value={+(settings[key] * 100).toFixed(2)}
        onChange={event => { const v = Number(event.target.value); if (Number.isFinite(v) && v >= min && v <= max) onSettings({ ...settings, [key]: v / 100 }); }} className={INPUT_CLASS} />
      <span className="mt-1 block text-[10px] text-secondary">{hint}</span>
    </label>
  );

  return (
    <section className="mt-6">
      <h4 className="text-sm font-extrabold text-textMain">Leverage - borrowing to invest more</h4>
      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="block">
          <span className="block text-[10px] font-bold uppercase tracking-wide text-secondary">Your own money ({row.currency || 'amount'})</span>
          <input type="number" inputMode="decimal" min="1" step="100" value={settings.capital}
            onChange={event => { const v = Number(event.target.value); if (Number.isFinite(v) && v > 0) onSettings({ ...settings, capital: v }); }} className={INPUT_CLASS} />
          <span className="mt-1 block text-[10px] text-secondary">Used for the amounts below</span>
        </label>
        {pctInput('borrowRate', 'Margin interest % a year', 'Check your broker: IBKR ~5-7%, others often 8%+', 0, 50)}
        {pctInput('maintenance', 'Maintenance margin %', 'Equity you must keep as a share of the position; 25-30% is typical, more for volatile stocks', 5, 90)}
      </div>

      <div className={`mt-3 rounded-xl border px-3 py-2 text-xs ${suggested > 1 && !borrowBeatsReturn ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200' : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200'}`}>
        {borrowBeatsReturn
          ? <>Borrowing costs {plain(settings.borrowRate)} but the expected return is only {plain(mu)} - leverage is expected to <b>lose</b> money here. Stay at 1× (no margin).</>
          : suggested > 1
            ? <>Suggested ceiling: <b>{suggested}×</b> ({money(settings.capital * suggested, row.currency)} invested on {money(settings.capital, row.currency)} of your own). Above that, a margin call within a year becomes a real risk or the extra return no longer pays for the swings.{halfKelly !== undefined && ` Half-Kelly sizing points to ${Math.max(0, halfKelly).toFixed(2)}×.`}</>
            : <>Stay at <b>1×</b>. With this volatility, even modest leverage carries a meaningful margin-call risk within a year{halfKelly !== undefined && halfKelly < 1 ? ', and growth-optimal (half-Kelly) sizing is below 1×' : ''}.</>}
      </div>

      <div className="mt-3 overflow-x-auto rounded-2xl border border-border">
        <table className="w-full min-w-[820px] whitespace-nowrap text-left text-xs">
          <thead className="bg-background text-[10px] uppercase tracking-wide text-secondary">
            <tr>
              <th className="px-3 py-2 font-bold">Leverage</th>
              <th className="px-3 py-2 text-right font-bold">Exp. return</th>
              <th className="px-3 py-2 text-right font-bold" title="After volatility drag: what compounding actually delivers">Exp. growth</th>
              <th className="px-3 py-2 text-right font-bold">Volatility</th>
              <th className="px-3 py-2 text-right font-bold" title="How far the stock must fall from entry before the broker calls for more money">Margin call at</th>
              <th className="px-3 py-2 text-right font-bold" title="Model chance of touching the margin-call price within a year">Call chance (1 yr)</th>
              <th className="px-3 py-2 text-right font-bold" title="Every 1-year holding period in the data: median result">Past 1-yr median</th>
              <th className="px-3 py-2 text-right font-bold" title="Worst 1-year holding period in the data">Past worst</th>
              <th className="px-3 py-2 text-right font-bold" title="Share of past 1-year periods that hit a margin call">Past calls</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {scenarios.map((s, i) => {
              const bt = backtests[i];
              const risky = (s.marginCallProbability ?? 0) >= 0.1 || (bt?.marginCallRate ?? 0) >= 0.1;
              return (
                <tr key={s.leverage} className={s.leverage === suggested ? 'bg-primary/5' : ''}>
                  <td className="px-3 py-2 font-bold text-textMain">{s.leverage}×{s.leverage === suggested && <span className="ml-1.5 rounded-full bg-primary px-1.5 py-px text-[9px] font-black uppercase text-white">ceiling</span>}</td>
                  {!s.openable ? <td colSpan={8} className="px-3 py-2 text-red-500">Not allowed: this leverage breaches the maintenance margin on day one.</td> : <>
                    <td className="px-3 py-2 text-right tabular-nums text-textMain">{plain(s.expectedReturn)} <span className="text-secondary">({money(settings.capital * s.expectedReturn, row.currency)})</span></td>
                    <td className={`px-3 py-2 text-right tabular-nums ${tone(s.growthRate)}`}>{plain(s.growthRate)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-textMain">{plain(s.volatility, 0)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-textMain">{s.marginCallDrop === undefined ? 'Never' : `-${plain(s.marginCallDrop, 0)}`}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${risky ? 'font-bold text-red-500' : 'text-textMain'}`}>{s.marginCallProbability === undefined ? '—' : plain(s.marginCallProbability, 0)}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${tone(bt?.medianReturn)}`}>{bt ? signed(bt.medianReturn, 0) : '—'}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-red-500">{bt ? (bt.wipeoutRate > 0 ? 'Wiped out' : signed(bt.worstReturn, 0)) : '—'}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${(bt?.marginCallRate ?? 0) > 0 ? 'text-red-500' : 'text-textMain'}`}>{bt ? (s.leverage === 1 ? '—' : plain(bt.marginCallRate, 0)) : '—'}</td>
                  </>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[10px] text-secondary">
        Expected figures use the risk model's {plain(mu)} return and {plain(m.volatility, 0)} volatility, minus interest on the borrowed part. "Past" columns replay buying on margin
        on every trading week of the last 2 years and holding for a year{backtests[0] ? ` (${backtests[0].windows} periods)` : ' (needs over a year of data)'}. Leverage multiplies volatility, so growth after
        drag rises far slower than expected return - and at high leverage it falls. Brokers can raise margin requirements without notice, exactly when prices are falling.
      </p>
    </section>
  );
};

// ------------------------------------------------------------------------------------ options

const OptionsSection: React.FC<{ row: ResearchRow; settings: ResearchSettings }> = ({ row, settings }) => {
  const [chain, setChain] = useState<StockOptionChain | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [requested, setRequested] = useState<number | undefined>(); // undefined = pick the ~35-day expiry

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    (async () => {
      let data = await fetchOptionChain(row.symbol, requested, controller.signal);
      if (requested === undefined) {
        const target = pickExpiration(data.expirations);
        if (target && target !== data.expiration) data = await fetchOptionChain(row.symbol, target, controller.signal);
      }
      setChain(data);
    })()
      .catch(failure => { if (!controller.signal.aborted) { setChain(null); setError(failure instanceof Error ? failure.message : 'Could not load options'); } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [row.symbol, requested]);

  const spot = chain?.spot ?? row.metrics!.price;
  const days = chain?.expiration ? Math.max(1, Math.round((chain.expiration * 1000 - Date.now()) / 86_400_000)) : 0;
  const puts = useMemo(() => (chain && days ? incomeIdeas('Cash-secured put', chain.puts, spot, days, settings.riskFree).filter(i => i.distance >= -0.2).slice(0, 10) : []), [chain, spot, days, settings.riskFree]);
  const calls = useMemo(() => (chain && days ? incomeIdeas('Covered call', chain.calls, spot, days, settings.riskFree).filter(i => i.distance <= 0.2).slice(0, 10) : []), [chain, spot, days, settings.riskFree]);
  const currency = chain?.currency || row.currency;

  return (
    <section className="mt-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h4 className="text-sm font-extrabold text-textMain">Option income - selling puts and covered calls</h4>
        {chain && chain.expirations.length > 0 && (
          <select value={chain.expiration ?? ''} onChange={event => setRequested(Number(event.target.value))} className={`${INPUT_CLASS} !w-auto !py-1.5 text-xs`} aria-label="Expiration">
            {chain.expirations.filter(e => e * 1000 > Date.now()).map(e => (
              <option key={e} value={e}>Expires {new Date(e * 1000).toLocaleDateString(undefined, { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })} ({Math.max(1, Math.round((e * 1000 - Date.now()) / 86_400_000))} days)</option>
            ))}
          </select>
        )}
      </div>
      {loading && <p className="mt-2 flex items-center gap-2 text-xs text-secondary"><Loader2 size={14} className="animate-spin" /> Loading the option chain…</p>}
      {error && !loading && <p className="mt-2 flex items-start gap-1.5 text-xs text-amber-600 dark:text-amber-400"><AlertTriangle size={13} className="mt-0.5 shrink-0" /> {error}</p>}
      {chain && !loading && (
        <>
          <p className="mt-2 text-xs text-textMain">
            <b>Cash-secured put:</b> you're paid now to promise to buy 100 shares at the strike. If the price stays above it, you keep the premium; if it falls below,
            you buy at the strike (cheaper than today, minus the premium). Only sell puts on something you'd happily own. <b>Covered call:</b> you own 100 shares and are paid
            to agree to sell them at the strike - extra income, but your upside is capped there.
          </p>
          <IdeasTable title={`Cash-secured puts · ${days} days`} ideas={puts} currency={currency} capital={settings.capital} kind="put" />
          <IdeasTable title={`Covered calls · ${days} days`} ideas={calls} currency={currency} capital={settings.capital} kind="call" spot={spot} />
          <p className="mt-2 text-[10px] text-secondary">
            Delayed Yahoo prices; premium is the bid-ask midpoint, so you'll usually get a bit less. Highlighted rows are in the common income zone (delta 0.15-0.30).
            Chances use the contract's implied volatility and assume no early exercise. A put's worst case is the stock going to zero: strike × 100 minus the premium.
            Selling options needs broker approval; uncovered (naked) selling is not modelled.
          </p>
        </>
      )}
    </section>
  );
};

const IdeasTable: React.FC<{ title: string; ideas: IncomeIdea[]; currency: string | null; capital: number; kind: 'put' | 'call'; spot?: number }> = ({ title, ideas, currency, capital, kind, spot }) => (
  <div className="mt-3">
    <p className="text-[10px] font-bold uppercase tracking-wider text-secondary">{title}</p>
    {!ideas.length ? <p className="mt-1 text-xs text-secondary">No quoted contracts within 20% of the price for this expiry.</p> : (
      <div className="mt-1 overflow-x-auto rounded-2xl border border-border">
        <table className="w-full min-w-[860px] whitespace-nowrap text-left text-xs">
          <thead className="bg-background text-[10px] uppercase tracking-wide text-secondary">
            <tr>
              <th className="px-3 py-2 font-bold">Strike</th>
              <th className="px-3 py-2 text-right font-bold">From price</th>
              <th className="px-3 py-2 text-right font-bold" title="Per contract of 100 shares">Premium</th>
              <th className="px-3 py-2 text-right font-bold" title={kind === 'put' ? 'Premium ÷ strike' : 'Premium ÷ share price'}>Yield</th>
              <th className="px-3 py-2 text-right font-bold">A year</th>
              <th className="px-3 py-2 text-right font-bold">Break-even</th>
              <th className="px-3 py-2 text-right font-bold">{kind === 'put' ? 'Chance assigned' : 'Chance called away'}</th>
              <th className="px-3 py-2 text-right font-bold">Chance of profit</th>
              <th className="px-3 py-2 text-right font-bold">IV</th>
              <th className="px-3 py-2 text-right font-bold" title={kind === 'put' ? 'Contracts your money can secure (strike × 100 each)' : 'Contracts needs 100 shares each'}>{kind === 'put' ? 'You can sell' : 'Needs'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {ideas.map(idea => {
              const affordable = Math.floor(capital / (idea.strike * 100));
              return (
                <tr key={idea.strike} className={idea.sweetSpot ? 'bg-emerald-500/5' : ''}>
                  <td className="px-3 py-2 font-bold text-textMain">{idea.strike.toFixed(2)}{idea.sweetSpot && <span className="ml-1.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">● income zone</span>}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-secondary">{signed(idea.distance)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-textMain">{money(idea.premium * 100, currency)}{idea.spreadPct !== undefined && idea.spreadPct > 0.25 && <span className="ml-1 text-amber-500" title={`Wide bid-ask spread (${plain(idea.spreadPct, 0)})`}>⚠</span>}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-textMain">{plain(idea.yieldOnCapital, 2)}</td>
                  <td className="px-3 py-2 text-right tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">{plain(idea.annualizedYield)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-textMain">{idea.breakEven.toFixed(2)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-textMain">{plain(idea.assignmentProbability, 0)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-textMain">{plain(idea.profitProbability, 0)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-secondary">{plain(idea.iv, 0)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-textMain">{kind === 'put'
                    ? (affordable > 0 ? `${affordable} (${money(idea.strike * 100 * affordable, currency)})` : <span className="text-red-500">Need {money(idea.strike * 100, currency)}</span>)
                    : `100 shares (${money((spot ?? 0) * 100, currency)})`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    )}
  </div>
);

export default ResearchDeepDive;
