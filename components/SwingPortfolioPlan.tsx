import React, { useEffect, useMemo, useState } from 'react';
import { ShieldCheck, Wallet } from 'lucide-react';
import { assetCode, type MarketKind, type MarketScan } from '../services/marketTracker';
import { buildPlan, DEFAULT_PLAN, type PlanLine, type PlanSettings } from '../services/swingPortfolio';

const storageKey = 'subtrack.marketTracker.plan.v1';
const field = 'min-w-0 rounded-lg border border-border bg-background px-2 py-1.5 text-sm font-semibold text-textMain';
const box = 'min-w-0 rounded-2xl border border-border bg-surface shadow-sm';
const usd = (x: number) => x.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: Math.abs(x) < 1 && x ? 4 : 2 });
const units = (line: PlanLine) => line.units.toLocaleString('en-US', { maximumFractionDigits: line.kind === 'Crypto' ? 6 : 4 });
const kindColor: Record<MarketKind | 'Cash', string> = { ETFs: 'bg-sky-500', Stocks: 'bg-violet-500', Crypto: 'bg-amber-500', Cash: 'bg-slate-300 dark:bg-slate-600' };

function loadSettings(): PlanSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (saved && typeof saved === 'object') {
      const merged = { ...DEFAULT_PLAN, ...saved };
      if (Object.entries(DEFAULT_PLAN).every(([key, value]) => typeof merged[key as keyof PlanSettings] === typeof value)) return merged;
    }
  } catch { /* storage unavailable */ }
  return DEFAULT_PLAN;
}

export interface PlanRow { symbol: string; kind: MarketKind; scan?: MarketScan }

export default function SwingPortfolioPlan({ rows, cost }: { rows: PlanRow[]; cost: number }) {
  const [settings, setSettings] = useState(loadSettings);
  const [accountText, setAccountText] = useState(String(settings.account));
  useEffect(() => { try { localStorage.setItem(storageKey, JSON.stringify(settings)); } catch { /* preference only */ } }, [settings]);
  const set = <K extends keyof PlanSettings>(key: K, value: PlanSettings[K]) => setSettings(current => ({ ...current, [key]: value }));

  const scans = useMemo(() => new Map(rows.filter(row => row.scan).map(row => [row.symbol, row.scan!])), [rows]);
  const plan = useMemo(() => buildPlan(rows
    // Only current prices with a backtest; "watch" keeps uptrends that are waiting for a pullback.
    .filter(row => row.scan && !row.scan.stale && row.scan.history && (!row.scan.reason || row.scan.trend))
    .map(row => ({ symbol: row.symbol, kind: row.kind, price: row.scan!.close, volatility: row.scan!.volatility, ready: !row.scan!.reason, dates: row.scan!.dates, prices: row.scan!.prices, median: row.scan!.history!.median })),
  settings), [rows, settings]);

  const taken = plan.lines.filter(line => !line.skipped);
  const account = settings.account;
  const segments = ([...(['ETFs', 'Stocks', 'Crypto'] as MarketKind[]).map(kind => [kind, plan.byKind[kind]] as const), ['Cash', plan.cash] as const]).filter(([, value]) => value > 0);
  const select = <K extends keyof PlanSettings>(label: string, key: K, options: number[], format: (v: number) => string) =>
    <label className="flex flex-col gap-1 text-[11px] text-secondary">{label}
      <select className={field} value={settings[key] as number} onChange={e => set(key, Number(e.target.value) as PlanSettings[K])}>{options.map(v => <option key={v} value={v}>{format(v)}</option>)}</select>
    </label>;

  return <div className={box + ' space-y-4 p-4 sm:p-5'}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-primary"><Wallet size={16} />Swing portfolio plan</p>
        <h2 className="mt-1 text-xl font-extrabold">{taken.length ? `${taken.length} ${taken.length === 1 ? 'position' : 'positions'} · ${usd(plan.invested)} invested` : `No entries · ${usd(account)} in cash`}</h2>
        <p className="mt-1 text-xs text-secondary">Each position is sized so that hitting its stop loses about {settings.riskPct}% of the account ({usd(account * settings.riskPct / 100)}).</p>
      </div>
    </div>

    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
      <label className="flex flex-col gap-1 text-[11px] text-secondary">Account · USD
        <input type="number" min="50" max="10000000" step="50" className={field} value={accountText}
          onChange={e => { setAccountText(e.target.value); const v = Number(e.target.value); if (v >= 50 && v <= 1e7) set('account', v); }} />
      </label>
      {select('Risk per trade', 'riskPct', [0.5, 1, 1.5, 2], v => `${v}%`)}
      {select('Max open risk', 'heatPct', [3, 4, 5, 6, 8, 10], v => `${v}%`)}
      {select('Stop width', 'stopMult', [2, 2.5, 3], v => `${v}× daily vol`)}
      {select('Max position', 'maxPositionPct', [20, 25, 30, 40, 50], v => `${v}%`)}
      {select('Crypto cap', 'cryptoCapPct', [0, 10, 20, 30, 50], v => `${v}%`)}
      {select('Cash reserve', 'reservePct', [0, 5, 10, 20], v => `${v}%`)}
      <label className="flex items-center gap-2 self-end pb-2 text-xs font-semibold"><input type="checkbox" checked={settings.fractional} onChange={e => set('fractional', e.target.checked)} />Fractional shares</label>
    </div>

    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      {([
        ['Invested', usd(plan.invested), `${account ? (plan.invested / account * 100).toFixed(0) : 0}% of account`],
        ['Cash', usd(plan.cash), `${settings.reservePct}% always kept`],
        ['Open risk', usd(plan.risk), `${plan.riskPct.toFixed(1)}% if every stop hits · limit ${settings.heatPct}%`],
        ['Positions', String(taken.length), `${plan.watch.length} on watch`],
      ] as const).map(([label, value, note]) => <div key={label} className="rounded-xl bg-background p-3">
        <p className="text-[11px] text-secondary">{label}</p><p className="text-lg font-extrabold tabular-nums">{value}</p><p className="text-[11px] text-secondary">{note}</p>
      </div>)}
    </div>

    <div>
      <div className="flex h-3 overflow-hidden rounded-full" role="img" aria-label={segments.map(([k, v]) => `${k} ${(v / account * 100).toFixed(0)}%`).join(', ')}>
        {segments.map(([kind, value]) => <span key={kind} className={kindColor[kind]} style={{ width: `${value / account * 100}%` }} />)}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-3 text-[11px] text-secondary">{segments.map(([kind, value]) => <span key={kind} className="flex items-center gap-1"><span className={'h-2 w-2 rounded-full ' + kindColor[kind]} />{kind} {(value / account * 100).toFixed(0)}%</span>)}</div>
    </div>

    <div>
      <h3 className="text-sm font-bold">Enter at the next open</h3>
      {!plan.lines.length ? <p className="mt-1 rounded-xl border border-dashed border-border p-3 text-xs text-secondary">No setups passed today. Staying in cash is a position too. Check again after the next daily close.</p>
        : <div className="mt-2 divide-y divide-border rounded-xl border border-border">{plan.lines.filter(line => !line.skipped || !line.skipped.startsWith("No cash")).map(line => <div key={line.symbol} className={'grid grid-cols-2 gap-x-3 gap-y-1 p-3 text-xs sm:grid-cols-[1.1fr_1fr_1fr_1fr_1.6fr] sm:items-center ' + (line.skipped ? 'opacity-60' : '')}>
          <div><b className="text-sm">{assetCode(line.symbol)}</b> <span className="text-secondary">{line.kind}</span></div>
          {line.skipped ? <p className="col-span-2 text-secondary sm:col-span-4">{line.skipped}</p> : <>
            <div className="tabular-nums"><b>{usd(line.amount)}</b><span className="block text-secondary">{line.weightPct.toFixed(0)}% · {units(line)} @ {usd(line.price)}</span></div>
            <div className="tabular-nums"><span className="text-secondary">Stop </span><b>{usd(line.stopPrice)}</b><span className="block text-red-500">−{line.stopPct.toFixed(1)}%</span></div>
            <div className="tabular-nums"><span className="text-secondary">Risk </span><b>{usd(line.risk)}</b><span className="block text-secondary">{account ? (line.risk / account * 100).toFixed(2) : 0}% of account</span></div>
            <div className="col-span-2 text-[11px] text-secondary sm:col-span-1">
              {line.correlatedWith && <p>Moves with {assetCode(line.correlatedWith.symbol)} (r {line.correlatedWith.r.toFixed(2)}), so half risk</p>}
              {line.limits.length > 0 && <p>Smaller because of the {line.limits.join(', ')}</p>}
              {!line.correlatedWith && !line.limits.length && <p>Full risk budget</p>}
            </div>
          </>}
        </div>)}</div>}
      {plan.lines.some(line => line.skipped?.startsWith("No cash")) && <p className="mt-2 text-[11px] text-secondary">Also passed, but no cash is left: {plan.lines.filter(line => line.skipped?.startsWith("No cash")).map(line => assetCode(line.symbol)).join(", ")}. Lower the max position or risk per trade to fit more, or wait for a position to close.</p>}
    </div>

    {plan.watch.length > 0 && <div>
      <h3 className="text-sm font-bold">On watch: in an uptrend, waiting for a pullback</h3>
      <p className="text-[11px] text-secondary">Sizing if it sets up as your only new trade. Enter only once it shows up as a candidate.</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">{plan.watch.slice(0, 6).map(line => {
        const scan = scans.get(line.symbol);
        return <div key={line.symbol} className="rounded-xl bg-background p-3 text-xs">
          <div className="flex justify-between gap-2"><b className="text-sm">{assetCode(line.symbol)}</b><span className="tabular-nums">{usd(line.amount)} · stop −{line.stopPct.toFixed(1)}%</span></div>
          {scan && <p className="mt-1 text-secondary">Pullback zone {usd(scan.fast * 0.98)}–{usd(scan.fast * 1.02)} · now {usd(scan.close)}</p>}
        </div>;
      })}</div>
    </div>}

    <details className="rounded-xl border border-border p-3 text-xs leading-relaxed">
      <summary className="flex cursor-pointer items-center gap-2 font-bold"><ShieldCheck size={14} className="text-primary" />Trading rules for this plan</summary>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-secondary">
        <li>Enter only at the open after a candidate close. If the price opens outside the pullback zone, skip the trade.</li>
        <li>Place the stop order as soon as you're filled, and never move it lower.</li>
        <li>Exit at the stop or at the 10th session's close. That is what the past outcomes measured.</li>
        <li>Re-run after each daily close. A closed position frees its risk for the next setup.</li>
        <li>After three stop-outs in a row, or once the account is down 6% from its high, halve the risk per trade until it recovers.</li>
        <li>Fees matter on a small account: a $1 fee each way on a $200 position is a 1% round trip. Set Round-trip costs above to match your broker (now {cost}%).</li>
      </ol>
      <p className="mt-2 text-secondary">Stops can gap: a price can open below the stop, especially for crypto and around earnings, so a real loss can be bigger than the planned risk. This is a planning aid based on past prices, not financial advice.</p>
    </details>
  </div>;
}
