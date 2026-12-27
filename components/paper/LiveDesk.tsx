import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { fetchStockIntradayHistory, fetchStockQuote, normalizeTickerSymbol, type StockHistoryRange } from '../../services/stockQuoteService';
import { cleanCandles } from '../../services/tickerTechnicalService';
import { historicalVol } from '../../services/indicatorMath';
import { blackScholes, strikeStep } from '../../services/optionsLearnMath';
import { accountValue, buy, exitHit, multiplier, recordSnapshot, riskPerUnit, sell, type Instrument, type PaperAccount, type PaperLot } from '../../services/paperTrading';
import { BOX, H3, NOTE, NumberField, Segmented, Stat, money, pct, signedPct, tone } from '../learn/LearnKit';
import { loadDailyCandles } from '../learn/useDailyCandles';
import { SegmentedBar, slotColor, useDarkMode } from '../SeriesChart';
import { Figures, PlanLadder } from '../learn/LearnCharts';
import Coach from './Coach';
import { EMPTY_TAGS, TradeTags, type Tags } from './TradeTags';

// Live market: paper trades on today's (delayed) prices. Shares, or bought calls and puts priced
// with Black-Scholes from the stock's recent volatility (there's no live option-chain feed here).

const RATE = 0.04;
const YEAR = 365 * 86_400_000;
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(new Date(t).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
const ageRange = (openedAt: number): StockHistoryRange => {
  const days = (Date.now() - openedAt) / 86_400_000;
  return days < 80 ? '3mo' : days < 350 ? '1y' : days < 700 ? '2y' : '5y';
};
export const lotLabel = (l: Pick<PaperLot, 'symbol' | 'kind' | 'strike' | 'expiry'>) => (l.kind === 'stock' ? l.symbol : `${l.symbol} ${l.strike}${l.kind === 'call' ? 'C' : 'P'} · ${day(l.expiry!)}`);
const optionValue = (kind: Instrument, spot: number, strike: number, expiry: number, vol: number, now = Date.now()) =>
  blackScholes(kind as 'call' | 'put', { spot, strike, years: Math.max(0, (expiry - now) / YEAR), vol, rate: RATE }).price;
const OptionalNumber: React.FC<{ label: string; value: string; onChange: (v: string) => void; hint?: string }> = ({ label, value, onChange, hint }) => (
  <label className="block text-xs text-secondary">
    <span className="font-semibold">{label}</span>
    <span className="mt-1 flex items-center rounded-lg border border-border bg-background focus-within:ring-2 focus-within:ring-primary/30">
      <span className="pl-2.5 text-xs">$</span>
      <input type="number" inputMode="decimal" step="0.01" min="0" value={value} onChange={e => onChange(e.target.value)} placeholder="optional" className="w-full min-w-0 bg-transparent px-1.5 py-1.5 text-sm tabular-nums text-textMain outline-none" />
    </span>
    {hint && <span className="mt-0.5 block text-[10px]">{hint}</span>}
  </label>
);
const parseOptional = (text: string) => (text.trim() === '' ? undefined : Number(text));

const LiveDesk: React.FC<{ account: PaperAccount; update: (fn: (a: PaperAccount | undefined) => PaperAccount | undefined) => void; defaultSymbol: string }> = ({ account, update, defaultSymbol }) => {
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [vols, setVols] = useState<Record<string, number>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [notices, setNotices] = useState<string[]>([]);
  const [input, setInput] = useState(defaultSymbol);
  const [quote, setQuote] = useState<{ symbol: string; price: number; name: string | null; currency: string | null; at: number }>();
  const [quoting, setQuoting] = useState(false);
  const [ticketError, setTicketError] = useState<string>();
  const [kind, setKind] = useState<Instrument>('stock');
  const [qty, setQty] = useState(1);
  const [strike, setStrike] = useState(0);
  const [days, setDays] = useState<'30' | '60' | '90'>('30');
  const [stop, setStop] = useState('');
  const [target, setTarget] = useState('');
  const [tags, setTags] = useState<Tags>(EMPTY_TAGS);

  const unitValue = useCallback((lot: PaperLot) => {
    const spot = prices[lot.symbol];
    if (spot === undefined) return undefined;
    if (lot.kind === 'stock') return spot;
    const vol = vols[lot.symbol];
    return vol === undefined ? undefined : optionValue(lot.kind, spot, lot.strike!, lot.expiry!, vol);
  }, [prices, vols]);
  const { equity, marketValue, unrealised, totalReturn } = accountValue(account, unitValue);
  const liveLots = account.lots.filter(l => l.mode === 'live');
  const dark = useDarkMode();
  const allocation = (() => {
    const by = new Map<string, number>();
    liveLots.forEach(l => by.set(lotLabel(l), (by.get(lotLabel(l)) ?? 0) + l.qty * multiplier(l.kind) * (unitValue(l) ?? l.entry)));
    const sorted = Array.from(by.entries()).sort((x, y) => y[1] - x[1]);
    const top = sorted.slice(0, 6), rest = sorted.slice(6).reduce((t, [, v]) => t + v, 0);
    return [{ key: 'cash', label: 'Cash', value: Math.max(0, account.cash), color: dark ? '#64748b' : '#94a3b8' }, ...top.map(([label, value], i) => ({ key: label, label, value, color: slotColor(i, dark) })), ...(rest > 0 ? [{ key: 'other', label: 'Other', value: rest, color: slotColor(7, dark) }] : [])];
  })();

  const loadVol = async (symbol: string) => {
    const h = await loadDailyCandles(symbol, '3mo');
    const v = historicalVol(h.candles.map(c => c.close), 30);
    if (v) setVols(p => ({ ...p, [symbol]: v }));
    return v;
  };

  const getQuote = async (raw: string) => {
    const symbol = normalizeTickerSymbol(raw);
    if (!symbol) return;
    setQuoting(true); setTicketError(undefined);
    try {
      const q = await fetchStockQuote(symbol);
      const s = q.symbol || symbol;
      setQuote({ symbol: s, price: q.price, name: q.name, currency: q.currency, at: Date.now() });
      setPrices(p => ({ ...p, [s]: q.price }));
      const step = strikeStep(q.price);
      setStrike(Math.round(q.price / step) * step);
      setStop(''); setTarget('');
      void loadVol(s).catch(() => undefined);
    } catch (failure) { setQuote(undefined); setTicketError(failure instanceof Error ? failure.message : 'Could not get a price'); }
    finally { setQuoting(false); }
  };

  // Refresh prices, then fill stops / targets hit since the last visit and settle expired options.
  const refresh = useCallback(async () => {
    const lots = account.lots.filter(l => l.mode === 'live');
    if (!lots.length) return;
    setRefreshing(true);
    const fresh: Record<string, number> = {};
    await Promise.all(Array.from(new Set<string>(lots.map(l => l.symbol))).map(async s => { try { fresh[s] = (await fetchStockQuote(s)).price; } catch { /* keep the last price */ } }));
    const freshVols: Record<string, number> = {};
    await Promise.all(Array.from(new Set<string>(lots.filter(l => l.kind !== 'stock').map(l => l.symbol))).map(async s => { try { const v = await loadVol(s); if (v) freshVols[s] = v; } catch { /* model price waits */ } }));
    setPrices(p => ({ ...p, ...fresh }));
    const now = Date.now();
    const fills: Array<{ lot: PaperLot; price: number; at: number; reason: 'stop' | 'target' | 'expiry' }> = [];
    await Promise.all(lots.map(async lot => {
      const spot = fresh[lot.symbol];
      if (lot.kind !== 'stock') {
        if (spot === undefined) return;
        if (now >= lot.expiry!) { fills.push({ lot, price: Math.max(0, lot.kind === 'call' ? spot - lot.strike! : lot.strike! - spot), at: lot.expiry!, reason: 'expiry' }); return; }
        const vol = freshVols[lot.symbol];
        if (vol === undefined) return;
        const value = optionValue(lot.kind, spot, lot.strike!, lot.expiry!, vol, now);
        if (lot.stop !== undefined && value <= lot.stop) fills.push({ lot, price: value, at: now, reason: 'stop' });
        else if (lot.target !== undefined && value >= lot.target) fills.push({ lot, price: value, at: now, reason: 'target' });
        return;
      }
      if (lot.stop === undefined && lot.target === undefined) return;
      try {
        const history = await fetchStockIntradayHistory(lot.symbol, '1d', undefined, ageRange(lot.openedAt));
        const hit = exitHit(lot, cleanCandles(history.candles), spot !== undefined ? { price: spot, at: now } : undefined);
        if (hit) fills.push({ lot, price: hit.price, at: hit.at, reason: hit.reason as 'stop' | 'target' });
      } catch { /* try again next refresh */ }
    }));
    update(a => {
      if (!a) return a;
      let next = fills.reduce((acc, f) => (acc.lots.some(l => l.id === f.lot.id) ? sell(acc, f.lot.id, { price: f.price, at: f.at, reason: f.reason }) : acc), a);
      const value = (l: PaperLot) => {
        const spot = fresh[l.symbol] ?? prices[l.symbol];
        if (spot === undefined) return undefined;
        if (l.kind === 'stock') return spot;
        const vol = freshVols[l.symbol] ?? vols[l.symbol];
        return vol === undefined ? undefined : optionValue(l.kind, spot, l.strike!, l.expiry!, vol, now);
      };
      next = recordSnapshot(next, accountValue(next, value).equity, now);
      return next;
    });
    if (fills.length) setNotices(fills.map(f => `${lotLabel(f.lot)} ${f.reason === 'expiry' ? 'expired' : `hit its ${f.reason}`} on ${day(f.at)}: sold ${f.lot.qty} at ${money(f.price)}.`));
    setRefreshing(false);
  }, [account, update, prices, vols]); // eslint-disable-line react-hooks/exhaustive-deps

  const didInitial = useRef(false);
  useEffect(() => { if (!didInitial.current) { didInitial.current = true; void refresh(); } }, [refresh]);

  // ------------------------------------------------------------------------------------- ticket
  const vol = quote ? vols[quote.symbol] : undefined;
  const expiry = Date.now() + Number(days) * 86_400_000;
  const price = !quote ? undefined : kind === 'stock' ? quote.price : vol !== undefined && strike > 0 ? optionValue(kind, quote.price, strike, expiry, vol) : undefined;
  const mult = multiplier(kind);
  const stopN = parseOptional(stop), targetN = parseOptional(target);
  const usd = !quote?.currency || quote.currency === 'USD';
  const cost = price !== undefined ? qty * price * mult + account.fee : undefined;
  const perUnit = price !== undefined ? riskPerUnit({ kind, entry: price, stop: stopN }) : undefined;
  const riskAmt = perUnit !== undefined ? qty * mult * perUnit + account.fee : undefined;
  const rr = price !== undefined && perUnit && targetN !== undefined && targetN > price ? (targetN - price) / perUnit : undefined;
  const warnings: string[] = [];
  if (price !== undefined) {
    if (kind !== 'stock' && price < 0.01) warnings.push('At this strike the model values the option at almost nothing: it\'s too far out of the money to trade. Move the strike closer to the price.');
    if (kind === 'stock' && stopN === undefined) warnings.push('No stop: you haven\'t decided where you\'re wrong, and the trade will have no R.');
    if (stopN !== undefined && stopN >= price) warnings.push(`The stop must be below the ${kind === 'stock' ? 'price' : 'premium'}.`);
    if (targetN !== undefined && targetN <= price) warnings.push(`The target must be above the ${kind === 'stock' ? 'price' : 'premium'}.`);
    if (riskAmt !== undefined && riskAmt > equity * 0.02) warnings.push(`This risks ${pct(riskAmt / equity, 1)} of your account; the readiness check wants 2% or less.`);
    if (cost !== undefined && cost > account.cash) warnings.push('Not enough cash for this size.');
    if (!usd) warnings.push(`${quote!.symbol} trades in ${quote!.currency}; the paper account is in US dollars, so only USD-quoted stocks can be traded.`);
    if (!tags.method) warnings.push('Tag the method you\'re practising, so the scorecard can tell which skills work for you.');
  }
  const validQty = kind === 'stock' ? qty > 0 : Number.isInteger(qty) && qty >= 1;
  const canBuy = price !== undefined && price > 0 && usd && validQty && cost! <= account.cash + 1e-6 && (stopN === undefined || stopN < price) && (targetN === undefined || targetN > price);

  const placeBuy = () => {
    if (!quote || !canBuy || price === undefined) return;
    try {
      update(a => {
        if (!a) return a;
        const next = buy(a, { symbol: quote.symbol, name: quote.name ?? undefined, kind, strike: kind === 'stock' ? undefined : strike, expiry: kind === 'stock' ? undefined : expiry, qty, price: +price.toFixed(4), stop: stopN, target: targetN, method: tags.method, setup: tags.setup, note: tags.note, mode: 'live', equity });
        return recordSnapshot(next, equity);
      });
      setNotices([`Bought ${qty} ${kind === 'stock' ? quote.symbol : `${quote.symbol} ${strike} ${kind} contract${qty === 1 ? '' : 's'}`} at ${money(price)}.`]);
      setStop(''); setTarget(''); setTags(EMPTY_TAGS);
    } catch (failure) { setTicketError(failure instanceof Error ? failure.message : 'Order failed'); }
  };
  const closeLot = async (lot: PaperLot) => {
    try {
      const q = await fetchStockQuote(lot.symbol);
      setPrices(p => ({ ...p, [lot.symbol]: q.price }));
      let exit = q.price;
      if (lot.kind !== 'stock') { const v = vols[lot.symbol] ?? await loadVol(lot.symbol); if (v === undefined) throw new Error('No volatility to price the option.'); exit = optionValue(lot.kind, q.price, lot.strike!, lot.expiry!, v); }
      update(a => { if (!a) return a; const next = sell(a, lot.id, { price: +exit.toFixed(4), reason: 'manual' }); return recordSnapshot(next, next.cash + accountValue(next, unitValue).marketValue); });
      setNotices([`Sold ${lot.qty} ${lotLabel(lot)} at ${money(exit)}.`]);
    } catch (failure) { setNotices([failure instanceof Error ? failure.message : 'Could not get a price to sell at']); }
  };

  return (
    <div className="space-y-4" data-live-desk>
      <section className={BOX} aria-labelledby="live-acct">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 id="live-acct" className={H3}>Live market</h3>
            <p className={NOTE}>Real prices, delayed up to 15 minutes. Orders fill at the last price, even when the market is closed.</p>
          </div>
          <button type="button" onClick={() => void refresh()} disabled={refreshing || !liveLots.length} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-bold text-textMain disabled:opacity-50">{refreshing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}Refresh</button>
        </div>
        <Figures className="mt-3" data-paper-stats>
          <Stat label="Equity" value={money(equity)} note={<span className={tone(totalReturn)}>{signedPct(totalReturn, 2)} since the start</span>} />
          <Stat label="Cash" value={money(account.cash)} />
          <Stat label="Invested" value={money(marketValue)} note={`${liveLots.length} open`} />
          <Stat label="Open P/L" value={<span className={tone(unrealised)}>{money(unrealised)}</span>} />
        </Figures>
        <div className="mt-3" data-allocation><SegmentedBar title="Where the money is" parts={allocation} format={v => money(v, 0)} /></div>
        {notices.length > 0 && <div className="mt-3 space-y-1 rounded-xl bg-primary/5 p-3 text-xs text-textMain ring-1 ring-primary/15" role="status">{notices.map(n => <p key={n}>{n}</p>)}</div>}
      </section>

      <section className={BOX} aria-labelledby="ticket" data-order-ticket>
        <h3 id="ticket" className={H3}>Order ticket · buy</h3>
        <form className="mt-2 flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); void getQuote(input); }}>
          <label className="block"><span className="sr-only">Ticker</span><input value={input} onChange={e => setInput(e.target.value)} placeholder="Ticker, e.g. AAPL" className="w-36 rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm uppercase text-textMain" /></label>
          <button type="submit" className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-white">{quoting && <Loader2 size={13} className="animate-spin" />}Get price</button>
        </form>
        {ticketError && <p className="mt-2 text-xs text-red-600 dark:text-red-300">{ticketError}</p>}
        {quote && <>
          <p className="mt-3 text-sm text-textMain"><b>{quote.symbol}</b>{quote.name ? ` · ${quote.name}` : ''} <b className="ml-1 tabular-nums">{money(quote.price)}</b> <span className="text-xs text-secondary">{quote.currency ?? ''} · as of {new Date(quote.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span></p>
          <div className="mt-3"><Segmented label="Instrument" value={kind} onChange={k => { setKind(k); setQty(1); setStop(''); setTarget(''); }} options={[['stock', 'Shares'], ['call', 'Buy a call'], ['put', 'Buy a put']]} /></div>
          {kind !== 'stock' && <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <NumberField label="Strike" value={strike} onChange={setStrike} step={strikeStep(quote.price)} min={0.5} suffix="$" />
            <div className="text-xs text-secondary"><span className="font-semibold">Expires in</span><div className="mt-1"><Segmented label="Expiry" value={days} onChange={setDays} options={[['30', '30d'], ['60', '60d'], ['90', '90d']]} /></div></div>
            <p className="col-span-2 self-end text-[11px] text-secondary">Model premium {price !== undefined ? <b className="text-textMain">{money(price)}</b> : '…'} a share ({money(price !== undefined ? price * 100 : undefined)} a contract), from Black-Scholes with {vol !== undefined ? `${pct(vol, 0)} 30-day historical volatility` : 'volatility loading'} and a {RATE * 100}% rate. Real option prices differ, especially around earnings.</p>
          </div>}
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
            <NumberField label={kind === 'stock' ? 'Shares' : 'Contracts'} value={qty} onChange={v => setQty(kind === 'stock' ? Math.max(0, Math.round(v * 1000) / 1000) : Math.max(0, Math.floor(v)))} min={0} step={kind === 'stock' ? 0.001 : 1} hint={kind === 'stock' ? 'Fractions allowed' : '100 shares each'} />
            <OptionalNumber label={kind === 'stock' ? 'Stop loss' : 'Stop (premium)'} value={stop} onChange={setStop} hint={kind === 'stock' ? 'Sells if the price falls here' : 'Without one, the whole premium is the risk'} />
            <OptionalNumber label={kind === 'stock' ? 'Target' : 'Target (premium)'} value={target} onChange={setTarget} hint="Sells if it rises here" />
          </div>
          <div className="mt-3"><TradeTags value={tags} onChange={setTags} /></div>
          {price !== undefined && <PlanLadder entry={price} stop={stopN !== undefined && stopN < price ? stopN : undefined} target={targetN !== undefined && targetN > price ? targetN : undefined} risk={riskAmt} reward={targetN !== undefined && targetN > price ? qty * mult * (targetN - price) : undefined} unit="$" />}
          <Figures className="mt-3">
            <Stat label="Cost" value={money(cost)} note={cost !== undefined ? `${pct(cost / equity, 1)} of the account` : undefined} />
            <Stat label="Risk" value={riskAmt !== undefined ? <span className={tone(-1)}>{money(-riskAmt)}</span> : '—'} note={riskAmt !== undefined ? `${pct(riskAmt / equity, 2)} of the account` : 'set a stop'} />
            <Stat label="Reward : risk" value={rr !== undefined ? `${rr.toFixed(2)} : 1` : '—'} />
            <Stat label="Cash after" value={money(cost !== undefined ? account.cash - cost : undefined)} />
          </Figures>
          {warnings.length > 0 && <ul className="mt-2 space-y-1">{warnings.map(w => <li key={w} className="flex gap-1.5 text-xs text-amber-800 dark:text-amber-200"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{w}</li>)}</ul>}
          <button type="button" data-buy disabled={!canBuy} onClick={placeBuy} className="mt-3 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">Buy {qty} {kind === 'stock' ? quote.symbol : `${quote.symbol} ${strike} ${kind}${qty === 1 ? '' : 's'}`}</button>
        </>}
      </section>

      {quote && kind === 'stock' && <Coach key={quote.symbol} symbol={quote.symbol} price={quote.price} equity={equity} cash={account.cash} fee={account.fee}
        onUse={draft => { setQty(draft.qty); setStop(String(draft.stop)); setTarget(String(draft.target)); setTags(t => ({ ...t, method: 'quant', setup: 'Coach plan', note: t.note || draft.strategy })); document.getElementById('ticket')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }} />}

      <section className={BOX} aria-labelledby="positions" data-paper-positions>
        <h3 id="positions" className={H3}>Open positions</h3>
        {liveLots.length === 0 ? <p className={`${NOTE} mt-2`}>No open positions. Get a price above to place a trade.</p> :
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[38rem] text-xs">
              <thead><tr className="border-b border-border text-left text-[10px] uppercase tracking-wide text-secondary"><th className="py-1.5 font-bold">Position</th><th className="text-right font-bold">Qty</th><th className="text-right font-bold">Entry</th><th className="text-right font-bold">Now</th><th className="text-right font-bold">P/L</th><th className="text-right font-bold">Stop / target</th><th /></tr></thead>
              <tbody>{liveLots.map(lot => {
                const now = unitValue(lot);
                const pnl = now !== undefined ? lot.qty * multiplier(lot.kind) * (now - lot.entry) : undefined;
                return <tr key={lot.id} className="border-b border-border/60 last:border-0">
                  <td className="py-1.5 text-textMain"><b>{lotLabel(lot)}</b><span className="block text-[10px] text-secondary">{day(lot.openedAt)}{lot.setup ? ` · ${lot.setup}` : ''}</span></td>
                  <td className="text-right tabular-nums text-textMain">{lot.qty.toLocaleString()}</td>
                  <td className="text-right tabular-nums text-textMain">{money(lot.entry)}</td>
                  <td className="text-right tabular-nums text-textMain">{now !== undefined ? money(now) : '…'}</td>
                  <td className={`text-right font-bold tabular-nums ${tone(pnl)}`}>{money(pnl)}<span className="block text-[10px] font-normal">{now !== undefined ? signedPct(now / lot.entry - 1) : ''}</span></td>
                  <td className="text-right tabular-nums text-secondary">{lot.stop !== undefined ? money(lot.stop) : '—'} / {lot.target !== undefined ? money(lot.target) : '—'}</td>
                  <td className="pl-2 text-right"><button type="button" onClick={() => void closeLot(lot)} className="rounded-lg border border-border px-2 py-1 text-[11px] font-bold text-textMain hover:border-primary">Sell</button></td>
                </tr>;
              })}</tbody>
            </table>
          </div>}
      </section>
    </div>
  );
};

export default LiveDesk;
