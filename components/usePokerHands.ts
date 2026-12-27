import { useCallback, useEffect, useMemo, useState } from 'react';
import { parseHand, type HandGame, type ParsedHand } from '../services/ggHandHistory';
import { loadStoredHands, POKER_HANDS_EVENT, type StoredHand } from '../services/pokerHandStore';

// The imported hand histories, synced with the account and parsed, for one game (tournaments or
// cash). Reloads whenever hands are imported or deleted anywhere in the app.
export function usePokerHands(game: HandGame) {
  const [stored, setStored] = useState<StoredHand[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [synced, setSynced] = useState(false);

  const reload = useCallback(() => {
    loadStoredHands()
      .then(result => { setStored(result.hands); setNotice(result.notice); setSynced(result.synced); setLoadError(''); })
      .catch(failure => { setStored([]); setLoadError(failure instanceof Error ? failure.message : 'Could not read saved hands.'); });
  }, []);
  useEffect(() => {
    reload();
    window.addEventListener(POKER_HANDS_EVENT, reload);
    return () => window.removeEventListener(POKER_HANDS_EVENT, reload);
  }, [reload]);

  const all = useMemo(() => (stored || []).map(h => parseHand(h.raw)).filter((h): h is ParsedHand => Boolean(h)), [stored]);
  const parsed = useMemo(() => all.filter(h => h.game === game), [all, game]);
  const existingIds = useMemo(() => new Set((stored || []).map(h => h.id)), [stored]);
  const otherGameHands = all.length - parsed.length;
  return { loading: stored === null, parsed, existingIds, otherGameHands, loadError, notice, synced };
}
