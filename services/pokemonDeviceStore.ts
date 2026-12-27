import { openDB, type DBSchema } from 'idb';
import { isQuotaError } from './deviceStorage';

interface Snapshot {
  cards: string;
  pending: boolean;
  deleted: string[];
}
interface CardDatabase extends DBSchema {
  collections: { key: string; value: Snapshot };
}

let connection: ReturnType<typeof openDB<CardDatabase>> | undefined;
function open() {
  connection ??= openDB<CardDatabase>('subtrack-pokemon', 1, {
    upgrade(db) { db.createObjectStore('collections'); },
    terminated() { connection = undefined; },
  }).catch(error => { connection = undefined; throw error; });
  return connection;
}

export async function pokemonDeviceStore(key: string) {
  const pendingKey = `${key}:pending`;
  const deletedKey = `${key}:deleted`;
  const legacy = (): Snapshot => ({
    cards: localStorage.getItem(key) ?? '[]',
    pending: !!localStorage.getItem(pendingKey),
    deleted: JSON.parse(localStorage.getItem(deletedKey) ?? '[]'),
  });

  // Check the overflow store on each open, even if localStorage has space again.
  // Do not treat an inaccessible database as an empty collection.
  const db = typeof indexedDB === 'undefined' ? null : await open();
  const read = async (): Promise<Snapshot> => (await db?.get('collections', key)) ?? legacy();

  async function write(next: Snapshot) {
    if (!db || !(await db.getKey('collections', key))) {
      const pending = localStorage.getItem(pendingKey);
      const deleted = localStorage.getItem(deletedKey);
      try {
        if (next.pending) localStorage.setItem(pendingKey, 'true');
        if (next.deleted.length) localStorage.setItem(deletedKey, JSON.stringify(next.deleted));
        localStorage.setItem(key, next.cards);
        if (!next.pending) localStorage.removeItem(pendingKey);
        if (!next.deleted.length) localStorage.removeItem(deletedKey);
        return;
      } catch (error) {
        if (deleted === null) localStorage.removeItem(deletedKey);
        else localStorage.setItem(deletedKey, deleted);
        if (pending === null) localStorage.removeItem(pendingKey);
        if (!isQuotaError(error)) throw error;
      }
    }
    // Commit cards and sync metadata together before freeing the old copy.
    try {
      if (!db) throw new Error('IndexedDB unavailable');
      await db.put('collections', next, key);
    } catch {
      throw new Error('Could not save this collection in browser storage. Keep your card details, back up your saved cards and retry. Do not clear site data.');
    }
    localStorage.removeItem(key);
    localStorage.removeItem(pendingKey);
    localStorage.removeItem(deletedKey);
  }

  async function markSynced(cards: string) {
    if (db) {
      const tx = db.transaction('collections', 'readwrite');
      const saved = await tx.store.get(key);
      if (saved?.cards === cards) await tx.store.put({ cards, pending: false, deleted: [] }, key);
      await tx.done;
      if (saved) return;
    }
    if (localStorage.getItem(key) === cards) {
      localStorage.removeItem(pendingKey);
      localStorage.removeItem(deletedKey);
    }
  }

  return { read, write, markSynced };
}
