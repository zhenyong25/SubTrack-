import { getSupabaseClient } from './appDataService';
import { mergePokemonCards, type PokemonTrackedCard } from './pokemonCardService';

const sameCards = (a: PokemonTrackedCard[], b: PokemonTrackedCard[]) => JSON.stringify(a) === JSON.stringify(b);

export async function openPokemonCardStore() {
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
  if (client && userId) {
    const { data, error } = await client.from('pokemon_card_watchlists').select('cards').eq('user_id', userId).maybeSingle();
    if (!error) {
      cloudAvailable = true;
      const account: PokemonTrackedCard[] = data && Array.isArray(data.cards) ? data.cards : [];
      // Unsynced device changes, or a device collection the account has never received, are merged
      // into the account's cards rather than either side overwriting the other.
      if (localStorage.getItem(pendingKey) || (!data && cards.length)) {
        const merged = mergePokemonCards(account, cards, readDeleted());
        localStorage.setItem(key, JSON.stringify(merged));
        cards = merged;
        if (sameCards(merged, account) || await upload(merged)) { markSynced(); notice = 'Synced to your account.'; }
        else { localStorage.setItem(pendingKey, 'true'); notice = 'This device has changes waiting to sync. Save a card or price to retry account sync.'; }
      } else {
        cards = account;
        localStorage.setItem(key, JSON.stringify(account));
        notice = 'Synced to your account.';
      }
    } else {
      notice = 'Saved on this device. Account sync is currently unavailable.';
    }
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
      last = next;
      localStorage.setItem(key, JSON.stringify(next));
      if (userId) {
        localStorage.setItem(pendingKey, 'true');
        if (removed.length) localStorage.setItem(deletedKey, JSON.stringify([...new Set([...readDeleted(), ...removed])]));
      }
      if (client && userId && cloudAvailable) {
        if (!await upload(next)) return 'Saved on this device; account sync failed. Keep a JSON backup before switching devices.';
        markSynced();
        return 'Synced to your account.';
      }
      return notice;
    },
  };
}
