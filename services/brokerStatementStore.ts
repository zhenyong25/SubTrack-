import { getSupabaseClient } from './appDataService';
import type { BrokerStatement } from './brokerStatementParser';

// Imported statements: on this device, and in the broker_statements table when it exists
// (supabase_broker_statements.sql). Each statement is its own row, so daily statements can pile up.

// Fired after an import or removal, so other views (Portfolio insights) can reload.
export const STATEMENTS_CHANGED = 'subtrack:broker-statements-changed';
const announce = () => { try { window.dispatchEvent(new Event(STATEMENTS_CHANGED)); } catch { /* no window in tests */ } };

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
      const fromCloud = (data || []).map(row => row.data as BrokerStatement);
      // Keep anything this device imported that never reached the account.
      const ids = new Set(fromCloud.map(s => s.id));
      statements = [...fromCloud, ...statements.filter(s => !ids.has(s.id))];
      notice = 'Synced to your account.';
    } else notice = 'Saved on this device. Run supabase_broker_statements.sql to sync statements to your account.';
  }
  const writeLocal = (list: BrokerStatement[]) => { try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* full: the account copy is the record */ } };
  writeLocal(statements);
  const check = async () => {
    if (!client) return;
    const current = await client.auth.getSession();
    if (current.error || current.data.session?.user.id !== userId) throw new Error('Your session changed. Reload before importing statements.');
  };
  return {
    statements: sorted(statements),
    notice,
    async add(next: BrokerStatement[]): Promise<{ statements: BrokerStatement[]; notice: string }> {
      await check();
      const ids = new Set(next.map(s => s.id));
      statements = sorted([...next, ...statements.filter(s => !ids.has(s.id))]);
      writeLocal(statements);
      announce();
      if (cloud && client && userId) {
        const { error } = await client.from('broker_statements').upsert(next.map(s => ({ user_id: userId, id: s.id, account: `${s.broker}:${s.accountLast4}`, end_date: s.endDate, data: s, updated_at: new Date().toISOString() })));
        if (error) return { statements, notice: 'Saved on this device; account sync failed.' };
        return { statements, notice: 'Synced to your account.' };
      }
      return { statements, notice };
    },
    async remove(id: string): Promise<{ statements: BrokerStatement[]; notice: string }> {
      await check();
      statements = statements.filter(s => s.id !== id);
      writeLocal(statements);
      announce();
      if (cloud && client && userId) {
        const { error } = await client.from('broker_statements').delete().eq('user_id', userId).eq('id', id);
        if (error) return { statements, notice: 'Removed on this device; account sync failed.' };
      }
      return { statements, notice };
    },
  };
}
