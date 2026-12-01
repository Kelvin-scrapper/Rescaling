import { useEffect, useState } from 'react';
import { AlertCircle, RefreshCw, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { Button } from './ui/button';
import type { Account, UserRole } from '../types';

// Create an account, or edit one (name, role, password reset).
// `account` null = create.
export default function UserFormModal({
  account,
  onClose,
  onSaved,
}: {
  account: Account | null;
  onClose: () => void;
  onSaved: (a: Account, password?: string) => void;
}) {
  const editing = !!account;
  const [name, setName] = useState(account?.name ?? '');
  const [email, setEmail] = useState(account?.email ?? '');
  const [role, setRole] = useState<UserRole>(account?.role ?? 'Viewer');
  const [password, setPassword] = useState(editing ? '' : generatePassword());
  const [showPassword, setShowPassword] = useState(!editing);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) return setError('Enter a name.');
    if (!editing && !/@execo\.com$/i.test(email.trim())) return setError('Use an @execo.com email address.');
    if ((!editing || password) && password.length < 8) return setError('The password must be at least 8 characters.');
    setBusy(true);
    try {
      const saved = editing
        ? await apiFetch<Account>(`/users/${account!.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ name: name.trim(), role, ...(password ? { password } : {}) }),
          })
        : await apiFetch<Account>('/users', {
            method: 'POST',
            body: JSON.stringify({ name: name.trim(), email: email.trim(), role, password }),
          });
      onSaved(saved, password || undefined);
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  };

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-ink/30 p-4 sm:items-center" onClick={onClose}>
      <form
        role="dialog"
        aria-label={editing ? `Edit ${account!.name}` : 'Add user'}
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        noValidate
        className="w-full max-w-[460px] space-y-4 rounded-2xl bg-surface p-6 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">{editing ? 'Edit user' : 'Add user'}</h2>
            <p className="text-sm text-muted">{editing ? account!.email : 'They sign in with this email and password.'}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-2 text-muted hover:bg-line-soft">
            <X size={18} />
          </button>
        </div>

        {error && (
          <div role="alert" className="flex gap-2 rounded-lg bg-crit-soft p-3 text-sm text-crit">
            <AlertCircle size={18} className="mt-px shrink-0" aria-hidden="true" /> {error}
          </div>
        )}

        <label className="block space-y-1.5">
          <span className="text-sm font-semibold">Full name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus className="h-11 w-full rounded-lg border border-line px-3 outline-none focus:border-accent" />
        </label>

        {!editing && (
          <label className="block space-y-1.5">
            <span className="text-sm font-semibold">Email</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@execo.com"
              className="h-11 w-full rounded-lg border border-line px-3 outline-none focus:border-accent"
            />
            <span className="block text-xs text-muted">Only @execo.com addresses are allowed.</span>
          </label>
        )}

        <fieldset className="space-y-1.5">
          <legend className="text-sm font-semibold">Role</legend>
          <div className="grid grid-cols-2 gap-2">
            {(['Viewer', 'Admin'] as UserRole[]).map((r) => (
              <label key={r} className={`flex cursor-pointer flex-col gap-0.5 rounded-lg border p-3 ${role === r ? 'border-accent bg-accent-soft/50' : 'border-line'}`}>
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <input type="radio" name="role" value={r} checked={role === r} onChange={() => setRole(r)} /> {r}
                </span>
                <span className="text-xs text-muted">{r === 'Admin' ? 'Everything, plus users, logs and Sync' : 'Can view all dashboards'}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <label className="block space-y-1.5">
          <span className="text-sm font-semibold">{editing ? 'New password (leave empty to keep the current one)' : 'Temporary password'}</span>
          <div className="flex gap-2">
            <input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              className="h-11 min-w-0 flex-1 rounded-lg border border-line px-3 font-mono text-sm outline-none focus:border-accent"
            />
            <button type="button" onClick={() => setShowPassword((v) => !v)} className="h-11 rounded-lg border border-line px-3 text-sm font-semibold text-muted hover:text-ink">
              {showPassword ? 'Hide' : 'Show'}
            </button>
            <button
              type="button"
              onClick={() => { setPassword(generatePassword()); setShowPassword(true); }}
              title="Generate a password"
              aria-label="Generate a password"
              className="h-11 rounded-lg border border-line px-3 text-muted hover:text-ink"
            >
              <RefreshCw size={16} />
            </button>
          </div>
          <span className="block text-xs text-muted">At least 8 characters. Share it with the person privately.</span>
        </label>

        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Create account'}</Button>
        </div>
      </form>
    </div>
  );
}

function generatePassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = new Uint32Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}
