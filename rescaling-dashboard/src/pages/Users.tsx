import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Copy, History, KeyRound, Pencil, Search, UserPlus } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAuth } from '../lib/auth';
import { usePage } from '../lib/pageContext';
import { cn, downloadCsv, formatRelativeTime } from '../lib/utils';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import UserFormModal from '../components/UserFormModal';
import type { Account } from '../types';

// Admin: create and manage the accounts that can sign in.
export default function Users() {
  const { user: me } = useAuth();
  const { registerExport } = usePage();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Account | 'new' | null>(null);
  const [notice, setNotice] = useState<{ text: string; password?: string } | null>(null);
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(() => {
    apiFetch<Account[]>('/users').then(setAccounts).catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  useEffect(() => {
    if (!accounts) return;
    registerExport(() =>
      downloadCsv('users.csv', ['Name', 'Email', 'Role', 'Status', 'Last sign-in', 'Created'],
        accounts.map((a) => [a.name, a.email, a.role, a.active ? 'Active' : 'Deactivated', a.lastLoginAt ?? '', a.createdAt]))
    );
    return () => registerExport(null);
  }, [accounts, registerExport]);

  const setActive = async (a: Account, active: boolean) => {
    if (!active && !window.confirm(`Deactivate ${a.name}? They are signed out at once and can't sign in until reactivated.`)) return;
    setBusyId(a.id);
    try {
      await apiFetch(`/users/${a.id}`, { method: 'PATCH', body: JSON.stringify({ active }) });
      setNotice({ text: `${a.name} ${active ? 'reactivated' : 'deactivated'}.` });
      load();
    } catch (e) {
      setNotice({ text: (e as Error).message });
    }
    setBusyId(null);
  };

  if (error) return <Card className="p-10 text-center text-crit">{error}</Card>;

  const q = query.trim().toLowerCase();
  const list = (accounts ?? []).filter((a) => !q || a.name.toLowerCase().includes(q) || a.email.includes(q));
  const activeCount = (accounts ?? []).filter((a) => a.active).length;

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-6">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight">Users</h1>
          <p className="mt-1 text-[15px] text-muted">
            {accounts ? `${activeCount} active · ${accounts.length - activeCount} deactivated` : '…'} · Only @execo.com accounts can sign in
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/users/logs" className="inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-surface px-4 text-sm font-semibold hover:border-faint">
            <History size={16} aria-hidden="true" /> Logs
          </Link>
          <Button variant="primary" onClick={() => setEditing('new')}>
            <UserPlus size={16} aria-hidden="true" /> Add user
          </Button>
        </div>
      </section>

      {notice && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-sm">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 size={18} className="text-good" aria-hidden="true" /> {notice.text}
            {notice.password && (
              <>
                {' '}Password: <code className="rounded bg-line-soft px-2 py-0.5 font-mono font-semibold">{notice.password}</code>
                <button type="button" onClick={() => navigator.clipboard?.writeText(notice.password!)} className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">
                  <Copy size={14} aria-hidden="true" /> Copy
                </button>
              </>
            )}
          </span>
          <button type="button" onClick={() => setNotice(null)} className="text-muted hover:text-ink">Dismiss</button>
        </div>
      )}

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-4">
          <h2 className="text-[15px] font-bold">Accounts</h2>
          <label className="relative">
            <span className="sr-only">Search users</span>
            <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint" aria-hidden="true" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name or email"
              className="h-9 w-56 rounded-lg border border-line bg-page pr-3 pl-9 text-sm outline-none focus:border-accent focus:bg-surface"
            />
          </label>
        </div>
        <div className="overflow-x-auto border-t border-line">
          <table className="w-full min-w-[820px] border-separate border-spacing-0 text-sm">
            <thead>
              <tr className="text-[13px] text-muted">
                <th scope="col" className="border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Name</th>
                <th scope="col" className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Role</th>
                <th scope="col" className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Status</th>
                <th scope="col" className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Last sign-in</th>
                <th scope="col" className="border-b border-line bg-line-soft px-5 py-2.5 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody>
              {!accounts && <tr><td colSpan={5} className="py-8 text-center text-muted">Loading…</td></tr>}
              {list.map((a) => {
                const isMe = a.id === me?.id;
                return (
                  <tr key={a.id} className={cn(!a.active && 'bg-line-soft/50 text-muted')}>
                    <td className="border-b border-line-soft px-5 py-3">
                      <div className="flex items-center gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[11px] font-bold text-accent-dark" aria-hidden="true">
                          {a.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <div className="font-semibold text-ink">{a.name}{isMe && <span className="ml-2 text-xs font-normal text-muted">(you)</span>}</div>
                          <div className="font-mono text-xs text-muted">{a.email}</div>
                        </div>
                      </div>
                    </td>
                    <td className="border-b border-line-soft px-3 py-3">
                      <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-semibold', a.role === 'Admin' ? 'bg-accent-soft text-accent-dark' : 'bg-line-soft text-muted')}>{a.role}</span>
                    </td>
                    <td className="border-b border-line-soft px-3 py-3">
                      {a.active ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-good"><span className="h-2 w-2 rounded-full bg-good" aria-hidden="true" />Active</span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted"><span className="h-2 w-2 rounded-full bg-faint" aria-hidden="true" />Deactivated</span>
                      )}
                    </td>
                    <td className="border-b border-line-soft px-3 py-3 text-[13px]" title={a.lastLoginAt ?? ''}>
                      {a.lastLoginAt ? formatRelativeTime(a.lastLoginAt) : <span className="text-faint">Never</span>}
                    </td>
                    <td className="border-b border-line-soft px-5 py-3">
                      <div className="flex justify-end gap-1.5">
                        <Link to={`/users/logs?user=${a.id}`} className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-semibold text-muted hover:bg-line-soft hover:text-ink" title="See this user's activity">
                          <History size={14} aria-hidden="true" /> Logs
                        </Link>
                        <button type="button" onClick={() => setEditing(a)} className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-semibold text-muted hover:bg-line-soft hover:text-ink">
                          <Pencil size={14} aria-hidden="true" /> Edit
                        </button>
                        <button type="button" onClick={() => setEditing(a)} className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-semibold text-muted hover:bg-line-soft hover:text-ink" title="Set a new password">
                          <KeyRound size={14} aria-hidden="true" /> Password
                        </button>
                        {!isMe && (
                          <button
                            type="button"
                            disabled={busyId === a.id}
                            onClick={() => setActive(a, !a.active)}
                            className={cn('h-8 rounded-lg px-2.5 text-[13px] font-semibold disabled:opacity-50', a.active ? 'text-crit hover:bg-crit-soft' : 'text-accent-dark hover:bg-accent-soft')}
                          >
                            {a.active ? 'Deactivate' : 'Reactivate'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {accounts && list.length === 0 && <tr><td colSpan={5} className="py-8 text-center text-muted">No users match.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      {editing && (
        <UserFormModal
          account={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(saved, password) => {
            setNotice({
              text: editing === 'new' ? `Account created for ${saved.email}.` : `${saved.name} updated.`,
              password,
            });
            setEditing(null);
            load();
          }}
        />
      )}
    </div>
  );
}
