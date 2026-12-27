import React, { useState } from 'react';
import { signInWithPassword, signUpWithPassword } from '../services/appDataService';
import { ArrowRight, CheckCircle2, Eye, EyeOff, Layers, Pause, Play, Loader2, Lock, Mail } from 'lucide-react';

import PaymentScene from './PaymentScene';
import './auth.css';

// Supabase returns terse, developer-facing messages (e.g. "email rate limit exceeded" when its
// built-in mailer's hourly cap is hit). Translate the common ones into something a user can act on.
const friendlyAuthError = (err: unknown): string => {
  const raw = err instanceof Error ? err.message : '';
  const code = (err as { code?: string } | null)?.code ?? '';
  const text = `${code} ${raw}`.toLowerCase();

  if (text.includes('over_email_send_rate_limit') || text.includes('email rate limit')) {
    return "We've sent too many confirmation emails in the last hour. Please wait a while and try again - if you already signed up, check your inbox (and spam) for the confirmation link.";
  }
  if (text.includes('over_request_rate_limit') || text.includes('rate limit') || text.includes('too many requests')) {
    return 'Too many attempts. Please wait a minute and try again.';
  }
  if (text.includes('user_already_exists') || text.includes('already registered')) {
    return 'An account with this email already exists. Try signing in instead.';
  }
  if (text.includes('email_not_confirmed') || text.includes('email not confirmed')) {
    return 'Please confirm your email first - check your inbox (and spam) for the confirmation link.';
  }
  if (text.includes('invalid_credentials') || text.includes('invalid login credentials')) {
    return 'Incorrect email or password.';
  }
  if (text.includes('weak_password') || text.includes('password should be')) {
    return raw || 'Password is too weak.';
  }
  return raw || 'Authentication failed';
};

interface AuthScreenProps {
  onAuthenticated: () => void;
}

const AuthScreen: React.FC<AuthScreenProps> = ({ onAuthenticated }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<'signIn' | 'signUp'>('signIn');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [paused, setPaused] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const isSignIn = mode === 'signIn';

  const switchMode = (next: 'signIn' | 'signUp') => {
    setMode(next);
    setError(null);
    setMessage(null);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError(null);
    setMessage(null);

    try {
      if (isSignIn) {
        const { error: signInError } = await signInWithPassword(email.trim(), password);
        if (signInError) throw signInError;
        onAuthenticated();
        return;
      }

      const { data, error: signUpError } = await signUpWithPassword(email.trim(), password);
      if (signUpError) throw signUpError;

      if (data.session) {
        onAuthenticated();
      } else {
        setMessage('Account created. Check your email to confirm your sign-in.');
        setMode('signIn');
      }
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const motionLabel = paused ? 'Play animation' : 'Pause animation';

  return (
    <div className="auth-page">
      <header className="auth-header">
        <div className="auth-logo"><Layers size={34} strokeWidth={2.4} />SubTrack</div>
        <button type="button" onClick={() => setPaused(v => !v)} aria-label={motionLabel} title={motionLabel}>
          {paused ? <Play size={17} /> : <Pause size={17} />}
        </button>
      </header>
      <main className="auth-layout">
        <div className="auth-hero">
          <PaymentScene paused={paused} />
          <h2>Your subscriptions, <span>in sync.</span></h2>
          <p>Track spending and stay ahead of renewals.</p>
        </div>
        <section className="auth-panel">
          <h1>{isSignIn ? 'Welcome back' : 'Create account'}</h1>
          <p>{isSignIn ? 'Sign in to your SubTrack account.' : 'Start tracking your subscriptions.'}</p>
          <form onSubmit={handleSubmit}>
            <div>
              <label htmlFor="auth-email">Email address</label>
              <div className="auth-field">
                <Mail size={19} />
                <input id="auth-email" type="email" required autoComplete="email"
                  value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" />
              </div>
            </div>
            <div>
              <label htmlFor="auth-password">Password</label>
              <div className="auth-field">
                <Lock size={18} />
                <input id="auth-password" type={showPassword ? 'text' : 'password'} required minLength={6}
                  autoComplete={isSignIn ? 'current-password' : 'new-password'}
                  value={password} onChange={e => setPassword(e.target.value)}
                  placeholder={isSignIn ? 'Enter your password' : 'At least 6 characters'} />
                <button type="button" onClick={() => setShowPassword(v => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}>
                  {showPassword ? <EyeOff size={19} /> : <Eye size={19} />}
                </button>
              </div>
            </div>
            {error && <div role="alert" className="rounded-xl bg-red-500/10 p-3 text-sm text-red-200">{error}</div>}
            {message && (
              <div role="status" className="flex items-start gap-2 rounded-xl bg-emerald-500/10 p-3 text-sm text-emerald-200">
                <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
                {message}
              </div>
            )}
            <button type="submit" className="auth-submit" disabled={loading}>
              {loading ? <Loader2 size={20} className="animate-spin" aria-label="Please wait" /> : (
                <>{isSignIn ? 'Sign in' : 'Create account'}<ArrowRight size={19} /></>
              )}
            </button>
          </form>
          <p className="auth-switch">
            {isSignIn ? "Don't have an account?" : 'Already have an account?'}{' '}
            <button type="button" disabled={loading} onClick={() => switchMode(isSignIn ? 'signUp' : 'signIn')}>
              {isSignIn ? 'Create one' : 'Sign in'}
            </button>
          </p>
        </section>
      </main>
    </div>
  );
};

export default AuthScreen;
