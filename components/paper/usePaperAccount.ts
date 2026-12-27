import { useCallback, useEffect, useState } from 'react';
import { PAPER_KEY, parseAccount, type PaperAccount } from '../../services/paperTrading';

// The paper account, kept in this browser's localStorage and shared by every view of the Paper
// tab (and other open tabs of the app, via the storage event).
const listeners = new Set<() => void>();
const read = () => { try { return parseAccount(localStorage.getItem(PAPER_KEY)); } catch { return undefined; } };
let current: PaperAccount | undefined;
let loaded = false;

export function usePaperAccount() {
  const [account, setAccount] = useState<PaperAccount | undefined>(() => { if (!loaded) { current = read(); loaded = true; } return current; });
  useEffect(() => {
    const sync = () => setAccount(current);
    const fromOtherTab = (e: StorageEvent) => { if (e.key === PAPER_KEY) { current = read(); listeners.forEach(fn => fn()); } };
    listeners.add(sync); window.addEventListener('storage', fromOtherTab);
    return () => { listeners.delete(sync); window.removeEventListener('storage', fromOtherTab); };
  }, []);
  const update = useCallback((fn: (a: PaperAccount | undefined) => PaperAccount | undefined) => {
    current = fn(current);
    try { if (current) localStorage.setItem(PAPER_KEY, JSON.stringify(current)); else localStorage.removeItem(PAPER_KEY); } catch { /* private mode: this visit only */ }
    listeners.forEach(listener => listener());
  }, []);
  return { account, update };
}
