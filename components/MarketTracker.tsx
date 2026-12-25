import React, { useEffect, useMemo, useState } from 'react';
import { Activity, CheckCircle2, Plus, RefreshCw, X, CircleDashed } from 'lucide-react';
import { fetchStockIntradayHistory, type StockIntradayHistory } from '../services/stockQuoteService';
import SwingPortfolioPlan from './SwingPortfolioPlan';
import { assetCode, marketSymbol, scanMarket, starterMarkets, type MarketKind, type MarketScan, type TrackedMarket } from '../services/marketTracker';

const storageKey = 'subtrack.marketTracker.v1';
const kinds: MarketKind[] = ['ETFs', 'Stocks', 'Crypto'];
const pct = (x: number) => (x > 0 ? '+' : '') + x.toFixed(2) + '%';
const usd = (x: number) => x.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: x && Math.abs(x) < 1 ? 6 : 2 });
const tone = (x: number) => x < 0 ? 'text-red-500' : x > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-secondary';
const field = 'min-w-0 rounded-lg border border-border bg-background px-2 py-2 text-sm font-semibold text-textMain';
const box = 'min-w-0 rounded-2xl border border-border bg-surface shadow-sm';
const date = (n: number) => new Date(n).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
function initialList(): TrackedMarket[] {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (Array.isArray(saved) && saved.length <= 24 && saved.every(item => kinds.includes(item.kind) && item.symbol && marketSymbol(item.symbol, item.kind) === item.symbol)) return saved;
  } catch { /* storage unavailable */ }
  return starterMarkets;
}

function Trend({ prices, large = false }: { prices: number[]; large?: boolean }) {
  const min = Math.min(...prices), max = Math.max(...prices);
  const points = prices.map((v, i) => [i * 300 / (prices.length - 1), 75 - 70 * (v - min) / (max - min || 1)].join(',')).join(' ');
  return <svg viewBox="0 0 300 80" preserveAspectRatio="none" aria-label="Last 60 closing prices" role="img"
    className={(large ? 'h-24 w-full ' : 'hidden h-8 w-14 sm:block ') + tone(prices.at(-1)! - prices[0])}>
    {large && <polygon points={'0,80 ' + points + ' 300,80'} fill="currentColor" opacity=".08" />}
    <polyline points={points} fill="none" stroke="currentColor" strokeWidth={large ? 2 : 1.5} vectorEffect="non-scaling-stroke" />
  </svg>;
}

function Insight({ scan, symbol, name, limit }: { scan: MarketScan; symbol: string; name?: string | null; limit: number }) {
  const [amount, setAmount] = useState('1000');
  const h = scan.history;
  const checks: [boolean, string][] = [
    [scan.trend, 'Price and 20-session average above the 50-session average (' + usd(scan.slow) + ')'],
    [scan.near, pct(scan.distance) + ' from the 20-session average of ' + usd(scan.fast) + ' · within ±2% required'],
    [scan.volatility <= limit, scan.volatility.toFixed(2) + '% daily volatility · limit ' + limit + '%'],
    [!!h && h.median > 0 && h.average > 0, 'Positive median and average after costs across at least 10 setups'],
  ];
  return <div className={box + ' space-y-4 p-4 sm:p-5'}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0"><h3 className="text-xl font-extrabold">{assetCode(symbol)}</h3><p className="text-xs text-secondary">{name}</p></div>
      <div className="text-right"><b className="text-xl tabular-nums">{usd(scan.close)}</b><p className={'text-xs font-bold ' + tone(scan.daily)}>{pct(scan.daily)} last session</p></div>
    </div>
    <Trend prices={scan.prices} large />
    <div className="flex justify-between text-[11px] text-secondary"><span>60 sessions · USD</span><span>Close · {date(scan.date)}</span></div>
    <div className={'rounded-xl border p-3 text-sm ' + (scan.reason ? 'border-border bg-background' : 'border-primary/20 bg-primary/5')}>
      <b>{scan.reason ? 'Wait' : 'Paper trade candidate'}</b>
      <p className="mt-1 text-xs leading-relaxed">{scan.reason || 'The uptrend, price zone and volatility checks passed. Model a long entry at the next open and an exit at the tenth session’s close.'}</p>
      {!scan.stale && <p className="mt-1 text-xs text-secondary">Price zone {usd(scan.fast * .98)} – {usd(scan.fast * 1.02)}. Recheck at the open if the price gaps.</p>}
    </div>
    <ul className="space-y-2 text-xs">{checks.map(([ok, text]) => <li key={text} className="flex items-start gap-2">
      {ok ? <CheckCircle2 size={15} className="shrink-0 text-emerald-500" /> : <CircleDashed size={15} className="shrink-0 text-secondary" />}{text}
    </li>)}</ul>
    <div className="space-y-3 border-t border-border pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h4 className="text-sm font-bold">Past 10-session outcomes</h4><p className="text-xs text-secondary">{scan.samples} completed, non-overlapping setups</p></div>
        {h && <label className="text-xs text-secondary">Paper amount · USD<input type="number" min="0" max="10000000" value={amount} className={field + ' ml-2 w-24'} onChange={e => setAmount(e.target.value)} /></label>}
      </div>
      {!h ? <p className="text-xs text-secondary">Fewer than 10 examples. Return estimates are hidden.</p> : <>
        <div className="grid grid-cols-3 gap-1.5">{([['25th pct.', h.lower], ['Median', h.median], ['75th pct.', h.upper]] as const).map(([label, value]) =>
          <div key={label} className="min-w-0 rounded-xl bg-background p-2 text-center tabular-nums">
            <p className="text-[11px] text-secondary">{label}</p><p className={'text-sm font-extrabold ' + tone(value)}>{pct(value)}</p>
            {+amount > 0 && +amount <= 1e7 && <p className="break-words text-xs">{usd(value * +amount / 100)}</p>}
          </div>)}</div>
        <p className="text-xs leading-relaxed">Positive in <b>{h.positive.toFixed(0)}%</b> of past setups. Average <b>{pct(h.average)}</b>. Worst exit <b>{pct(h.worst)}</b>. Deepest dip from entry <b className="text-red-500">{pct(h.worstDip)}{+amount > 0 && +amount <= 1e7 && ' (' + usd(h.worstDip * +amount / 100) + ')'}</b>.</p>
        <p className="text-xs text-secondary">The middle half of past outcomes fell between the 25th and 75th percentiles. Losses can exceed the worst example.</p>
      </>}
    </div>
  </div>;
}

type Result = { data?: StockIntradayHistory; error?: string };
export default function MarketTracker() {
  const [list, setList] = useState(initialList);
  const [results, setResults] = useState<Record<string, Result>>({});
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState('');
  const [kind, setKind] = useState<MarketKind>('Stocks');
  const [filter, setFilter] = useState('All');
  const [ticker, setTicker] = useState('');
  const [limit, setLimit] = useState(1.5);
  const [cost, setCost] = useState(.2);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const cache = React.useRef(new Map<string, Result>());
  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(list)); } catch { setError('Watchlist changes are temporary on this device.'); }
    const controller = new AbortController();
    const queue = list.filter(item => !cache.current.has(item.symbol));
    setBusy(!!queue.length);
    async function worker() {
      while (queue.length && !controller.signal.aborted) {
        const { symbol } = queue.shift()!;
        let result: Result;
        try {
          const data = await fetchStockIntradayHistory(symbol, '1d', AbortSignal.any([controller.signal, AbortSignal.timeout(18000)]), '5y');
          if (data.currency !== 'USD' || data.symbol.toUpperCase() !== symbol) throw new Error('Check the USD ticker.');
          result = { data };
        } catch (err) { result = { error: err instanceof Error ? err.message : 'Prices unavailable' }; }
        if (controller.signal.aborted) return;
        cache.current.set(symbol, result);
        setResults(prev => ({ ...prev, [symbol]: result }));
      }
    }
    Promise.all([worker(), worker(), worker()]).then(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [list, refresh]);
  function reload() { cache.current.clear(); setResults({}); setRefresh(v => v + 1); }
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === 'visible') reload(); }, 3600000);
    return () => clearInterval(timer);
  }, []);
  const rows = useMemo(() => list.map(item => {
    const result = results[item.symbol];
    let scan: MarketScan | undefined, problem = result?.error;
    if (result?.data) {
      try { scan = scanMarket(result.data.candles, item.kind, limit, cost); }
      catch (err) { problem = err instanceof Error ? err.message : 'No history'; }
    }
    return { ...item, scan, problem, name: result?.data?.name };
  }).sort((a,b) => Number(!b.scan?.reason && !!b.scan) - Number(!a.scan?.reason && !!a.scan)
    || (a.scan?.volatility ?? Infinity) - (b.scan?.volatility ?? Infinity)), [list, results, limit, cost]);
  const candidates = rows.filter(row => row.scan && !row.scan.reason);
  const current = rows.filter(row => row.scan && !row.scan.stale);
  const aboveLimit = current.filter(row => row.scan!.volatility > limit);
  const nearMisses = current.filter(row => {
    const s = row.scan!;
    return s.reason === 'Price is outside the pullback zone.' && s.history && s.history.median > 0 && s.history.average > 0;
  });
  const visible = filter === 'Candidates' ? candidates : rows.filter(row => filter === 'All' || row.kind === filter);
  const active = visible.find(row => row.symbol === selected) || visible[0];
  function add(e: React.FormEvent) {
    e.preventDefault();
    const symbol = marketSymbol(ticker, kind);
    if (!symbol) return setError('Enter a US ticker or select Crypto and enter a coin symbol.');
    if (!list.some(item => item.symbol === symbol)) {
      if (list.length >= 24) return setError('Remove a symbol before adding another. The limit is 24.');
      setList([...list, { kind, symbol }]);
    }
    setFilter('All'); setSelected(symbol); setTicker(''); setError('');
  }
  return <section aria-label="Market tracker" className="space-y-4 text-textMain">
    <div className={box + ' space-y-4 p-4 sm:p-5'}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-primary"><Activity size={16} />Market tracker</p>
          <h2 className="mt-1 text-xl font-extrabold" aria-live="polite">{busy ? 'Checking daily closes…' : candidates.length ? candidates.length + ' paper trade ' + (candidates.length === 1 ? 'candidate' : 'candidates') : 'No setups passed'}</h2>
          <p className="mt-1 text-xs text-secondary">Long only · 10 sessions · {current.length} of {list.length} current · Yahoo Finance</p>
        </div>
        <button type="button" onClick={reload} disabled={busy} className={field + ' flex items-center gap-2 disabled:opacity-60'}><RefreshCw size={14} className={busy ? 'animate-spin' : ''} />Refresh</button>
      </div>
      <div className="flex flex-wrap gap-3 text-xs text-secondary">
        <label>Daily volatility limit<select className={field + ' ml-2'} value={limit} onChange={e => setLimit(+e.target.value)}>{[.75,1,1.5,2,3,5].map(v => <option key={v} value={v}>{v}%</option>)}</select></label>
        <label>Round-trip costs<select className={field + ' ml-2'} value={cost} onChange={e => setCost(+e.target.value)}>{[0,.1,.2,.5,1].map(v => <option key={v} value={v}>{v}%</option>)}</select></label>
      </div>
      {!busy && current.length > 0 && <div className="rounded-xl border border-primary/15 bg-primary/5 p-3 text-sm leading-relaxed">
        <b>Market brief</b>
        <p>{current.filter(r => r.scan!.trend).length} of {current.length} current symbols are in an uptrend. {aboveLimit.length
          ? aboveLimit.length + ' exceed the volatility limit, including ' + aboveLimit.slice(-3).reverse().map(row => assetCode(row.symbol)).join(', ') + '.'
          : 'All are within the volatility limit.'}</p>
        {candidates.length > 0 ? <p>Lowest volatility among candidates · <b>{assetCode(candidates[0].symbol)}</b> at {candidates[0].scan!.volatility.toFixed(2)}% daily. Its worst historical exit was {pct(candidates[0].scan!.history!.worst)}.</p>
          : nearMisses.length > 0 ? <p>Watch {nearMisses.slice(0,3).map(row => assetCode(row.symbol)).join(', ')} for a move back within 2% of the 20-session average. Recheck the other conditions then.</p>
          : <p>No entry meets all the rules. Check again after the next daily close.</p>}
      </div>}
      <p className="text-xs leading-relaxed text-secondary">Lower volatility can still mean losses. These are historical simulations with no live orders or guaranteed returns.</p>
    </div>
    <SwingPortfolioPlan rows={rows} cost={cost} />
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <div className={box + ' overflow-hidden'}>
        <div className="space-y-3 p-4">
          <form onSubmit={add} className="flex gap-2">
            <select aria-label="Asset type" className={field} value={kind} onChange={e => setKind(e.target.value as MarketKind)}>{kinds.map(k => <option key={k}>{k}</option>)}</select>
            <input aria-label="Watchlist symbol" value={ticker} onChange={e => setTicker(e.target.value)} className={field + ' w-0 flex-1 uppercase'} placeholder={kind === 'Crypto' ? 'DOGE' : 'Ticker'} />
            <button className="flex items-center gap-1 rounded-lg bg-primary px-3 text-xs font-bold text-white"><Plus size={14}/>Add</button>
          </form>
          {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
          <div className="flex flex-wrap gap-1">{['All', 'Candidates', ...kinds].map(k => <button type="button" key={k} onClick={() => { setFilter(k); setSelected(''); }} aria-pressed={filter === k}
            className={'rounded-lg px-2 py-1.5 text-xs font-bold ' + (k === filter ? 'bg-primary/10 text-primary' : 'text-secondary hover:bg-background')}>{k}</button>)}</div>
          <p className="text-[11px] text-secondary">Candidates first, then lowest daily volatility</p>
        </div>
        <div className="max-h-[50vh] overflow-y-auto lg:max-h-[640px]">
          {visible.map(({ symbol, kind, scan, problem }) => <div key={symbol} className={'flex items-center border-t border-border ' + (active?.symbol === symbol ? 'bg-primary/5' : '')}>
            <button type="button" onClick={() => setSelected(symbol)} aria-pressed={active?.symbol === symbol} className="flex min-w-0 flex-1 items-center justify-between gap-2 py-3 pl-3 text-left text-xs hover:bg-primary/5">
              <span className="min-w-0"><b className="block truncate text-sm">{assetCode(symbol)}</b><span className="text-secondary">{kind}</span></span>
              {scan ? <><Trend prices={scan.prices}/><span className="text-right tabular-nums"><b className="block">{usd(scan.close)}</b><span className={tone(scan.daily)}>{pct(scan.daily)}</span></span>
                <span className="w-20 text-right"><b className={scan.reason ? 'text-secondary' : 'text-primary'}>{scan.stale ? 'Stale' : scan.reason ? 'Wait' : 'Candidate'}</b><span className="block text-[11px] text-secondary">{scan.volatility.toFixed(2)}% vol</span></span></> : <span className="text-secondary">{problem ? 'Unavailable' : 'Loading…'}</span>}
            </button>
            <button type="button" className="p-2 text-secondary hover:text-red-500" aria-label={'Remove ' + symbol} onClick={() => { setList(list.filter(r => r.symbol !== symbol)); cache.current.delete(symbol); }}><X size={14}/></button>
          </div>)}
          {!visible.length && <p className="p-4 text-sm text-secondary">{busy ? 'Scanning…' : 'No matches. Add a symbol or change filters.'}</p>}
        </div>
      </div>
      {active && (active.scan ? <Insight scan={active.scan} symbol={active.symbol} name={active.name} limit={limit}/> : <div className={box + ' p-5 text-sm'}>{active.symbol} · {active.problem || 'Loading daily prices…'}</div>)}
    </div>
    <details className={box + ' p-4 text-xs leading-relaxed text-secondary'}>
      <summary className="cursor-pointer font-bold text-textMain">How the screen works and what it misses</summary>
      <p className="mt-2">US stocks, ETFs and USD crypto pairs use up to five years of daily prices. Crypto trades seven days a week. Volatility measures the standard deviation of the last 20 daily percentage changes. A setup needs a rising trend, a close within 2% of its 20-session average and volatility below or equal to your limit.</p>
      <p className="mt-2">The simulation takes the next opening price after each qualifying close, holds for 10 sessions and subtracts your cost percentage once. It skips overlapping trades. Outcomes describe the price rules before the final average and median checks. They use the same history as those checks, so they can overstate future results.</p>
      <p className="mt-2">Excludes dividends, taxes, currency conversion and events like upcoming earnings. Actual spreads, price gaps and fees can change the result. Check fresh quotes before making decisions. The watchlist stays on this device and refreshes hourly while visible.</p>
    </details>
  </section>;
}
