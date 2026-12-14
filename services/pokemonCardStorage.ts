import { getSupabaseClient } from './appDataService';
import { mergePokemonCards, type PokemonTrackedCard } from './pokemonCardService';
import { writeWithSpace } from './deviceStorage';

const sameCards = (a: PokemonTrackedCard[], b: PokemonTrackedCard[]) => JSON.stringify(a) === JSON.stringify(b);

const syncing = 'Saved on this device. Syncing to your account…';
const synced = 'Synced to your account.';
const failed = 'Saved on this device. Account sync failed. Save again to retry.';
type Upload = { run: () => Promise<boolean>; finish: (notice: string) => void };
// One writer per account, even if the tracker is closed and reopened mid-upload.
// Local pending/deletion markers survive a reload before the upload completes.
const writers = new Map<string, { latest: Upload; listeners: Set<(notice: string) => void> }>();
function queueUpload(key: string, job: Upload) {
  const active = writers.get(key);
  if (active) { active.latest = job; return; }
  const writer = { latest: job, listeners: new Set<(notice: string) => void>() };
  writers.set(key, writer);
  setTimeout(async () => {
    for (;;) {
      const current = writer.latest;
      const ok = await current.run().catch(() => false);
      // An older response must never clear a newer edit's pending marker.
      if (writer.latest !== current) continue;
      writers.delete(key);
      const message = ok ? synced : failed;
      current.finish(message);
      for (const notify of writer.listeners) notify(message);
      break;
    }
  }, 180);
}

export async function openPokemonCardStore(onSync?: (notice: string) => void) {
  const client = getSupabaseClient();
  const session = client ? await client.auth.getSession() : null;
  if (session?.error) throw session.error;
  const userId = session?.data.session?.user.id;
  const key = `subtrack_pokemon_watchlist_v1:${userId || 'guest'}`;
  const pendingKey = `${key}:pending`;
  const deletedKey = `${key}:deleted`; // ids removed on this device that the account has not seen yet
  let cards: PokemonTrackedCard[] = [];
  const stored = localStorage.getItem(key);
  if (stored) {
    try { cards = JSON.parse(stored); if (!Array.isArray(cards)) throw new Error(); }
    catch { throw new Error('The saved card tracker could not be read. Your saved data has been preserved.'); }
  }
  const readDeleted = (): string[] => { try { const ids = JSON.parse(localStorage.getItem(deletedKey) || '[]'); return Array.isArray(ids) ? ids : []; } catch { return []; } };
  const markSynced = () => { localStorage.removeItem(pendingKey); localStorage.removeItem(deletedKey); };
  const upload = async (next: PokemonTrackedCard[]) => {
    try {
      const { error } = await client!.from('pokemon_card_watchlists').upsert({ user_id: userId, cards: next, updated_at: new Date().toISOString() });
      return !error;
    } catch { return false; }
  };
  let notice = 'Saved on this device.';
  let cloudAvailable = false;
  const followWriter = () => {
    const writer = writers.get(key);
    if (!writer) return false;
    if (onSync) writer.listeners.add(onSync);
    cards = JSON.parse(localStorage.getItem(key) || '[]');
    notice = syncing;
    cloudAvailable = true;
    return true;
  };
  if (client && userId && !followWriter()) {
    const { data, error } = await client.from('pokemon_card_watchlists').select('cards').eq('user_id', userId).maybeSingle();
    if (followWriter() || localStorage.getItem(key) !== stored) {
      // Another open tracker saved while the read was in flight.
      cards = JSON.parse(localStorage.getItem(key) || '[]');
      cloudAvailable = !error || cloudAvailable;
      if (!writers.has(key)) notice = localStorage.getItem(pendingKey) ? failed : synced;
    } else if (!error) {
      cloudAvailable = true;
      const account: PokemonTrackedCard[] = data && Array.isArray(data.cards) ? data.cards : [];
      // Unsynced device changes, or a device collection the account has never received, are merged
      // into the account's cards rather than either side overwriting the other.
      if (localStorage.getItem(pendingKey) || (!data && cards.length)) {
        const merged = mergePokemonCards(account, cards, readDeleted());
        localStorage.setItem(key, JSON.stringify(merged));
        cards = merged;
        if (sameCards(merged, account)) { markSynced(); notice = synced; }
        else {
          localStorage.setItem(pendingKey, 'true');
          schedule(merged);
          notice = syncing;
        }
      } else {
        cards = account;
        localStorage.setItem(key, JSON.stringify(account));
        notice = 'Synced to your account.';
      }
    } else {
      notice = 'Saved on this device. Account sync is currently unavailable.';
    }
  }
  function schedule(next: PokemonTrackedCard[]) {
    queueUpload(key, {
      async run() {
        const current = await client!.auth.getSession();
        if (current.error || current.data.session?.user.id !== userId) return false;
        return upload(next);
      },
      finish(message) {
        if (message === synced && localStorage.getItem(key) === JSON.stringify(next)) markSynced();
      },
    });
    if (onSync) writers.get(key)!.listeners.add(onSync);
  }
  let last = cards;
  return {
    cards, notice,
    async save(next: PokemonTrackedCard[]) {
      // Do not let a stale session write another user's local or cloud data.
      if (client) {
        const current = await client.auth.getSession();
        if (current.error || current.data.session?.user.id !== userId) throw new Error('Your session changed. Reload before saving cards.');
      }
      const kept = new Set(next.map(card => card.id));
      const removed = last.filter(card => !kept.has(card.id)).map(card => card.id);
      const serialized = JSON.stringify(next);
      const priorDeleted = localStorage.getItem(deletedKey);
      const priorPending = localStorage.getItem(pendingKey);
      try {
        writeWithSpace(() => {
          if (userId) {
            localStorage.setItem(pendingKey, 'true');
            if (removed.length) localStorage.setItem(deletedKey, JSON.stringify([...new Set([...readDeleted(), ...removed])]));
          }
          localStorage.setItem(key, serialized);
        });
      } catch (error) {
        // A quota failure must not leave an uncommitted deletion queued for sync.
        if (userId) {
          if (priorDeleted === null) localStorage.removeItem(deletedKey);
          else localStorage.setItem(deletedKey, priorDeleted);
          if (priorPending === null) localStorage.removeItem(pendingKey);
        }
        throw error;
      }
      last = next;
      if (client && userId && cloudAvailable) {
        schedule(next);
        return syncing;
      }
      return notice;
    },
  };
}
