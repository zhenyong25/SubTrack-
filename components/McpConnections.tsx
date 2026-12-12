import React, { useState } from 'react';
import type { OAuthGrant } from '@supabase/supabase-js';
import { getSupabaseClient } from '../services/appDataService';

export default function McpConnections() {
  const client = getSupabaseClient();
  const [grants, setGrants] = useState<OAuthGrant[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!client) return null;

  async function load() {
    setBusy(true); setError('');
    try {
      const { data, error } = await client!.auth.oauth.listGrants();
      if (error) throw error;
      setGrants(data ?? []);
    } catch { setError('Could not load connections. Check that the Supabase OAuth server is enabled, then try again.'); }
    finally { setBusy(false); }
  }
  async function revoke(clientId: string) {
    setBusy(true); setError('');
    try {
      const { error } = await client!.auth.oauth.revokeGrant({ clientId });
      if (error) throw error;
      setGrants(items => items?.filter(item => item.client.id !== clientId) ?? []);
    } catch { setError('Could not disconnect this assistant. Try again.'); }
    finally { setBusy(false); }
  }
  return <section className="bg-surface border border-border rounded-2xl p-6" aria-labelledby="mcp-connections-title">
    <h3 id="mcp-connections-title" className="font-bold text-lg text-textMain">AI connections</h3>
    <p className="mt-2 text-sm text-secondary">Connect Codex or Claude using this MCP address. Sign in and approve the connection in your browser.</p>
    <code className="block my-3 rounded-lg bg-background p-3 text-sm text-textMain break-all">{window.location.origin}/mcp</code>
    <p className="text-xs text-secondary mb-4">Assistants use synced account data. Refresh the app after an assistant adds an expense.</p>
    <button type="button" disabled={busy} onClick={() => void load()} className="rounded-lg border border-border px-4 py-2 text-sm font-semibold text-textMain hover:bg-background disabled:opacity-50">{busy ? 'Working…' : grants ? 'Refresh connections' : 'View connected assistants'}</button>
    {grants?.length === 0 && <p className="text-sm text-secondary mt-4">No connected assistants.</p>}
    {grants && grants.length > 0 && <ul className="mt-4 divide-y divide-border">
      {grants.map(grant => <li key={grant.client.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="min-w-0"><p className="font-semibold text-textMain">{grant.client.name || 'Unnamed client'}</p><p className="text-xs text-secondary break-all">{grant.client.id}</p></div>
        <button type="button" disabled={busy} onClick={() => void revoke(grant.client.id)} className="rounded-lg border border-red-400/40 px-3 py-2 text-sm text-red-500 disabled:opacity-50" aria-label={`Disconnect ${grant.client.name || grant.client.id}`}>Disconnect</button>
      </li>)}
    </ul>}
    {error && <p role="alert" className="mt-3 text-sm text-red-500">{error}</p>}
  </section>;
}
