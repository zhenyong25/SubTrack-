import type { ReferralCode } from '../types';
import { getSupabaseClient, getSupabaseSession, isSupabaseConfigured } from './appDataService';
import { DEFAULT_MESSAGE, normalizeReferral, REFERRAL_MESSAGE_STORAGE_KEY, REFERRALS_STORAGE_KEY, sortReferrals, validateReferral, type ReferralMessageTemplate } from './referralMath';

const TABLE = 'referral_codes';

const readLocal = (): ReferralCode[] => {
  const raw = localStorage.getItem(REFERRALS_STORAGE_KEY);
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error('The saved referral codes could not be read. Please restore your data before making changes.');
  return parsed;
};
const writeLocal = (items: ReferralCode[]) => localStorage.setItem(REFERRALS_STORAGE_KEY, JSON.stringify(items));

const cloudContext = async () => {
  const client = getSupabaseClient();
  const session = await getSupabaseSession();
  if (!client || !session?.user.id) throw new Error('Please sign in again to access your referral codes.');
  return { client, userId: session.user.id };
};
const reportError = (error: { code?: string; message?: string } | null) => {
  if (!error) return;
  if (['42P01', 'PGRST205'].includes(error.code || '')) {
    throw new Error(`The referral codes table is not set up yet. Run supabase_referral_codes_schema.sql in the Supabase project used by the app, then retry. Supabase ${error.code}: ${error.message || 'Table unavailable.'}`);
  }
  throw new Error(error.message || 'Could not save your referral codes. Please try again.');
};
const mapRow = (row: any): ReferralCode => ({
  id: row.id, app: row.app, code: row.code || undefined, link: row.link || undefined, reward: row.reward || undefined,
  category: row.category || undefined, expiresOn: row.expires_on || undefined, notes: row.notes || undefined,
  createdAt: row.created_at, updatedAt: row.updated_at,
});

export async function loadReferrals(): Promise<ReferralCode[]> {
  if (!isSupabaseConfigured()) return sortReferrals(readLocal());
  const { client, userId } = await cloudContext();
  const rows: any[] = [];
  for (let start = 0; ; start += 1000) {
    const { data, error } = await client.from(TABLE).select('*').eq('user_id', userId).order('created_at').order('id').range(start, start + 999);
    reportError(error);
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return sortReferrals(rows.map(mapRow));
}

/** Creates or updates a referral code and returns the stored version. */
export async function saveReferral(input: ReferralCode): Promise<ReferralCode> {
  const item = normalizeReferral({ ...input, updatedAt: new Date().toISOString() });
  validateReferral(item);
  if (!isSupabaseConfigured()) {
    const current = readLocal();
    writeLocal(current.some(existing => existing.id === item.id) ? current.map(existing => existing.id === item.id ? item : existing) : [...current, item]);
    return item;
  }
  const { client, userId } = await cloudContext();
  // Upsert on the stable id so a retried save never creates a duplicate row.
  const { data, error } = await client.from(TABLE).upsert({
    id: item.id, user_id: userId, app: item.app, code: item.code || null, link: item.link || null, reward: item.reward || null,
    category: item.category || null, expires_on: item.expiresOn || null, notes: item.notes || null, created_at: item.createdAt,
  }, { onConflict: 'id' }).select('*').maybeSingle();
  reportError(error);
  if (!data) throw new Error('This referral code could not be saved. Refresh and try again.');
  return mapRow(data);
}

export async function deleteReferral(id: string): Promise<void> {
  if (!isSupabaseConfigured()) { writeLocal(readLocal().filter(item => item.id !== id)); return; }
  const { client, userId } = await cloudContext();
  const { error } = await client.from(TABLE).delete().eq('id', id).eq('user_id', userId);
  reportError(error);
}

/** The intro, sign-off and subject are a per-device writing preference. */
export function loadMessageTemplate(): ReferralMessageTemplate {
  try {
    const parsed = JSON.parse(localStorage.getItem(REFERRAL_MESSAGE_STORAGE_KEY) || 'null');
    if (parsed && typeof parsed === 'object') return { ...DEFAULT_MESSAGE, ...Object.fromEntries(Object.entries(parsed).filter(([, value]) => typeof value === 'string')) };
  } catch { /* fall through to the default */ }
  return { ...DEFAULT_MESSAGE };
}
export function saveMessageTemplate(template: ReferralMessageTemplate): void {
  try { localStorage.setItem(REFERRAL_MESSAGE_STORAGE_KEY, JSON.stringify(template)); } catch { /* preference only */ }
}
