import { useEffect, useMemo, useState } from 'react';
import type { CryptoSource } from '../types';
import { loadHistoryGain, type HistoryGain } from '../services/cryptoHistoryGains';
import { supportsHistory } from '../services/cryptoHistoryService';

// Gain-or-loss series for every exchange with a synced history, keyed by source id. Bump refreshKey
// after a sync or import to read the records again.
export function useCryptoHistoryGains(sources: CryptoSource[], refreshKey = 0) {
  const ownWallets = useMemo(() => new Map(sources.filter(source => source.kind === 'wallet' && source.address).map(source => [source.address!.toLowerCase(), source.label])), [sources]);
  const historySources = useMemo(() => sources.filter(supportsHistory), [sources]);
  const key = historySources.map(source => source.id).join(',') + '|' + [...ownWallets.keys()].join(',');
  const [gains, setGains] = useState<Map<string, HistoryGain>>(new Map());
  useEffect(() => {
    if (!historySources.length) { setGains(new Map()); return undefined; }
    const abort = new AbortController();
    void Promise.allSettled(historySources.map(source => loadHistoryGain(source, ownWallets, abort.signal))).then(results => {
      if (abort.signal.aborted) return;
      const next = new Map<string, HistoryGain>();
      results.forEach(result => { if (result.status === 'fulfilled' && result.value) next.set(result.value.sourceId, result.value); });
      setGains(next);
    });
    return () => abort.abort();
  }, [key, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return gains;
}
