import React, { useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { AlertCircle, Loader2 } from 'lucide-react';
import { getPostLoginPath, useAuth } from '../lib/auth';

export default function Login() {
  const { login, isLoading, user, isInitializing, sessionNotice } = useAuth();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (isInitializing) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-page">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" />
      </div>
    );
  }
  if (user) return <Navigate to={getPostLoginPath(location.state)} replace />;

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    if (!email.trim() || !password) {
      setError('Please enter your email and password.');
      return;
    }
    // The API enforces this too; checking here just gives a faster answer.
    if (!/@execo\.com$/i.test(email.trim())) {
      setError('Only @execo.com accounts can use this dashboard.');
      return;
    }
    setError(null);
    try {
      await login(email, password);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="grid min-h-screen bg-page font-sans text-ink lg:grid-cols-2">
      <section className="hidden flex-col justify-between bg-ink p-14 text-white lg:flex">
        <div className="flex items-center gap-3">
          <img src="/favicon.svg" alt="" className="h-10 w-10" />
          <span className="text-lg font-bold">Rescaling Ops</span>
        </div>
        <div className="max-w-md space-y-4">
          <h1 className="text-4xl leading-tight font-bold">Every camera deployment, accounted for.</h1>
          <p className="text-lg leading-relaxed text-faint">
            Daily deployments per operator, duplicate and shared-device flags, and shift performance, synced from Rescaling every few minutes.
          </p>
        </div>
        <p className="text-sm text-faint">For Execo staff only. Accounts are created by your administrator.</p>
      </section>

      <section className="flex items-start justify-center px-6 py-12 lg:items-center">
        <form onSubmit={onSubmit} noValidate className="w-full max-w-[400px] space-y-5">
          <div className="flex items-center gap-3 lg:hidden">
            <img src="/favicon.svg" alt="" className="h-9 w-9" />
            <span className="text-lg font-bold">Rescaling Ops</span>
          </div>
          <div className="space-y-1.5">
            <h2 className="text-[28px] font-bold">Sign in</h2>
            <p className="text-muted">Use your <span className="font-semibold text-ink">@execo.com</span> email and the password your administrator gave you.</p>
          </div>

          {error ? (
            <div role="alert" className="flex gap-2.5 rounded-lg bg-crit-soft p-3 text-[15px] text-crit">
              <AlertCircle size={20} className="mt-px shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : sessionNotice ? (
            <div role="status" className="rounded-lg bg-shared-soft p-3 text-[15px] text-dup">{sessionNotice}</div>
          ) : null}

          <label className="block space-y-1.5">
            <span className="text-sm font-semibold">Email</span>
            <input
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => { setEmail(e.target.value); setError(null); }}
              placeholder="name@execo.com"
              className="h-12 w-full rounded-lg border border-line bg-surface px-3.5 text-[15px] outline-none focus:border-accent"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-sm font-semibold">Password</span>
            <div className="flex gap-2">
              <input
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => { setPassword(e.target.value); setError(null); }}
                className="h-12 min-w-0 flex-1 rounded-lg border border-line bg-surface px-3.5 text-[15px] outline-none focus:border-accent"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-pressed={showPassword}
                className="h-12 min-w-[72px] rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-muted hover:text-ink"
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
          </label>

          <button
            type="submit"
            disabled={isLoading}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-accent text-[16px] font-bold text-white hover:bg-accent-dark disabled:opacity-70"
          >
            {isLoading ? <><Loader2 size={18} className="animate-spin" aria-hidden="true" /> Signing in…</> : 'Sign in'}
          </button>
        </form>
      </section>
    </div>
  );
}
