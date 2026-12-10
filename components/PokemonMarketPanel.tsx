import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, ExternalLink, Loader2 } from 'lucide-react';
import { formatOriginal, formatQuote, useUsdRates, type Fx } from './PokemonPptPrices';
import type { PokemonTrackedCard } from '../services/pokemonCardService';
import { safeMarketUrl } from '../services/pokemonCardService';
import { fetchPokemonMarket, marketIdentityKey, readMarketSnapshots, saveMarketSnapshot, type PokemonMarketResult } from '../services/pokemonMarketService';
import { formatShortDate } from '../services/formatting';

const maxAge = 30 * 60 * 1000;
const PokemonMarketPanel: React.FC<{ card: PokemonTrackedCard; fx: Fx; onPrices?: () => void }> = ({ card, fx, onPrices }) => {
  const identity = marketIdentityKey(card);
  const [snapshots, setSnapshots] = useState<PokemonMarketResult[]>([]);
  const snapshotRef = useRef<PokemonMarketResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const latest = snapshots[0];
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let inFlight = false;
    const cached = readMarketSnapshots(card);
    snapshotRef.current = cached;
    setSnapshots(cached); setError('');
    async function load() {
      if (inFlight) return;
      inFlight = true; setLoading(true); setError('');
      try {
        const result = await fetchPokemonMarket(card, controller.signal);
        if (!active) return;
        // A failed refresh must not erase the last successful source quote.
        if (!result.quotes.length && snapshotRef.current[0]?.quotes.length) {
          setError(result.messages.join(' ') || 'No current quote returned. Showing the previous snapshot.'); return;
        }
        try { const next = saveMarketSnapshot(card, result); snapshotRef.current = next; setSnapshots(next); onPrices?.(); }
        catch {
          const next = [result, ...snapshotRef.current.filter(s => s.fetchedAt.slice(0, 10) !== result.fetchedAt.slice(0, 10))];
          snapshotRef.current = next; setSnapshots(next);
          setError('Prices fetched, but this device could not save the snapshot history.');
        }
      } catch (e) { if (active) setError(e instanceof Error ? e.message : 'Prices are temporarily unavailable.'); }
      finally { inFlight = false; if (active) setLoading(false); }
    }
    if (refresh || !cached[0] || Date.now() - Date.parse(cached[0].fetchedAt) > maxAge) void load();
    else setLoading(false);
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, maxAge);
    return () => { active = false; controller.abort(); clearInterval(timer); };
  }, [identity, refresh]);
  const quotes = latest?.quotes || [];
  // Your grade first, then the rest; every price in your currency with the source's figure beside it.
  const ordered = [...quotes.filter(q => q.grade === card.grade), ...quotes.filter(q => q.grade !== card.grade)];
  const owned = ordered.filter(q => q.grade === card.grade);
  const rates = useUsdRates([...quotes, ...snapshots.flatMap(s => s.quotes)].map(q => q.currency));
  const shown = (amount: number, currency: string) => formatQuote(amount, currency, fx, rates);
  const converted = (currency: string) => currency.toUpperCase() !== fx.currency;
  return <div className="space-y-3 rounded-2xl border border-border bg-background p-4">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h4 className="text-sm font-bold text-textMain">Market prices</h4>
        <p className="text-xs text-secondary">{latest ? `Updated ${new Date(latest.fetchedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : 'Free sources'} · shown in {fx.currency}</p>
      </div>
      <button type="button" disabled={loading} onClick={() => setRefresh(n => n + 1)} aria-label="Refresh market prices" title="Refresh market prices"
        className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-border text-secondary hover:text-textMain disabled:opacity-50"><RefreshCw size={14} className={loading ? 'animate-spin' : ''} /></button>
    </div>
    {error && <p role="alert" className="text-xs text-amber-600 dark:text-amber-400">{error}{latest && ' Showing the last saved prices.'}</p>}
    {loading && !latest && <p role="status" className="flex items-center gap-2 text-sm text-secondary"><Loader2 size={14} className="animate-spin" />Finding an exact match for this printing…</p>}
    {!loading && !owned.length && <p className="text-xs text-secondary">No free {card.grade === 'Raw' ? 'raw' : card.grade} price for this printing{quotes.length ? '; other grades are shown below.' : '.'}</p>}
    {ordered.length > 0 && <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
      {ordered.map((quote, i) => { const url = safeMarketUrl(quote.url); return <li key={`${quote.source}-${quote.sourceId}-${quote.grade}-${i}`} className="flex items-center gap-3 px-3 py-2.5" title={quote.basis}>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold ${quote.grade === card.grade ? 'bg-primary/10 text-primary' : 'bg-border/50 text-secondary'}`}>{quote.grade === 'Raw' ? 'Raw' : quote.grade}</span>
            {quote.variant && <span className="truncate text-xs capitalize text-secondary">{quote.variant}</span>}
          </div>
          <p className="mt-1 truncate text-xs text-secondary">{url ? <a className="inline-flex items-center gap-1 font-semibold text-primary hover:underline" href={url} target="_blank" rel="noopener noreferrer">{quote.source}<ExternalLink size={11} /></a> : quote.source}{quote.updatedAt && ` · ${formatShortDate(quote.updatedAt)}`}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-base font-extrabold tabular-nums text-textMain">{shown(quote.amount, quote.currency)}</p>
          {converted(quote.currency) && <p className="text-[11px] tabular-nums text-secondary">{formatOriginal(quote.amount, quote.currency)}</p>}
        </div>
      </li>; })}
    </ul>}
    {latest && latest.messages.map(message => <p key={message} className="text-xs text-secondary">{message}</p>)}
    {latest && <p className="text-[11px] text-secondary">Converted from each source's currency{fx.live ? ' at live rates' : ' at fixed rates'}. Graded prices are never estimated from raw prices.</p>}
    {snapshots.length > 0 && <><button type="button" className="text-xs font-bold text-primary" aria-expanded={showHistory} onClick={() => setShowHistory(!showHistory)}>{showHistory ? 'Hide' : 'Show'} price history ({snapshots.length} {snapshots.length === 1 ? 'day' : 'days'})</button>
      {showHistory && <div className="overflow-x-auto rounded-xl border border-border"><table className="w-full text-left text-xs"><thead className="bg-surface text-secondary"><tr>{['Date', 'Source', 'Grade', 'Variant', 'Price'].map(h => <th key={h} className={`p-2 font-semibold ${h === 'Price' ? 'text-right' : ''}`}>{h}</th>)}</tr></thead><tbody>{snapshots.flatMap(snapshot => snapshot.quotes.map((quote, i) => <tr key={`${snapshot.fetchedAt}-${i}`} className="border-t border-border"><td className="whitespace-nowrap p-2">{formatShortDate(snapshot.fetchedAt)}</td><td className="p-2">{quote.source}</td><td className="whitespace-nowrap p-2">{quote.grade}</td><td className="p-2 capitalize">{quote.variant}</td><td className="whitespace-nowrap p-2 text-right font-semibold tabular-nums">{shown(quote.amount, quote.currency)}{converted(quote.currency) && <span className="block text-[10px] font-normal text-secondary">{formatOriginal(quote.amount, quote.currency)}</span>}</td></tr>))}</tbody></table><p className="border-t border-border p-2 text-[11px] text-secondary">One snapshot per day, kept on this device, from your first fetch.</p></div>}</>}
  </div>;
};
export default PokemonMarketPanel;
