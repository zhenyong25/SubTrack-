import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, AlertTriangle, Loader2, Plus, Radar, X } from 'lucide-react';
import { CartesianGrid, LabelList, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts';
import { loadDailyCandles } from './learn/useDailyCandles';
import { normalizeTickerSymbol, type StockCandle } from '../services/stockQuoteService';
import { marketPulse, opportunityScores, riskMetrics, type MarketPulse, type RiskLevel, type RiskMetrics } from '../services/marketResearchMath';
import {
  MARKETS, SECTOR_NAMES, UNIVERSES, benchmarkFor, loadResearchSettings, saveResearchSettings,
  type MarketId, type ResearchSettings, type UniverseId,
} from '../services/marketResearchService';
import { INPUT_CLASS, Panel, Stat } from './tradeUi';
import InvestmentLogo from './InvestmentLogo';
import ResearchDeepDive from './ResearchDeepDive';

// Investments > Stocks > Research: a market check-up, a risk/return screen over a list of tickers,
// and a deep dive (expected return, leverage, option income) on the one you pick.

export interface ResearchRow {
  symbol: string;
  name: string | null;
  currency: string | null;
  candles: StockCandle[];
  metrics: RiskMetrics | null;
  benchmark: string;
  score?: number;
  error?: string;
}

const signed = (value: number | undefined, digits = 1) =>
  value === undefined || !Number.isFinite(value) ? '—' : `${value > 0 ? '+' : ''}${(value * 100).toFixed(digits)}%`;
const plain = (value: number | undefined, digits = 1) =>
  value === undefined || !Number.isFinite(value) ? '—' : `${(value * 100).toFixed(digits)}%`;
const tone = (value: number | undefined) => (value === undefined ? 'text-secondary' : value > 0 ? 'text-emerald-500' : value < 0 ? 'text-red-500' : 'text-textMain');

export const RISK_BADGE: Record<RiskLevel, string> = {
  Low: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  Medium: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  High: 'bg-red-500/15 text-red-700 dark:text-red-300',
};

// A few requests at once: quicker than one by one, still gentle on the free price feed.
async function pool<T, R>(items: readonly T[], size: number, work: (item: T) => Promise<R>, onEach: (done: number) => void): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
      onEach(++done);
    }
  }));
  return results;
}

type SortKey = 'score' | 'expected' | 'sharpe' | 'alpha' | 'risk' | 'momentum';
const SORTS: Array<{ id: SortKey; label: string; read: (row: ResearchRow) => number | undefined; ascending?: boolean }> = [
  { id: 'score', label: 'Opportunity score', read: row => row.score },
  { id: 'sharpe', label: 'Return per risk (Sharpe)', read: row => row.metrics?.sharpe },
  { id: 'alpha', label: 'Alpha', read: row => row.metrics?.alpha },
  { id: 'expected', label: 'Expected return', read: row => row.metrics?.expectedReturn },
  { id: 'momentum', label: 'Momentum', read: row => row.metrics?.momentum },
  { id: 'risk', label: 'Lowest volatility', read: row => row.metrics?.volatility, ascending: true },
];

interface MarketResearchPanelProps {
  holdingSymbols: string[];
}

const MarketResearchPanel: React.FC<MarketResearchPanelProps> = ({ holdingSymbols }) => {
  const [settings, setSettingsState] = useState<ResearchSettings>(loadResearchSettings);
  const setSettings = (next: ResearchSettings) => { setSettingsState(next); saveResearchSettings(next); };

  return (
    <div className="space-y-4">
      <MarketPulsePanel market={settings.pulseMarket} onMarket={pulseMarket => setSettings({ ...settings, pulseMarket })} />
      <OpportunityScanner holdingSymbols={holdingSymbols} settings={settings} onSettings={setSettings} />
      <p className="text-[10px] text-secondary">
        Education and screening, not financial advice. Figures come from delayed, unofficial Yahoo Finance prices (returns include dividends where Yahoo provides them)
        and from past behaviour, which doesn't promise future results. Expected returns are model estimates (CAPM), not forecasts.
      </p>
    </div>
  );
};

// ------------------------------------------------------------------------------------ market pulse

interface PulseState { market: MarketId; index?: MarketPulse | null; vix?: number | null; sectors?: Array<{ symbol: string; return3m?: number; return1m?: number; aboveMa200?: boolean }>; error?: string }

const MarketPulsePanel: React.FC<{ market: MarketId; onMarket: (market: MarketId) => void }> = ({ market, onMarket }) => {
  const [state, setState] = useState<PulseState | null>(null);

  useEffect(() => {
    let live = true;
    setState(null);
    const info = MARKETS[market];
    (async () => {
      const index = await loadDailyCandles(info.index, '2y');
      const pulse = marketPulse(index.candles);
      let vix: number | null = null;
      let sectors: PulseState['sectors'];
      if (market === 'US') {
        vix = await loadDailyCandles('^VIX', '1mo').then(h => h.currentPrice ?? h.candles.at(-1)?.close ?? null).catch(() => null);
        const list = await Promise.all(Object.keys(SECTOR_NAMES).map(symbol => loadDailyCandles(symbol, '1y')
          .then(h => {
            const m = riskMetrics(h.candles, null, { riskFree: 0, marketPremium: 0 });
            const closes = h.candles.map(c => c.close);
            return { symbol, return3m: m?.return3m, return1m: closes.length > 21 ? closes[closes.length - 1] / closes[closes.length - 22] - 1 : undefined, aboveMa200: m?.aboveMa200 };
          })
          .catch((): NonNullable<PulseState['sectors']>[number] => ({ symbol }))));
        sectors = list.sort((a, b) => (b.return3m ?? -Infinity) - (a.return3m ?? -Infinity));
      }
      if (live) setState({ market, index: pulse, vix, sectors });
    })().catch(error => { if (live) setState({ market, error: error instanceof Error ? error.message : 'Could not load the market' }); });
    return () => { live = false; };
  }, [market]);

  const pulse = state?.index;
  const regimeTone = pulse?.regime === 'Uptrend' ? 'text-emerald-500' : pulse?.regime === 'Downtrend' ? 'text-red-500' : 'text-amber-500';
  const breadth = state?.sectors?.filter(s => s.aboveMa200 !== undefined);
  const above = breadth?.filter(s => s.aboveMa200).length ?? 0;

  return (
    <Panel
      eyebrow="Market review"
      title={`${MARKETS[market].label} market pulse`}
      action={(
        <div className="flex gap-1 rounded-xl border border-border bg-background p-1" role="group" aria-label="Market">
          {(Object.keys(MARKETS) as MarketId[]).map(id => (
            <button key={id} type="button" aria-pressed={market === id} onClick={() => onMarket(id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold ${market === id ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}>{MARKETS[id].label}</button>
          ))}
        </div>
      )}
    >
      {!state && <p className="flex items-center gap-2 text-xs text-secondary"><Loader2 size={14} className="animate-spin" /> Reading {MARKETS[market].indexName}…</p>}
      {state?.error && <p className="text-xs text-red-500">{state.error}</p>}
      {state && !state.error && !pulse && <p className="text-xs text-secondary">Not enough price history for {MARKETS[market].indexName}.</p>}
      {pulse && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Stat label="Trend" value={pulse.regime} tone={regimeTone} note={pulse.vsMa200 === undefined ? undefined : `${signed(pulse.vsMa200)} vs 200-day average`} />
            <Stat label="1 month" value={signed(pulse.return1m)} tone={tone(pulse.return1m)} note={`3 months ${signed(pulse.return3m)}`} />
            <Stat label="1 year" value={signed(pulse.return1y)} tone={tone(pulse.return1y)} note={`${plain(-pulse.drawdownNow)} below its 1-year high`} />
            <Stat label="Volatility (30 days)" value={plain(pulse.vol30, 0)} note={`${pulse.stress} · 1-year average ${plain(pulse.vol1y, 0)}`}
              tone={pulse.stress === 'Stressed' ? 'text-red-500' : pulse.stress === 'Calm' ? 'text-emerald-500' : 'text-textMain'} />
            {market === 'US'
              ? <Stat label="VIX fear gauge" value={state?.vix ? state.vix.toFixed(1) : '—'} note={!state?.vix ? 'Unavailable' : state.vix < 15 ? 'Complacent - options are cheap' : state.vix < 22 ? 'Normal' : state.vix < 30 ? 'Nervous - option premiums are rich' : 'Fearful - big swings likely'}
                tone={!state?.vix ? 'text-secondary' : state.vix >= 25 ? 'text-red-500' : state.vix < 15 ? 'text-emerald-500' : 'text-textMain'} />
              : <Stat label="Index level" value={pulse.price.toLocaleString(undefined, { maximumFractionDigits: 2 })} note={MARKETS[market].indexName} />}
          </div>
          <p className="mt-3 text-xs text-textMain">{pulseSummary(pulse, breadth ? { above, total: breadth.length } : undefined)}</p>
          {state?.sectors && (
            <div className="mt-4">
              <p className="text-[10px] font-bold uppercase tracking-wider text-secondary">Sector leadership · last 3 months</p>
              <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                {state.sectors.map(sector => <SectorBar key={sector.symbol} {...sector} max={Math.max(...state.sectors!.map(s => Math.abs(s.return3m ?? 0)), 0.01)} />)}
              </div>
            </div>
          )}
        </>
      )}
    </Panel>
  );
};

const SectorBar: React.FC<{ symbol: string; return3m?: number; return1m?: number; aboveMa200?: boolean; max: number }> = ({ symbol, return3m, return1m, aboveMa200, max }) => (
  <div className="rounded-xl border border-border bg-background px-3 py-2" title={`1 month ${signed(return1m)}${aboveMa200 === undefined ? '' : aboveMa200 ? ' · above its 200-day average' : ' · below its 200-day average'}`}>
    <div className="flex items-center justify-between gap-2 text-xs">
      <span className="truncate font-semibold text-textMain">{SECTOR_NAMES[symbol]} <span className="font-normal text-secondary">{symbol}</span></span>
      <span className={`tabular-nums font-bold ${tone(return3m)}`}>{signed(return3m)}</span>
    </div>
    <div className="mt-1.5 h-1.5 rounded-full bg-border/60">
      <div className={`h-1.5 rounded-full ${return3m !== undefined && return3m < 0 ? 'bg-red-500' : 'bg-emerald-500'}`} style={{ width: `${Math.min(100, (Math.abs(return3m ?? 0) / max) * 100)}%` }} />
    </div>
  </div>
);

function pulseSummary(pulse: MarketPulse, breadth?: { above: number; total: number }): string {
  const parts: string[] = [];
  if (pulse.regime === 'Uptrend') parts.push('The index is in an uptrend, above its 200-day average and near its highs - historically the friendliest backdrop for buying and for modest leverage.');
  else if (pulse.regime === 'Correction') parts.push('The index is in a pullback. Corrections often recover, but this is a time to size smaller and keep leverage low.');
  else parts.push('The index is in a downtrend - below its 200-day average and well off its highs. Leverage is most dangerous here; cash, bonds and defensive names usually hold up better.');
  if (pulse.stress === 'Stressed') parts.push('Volatility is running well above normal, so expect bigger daily swings - and richer premiums if you sell options.');
  else if (pulse.stress === 'Calm') parts.push('Volatility is below normal: steadier prices, but thinner option premiums.');
  if (breadth && breadth.total) parts.push(`${breadth.above} of ${breadth.total} sectors trade above their 200-day average${breadth.above >= 8 ? ' - broad participation' : breadth.above <= 4 ? ' - a narrow, fragile market' : ''}.`);
  return parts.join(' ');
}

// ------------------------------------------------------------------------------------ scanner

const OpportunityScanner: React.FC<{ holdingSymbols: string[]; settings: ResearchSettings; onSettings: (s: ResearchSettings) => void }> = ({ holdingSymbols, settings, onSettings }) => {
  const [rows, setRows] = useState<ResearchRow[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [input, setInput] = useState('');
  const [sort, setSort] = useState<SortKey>('score');
  const [riskFilter, setRiskFilter] = useState<RiskLevel | 'All'>('All');
  const [uptrendOnly, setUptrendOnly] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [scannedAt, setScannedAt] = useState<string | null>(null);
  const run = useRef(0);

  const universe = UNIVERSES.find(u => u.id === settings.universe)!;
  const symbols = useMemo((): string[] => {
    const list = settings.universe === 'mine' ? [...holdingSymbols, ...settings.custom] : universe.symbols;
    return Array.from(new Set(list.map(normalizeTickerSymbol).filter(Boolean)));
  }, [settings.universe, settings.custom, holdingSymbols, universe.symbols]);

  const scan = async () => {
    const id = ++run.current;
    setRows([]);
    setSelected(null);
    setProgress({ done: 0, total: symbols.length });
    const inputs = { riskFree: settings.riskFree, marketPremium: settings.marketPremium };
    const results = await pool<string, ResearchRow>(symbols, 3, async symbol => {
      const bench = benchmarkFor(symbol, settings.benchmark);
      try {
        const [history, benchmark] = await Promise.all([loadDailyCandles(symbol, '2y'), loadDailyCandles(bench.symbol, '2y').catch(() => null)]);
        const metrics = riskMetrics(history.candles, benchmark?.candles ?? null, { ...inputs, weekly: bench.weekly });
        return { symbol, name: history.name, currency: history.currency, candles: history.candles, metrics, benchmark: bench.symbol, error: metrics ? undefined : 'Under 3 months of price history' };
      } catch (error) {
        return { symbol, name: null, currency: null, candles: [], metrics: null, benchmark: bench.symbol, error: error instanceof Error ? error.message : 'Lookup failed' };
      }
    }, done => { if (run.current === id) setProgress({ done, total: symbols.length }); });
    if (run.current !== id) return;
    const scores = opportunityScores(results.map(row => row.metrics));
    setRows(results.map((row, i) => ({ ...row, score: scores[i] })));
    setProgress(null);
    setScannedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  };

  // A new list or new assumptions make the old results stale.
  useEffect(() => { run.current++; setRows([]); setSelected(null); setProgress(null); }, [settings.universe, settings.benchmark, settings.riskFree, settings.marketPremium]);

  const addCustom = () => {
    const next = input.split(/[\s,]+/).map(normalizeTickerSymbol).filter(Boolean);
    if (!next.length) return;
    onSettings({ ...settings, custom: Array.from(new Set([...settings.custom, ...next])).slice(0, 50) });
    setInput('');
  };

  const sortSpec = SORTS.find(s => s.id === sort)!;
  const visible = rows
    .filter(row => row.metrics && (riskFilter === 'All' || row.metrics.riskLevel === riskFilter) && (!uptrendOnly || row.metrics.aboveMa200))
    .sort((a, b) => {
      const x = sortSpec.read(a), y = sortSpec.read(b);
      if (x === undefined) return 1;
      if (y === undefined) return -1;
      return sortSpec.ascending ? x - y : y - x;
    });
  const failed = rows.filter(row => !row.metrics);
  const selectedRow = rows.find(row => row.symbol === selected) || null;
  const lowRiskPicks = rows.filter(row => row.metrics?.riskLevel === 'Low' && (row.metrics.sharpe ?? 0) > 0.5).sort((a, b) => (b.metrics!.sharpe ?? 0) - (a.metrics!.sharpe ?? 0)).slice(0, 3);

  const percentField = (key: 'riskFree' | 'marketPremium', label: string, hint: string) => (
    <label className="block">
      <span className="block text-[10px] font-bold uppercase tracking-wide text-secondary">{label}</span>
      <input type="number" inputMode="decimal" step="0.25" min="0" max="30" value={+(settings[key] * 100).toFixed(2)}
        onChange={event => { const v = Number(event.target.value); if (Number.isFinite(v) && v >= 0 && v <= 30) onSettings({ ...settings, [key]: v / 100 }); }}
        className={INPUT_CLASS} />
      <span className="mt-1 block text-[10px] text-secondary">{hint}</span>
    </label>
  );

  return (
    <>
      <Panel
        eyebrow="Opportunity scanner"
        title="Risk and return screen"
        action={(
          <button type="button" onClick={() => void scan()} disabled={!symbols.length || Boolean(progress)} className="flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-white disabled:opacity-40">
            {progress ? <Loader2 size={15} className="animate-spin" /> : <Radar size={15} />}
            {progress ? `Scanning ${progress.done}/${progress.total}` : `Scan ${symbols.length} ticker${symbols.length === 1 ? '' : 's'}`}
          </button>
        )}
      >
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Ticker list">
          {UNIVERSES.map(u => (
            <button key={u.id} type="button" aria-pressed={settings.universe === u.id} onClick={() => onSettings({ ...settings, universe: u.id as UniverseId })} title={u.note}
              className={`rounded-full border px-3 py-1 text-xs font-bold ${settings.universe === u.id ? 'border-primary bg-primary text-white' : 'border-border text-secondary hover:text-textMain'}`}>{u.label}</button>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-secondary">{universe.note}.</p>

        {settings.universe === 'mine' && (
          <>
            <form className="mt-3 flex gap-2" onSubmit={event => { event.preventDefault(); addCustom(); }}>
              <input value={input} onChange={event => setInput(event.target.value.toUpperCase())} placeholder="Add tickers, e.g. MSFT, D05.SI, 1155.KL, 700" className={INPUT_CLASS} aria-label="Add tickers" />
              <button type="submit" disabled={!input.trim()} className="flex shrink-0 items-center gap-1 rounded-xl border border-border px-3 text-sm font-bold text-primary hover:border-primary disabled:opacity-40"><Plus size={15} /> Add</button>
            </form>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {!symbols.length && <p className="text-xs text-secondary">Add tickers, or hold stocks in Investments - they're included automatically.</p>}
              {symbols.map(symbol => {
                const custom = settings.custom.includes(symbol);
                return (
                  <span key={symbol} className="flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-1 text-xs font-bold text-textMain">
                    {symbol}
                    {custom
                      ? <button type="button" onClick={() => onSettings({ ...settings, custom: settings.custom.filter(s => s !== symbol) })} aria-label={`Remove ${symbol}`} className="text-secondary hover:text-red-500"><X size={12} /></button>
                      : <span className="text-[10px] font-normal text-secondary">holding</span>}
                  </span>
                );
              })}
            </div>
          </>
        )}

        <details className="mt-3 rounded-xl border border-border bg-background px-3 py-2">
          <summary className="cursor-pointer text-xs font-bold text-textMain">Assumptions</summary>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            {percentField('riskFree', 'Cash rate % (risk-free)', 'What a T-bill or fixed deposit pays')}
            {percentField('marketPremium', 'Market premium %', 'Extra yearly return expected from stocks over cash; 4-6% is the usual range')}
            <label className="block">
              <span className="block text-[10px] font-bold uppercase tracking-wide text-secondary">Beta measured against</span>
              <select value={settings.benchmark} onChange={event => onSettings({ ...settings, benchmark: event.target.value === 'spy' ? 'spy' : 'local' })} className={INPUT_CLASS}>
                <option value="local">Its home index (S&P 500, STI, KLCI, Hang Seng)</option>
                <option value="spy">S&P 500 for everything</option>
              </select>
              <span className="mt-1 block text-[10px] text-secondary">Against an index in another time zone, beta uses weekly returns</span>
            </label>
          </div>
        </details>

        {rows.length > 0 && (
          <>
            {lowRiskPicks.length > 0 && (
              <div className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
                <span className="font-bold">Lower-risk standouts:</span>{' '}
                {lowRiskPicks.map((row, i) => (
                  <React.Fragment key={row.symbol}>
                    {i > 0 && ', '}
                    <button type="button" onClick={() => setSelected(row.symbol)} className="font-bold underline">{row.symbol}</button>
                    {` (${plain(row.metrics!.volatility, 0)} volatility, Sharpe ${row.metrics!.sharpe!.toFixed(2)})`}
                  </React.Fragment>
                ))}
                . Low volatility and shallow past drops, with a decent return for the risk taken.
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <select value={sort} onChange={event => setSort(event.target.value as SortKey)} className={`${INPUT_CLASS} !w-auto !py-1.5 text-xs`} aria-label="Sort by">
                {SORTS.map(s => <option key={s.id} value={s.id}>Sort: {s.label}</option>)}
              </select>
              <div className="flex gap-1 rounded-xl border border-border bg-background p-1" role="group" aria-label="Risk level">
                {(['All', 'Low', 'Medium', 'High'] as const).map(level => (
                  <button key={level} type="button" aria-pressed={riskFilter === level} onClick={() => setRiskFilter(level)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${riskFilter === level ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}>{level === 'All' ? 'All risk' : `${level} risk`}</button>
                ))}
              </div>
              <label className="flex items-center gap-1.5 text-xs text-textMain">
                <input type="checkbox" checked={uptrendOnly} onChange={event => setUptrendOnly(event.target.checked)} className="h-4 w-4 accent-[var(--color-primary)]" /> Uptrend only
              </label>
            </div>

            <div className="mt-3 overflow-x-auto rounded-2xl border border-border">
              <table className="w-full min-w-[960px] whitespace-nowrap text-left text-xs">
                <thead className="bg-background text-[10px] uppercase tracking-wide text-secondary">
                  <tr>
                    <th className="px-3 py-2 font-bold">Ticker</th>
                    <th className="px-3 py-2 font-bold">Risk</th>
                    <th className="px-3 py-2 text-right font-bold" title="CAPM: cash rate + beta × market premium">Exp. return</th>
                    <th className="px-3 py-2 text-right font-bold">1 year</th>
                    <th className="px-3 py-2 text-right font-bold" title="Annualised standard deviation of daily returns">Volatility</th>
                    <th className="px-3 py-2 text-right font-bold" title="How much it moves with the index: 1 = in step, 2 = twice as much">Beta</th>
                    <th className="px-3 py-2 text-right font-bold" title="Yearly return beyond what its beta explains (Jensen's alpha)">Alpha</th>
                    <th className="px-3 py-2 text-right font-bold" title="Return above cash per unit of volatility. Above 1 is good">Sharpe</th>
                    <th className="px-3 py-2 text-right font-bold" title="Worst peak-to-trough fall in the last 2 years">Max drop</th>
                    <th className="px-3 py-2 text-right font-bold" title="On a bad day (1 in 20), you'd lose at least this">Bad day</th>
                    <th className="px-3 py-2 font-bold">Trend</th>
                    <th className="px-3 py-2 text-right font-bold" title="Rank within this scan by Sharpe, alpha, momentum and drawdown">Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {visible.map(row => {
                    const m = row.metrics!;
                    return (
                      <tr key={row.symbol} onClick={() => setSelected(row.symbol === selected ? null : row.symbol)}
                        className={`cursor-pointer hover:bg-background ${selected === row.symbol ? 'bg-primary/5' : ''}`} aria-selected={selected === row.symbol}>
                        <td className="px-3 py-2">
                          <span className="flex items-center gap-2">
                            <InvestmentLogo investment={{ kind: 'Stocks', symbol: row.symbol, name: row.name || row.symbol, color: '#3b82f6' }} className="h-7 w-7 shrink-0 rounded-lg !p-1 !text-[10px]" />
                            <span>
                              <span className="font-bold text-textMain">{row.symbol}</span>
                              {row.name && <span className="block max-w-[160px] truncate text-[10px] text-secondary">{row.name}</span>}
                            </span>
                          </span>
                        </td>
                        <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${RISK_BADGE[m.riskLevel]}`}>{m.riskLevel}</span></td>
                        <td className="px-3 py-2 text-right tabular-nums font-semibold text-textMain">{plain(m.expectedReturn)}</td>
                        <td className={`px-3 py-2 text-right tabular-nums ${tone(m.return1y)}`}>{signed(m.return1y)}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-textMain">{plain(m.volatility, 0)}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-textMain">{m.beta?.toFixed(2) ?? '—'}</td>
                        <td className={`px-3 py-2 text-right tabular-nums ${tone(m.alpha)}`}>{signed(m.alpha)}</td>
                        <td className={`px-3 py-2 text-right tabular-nums ${m.sharpe !== undefined && m.sharpe >= 1 ? 'font-bold text-emerald-500' : m.sharpe !== undefined && m.sharpe < 0 ? 'text-red-500' : 'text-textMain'}`}>{m.sharpe?.toFixed(2) ?? '—'}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-red-500">{plain(m.maxDrawdown, 0)}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-textMain">{plain(m.var95)}</td>
                        <td className="px-3 py-2">{m.aboveMa200 === undefined ? <span className="text-secondary">—</span> : m.aboveMa200
                          ? <span className="text-emerald-600 dark:text-emerald-400">▲ Up {signed(m.vsMa200, 0)}</span>
                          : <span className="text-red-500">▼ Down {signed(m.vsMa200, 0)}</span>}</td>
                        <td className="px-3 py-2 text-right"><ScoreBar score={row.score} /></td>
                      </tr>
                    );
                  })}
                  {!visible.length && <tr><td colSpan={12} className="px-3 py-4 text-center text-secondary">No tickers match these filters.</td></tr>}
                </tbody>
              </table>
            </div>
            {failed.length > 0 && (
              <p className="mt-2 flex items-start gap-1.5 text-[11px] text-amber-600 dark:text-amber-400">
                <AlertTriangle size={12} className="mt-0.5 shrink-0" /> Skipped {failed.map(row => `${row.symbol} (${row.error})`).join(', ')}.
              </p>
            )}
            <p className="mt-2 text-[10px] text-secondary">
              {scannedAt && `Scanned at ${scannedAt} over 2 years of daily prices. `}Click a row for expected return, leverage and option-income analysis.
              Risk level: Low = under 18% volatility, less than a 25% past drop and beta under 1.1; High = over 35% volatility, a drop beyond 45% or beta over 1.6.
            </p>
          </>
        )}
      </Panel>

      {rows.some(row => row.metrics) && <RiskReturnChart rows={rows.filter(row => row.metrics)} selected={selected} onSelect={setSelected} />}

      {selectedRow?.metrics && (
        <ResearchDeepDive key={selectedRow.symbol} row={selectedRow} settings={settings} onSettings={onSettings} onClose={() => setSelected(null)} />
      )}
    </>
  );
};

const ScoreBar: React.FC<{ score?: number }> = ({ score }) => (
  score === undefined ? <span className="text-secondary">—</span> : (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-1.5 w-12 rounded-full bg-border/60"><span className="block h-1.5 rounded-full bg-primary" style={{ width: `${score}%` }} /></span>
      <span className="w-6 tabular-nums font-bold text-textMain">{score}</span>
    </span>
  )
);

// ------------------------------------------------------------------------------------ chart

interface Point { symbol: string; x: number; y: number; level: RiskLevel; sharpe?: number; expected?: number; selected: boolean }

const RiskReturnChart: React.FC<{ rows: ResearchRow[]; selected: string | null; onSelect: (symbol: string) => void }> = ({ rows, selected, onSelect }) => {
  const [lens, setLens] = useState<'historical' | 'expected'>('historical');
  const points: Point[] = rows.flatMap(row => {
    const m = row.metrics!;
    const y = lens === 'historical' ? m.cagr : m.expectedReturn;
    return y === undefined ? [] : [{ symbol: row.symbol, x: m.volatility * 100, y: y * 100, level: m.riskLevel, sharpe: m.sharpe, expected: m.expectedReturn, selected: row.symbol === selected }];
  });
  const labelled = points.length <= 15; // past that, names collide - hover instead

  return (
    <Panel
      eyebrow="Risk vs return"
      title="Where each one sits"
      action={(
        <div className="flex gap-1 rounded-xl border border-border bg-background p-1" role="group" aria-label="Return measure">
          {([['historical', 'Past yearly return'], ['expected', 'Expected return']] as const).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={lens === id} onClick={() => setLens(id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold ${lens === id ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}>{label}</button>
          ))}
        </div>
      )}
    >
      <div className="h-72 w-full" role="img" aria-label="Scatter chart of volatility against return for each scanned ticker">
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 12, right: 24, bottom: 24, left: 4 }}>
            <CartesianGrid stroke="var(--color-border)" strokeOpacity={0.5} />
            <XAxis type="number" dataKey="x" name="Volatility" unit="%" tick={{ fontSize: 11, fill: 'var(--color-secondary)' }} stroke="var(--color-border)"
              label={{ value: 'Risk: yearly volatility %', position: 'insideBottom', offset: -14, fontSize: 11, fill: 'var(--color-secondary)' }} />
            <YAxis type="number" dataKey="y" name="Return" unit="%" tick={{ fontSize: 11, fill: 'var(--color-secondary)' }} stroke="var(--color-border)" width={48} />
            <ZAxis range={[90, 90]} />
            <ReferenceLine y={0} stroke="var(--color-secondary)" strokeOpacity={0.6} />
            <Tooltip cursor={{ strokeDasharray: '3 3' }} content={({ payload }) => {
              const p = payload?.[0]?.payload as Point | undefined;
              if (!p) return null;
              return (
                <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg">
                  <p className="font-bold text-textMain">{p.symbol} <span className="font-normal text-secondary">· {p.level} risk</span></p>
                  <p className="text-textMain">Volatility {p.x.toFixed(1)}%</p>
                  <p className="text-textMain">{lens === 'historical' ? 'Past yearly return' : 'Expected return'} {p.y.toFixed(1)}%</p>
                  {p.sharpe !== undefined && <p className="text-secondary">Sharpe {p.sharpe.toFixed(2)}</p>}
                </div>
              );
            }} />
            <Scatter data={points} onClick={(point: unknown) => { const p = (point as { payload?: Point })?.payload ?? (point as Point); if (p?.symbol) onSelect(p.symbol); }} cursor="pointer"
              shape={(props: unknown) => {
                const { cx, cy, payload } = props as { cx: number; cy: number; payload: Point };
                return <circle cx={cx} cy={cy} r={payload.selected ? 7 : 5} fill="var(--color-primary)" fillOpacity={payload.selected ? 1 : 0.75} stroke="var(--color-surface)" strokeWidth={2} />;
              }}>
              {labelled && <LabelList dataKey="symbol" position="top" offset={8} style={{ fontSize: 10, fill: 'var(--color-text-main)' }} />}
            </Scatter>
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-1 flex items-start gap-1.5 text-[11px] text-secondary">
        <Activity size={12} className="mt-0.5 shrink-0" />
        Up and to the left is best: more return for less risk. Past yearly return is the compounded return over the last 2 years; expected return is the CAPM estimate. Click a dot to analyse it.
      </p>
    </Panel>
  );
};

export default MarketResearchPanel;
