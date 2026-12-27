import type { CryptoSource, CryptoTransaction } from '../types';
import { getSupabaseClient } from './appDataService';
import { exchangeAuth } from './exchangeAccessService';
import { dedupeSpotImports } from './binanceSpotImport';
import { binancePayHistoryStart, FUTURES_INCOME_WINDOW_DAYS, FUTURES_LOOKBACK_DAYS, FUTURES_TRADES_WINDOW_DAYS, HISTORY_START, HISTORY_WINDOW_DAYS, KIND_START, type FoundTransaction, type HistoryResult, type HistoryStep, type SpotPair } from '../server/cryptoHistory';
import { TRANSFER_KIND_LABEL, TRANSFER_PLANS, type TransferExchange, type TransferHistoryStep } from '../server/exchangeTransferHistory';
import { mergeCoinbaseLegs, type CoinbaseAccount, type CoinbaseFound, type CoinbaseHistoryResult, type CoinbaseHistoryStep } from '../server/coinbaseHistory';

// An exchange account's transaction history (Binance for now). The app walks it one step at a time
// through the server route (server/cryptoHistory.ts) - one call to Binance per step - and remembers
// how far each kind of record has been read, so later syncs only fetch what's new.
//
// Records are kept on this device and, once supabase_crypto_schema.sql has been run, in the
// crypto_transactions table. Where each kind was read up to is kept on this device only: a new
// device reads everything again, and the stable ids mean nothing is stored twice.

export const HISTORY_EXCHANGES = new Set(['binance', 'coinbase', 'kucoin', 'htx']);
export const supportsHistory = (source: CryptoSource) => source.kind === 'exchange' && !!source.exchange && HISTORY_EXCHANGES.has(source.exchange);

const TRANSACTIONS_KEY = 'subtrack_crypto_transactions_v1';
const SYNC_KEY = 'subtrack_crypto_history_sync_v1';
const TABLE_MISSING = 'History is saved on this device only - run supabase_crypto_schema.sql in Supabase to keep it in your account';
const DAY = 86_400_000;
// Records can appear a little after the time they carry (a deposit confirming), so each sync
// re-reads the last two days; the stable ids make the overlap harmless.
const OVERLAP = 2 * DAY;

// ------------------------------------------------------------------------------------- storage

const readJson = <T,>(key: string, fallback: T): T => {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; }
};
const writeJson = (key: string, value: unknown) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
};

const byTime = (a: CryptoTransaction, b: CryptoTransaction) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id);
const merge = (...lists: CryptoTransaction[][]) => {
  const all = new Map<string, CryptoTransaction>();
  lists.flat().forEach(item => all.set(item.id, item));
  return dedupeSpotImports([...all.values()]).sort(byTime);
};

const readLocal = (sourceId: string) => readJson<Record<string, CryptoTransaction[]>>(TRANSACTIONS_KEY, {})[sourceId] || [];
const writeLocal = (sourceId: string, list: CryptoTransaction[]) => {
  const all = readJson<Record<string, CryptoTransaction[]>>(TRANSACTIONS_KEY, {});
  if (list.length) all[sourceId] = list; else delete all[sourceId];
  writeJson(TRANSACTIONS_KEY, all);
};

type Row = {
  id: string; user_id: string; source_id: string; type: string; occurred_at: string;
  in_asset: string | null; in_amount: string | null; out_asset: string | null; out_amount: string | null;
  fee_asset: string | null; fee_amount: string | null; note: string | null;
  value_amount?: string | null; value_currency?: string | null; // absent until the schema update is run
};
const fromRow = (row: Row): CryptoTransaction => ({
  id: row.id, sourceId: row.source_id, type: row.type as CryptoTransaction['type'], time: new Date(row.occurred_at).toISOString(),
  inAsset: row.in_asset ?? undefined, inAmount: row.in_amount ?? undefined, outAsset: row.out_asset ?? undefined, outAmount: row.out_amount ?? undefined,
  feeAsset: row.fee_asset ?? undefined, feeAmount: row.fee_amount ?? undefined, note: row.note ?? undefined,
  valueAmount: row.value_amount ?? undefined, valueCurrency: row.value_currency ?? undefined,
});
const toRow = (item: CryptoTransaction, userId: string): Row => ({
  id: item.id, user_id: userId, source_id: item.sourceId, type: item.type, occurred_at: item.time,
  in_asset: item.inAsset ?? null, in_amount: item.inAmount ?? null, out_asset: item.outAsset ?? null, out_amount: item.outAmount ?? null,
  fee_asset: item.feeAsset ?? null, fee_amount: item.feeAmount ?? null, note: item.note ?? null,
  value_amount: item.valueAmount ?? null, value_currency: item.valueCurrency ?? null,
});
const missingTable = (error: { code?: string } | null) => ['42P01', 'PGRST205'].includes(error?.code || '');

const userId = async () => {
  const supabase = getSupabaseClient();
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.user?.id ?? null;
};

// This source's history: the account's copy merged with this device's.
export const loadCryptoTransactions = async (sourceId: string): Promise<{ transactions: CryptoTransaction[]; warning?: string }> => {
  const local = readLocal(sourceId);
  const supabase = getSupabaseClient();
  const uid = await userId();
  if (!supabase || !uid) return { transactions: local };
  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('crypto_transactions').select('*').eq('user_id', uid).eq('source_id', sourceId).order('occurred_at').range(from, from + 999);
    if (error) return { transactions: local, warning: missingTable(error) ? TABLE_MISSING : `Couldn't load the saved history (${error.message}) - showing this device's copy` };
    rows.push(...(data as Row[]));
    if (!data || data.length < 1000) break;
  }
  const transactions = merge(rows.map(fromRow), local);
  writeLocal(sourceId, transactions);
  return { transactions };
};

// Adds records (by id, so repeats replace rather than double). Returns a warning, or null.
export const saveCryptoTransactions = async (sourceId: string, items: CryptoTransaction[]): Promise<string | null> => {
  if (!items.length) return null;
  writeLocal(sourceId, merge(readLocal(sourceId), items));
  const supabase = getSupabaseClient();
  const uid = await userId();
  if (!supabase || !uid) return null;
  for (let index = 0; index < items.length; index += 500) {
    const rows = items.slice(index, index + 500).map(item => toRow(item, uid));
    let { error } = await supabase.from('crypto_transactions').upsert(rows, { onConflict: 'id' });
    if (error && ['PGRST204', '42703'].includes(error.code || '') && /value_/.test(error.message || '')) {
      // Older table without the value columns: save the rest; the values stay on this device.
      ({ error } = await supabase.from('crypto_transactions').upsert(rows.map(({ value_amount: _a, value_currency: _c, ...row }) => row), { onConflict: 'id' }));
      if (!error) return 'Saved - but what each record was worth stays on this device until you run supabase_crypto_schema.sql in Supabase';
    }
    if (error) {
      if (missingTable(error)) return TABLE_MISSING;
      console.error('Saving crypto history failed', error);
      return `Saved on this device - the account copy failed (${error.message})`;
    }
  }
  return null;
};

// When an exchange is removed. (Its rows in the account go with it: the table cascades.)
export const forgetCryptoHistory = (sourceId: string) => {
  writeLocal(sourceId, []);
  const coinbase = readJson<Record<string, unknown>>('subtrack_coinbase_history_v1', {});
  if (coinbase[sourceId]) { delete coinbase[sourceId]; writeJson('subtrack_coinbase_history_v1', coinbase); }
  const state = readJson<Record<string, SyncState>>(SYNC_KEY, {});
  delete state[sourceId];
  writeJson(SYNC_KEY, state);
};

// ---------------------------------------------------------------------------------- sync state

interface SyncState {
  cursors: Record<string, number>; // kind -> read up to (ms)
  trades: Record<string, number>; // pair -> newest trade id read
  syncedAt?: number;
  errors?: string[];
  spotPairsRead?: number;
}
const readState = (sourceId: string): SyncState => {
  const state = readJson<Record<string, SyncState>>(SYNC_KEY, {})[sourceId];
  return { cursors: state?.cursors || {}, trades: state?.trades || {}, syncedAt: state?.syncedAt, errors: state?.errors, spotPairsRead: state?.spotPairsRead };
};
const writeState = (sourceId: string, state: SyncState) => {
  const all = readJson<Record<string, SyncState>>(SYNC_KEY, {});
  all[sourceId] = state;
  writeJson(SYNC_KEY, all);
};
export const historySyncedAt = (sourceId: string) => readState(sourceId).syncedAt;
export const historyCoverage = (sourceId: string) => {
  const { errors, spotPairsRead } = readState(sourceId);
  return { errors, spotPairsRead };
};

// ---------------------------------------------------------------------------------------- sync

export interface SyncProgress {
  label: string; // what's being read, e.g. "Deposits · Mar 2021"
  done: number;
  total: number;
  waiting?: number; // seconds Binance asked us to wait
}

export interface SyncOutcome {
  added: number; // records not seen before
  errors: string[]; // kinds that couldn't be read (the rest still synced)
  warning?: string; // where it was saved, when not to the account
}

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
  const timer = window.setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { window.clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
});

const KIND_LABEL: Record<string, string> = {
  deposits: 'Crypto deposits', withdrawals: 'Crypto withdrawals', convert: 'Converts', dividends: 'Airdrops & rewards',
  'p2p-buys': 'P2P buys', 'p2p-sells': 'P2P sells', pay: 'Binance Pay',
  'fiat-orders:in': 'Bank deposits', 'fiat-orders:out': 'Bank withdrawals', 'fiat-payments:in': 'Card & bank buys', 'fiat-payments:out': 'Card & bank sells',
  dust: 'Small balances to BNB', pairs: 'Finding traded pairs', trades: 'Spot trades',
};
// The app's own server has no history route (a dev server started before it was added, or a
// deployment from before it): no point trying each kind - stop at once and say what to do.
class RouteMissing extends Error {
  name = 'RouteMissing';
  constructor() { super("The app's server doesn't have the history feature yet - restart the dev server (npm run dev), or redeploy the app, then sync again."); }
}

const month = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });

export const syncExchangeHistory = async ({ source, heldAssets, known, extraPair, onProgress, signal }: {
  source: CryptoSource;
  heldAssets: string[]; // coins in the account now (from the last balance sync)
  known: CryptoTransaction[]; // what's already stored, to tell new records apart
  extraPair?: SpotPair;
  onProgress?: (progress: SyncProgress) => void;
  signal?: AbortSignal;
}): Promise<SyncOutcome> => {
  await exchangeAuth(source.id); // fails early, with a clear message, when there's no key anywhere
  if (source.exchange === 'coinbase') return syncCoinbaseHistory(source, known, onProgress, signal);
  if (source.exchange === 'kucoin' || source.exchange === 'htx') return syncTransferHistory(source, source.exchange, known, onProgress, signal);
  const state = readState(source.id);
  const now = Date.now();
  const knownIds = new Set(known.map(item => item.id));
  const errors: string[] = [];
  let added = 0;
  let warning: string | undefined;
  const stamp = (found: FoundTransaction[]): CryptoTransaction[] =>
    found.map(({ key, ...rest }) => ({ ...rest, id: `${source.id}:${key}`, sourceId: source.id }));
  const store = async (items: CryptoTransaction[]) => {
    added += items.filter(item => !knownIds.has(item.id)).length;
    items.forEach(item => knownIds.add(item.id));
    const failure = await saveCryptoTransactions(source.id, items);
    if (failure) warning = failure;
  };

  // Work out the steps up front, for an honest progress bar (pairs are added once known).
  const windowed = (Object.keys(HISTORY_WINDOW_DAYS) as (keyof typeof HISTORY_WINDOW_DAYS)[]).map(kind => {
    const first = kind === 'pay' ? binancePayHistoryStart(now) : (KIND_START[kind] ?? HISTORY_START);
    const from = Math.max(first, (state.cursors[kind] ?? first) - OVERLAP);
    const span = HISTORY_WINDOW_DAYS[kind] * DAY;
    const windows: [number, number][] = [];
    for (let start = from; start < now; start += span) windows.push([start, Math.min(start + span - 1, now)]);
    return { kind, windows };
  });
  const fiat = (['fiat-orders', 'fiat-payments'] as const).flatMap(kind => (['in', 'out'] as const).map(direction => ({ kind, direction, cursor: `${kind}:${direction}` })));
  let total = windowed.reduce((sum, item) => sum + item.windows.length, 0) + fiat.length + 2;
  let done = 0;
  const progress = (label: string, waiting?: number) => onProgress?.({ label, done, total, waiting });

  const request = async (step: HistoryStep, label: string): Promise<HistoryResult> => {
    for (let attempt = 0; ; attempt += 1) {
      progress(label);
      const auth = await exchangeAuth(source.id); // per request: the sign-in token can refresh mid-sync
      const response = await fetch('/api/crypto/history', {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...auth.headers }, signal,
        body: JSON.stringify({ exchange: source.exchange, ...auth.body, step }),
      });
      const data = await response.json().catch(() => null);
      if (response.status === 429 && attempt < 6) {
        // Binance's limits for some history calls are tight; wait as long as it asks.
        const wait = Number(data?.retryAfter) || 60;
        for (let left = wait; left > 0; left -= 1) { progress(label, left); await sleep(1000, signal); }
        continue;
      }
      if (response.status === 404 && !data?.error) throw new RouteMissing();
      if (!response.ok) throw new Error(data?.error?.message || `failed (${response.status})`);
      await sleep(150, signal); // stay well under Binance's per-minute limits
      return data as HistoryResult;
    }
  };
  // A kind that fails is reported and skipped (its cursor stays put, so the next sync retries it).
  const attempt = async (label: string, run: () => Promise<void>) => {
    try { await run(); } catch (error) {
      if (['AbortError', 'RouteMissing'].includes((error as Error)?.name)) throw error;
      errors.push(`${label}: ${error instanceof Error ? error.message : 'could not be read'}`);
    }
  };

  let planned = 0;
  for (const { kind, windows } of windowed) {
    planned += windows.length;
    await attempt(KIND_LABEL[kind], async () => {
      const found: CryptoTransaction[] = [];
      for (const [start, end] of windows) {
        for (let page = 1; page <= 50; page += 1) {
          const result = await request({ kind, start, end, page }, `${KIND_LABEL[kind]} · ${month(start)}`);
          found.push(...stamp(result.transactions));
          if (!result.more) break;
        }
        done += 1;
      }
      await store(found);
      state.cursors[kind] = now;
      writeState(source.id, state);
    });
    done = planned; // also when a kind failed part-way
  }

  for (const { kind, direction, cursor } of fiat) {
    await attempt(KIND_LABEL[cursor], async () => {
      const found: CryptoTransaction[] = [];
      const start = Math.max(HISTORY_START, (state.cursors[cursor] ?? HISTORY_START) - OVERLAP);
      for (let page = 1; page <= 50; page += 1) {
        const result = await request({ kind, direction, start, end: now, page }, KIND_LABEL[cursor]);
        found.push(...stamp(result.transactions));
        if (!result.more) break;
      }
      await store(found);
      state.cursors[cursor] = now;
      writeState(source.id, state);
    });
    done += 1;
  }

  await attempt(KIND_LABEL.dust, async () => {
    const result = await request({ kind: 'dust' }, KIND_LABEL.dust);
    await store(stamp(result.transactions));
  });
  done += 1;

  // Spot trades: Binance only answers per pair, so ask about every pair with a coin this account
  // has held - now, or in any record found.
  let pairs: SpotPair[] = [];
  await attempt(KIND_LABEL.pairs, async () => {
    const assets = new Set(heldAssets.map(asset => asset.toUpperCase()));
    for (const item of [...known, ...readLocal(source.id)]) {
      if (item.inAsset) assets.add(item.inAsset);
      if (item.outAsset) assets.add(item.outAsset);
      if (item.feeAsset) assets.add(item.feeAsset);
    }
    const result = await request({ kind: 'pairs', assets: [...assets] }, KIND_LABEL.pairs);
    pairs = result.pairs || [];
  });
  if (extraPair && !pairs.some(pair => pair.symbol === extraPair.symbol)) pairs.unshift(extraPair);
  done += 1;
  total += pairs.length;
  const tradeErrors: string[] = [];
  let spotPairsRead = 0;
  let batch: CryptoTransaction[] = [];
  for (const pair of pairs) {
    try {
      let fromId = (state.trades[pair.symbol] ?? -1) + 1;
      for (let page = 0; page < 100; page += 1) {
        const result = await request({ kind: 'trades', symbol: pair.symbol, base: pair.base, quote: pair.quote, fromId }, `${KIND_LABEL.trades} · ${pair.base}/${pair.quote}`);
        batch.push(...stamp(result.transactions));
        if (result.lastId !== undefined) state.trades[pair.symbol] = result.lastId;
        if (!result.more) { spotPairsRead++; break; }
        if (result.nextFromId === undefined || result.nextFromId <= fromId || page === 99) {
          tradeErrors.push(pair.symbol);
          break;
        }
        fromId = result.nextFromId;
      }
    } catch (error) {
      if (['AbortError', 'RouteMissing'].includes((error as Error)?.name)) throw error;
      tradeErrors.push(pair.symbol);
    }
    done += 1;
    if (batch.length >= 200) { await store(batch); batch = []; writeState(source.id, state); }
  }
  await store(batch);
  if (tradeErrors.length) errors.push(`${KIND_LABEL.trades}: couldn't fully read ${tradeErrors.length} pair${tradeErrors.length === 1 ? '' : 's'} (${tradeErrors.slice(0, 5).join(', ')}${tradeErrors.length > 5 ? '…' : ''})`);

  // Futures, long and short: funding and the contracts traded come from the income history, then
  // each contract's fills a week at a time. Binance keeps three months of both, so the first sync
  // reaches back that far and later ones read only what's new; older records stay stored here.
  for (const market of ['um', 'cm'] as const) {
    const label = market === 'um' ? 'USDⓈ-M futures' : 'COIN-M futures';
    const cursor = `futures-${market}`;
    const start = Math.max(now - FUTURES_LOOKBACK_DAYS * DAY, (state.cursors[cursor] ?? 0) - OVERLAP);
    const windows = (days: number) => {
      const list: [number, number][] = [];
      for (let at = start; at < now; at += days * DAY) list.push([at, Math.min(at + days * DAY - 1, now)]);
      return list;
    };
    // Reads one window, following its pages.
    const readAll = async (step: (from: number, end: number) => HistoryStep, [from, end]: [number, number], text: string, found: CryptoTransaction[]) => {
      const symbols = new Set<string>();
      for (let at = from, page = 0; page < 50; page += 1) {
        const result = await request(step(at, end), text);
        found.push(...stamp(result.transactions));
        result.symbols?.forEach(symbol => symbols.add(symbol));
        if (!result.more || result.nextStart === undefined || result.nextStart <= at) break;
        at = result.nextStart;
      }
      return symbols;
    };
    const incomeWindows = windows(FUTURES_INCOME_WINDOW_DAYS);
    total += incomeWindows.length;
    await attempt(label, async () => {
      const found: CryptoTransaction[] = [];
      const symbols = new Set<string>();
      for (const window of incomeWindows) {
        (await readAll((from, end) => ({ kind: 'futures-income', market, start: from, end }), window, `${label} · funding · ${month(window[0])}`, found)).forEach(symbol => symbols.add(symbol));
        done += 1;
      }
      const tradeWindows = windows(FUTURES_TRADES_WINDOW_DAYS);
      total += symbols.size * tradeWindows.length;
      for (const symbol of symbols) {
        for (const window of tradeWindows) {
          await readAll((from, end) => ({ kind: 'futures-trades', market, symbol, start: from, end }), window, `${label} · ${symbol} · ${month(window[0])}`, found);
          done += 1;
        }
      }
      await store(found);
      state.cursors[cursor] = now;
      writeState(source.id, state);
    });
  }

  // Every kind failed (a bad key, Binance unreachable): one clear error, and not "synced".
  const kinds = windowed.length + fiat.length + 2 + 2;
  if (errors.length >= kinds && !added) throw new Error(`Couldn't read anything from Binance - ${errors[0]}`);
  state.syncedAt = Date.now();
  state.errors = errors;
  state.spotPairsRead = spotPairsRead;
  writeState(source.id, state);
  progress('Done');
  return { added, errors, warning };
};

// ------------------------------------------------------------------ KuCoin and HTX: transfers

const WEEK = 7 * DAY;
// KuCoin doesn't publish how long a window it accepts: a refused window is read again a week at a time.
const isWindowRefusal = (error: unknown) => error instanceof Error && /time|range|interval|span|exceed|day/i.test(error.message);

const syncTransferHistory = async (
  source: CryptoSource,
  exchange: TransferExchange,
  known: CryptoTransaction[],
  onProgress?: (progress: SyncProgress) => void,
  signal?: AbortSignal,
): Promise<SyncOutcome> => {
  const name = exchange === 'kucoin' ? 'KuCoin' : 'HTX';
  const plan = TRANSFER_PLANS[exchange];
  const state = readState(source.id);
  const now = Date.now();
  const knownIds = new Set(known.map(item => item.id));
  const errors: string[] = [];
  let added = 0;
  let warning: string | undefined;
  const store = async (found: FoundTransaction[]) => {
    const items = found.map(({ key, ...rest }) => ({ ...rest, id: `${source.id}:${key}`, sourceId: source.id }));
    added += items.filter(item => !knownIds.has(item.id)).length;
    items.forEach(item => knownIds.add(item.id));
    const failure = await saveCryptoTransactions(source.id, items);
    if (failure) warning = failure;
  };
  // A kind KuCoin once refused a long window for is read a week at a time from then on.
  const weekly = (kind: string) => state.cursors[`${kind}:weekly`] === 1;
  const windowed = plan.windowed.map(({ kind, days: wanted, start }) => {
    const days = weekly(kind) ? 7 : wanted;
    const from = Math.max(start, (state.cursors[kind] ?? start) - OVERLAP);
    const windows: [number, number][] = [];
    for (let at = from; at < now; at += days * DAY) windows.push([at, Math.min(at + days * DAY - 1, now)]);
    return { kind, windows };
  });
  let total = windowed.reduce((sum, item) => sum + item.windows.length, 0) + plan.cursored.length;
  let done = 0;
  const progress = (label: string, waiting?: number) => onProgress?.({ label, done, total, waiting });

  const request = async (step: TransferHistoryStep, label: string): Promise<HistoryResult> => {
    for (let attempt = 0; ; attempt += 1) {
      progress(label);
      const auth = await exchangeAuth(source.id);
      const response = await fetch('/api/crypto/history', {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...auth.headers }, signal,
        body: JSON.stringify({ exchange, ...auth.body, step }),
      });
      const data = await response.json().catch(() => null);
      if (response.status === 429 && attempt < 6) {
        const wait = Number(data?.retryAfter) || 30;
        for (let left = wait; left > 0; left -= 1) { progress(label, left); await sleep(1000, signal); }
        continue;
      }
      if (response.status === 404 && !data?.error) throw new RouteMissing();
      if (!response.ok) throw new Error(data?.error?.message || `failed (${response.status})`);
      await sleep(150, signal);
      return data as HistoryResult;
    }
  };
  const fatal = (error: unknown) => ['AbortError', 'RouteMissing'].includes((error as Error)?.name);

  // KuCoin: each window, every page; a window it refuses is read again a week at a time.
  const readWindow = async (kind: 'kucoin-deposits' | 'kucoin-withdrawals', start: number, end: number, label: string, found: FoundTransaction[]): Promise<void> => {
    try {
      if (weekly(kind) && end - start > WEEK) throw new Error('time range');
      for (let page = 1; page <= 50; page += 1) {
        const result = await request({ kind, start, end, page }, label);
        found.push(...result.transactions);
        if (!result.more) break;
      }
    } catch (error) {
      if (fatal(error) || end - start <= WEEK || !isWindowRefusal(error)) throw error;
      state.cursors[`${kind}:weekly`] = 1;
      const pieces = Math.ceil((end - start + 1) / WEEK);
      total += pieces - 1;
      for (let at = start; at <= end; at += WEEK) {
        await readWindow(kind, at, Math.min(at + WEEK - 1, end), label, found);
        if (at + WEEK <= end) done += 1;
      }
    }
  };
  let planned = 0;
  for (const { kind, windows } of windowed) {
    planned += windows.length;
    try {
      const found: FoundTransaction[] = [];
      for (const [start, end] of windows) {
        await readWindow(kind, start, end, `${TRANSFER_KIND_LABEL[kind]} · ${month(start)}`, found);
        done += 1;
      }
      await store(found);
      state.cursors[kind] = now;
      writeState(source.id, state);
    } catch (error) {
      if (fatal(error)) throw error;
      errors.push(`${TRANSFER_KIND_LABEL[kind]}: ${error instanceof Error ? error.message : 'could not be read'}`);
    }
    done = Math.max(done, planned);
  }

  // HTX: newest first, down to the newest record read last time.
  for (const kind of plan.cursored) {
    try {
      const stopAt = state.cursors[kind];
      const found: FoundTransaction[] = [];
      let from: number | undefined;
      let newest = stopAt;
      for (let page = 0; page < 200; page += 1) {
        const result = await request({ kind, from, stopAt }, TRANSFER_KIND_LABEL[kind]);
        found.push(...result.transactions);
        if (result.lastId !== undefined) newest = Math.max(newest ?? 0, result.lastId);
        if (!result.more || result.nextFromId === undefined) break;
        from = result.nextFromId;
      }
      await store(found);
      if (newest !== undefined) state.cursors[kind] = newest;
      writeState(source.id, state);
    } catch (error) {
      if (fatal(error)) throw error;
      errors.push(`${TRANSFER_KIND_LABEL[kind]}: ${error instanceof Error ? error.message : 'could not be read'}`);
    }
    done += 1;
  }

  const kinds = windowed.length + plan.cursored.length;
  if (errors.length >= kinds && !added) throw new Error(`Couldn't read anything from ${name} - ${errors[0]}`);
  state.syncedAt = Date.now();
  state.errors = errors;
  writeState(source.id, state);
  progress('Done');
  return { added, errors, warning };
};

// ------------------------------------------------------------------------------------- Coinbase
// Every coin account's full history, one page (100 records) per request. Where each account was
// read up to (Coinbase's record id) is kept on this device, so later syncs read only what's new.

const COINBASE_CURSORS_KEY = 'subtrack_coinbase_history_v1';

const syncCoinbaseHistory = async (
  source: CryptoSource,
  known: CryptoTransaction[],
  onProgress?: (progress: SyncProgress) => void,
  signal?: AbortSignal,
): Promise<SyncOutcome> => {
  const state = readState(source.id);
  const allCursors = readJson<Record<string, Record<string, string>>>(COINBASE_CURSORS_KEY, {});
  const cursors = { ...(allCursors[source.id] || {}) };
  const knownIds = new Set(known.map(item => item.id));
  const errors: string[] = [];
  let total = 1;
  let done = 0;
  const progress = (label: string, waiting?: number) => onProgress?.({ label, done, total, waiting });

  const request = async (step: CoinbaseHistoryStep, label: string): Promise<CoinbaseHistoryResult> => {
    for (let attempt = 0; ; attempt += 1) {
      progress(label);
      const auth = await exchangeAuth(source.id);
      const response = await fetch('/api/crypto/history', {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...auth.headers }, signal,
        body: JSON.stringify({ exchange: 'coinbase', ...auth.body, step }),
      });
      const data = await response.json().catch(() => null);
      if (response.status === 429 && attempt < 6) {
        const wait = Number(data?.retryAfter) || 30;
        for (let left = wait; left > 0; left -= 1) { progress(label, left); await sleep(1000, signal); }
        continue;
      }
      if (response.status === 404 && !data?.error) throw new RouteMissing();
      if (!response.ok) throw new Error(data?.error?.message || `failed (${response.status})`);
      await sleep(120, signal);
      return data as CoinbaseHistoryResult;
    }
  };
  const fatal = (error: unknown) => ['AbortError', 'RouteMissing'].includes((error as Error)?.name);

  // 1. Every account - empty ones too, since coins sold long ago still have history.
  const accounts: CoinbaseAccount[] = [];
  try {
    let after: string | undefined;
    for (let page = 0; page < 50; page += 1) {
      const result = await request({ kind: 'coinbase-accounts', after }, 'Finding your Coinbase accounts');
      accounts.push(...(result.accounts || []));
      if (!result.next) break;
      after = result.next;
    }
  } catch (error) {
    if (fatal(error)) throw error;
    throw new Error(`Couldn't list your Coinbase accounts - ${error instanceof Error ? error.message : 'unknown error'}`);
  }
  done = 1;
  total = 1 + accounts.length;

  // 2. Each account's records since the last sync.
  const found: CoinbaseFound[] = [];
  const read: Record<string, string> = {};
  for (const account of accounts) {
    try {
      let after = cursors[account.id];
      let newest = after;
      for (let page = 0; page < 500; page += 1) {
        const result = await request({ kind: 'coinbase-transactions', account: account.id, currency: account.currency, fiat: account.fiat, after }, `${account.currency} account${page ? ` · page ${page + 1}` : ''}`);
        found.push(...result.transactions);
        if (result.lastId) newest = result.lastId;
        if (!result.next) break;
        after = result.next;
      }
      if (newest) read[account.id] = newest;
    } catch (error) {
      if (fatal(error)) throw error;
      errors.push(`${account.currency} account: ${error instanceof Error ? error.message : 'could not be read'}`);
    }
    done += 1;
  }

  // 3. Join each buy or sell with its cash-wallet side, then save; only then move the cursors on.
  const items = mergeCoinbaseLegs(found).map(({ key, ...rest }) => ({ ...rest, id: `${source.id}:${key}`, sourceId: source.id }));
  const added = items.filter(item => !knownIds.has(item.id)).length;
  const warning = (await saveCryptoTransactions(source.id, items)) || undefined;
  allCursors[source.id] = { ...cursors, ...read };
  writeJson(COINBASE_CURSORS_KEY, allCursors);

  if (accounts.length && errors.length >= accounts.length && !added) throw new Error(`Couldn't read anything from Coinbase - ${errors[0]}`);
  state.syncedAt = Date.now();
  state.errors = errors;
  writeState(source.id, state);
  progress('Done');
  return { added, errors, warning };
};
