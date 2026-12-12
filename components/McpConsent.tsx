import React, { useEffect, useState } from 'react';
import type { OAuthAuthorizationDetails, Session } from '@supabase/supabase-js';
import { getSupabaseClient } from '../services/appDataService';
import AuthScreen from './AuthScreen';

// Dedicated OAuth page: signing in stays on this URL, preserving authorization_id.
export default function McpConsent() {
  const client = getSupabaseClient();
  const authorizationId = new URLSearchParams(window.location.search).get('authorization_id');
  const [session, setSession] = useState<Session | null>(null);
  const [checking, setChecking] = useState(true);
  const [details, setDetails] = useState<OAuthAuthorizationDetails | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!client) { setChecking(false); return; }
    let active = true;
    void client.auth.getSession().then(({ data, error }) => {
      if (!active) return;
      if (error) setError('Could not restore your session. Please sign in again.');
      setSession(data.session);
      setChecking(false);
    }).catch(() => { if (active) { setError('Could not check your session. Reload to retry.'); setChecking(false); } });
    const { data } = client.auth.onAuthStateChange((_event, next) => {
      if (active) { setSession(next); setChecking(false); }
    });
    return () => { active = false; data.subscription.unsubscribe(); };
  }, [client]);

  useEffect(() => {
    if (!client || !session || !authorizationId) return;
    let active = true;
    setDetails(null);
    setError('');
    void client.auth.oauth.getAuthorizationDetails(authorizationId).then(({ data, error }) => {
      if (!active) return;
      if (error || !data) { setError('This connection request is invalid or expired. Start again from your AI client.'); return; }
      if ('redirect_url' in data) { window.location.assign(data.redirect_url); return; }
      setDetails(data);
    }).catch(() => { if (active) setError('Could not load the connection request. Start again from your AI client.'); });
    return () => { active = false; };
  }, [client, session?.user.id, authorizationId]);

  async function decide(approve: boolean) {
    if (!client || !authorizationId || !details || busy) return;
    setBusy(true);
    setError('');
    try {
      const { data, error } = approve
        ? await client.auth.oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true })
        : await client.auth.oauth.denyAuthorization(authorizationId, { skipBrowserRedirect: true });
      if (error || !data) throw new Error('Could not save your choice. Try again.');
      // The redirect comes from Supabase's validated authorization, never a query parameter.
      window.location.assign(data.redirect_url);
    } catch { setError('Could not save your choice. Try again.'); setBusy(false); }
  }

  if (client && authorizationId && !checking && !session) return <AuthScreen onAuthenticated={() => undefined} />;
  return <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
    <section className="w-full max-w-lg rounded-2xl border border-slate-700 bg-slate-900 p-7 shadow-xl" aria-labelledby="mcp-consent-title">
      <p className="text-sm font-semibold text-blue-300 mb-3">SubTrack · Connect an AI assistant</p>
      <h1 id="mcp-consent-title" className="text-2xl font-bold mb-4">{details ? `Connect ${details.client.name || 'this client'}?` : 'Connect to SubTrack'}</h1>
      {!client ? <p>Account sync is not configured. Configure Supabase before connecting an assistant.</p>
        : !authorizationId ? <p>Start the connection from your AI client using SubTrack’s MCP URL.</p>
        : checking ? <p role="status">Checking your sign-in…</p>
        : details ? <>
          <p className="text-slate-300 mb-4">Signed in as <strong className="text-white">{session?.user.email}</strong>.</p>
          <p className="mb-3">This assistant can use SubTrack tools to search synced expenses, subscriptions and income, review summaries and upcoming subscription bills, and add expenses when enabled.</p>
          <p className="text-sm text-amber-200 mb-4">Approve only an assistant you trust. This connection uses your Supabase account permissions, which may also allow access to other synced records through the database API. Browser-only data is unavailable.</p>
          <dl className="text-sm space-y-2 text-slate-300 break-all mb-6">
            <div><dt className="font-semibold text-white">Client ID</dt><dd>{details.client.id}</dd></div>
            <div><dt className="font-semibold text-white">Return address</dt><dd>{details.redirect_uri}</dd></div>
            <div><dt className="font-semibold text-white">Requested identity scopes</dt><dd>{details.scope || '(none)'}</dd></div>
          </dl>
          <p className="text-sm text-slate-400 mb-5">Identity scopes do not limit database permissions. Disconnect later from Settings → AI connections in SubTrack.</p>
          <div className="flex gap-3">
            <button type="button" disabled={busy} onClick={() => void decide(false)} className="flex-1 rounded-lg border border-slate-600 p-3 font-semibold disabled:opacity-50">Deny</button>
            <button type="button" disabled={busy} onClick={() => void decide(true)} className="flex-1 rounded-lg bg-blue-600 p-3 font-semibold hover:bg-blue-500 disabled:opacity-50">{busy ? 'Saving…' : 'Allow connection'}</button>
          </div>
        </> : !error ? <p role="status">Loading the connection request…</p> : null}
      {error && <p role="alert" className="mt-4 text-red-300">{error}</p>}
    </section>
  </main>;
}
