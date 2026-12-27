import { useEffect, useState } from 'react';
import { fetchStockIntradayHistory, type StockCandle, type StockHistoryRange } from '../../services/stockQuoteService';
import { cleanCandles } from '../../services/tickerTechnicalService';

// Daily candles for the Learn labs, cached for this visit so moving between topics (or two labs
// on the same ticker) doesn't refetch. Errors aren't cached.

export interface DailyHistory { candles: StockCandle[]; name: string | null; currency: string | null; currentPrice: number | null }
const cache = new Map<string, Promise<DailyHistory>>();

export function loadDailyCandles(symbol: string, range: StockHistoryRange): Promise<DailyHistory> {
  const key = `${symbol}|${range}`;
  let pending = cache.get(key);
  if (!pending) {
    pending = fetchStockIntradayHistory(symbol, '1d', undefined, range).then(h => ({
      candles: cleanCandles(h.candles), name: h.name, currency: h.currency, currentPrice: h.currentPrice ?? null,
    }));
    pending.catch(() => cache.delete(key));
    cache.set(key, pending);
  }
  return pending;
}

export function useDailyCandles(symbol: string, range: StockHistoryRange) {
  const [state, setState] = useState<{ key: string; data?: DailyHistory; error?: string }>({ key: '' });
  const key = `${symbol}|${range}`;
  useEffect(() => {
    let live = true;
    loadDailyCandles(symbol, range)
      .then(data => { if (live) setState({ key, data }); })
      .catch(failure => { if (live) setState({ key, error: failure instanceof Error ? failure.message : 'Could not load prices' }); });
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const current = state.key === key;
  return { data: current ? state.data : undefined, error: current ? state.error : undefined, loading: !current, stale: !current ? state.data : undefined };
}
