import { getSupabaseClient } from './appDataService';
import { mergePokemonCards, type PokemonTrackedCard } from './pokemonCardService';
import { pokemonDeviceStore } from './pokemonDeviceStore';

const sameCards = (a: PokemonTrackedCard[], b: PokemonTrackedCard[]) => JSON.stringify(a) === JSON.stringify(b);

const syncing = 'Saved on this device. Syncing to your account…';
const synced = 'Synced to your account.';
const failed = 'Saved on this device. Account sync failed. Save again to retry.';
type Upload = { run: () => Promise<boolean>; finish: (notice: string) => Promise<void> };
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
      let message = ok ? synced : failed;
      try { await current.finish(message); } catch { message = failed; }
      if (writer.latest !== current) continue;
      writers.delete(key);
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
  const device = await pokemonDeviceStore(key);
  const stored = await device.read();
  function parseCards(raw: string): PokemonTrackedCard[] {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    } catch { /* Preserve unreadable data. */ }
    throw new Error('The saved card tracker could not be read. Your saved data has been preserved.');
  }
  let cards = parseCards(stored.cards);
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
    notice = syncing;
    cloudAvailable = true;
    return true;
  };
  if (client && userId && !followWriter()) {
    const { data, error } = await client.from('pokemon_card_watchlists').select('cards').eq('user_id', userId).maybeSingle();
    const latest = await device.read();
    if (followWriter() || latest.cards !== stored.cards || latest.pending !== stored.pending) {
      // Another open tracker saved while the read was in flight.
      cards = parseCards(latest.cards);
      cloudAvailable = !error || cloudAvailable;
      if (!writers.has(key)) notice = latest.pending ? failed : synced;
    } else if (!error) {
      cloudAvailable = true;
      const account: PokemonTrackedCard[] = data && Array.isArray(data.cards) ? data.cards : [];
      const merging = latest.pending || (!data && cards.length > 0);
      cards = merging ? mergePokemonCards(account, cards, latest.deleted) : account;
      const pending = merging && !sameCards(cards, account);
      const serialized = JSON.stringify(cards);
      if (latest.cards !== serialized || latest.pending !== pending) {
        await device.write({ cards: serialized, pending, deleted: pending ? latest.deleted : [] });
      }
      if (pending) schedule(cards);
      notice = pending ? syncing : synced;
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
      async finish(message) {
        if (message === synced) await device.markSynced(JSON.stringify(next));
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
      const latest = await device.read();
      await device.write({
        cards: JSON.stringify(next),
        pending: Boolean(userId),
        deleted: userId ? [...new Set([...latest.deleted, ...removed])] : [],
      });
      last = next;
      if (client && userId && cloudAvailable) {
        schedule(next);
        return syncing;
      }
      return notice;
    },
  };
}
