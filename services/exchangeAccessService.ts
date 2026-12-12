import { useEffect, useSyncExternalStore } from 'react';
import type { CryptoSource } from '../types';
import type { RawBalance, ScanResult } from './cryptoScanService';
import { getSupabaseClient } from './appDataService';
import { EXCHANGES, decimalToRaw, exchangePriceKey, getExchangeKeys, setExchangeKeys } from './cryptoExchangeService';

// Where an exchange's read-only API key lives, and how a sync gets to use it.
//
// Signed in (with supabase_crypto_schema.sql run and EXCHANGE_KEY_SECRET set on the server), keys
// are saved to the account - encrypted by the server (server/exchangeKeyVault.ts) - so every device
// can sync; a sync then sends only the exchange's id and the user's sign-in. A key typed on a device
// is kept there until it has been moved into the account, then removed from the device.
// Signed out, or before that setup, keys stay in this browser as before.

export type KeyPlace = 'account' | 'device' | null;

// ------------------------------------------------------------------- which keys the account has

let accountIds = new Set<string>();
let version = 0;
let loading: Promise<void> | null = null;
let loadedFor: string | null = null; // user id the list belongs to
const moveErrors = new Map<string, string>();
const listeners = new Set<() => void>();
const emit = () => { version += 1; listeners.forEach(listener => listener()); };

const session = async () => {
  const supabase = getSupabaseClient();
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session ?? null;
};

export const refreshAccountKeys = () => {
  loading ??= (async () => {
    try {
      const current = await session();
      const supabase = getSupabaseClient();
      if (!current || !supabase) { accountIds = new Set(); loadedFor = null; return; }
      const { data, error } = await supabase.from('crypto_exchange_keys').select('source_id');
      accountIds = new Set(error ? [] : (data || []).map((row: { source_id: string }) => row.source_id));
      loadedFor = current.user.id;
    } finally {
      loading = null;
      emit();
    }
  })();
  return loading;
};

export const keyPlace = (sourceId: string): KeyPlace => (getExchangeKeys(sourceId) ? 'device' : accountIds.has(sourceId) ? 'account' : null);
export const keyMoveError = (sourceId: string) => moveErrors.get(sourceId);

// Re-renders when the account's keys change; loads them on first use.
export const useKeyPlaces = () => {
  useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => version);
  useEffect(() => { if (loadedFor === null) void refreshAccountKeys(); }, []);
  return keyPlace;
};

// ------------------------------------------------------------------- moving a key to the account

const lastTry = new Map<string, number>();
const RETRY_MS = 60_000;

// Saves this device's key for the source to the account, then drops the device copy. Quietly does
// nothing when signed out; remembers why it failed (shown on the exchange) and retries a minute later.
export const moveKeyToAccount = async (sourceId: string, force = false): Promise<boolean> => {
  const keys = getExchangeKeys(sourceId);
  if (!keys) return false;
  const current = await session();
  if (!current) return false;
  if (!force && Date.now() - (lastTry.get(sourceId) || 0) < RETRY_MS) return false;
  lastTry.set(sourceId, Date.now());
  try {
    const response = await fetch('/api/crypto/keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${current.access_token}` },
      body: JSON.stringify({ sourceId, ...keys }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      // 404 with no message: a server from before this feature (restart the dev server / redeploy).
      moveErrors.set(sourceId, data?.error?.message || (response.status === 404 ? 'the app\'s server needs a restart or redeploy to save keys to your account' : `couldn't save it to your account (${response.status})`));
      emit();
      return false;
    }
  } catch {
    return false; // offline - try again later
  }
  setExchangeKeys(sourceId, null);
  accountIds.add(sourceId);
  moveErrors.delete(sourceId);
  emit();
  return true;
};

// What a sync request carries: this device's key, or the source id plus the user's sign-in.
export const exchangeAuth = async (sourceId: string): Promise<{ body: Record<string, string | undefined>; headers: Record<string, string> }> => {
  await moveKeyToAccount(sourceId);
  const keys = getExchangeKeys(sourceId);
  if (keys) return { body: { ...keys }, headers: {} };
  const current = await session();
  if (!current) throw new Error('No API key on this device - sign in to use the one saved in your account, or edit the exchange to add it');
  return { body: { sourceId }, headers: { Authorization: `Bearer ${current.access_token}` } };
};

// --------------------------------------------------------------------------------- balances

interface ServerBalance { asset: string; amount: string; wallet: string; priceUsd?: number; change24h?: number }

export const scanExchange = async (source: CryptoSource, signal?: AbortSignal): Promise<ScanResult> => {
  if (source.kind !== 'exchange' || !source.exchange) return { balances: [], errors: [] };
  let auth;
  try { auth = await exchangeAuth(source.id); } catch (error) {
    return { balances: [], errors: [error instanceof Error ? error.message : 'No API key'] };
  }
  const response = await fetch('/api/crypto/exchange', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth.headers },
    body: JSON.stringify({ exchange: source.exchange, ...auth.body }),
    signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error?.message || `${EXCHANGES[source.exchange].name} sync failed (${response.status})`);
  const balances: RawBalance[] = (data?.balances || []).map((balance: ServerBalance) => ({
    priceKey: exchangePriceKey(balance.asset),
    rawAmount: decimalToRaw(balance.amount),
    decimals: 18,
    symbol: balance.asset.toUpperCase(),
    wallet: balance.wallet,
    priceUsd: balance.priceUsd,
    change24h: balance.change24h,
  }));
  return { balances, errors: data?.errors || [] };
};
