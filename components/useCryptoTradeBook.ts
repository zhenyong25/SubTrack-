import { useEffect, useMemo, useState } from 'react';
import type { CryptoSource, CryptoTransaction } from '../types';
import { loadCryptoTransactions, supportsHistory } from '../services/cryptoHistoryService';
import { dailyUsdPrices, FIAT, type DailyPriceOf } from '../services/cryptoDailyPrices';
import { pnlPriceAssets } from '../services/cryptoPnl';
import { buildTradeBook, type TradeBook } from '../services/cryptoTrades';

// Every exchange's synced history, priced, turned into closed trades and open positions for the
// Trades tab. Bump refreshKey after a sync to read the records again. livePrices (symbol -> USD)
// values open positions at the dashboard's live price instead of yesterday's close.

export interface TradeBookState {
  loading: boolean;
  progress?: { done: number; total: number };
  book?: TradeBook;
  counted: Array<{ source: CryptoSource; records: number; futures: number }>;
  error?: string;
}

export function useCryptoTradeBook(sources: CryptoSource[], refreshKey: number, livePrices: Map<string, number>): TradeBookState {
  const historySources = useMemo(() => sources.filter(supportsHistory), [sources]);
  const key = historySources.map(source => source.id).join(',');
  const [loaded, setLoaded] = useState<{ items: Array<{ source: CryptoSource; items: CryptoTransaction[] }>; priceOf: DailyPriceOf; today: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!historySources.length) { setLoaded(null); return undefined; }
    const abort = new AbortController();
    setLoading(true);
    setError(undefined);
    (async () => {
      const items = await Promise.all(historySources.map(async source => ({ source, items: (await loadCryptoTransactions(source.id)).transactions })));
      if (abort.signal.aborted) return;
      const today = new Date().toISOString().slice(0, 10);
      const priceOf = await dailyUsdPrices(pnlPriceAssets(items.flatMap(entry => entry.items)), FIAT, today, abort.signal, (done, total) => setProgress({ done, total }));
      if (abort.signal.aborted) return;
      setLoaded({ items, priceOf, today });
    })().catch(failure => {
      if ((failure as Error)?.name !== 'AbortError') setError(failure instanceof Error ? failure.message : 'Could not load the trade history');
    }).finally(() => { if (!abort.signal.aborted) { setLoading(false); setProgress(undefined); } });
    return () => abort.abort();
  }, [key, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const book = useMemo(() => loaded
    ? buildTradeBook(loaded.items.map(entry => ({ sourceId: entry.source.id, items: entry.items })), loaded.priceOf, loaded.today, asset => livePrices.get(asset.toUpperCase()))
    : undefined, [loaded, livePrices]);
  const counted = useMemo(() => (loaded?.items || []).map(entry => ({
    source: entry.source, records: entry.items.length, futures: entry.items.filter(item => item.type === 'futures-trade').length,
  })), [loaded]);
  return { loading, progress, book, counted, error };
}
