import { getSupabaseClient } from './appDataService';
import type { BrokerStatement } from './brokerStatementParser';

// Imported statements: on this device, and in the broker_statements table when it exists
// (supabase_broker_statements.sql). Each statement is its own row, so daily statements can pile up.

// Fired after an import or removal, so other views (Portfolio insights) can reload.
export const STATEMENTS_CHANGED = 'subtrack:broker-statements-changed';
const announce = () => { try { window.dispatchEvent(new Event(STATEMENTS_CHANGED)); } catch { /* no window in tests */ } };

// A statement whose account or dates couldn't be read (older PDFs, before the fix for doubled
// text) can't be told apart from others; it is kept out of the dashboard until removed.
export const isReadable = (s: BrokerStatement) => Boolean(s && s.accountLast4 && s.endDate && s.baseCurrency);
const row = (userId: string, s: BrokerStatement) => ({ user_id: userId, id: s.id, account: `${s.broker}:${s.accountLast4}`, end_date: s.endDate, data: s, updated_at: new Date().toISOString() });

const sorted = (list: BrokerStatement[]) => [...list].sort((a, b) => b.endDate.localeCompare(a.endDate) || a.kind.localeCompare(b.kind));

export async function openBrokerStatementStore() {
  const client = getSupabaseClient();
  const session = client ? await client.auth.getSession() : null;
  if (session?.error) throw session.error;
  const userId = session?.data.session?.user.id;
  const key = `subtrack_broker_statements_v1:${userId || 'guest'}`;
  let statements: BrokerStatement[] = [];
  try { const stored = JSON.parse(localStorage.getItem(key) || '[]'); if (Array.isArray(stored)) statements = stored; } catch { /* unreadable cache: the account copy below still loads */ }
  let cloud = false;
  let notice = 'Saved on this device.';
  if (client && userId) {
    const { data, error } = await client.from('broker_statements').select('data').eq('user_id', userId).order('end_date', { ascending: false }).limit(1000);
    if (!error) {
      cloud = true;
      const fromCloud = (data || []).map(r => r.data as BrokerStatement);
      // Anything this device imported that never reached the account is sent again now.
      const ids = new Set(fromCloud.map(s => s.id));
      const localOnly = statements.filter(s => !ids.has(s.id));
      statements = [...fromCloud, ...localOnly];
      const pending = localOnly.filter(isReadable);
      const retry = pending.length ? await client.from('broker_statements').upsert(pending.map(s => row(userId, s))) : { error: null };
      notice = retry.error ? 'Synced to your account, except statements this device could not send. Try again later.' : pending.length ? `Synced to your account (${pending.length} sent from this device).` : 'Synced to your account.';
    } else notice = 'Saved on this device. Run supabase_broker_statements.sql to sync statements to your account.';
  }
  statements = [...new Map(statements.filter(Boolean).map(s => [isReadable(s) ? s.id : `unreadable:${Math.random()}`, s])).values()]; // one copy per statement
  const writeLocal = (list: BrokerStatement[]) => { try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* full: the account copy is the record */ } };
  writeLocal(statements);
  const check = async () => {
    if (!client) return;
    const current = await client.auth.getSession();
    if (current.error || current.data.session?.user.id !== userId) throw new Error('Your session changed. Reload before importing statements.');
  };
  return {
    statements: sorted(statements.filter(isReadable)),
    unreadable: statements.filter(s => !isReadable(s)).length,
    notice,
    async add(next: BrokerStatement[]): Promise<{ statements: BrokerStatement[]; notice: string }> {
      await check();
      next = [...new Map(next.filter(isReadable).map(s => [s.id, s])).values()]; // the same statement twice in one upload
      const ids = new Set(next.map(s => s.id));
      statements = sorted([...next, ...statements.filter(s => !ids.has(s.id))]);
      writeLocal(statements);
      announce();
      const readable = statements.filter(isReadable);
      if (cloud && client && userId) {
        const { error } = await client.from('broker_statements').upsert(next.filter(isReadable).map(s => row(userId, s)));
        if (error) return { statements: readable, notice: 'Saved on this device; account sync failed.' };
        return { statements: readable, notice: 'Synced to your account.' };
      }
      return { statements: readable, notice };
    },
    // Removes statements by id; with `unreadable`, also every statement that couldn't be read.
    async remove(ids: string[], { unreadable = false } = {}): Promise<{ statements: BrokerStatement[]; notice: string }> {
      await check();
      const drop = new Set(ids);
      const removed = statements.filter(s => drop.has(s.id) || (unreadable && !isReadable(s)));
      statements = statements.filter(s => !removed.includes(s));
      writeLocal(statements);
      announce();
      const readable = sorted(statements.filter(isReadable));
      const label = `${removed.length} statement${removed.length === 1 ? '' : 's'} removed.`;
      if (cloud && client && userId && removed.length) {
        const { error } = await client.from('broker_statements').delete().eq('user_id', userId).in('id', [...new Set(removed.map(s => s.id))]);
        if (error) return { statements: readable, notice: `${label} Account sync failed.` };
      }
      return { statements: readable, notice: label };
    },
  };
}
