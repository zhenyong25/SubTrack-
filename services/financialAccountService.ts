import type { FinancialAccount } from '../types';
import { getSupabaseClient, getSupabaseSession, isSupabaseConfigured } from './appDataService';

export const FINANCIAL_ACCOUNTS_STORAGE_KEY = 'subtrack_financial_accounts_v1';
export const ACCOUNT_CATEGORIES = ['Bank', 'Broker', 'Crypto', 'E-wallet', 'Government', 'Membership', 'Telco', 'Other'];
export const MAX_LOGIN_IDS = 10;
const TABLE = 'financial_accounts';

/** Hides all but the last few characters, and everything when the value is short. */
export const maskValue = (value: string) => `••••${value.length >= 8 ? value.slice(-3) : ''}`;

/** Trims fields, drops empty ones and repeats. The password is kept exactly as typed. */
export function normalizeAccount(item: FinancialAccount): FinancialAccount {
  const unique = (values: string[]) => [...new Set(values)];
  return {
    ...item,
    name: item.name.trim(),
    category: item.category.trim() || 'Other',
    loginIds: unique(item.loginIds.map(value => value.trim()).filter(Boolean)),
    password: item.password || undefined,
    notes: item.notes?.trim() || undefined,
    cardIds: unique(item.cardIds),
    cashAccountIds: unique(item.cashAccountIds),
    linkedAccountIds: unique(item.linkedAccountIds).filter(id => id !== item.id),
  };
}

export function validateAccount(item: FinancialAccount): void {
  if (!item.name.trim()) throw new Error('Enter the account name.');
  if (item.name.length > 80) throw new Error('Keep the account name within 80 characters.');
  if (item.category.length > 40) throw new Error('Keep the category within 40 characters.');
  if (item.loginIds.length > MAX_LOGIN_IDS) throw new Error(`Add up to ${MAX_LOGIN_IDS} user IDs or account numbers.`);
  if (item.loginIds.some(value => value.length > 200)) throw new Error('Keep each user ID within 200 characters.');
  if ((item.password || '').length > 200) throw new Error('Keep the password within 200 characters.');
  if ((item.notes || '').length > 1000) throw new Error('Keep remarks within 1,000 characters.');
}

export const sortAccounts = (items: FinancialAccount[]) => [...items].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

/** Accounts linked to this one from either side. */
export const relatedAccounts = (item: FinancialAccount, all: FinancialAccount[]) =>
  all.filter(other => other.id !== item.id && (item.linkedAccountIds.includes(other.id) || other.linkedAccountIds.includes(item.id)));

/** Matches names, IDs, remarks and tag names. Passwords are never searched. */
export const accountMatches = (item: FinancialAccount, query: string, tagNames: string[] = []) => {
  const text = [item.name, item.category, item.notes, ...item.loginIds, ...tagNames].join('\n').toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every(word => text.includes(word));
};

const readLocal = (): FinancialAccount[] => {
  const raw = localStorage.getItem(FINANCIAL_ACCOUNTS_STORAGE_KEY);
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error('The saved accounts could not be read. Please restore your data before making changes.');
  return parsed;
};
const writeLocal = (items: FinancialAccount[]) => localStorage.setItem(FINANCIAL_ACCOUNTS_STORAGE_KEY, JSON.stringify(items));

const cloudContext = async () => {
  const client = getSupabaseClient();
  const session = await getSupabaseSession();
  if (!client || !session?.user.id) throw new Error('Please sign in again to access your accounts.');
  return { client, userId: session.user.id };
};
const reportError = (error: { code?: string; message?: string } | null) => {
  if (!error) return;
  if (['42P01', 'PGRST205'].includes(error.code || '')) {
    throw new Error('The accounts table is not set up yet. Run supabase_financial_accounts_schema.sql in the Supabase SQL editor, then retry.');
  }
  throw new Error(error.message || 'Could not reach your accounts. Please try again.');
};
const mapRow = (row: any): FinancialAccount => ({
  id: row.id, name: row.name, category: row.category, loginIds: row.login_ids || [], password: row.password || undefined,
  notes: row.notes || undefined, cardIds: row.card_ids || [], cashAccountIds: row.cash_account_ids || [],
  linkedAccountIds: row.linked_account_ids || [], createdAt: row.created_at, updatedAt: row.updated_at,
});

export async function loadFinancialAccounts(): Promise<FinancialAccount[]> {
  if (!isSupabaseConfigured()) return sortAccounts(readLocal());
  const { client, userId } = await cloudContext();
  const { data, error } = await client.from(TABLE).select('*').eq('user_id', userId).order('created_at').order('id');
  reportError(error);
  return sortAccounts((data || []).map(mapRow));
}

/** Creates or updates an account and returns the stored version. */
export async function saveFinancialAccount(input: FinancialAccount): Promise<FinancialAccount> {
  const item = normalizeAccount({ ...input, updatedAt: new Date().toISOString() });
  validateAccount(item);
  if (!isSupabaseConfigured()) {
    const current = readLocal();
    writeLocal(current.some(other => other.id === item.id) ? current.map(other => other.id === item.id ? item : other) : [...current, item]);
    return item;
  }
  const { client, userId } = await cloudContext();
  // Upsert on the stable id so a retried save never creates a duplicate row.
  const { data, error } = await client.from(TABLE).upsert({
    id: item.id, user_id: userId, name: item.name, category: item.category, login_ids: item.loginIds, password: item.password || null,
    notes: item.notes || null, card_ids: item.cardIds, cash_account_ids: item.cashAccountIds, linked_account_ids: item.linkedAccountIds,
    created_at: item.createdAt,
  }, { onConflict: 'id' }).select('*').maybeSingle();
  reportError(error);
  if (!data) throw new Error('This account could not be saved. Refresh and try again.');
  return mapRow(data);
}

export async function deleteFinancialAccount(id: string): Promise<void> {
  if (!isSupabaseConfigured()) { writeLocal(readLocal().filter(item => item.id !== id)); return; }
  const { client, userId } = await cloudContext();
  const { error } = await client.from(TABLE).delete().eq('id', id).eq('user_id', userId);
  reportError(error);
}
