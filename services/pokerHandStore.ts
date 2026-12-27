import { getSupabaseClient, POKER_HAND_DB_PREFIX } from './appDataService';
import { packHands, tournamentNameOf, unpackHands, type StoredHand } from './pokerHandCodec';
import { isCashTournamentId, type HandGame } from './ggHandHistory';

// Hand histories: saved to the account (Supabase table poker_hand_histories, one gzip-compressed
// row per tournament) and cached in the browser (IndexedDB, one database per account) so the
// Hands view opens fast and works offline. Sync runs both ways:
// - tournaments the account has more hands for are downloaded;
// - tournaments imported here are uploaded (merged with what the account already has);
// - tournaments deleted on another device are removed here. A pending list tells "imported here,
//   not uploaded yet" apart from "deleted elsewhere", so deleted hands don't come back.
// Signed out, or before supabase_poker_hands_schema.sql is run, hands stay on this device.

export type { StoredHand } from './pokerHandCodec';
export interface HandStoreResult { hands: StoredHand[]; notice: string; synced: boolean }

export const POKER_HANDS_EVENT = 'subtrack:poker-hands';
export const HANDS_TABLE = 'poker_hand_histories';
export const HANDS_SCHEMA_FILE = 'supabase_poker_hands_schema.sql';
const STORE = 'hands';
const META = 'meta'; // { key: 'pending', ids: string[] }: tournaments imported here, not uploaded yet
const FETCH_CHUNK = 10;

const NOTICES = {
  guest: 'Saved on this device. Sign in to keep your hands on every device.',
  noTable: `Saved on this device. To keep hands on every device, run ${HANDS_SCHEMA_FILE} in Supabase.`,
  offline: 'Saved on this device; account sync is unavailable right now. It will retry next time.',
  pending: 'Some hands are waiting to sync to your account. They will retry next time.',
  synced: 'Synced to your account.',
};

// ------------------------------------------------------------------------------------ device cache

function open(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('This browser can\'t store hand histories.')); return; }
    const request = indexedDB.open(name, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' }).createIndex('tournamentId', 'tournamentId');
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open the hand store.'));
  });
}
const done = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error || new Error('Saving hands failed.'));
  tx.onabort = () => reject(tx.error || new Error('Saving hands was cancelled.'));
});
function readAll(db: IDBDatabase) {
  return new Promise<StoredHand[]>((resolve, reject) => {
    const request = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
    request.onsuccess = () => resolve(request.result as StoredHand[]);
    request.onerror = () => reject(request.error);
  });
}
async function putAll(db: IDBDatabase, hands: StoredHand[]) {
  if (!hands.length) return;
  const tx = db.transaction(STORE, 'readwrite');
  const store = tx.objectStore(STORE);
  hands.forEach(hand => store.put(hand));
  await done(tx);
}
async function deleteTournaments(db: IDBDatabase, hands: StoredHand[], tournamentIds: Set<string>) {
  if (!tournamentIds.size) return;
  const tx = db.transaction(STORE, 'readwrite');
  const store = tx.objectStore(STORE);
  hands.filter(h => tournamentIds.has(h.tournamentId)).forEach(h => store.delete(h.id));
  await done(tx);
}

// ------------------------------------------------------------------------------------ account

interface Session { userId?: string; client: ReturnType<typeof getSupabaseClient> }
async function session(): Promise<Session> {
  const client = getSupabaseClient();
  const result = client ? await client.auth.getSession() : null;
  return { client, userId: result?.data.session?.user.id };
}
// The pending list lives in the account's IndexedDB database, not localStorage: localStorage is
// small (about 5 MB on phones) and other caches can fill it, which made saving imported hands fail.
// A list left in localStorage by an older version is moved over on first read.
const legacyPendingKey = (userId: string) => `subtrack_poker_hands_pending_v1:${userId}`;
function readLegacyPending(userId: string): string[] {
  try { const ids = JSON.parse(localStorage.getItem(legacyPendingKey(userId)) || '[]'); return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []; } catch { return []; }
}
async function writePending(db: IDBDatabase, ids: Set<string>) {
  const tx = db.transaction(META, 'readwrite');
  if (ids.size) tx.objectStore(META).put({ key: 'pending', ids: [...ids] });
  else tx.objectStore(META).delete('pending');
  await done(tx);
}
async function readPending(db: IDBDatabase, userId: string): Promise<Set<string>> {
  const stored = await new Promise<string[]>((resolve, reject) => {
    const request = db.transaction(META, 'readonly').objectStore(META).get('pending');
    request.onsuccess = () => resolve(Array.isArray(request.result?.ids) ? request.result.ids : []);
    request.onerror = () => reject(request.error);
  });
  const legacy = readLegacyPending(userId);
  const ids = new Set([...stored, ...legacy]);
  if (legacy.length) {
    await writePending(db, ids);
    try { localStorage.removeItem(legacyPendingKey(userId)); } catch { /* ignore */ }
  }
  return ids;
}
const missingTable = (error: { code?: string; message?: string }) => error.code === '42P01' || error.code === 'PGRST205' || /does not exist|could not find the table/i.test(error.message || '');

const groupByTournament = (hands: StoredHand[]) => {
  const map = new Map<string, StoredHand[]>();
  for (const hand of hands) map.set(hand.tournamentId, [...(map.get(hand.tournamentId) || []), hand]);
  return map;
};
const union = (a: StoredHand[], b: StoredHand[]) => [...new Map([...a, ...b].map(h => [h.id, h])).values()];

// One row per tournament (or cash day), paged: a single select stops at 1,000 rows, and
// reading only part of the list would make the rest look deleted on another device.
const META_PAGE = 1000;
async function readMeta(client: NonNullable<Session['client']>, userId: string): Promise<{ data: { tournament_id: string; hand_count: number }[] | null; error: { code?: string; message?: string } | null }> {
  const rows: { tournament_id: string; hand_count: number }[] = [];
  for (let from = 0; ; from += META_PAGE) {
    const { data, error } = await client.from(HANDS_TABLE).select('tournament_id, hand_count').eq('user_id', userId).order('tournament_id', { ascending: true }).range(from, from + META_PAGE - 1);
    if (error) return { data: null, error };
    rows.push(...((data || []) as { tournament_id: string; hand_count: number }[]));
    if (!data || data.length < META_PAGE) return { data: rows, error: null };
  }
}

// Downloads the given tournaments' rows. Throws on a failed request.
async function download(client: NonNullable<Session['client']>, userId: string, tournamentIds: string[]): Promise<Map<string, StoredHand[]>> {
  const out = new Map<string, StoredHand[]>();
  for (let i = 0; i < tournamentIds.length; i += FETCH_CHUNK) {
    const chunk = tournamentIds.slice(i, i + FETCH_CHUNK);
    const { data, error } = await client.from(HANDS_TABLE).select('tournament_id, hands_gz').eq('user_id', userId).in('tournament_id', chunk);
    if (error) throw error;
    for (const row of (data || []) as { tournament_id: string; hands_gz: string }[]) out.set(row.tournament_id, await unpackHands(row.hands_gz));
  }
  return out;
}

// Uploads each tournament's hands, merged with the account's copy. Returns the merged hands.
async function upload(client: NonNullable<Session['client']>, userId: string, byTournament: Map<string, StoredHand[]>): Promise<StoredHand[]> {
  const remote = await download(client, userId, [...byTournament.keys()]);
  const merged: StoredHand[] = [];
  for (const [tournamentId, local] of byTournament) {
    const hands = union(remote.get(tournamentId) || [], local).sort((a, b) => a.playedAt.localeCompare(b.playedAt));
    const { error } = await client.from(HANDS_TABLE).upsert({
      user_id: userId,
      tournament_id: tournamentId,
      tournament_name: tournamentNameOf(hands[0].raw),
      played_from: hands[0].playedAt,
      played_to: hands[hands.length - 1].playedAt,
      hand_count: hands.length,
      hands_gz: await packHands(hands),
    }, { onConflict: 'user_id,tournament_id' });
    if (error) throw error;
    merged.push(...hands);
  }
  return merged;
}

// Loads the hands for the signed-in account, syncing the device cache with the account first.
export async function loadStoredHands(): Promise<HandStoreResult> {
  const { client, userId } = await session();
  const db = await open(`${POKER_HAND_DB_PREFIX}${userId || 'guest'}`);
  try {
    let local = await readAll(db);
    if (!client || !userId) return { hands: local, notice: NOTICES.guest, synced: false };
    const meta = await readMeta(client, userId);
    if (meta.error) return { hands: local, notice: missingTable(meta.error) ? NOTICES.noTable : NOTICES.offline, synced: false };
    const remoteCounts = new Map(((meta.data || []) as { tournament_id: string; hand_count: number }[]).map(row => [row.tournament_id, row.hand_count]));
    const pending = await readPending(db, userId);
    const localByTournament = groupByTournament(local);

    // Deleted on another device: on this device, not in the account, and not waiting to upload.
    const gone = new Set([...localByTournament.keys()].filter(id => !remoteCounts.has(id) && !pending.has(id)));
    await deleteTournaments(db, local, gone);
    try {
      const missing = [...remoteCounts].filter(([id, count]) => (localByTournament.get(id)?.length || 0) < count).map(([id]) => id);
      const downloaded = await download(client, userId, missing);
      await putAll(db, [...downloaded.values()].flat());
      if (pending.size) {
        const toUpload = new Map([...pending].map(id => [id, localByTournament.get(id) || []] as const).filter(([, hands]) => hands.length));
        await putAll(db, await upload(client, userId, toUpload));
        await writePending(db, new Set());
      }
    } catch {
      local = await readAll(db);
      return { hands: local, notice: pending.size ? NOTICES.pending : NOTICES.offline, synced: false };
    }
    return { hands: await readAll(db), notice: NOTICES.synced, synced: true };
  } finally { db.close(); }
}

// Saves newly imported hands on this device, then to the account.
export async function addStoredHands(hands: StoredHand[]): Promise<string> {
  if (!hands.length) return NOTICES.synced;
  const { client, userId } = await session();
  const db = await open(`${POKER_HAND_DB_PREFIX}${userId || 'guest'}`);
  let notice = NOTICES.guest;
  try {
    await putAll(db, hands);
    if (client && userId) {
      const touched = new Set(hands.map(h => h.tournamentId));
      await writePending(db, new Set([...await readPending(db, userId), ...touched]));
      const all = groupByTournament(await readAll(db));
      try {
        await putAll(db, await upload(client, userId, new Map([...touched].map(id => [id, all.get(id) || []] as const))));
        const pending = await readPending(db, userId);
        touched.forEach(id => pending.delete(id));
        await writePending(db, pending);
        notice = NOTICES.synced;
      } catch (failure) {
        notice = failure && typeof failure === 'object' && missingTable(failure as { code?: string; message?: string }) ? NOTICES.noTable : NOTICES.pending;
      }
    }
  } finally { db.close(); }
  window.dispatchEvent(new CustomEvent(POKER_HANDS_EVENT));
  return notice;
}

// Deletes imported hands, on this device and in the account: all of them, or only the cash or
// only the tournament hands (cash rows are the ones whose id starts with 0).
export async function clearStoredHands(game?: HandGame): Promise<void> {
  const matches = (tournamentId: string) => !game || (game === 'cash') === isCashTournamentId(tournamentId);
  const { client, userId } = await session();
  if (client && userId) {
    const failed = new Error('Could not delete the hands from your account. Nothing was deleted.');
    if (!game) {
      const { error } = await client.from(HANDS_TABLE).delete().eq('user_id', userId);
      if (error && !missingTable(error)) throw failed;
    } else {
      const meta = await readMeta(client, userId);
      if (meta.error && !missingTable(meta.error)) throw failed;
      const ids = (meta.data || []).map(row => row.tournament_id).filter(matches);
      for (let i = 0; i < ids.length; i += FETCH_CHUNK) {
        const { error } = await client.from(HANDS_TABLE).delete().eq('user_id', userId).in('tournament_id', ids.slice(i, i + FETCH_CHUNK));
        if (error && !missingTable(error)) throw failed;
      }
    }
  }
  const db = await open(`${POKER_HAND_DB_PREFIX}${userId || 'guest'}`);
  try {
    if (client && userId) await writePending(db, new Set([...await readPending(db, userId)].filter(id => !matches(id))));
    if (!game) {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      await done(tx);
    } else {
      const local = await readAll(db);
      await deleteTournaments(db, local, new Set(local.map(h => h.tournamentId).filter(matches)));
    }
  } finally { db.close(); }
  window.dispatchEvent(new CustomEvent(POKER_HANDS_EVENT));
}
