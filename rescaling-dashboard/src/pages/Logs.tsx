import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, KeyRound, LogIn, LogOut, RefreshCw, ShieldAlert, UserCheck, UserMinus, UserPen, UserPlus } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { usePage } from '../lib/pageContext';
import { cn, downloadCsv, formatRelativeTime } from '../lib/utils';
import { Card } from '../components/ui/card';
import type { Account, AuditEntry } from '../types';

const LABELS: Record<string, { label: string; icon: typeof LogIn; tone: string }> = {
  login: { label: 'Signed in', icon: LogIn, tone: 'text-good' },
  login_failed: { label: 'Failed sign-in', icon: ShieldAlert, tone: 'text-crit' },
  logout: { label: 'Signed out', icon: LogOut, tone: 'text-muted' },
  user_created: { label: 'Created account', icon: UserPlus, tone: 'text-accent-dark' },
  user_updated: { label: 'Edited account', icon: UserPen, tone: 'text-accent-dark' },
  password_reset: { label: 'Reset password', icon: KeyRound, tone: 'text-dup' },
  user_deactivated: { label: 'Deactivated account', icon: UserMinus, tone: 'text-crit' },
  user_reactivated: { label: 'Reactivated account', icon: UserCheck, tone: 'text-good' },
  sync_manual: { label: 'Ran Sync Live Data', icon: RefreshCw, tone: 'text-accent-dark' },
};

// Admin: who signed in, failed sign-ins, account changes and manual syncs.
export default function Logs() {
  const { refreshKey, registerExport } = usePage();
  const [params, setParams] = useSearchParams();
  const userFilter = params.get('user') ?? '';
  const actionFilter = params.get('action') ?? '';
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [actions, setActions] = useState<string[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [error, setError] = useState<string | null>(null);

  const setFilter = (key: string, value: string) =>
    setParams((p) => { if (value) p.set(key, value); else p.delete(key); return p; }, { replace: true });

  useEffect(() => {
    apiFetch<Account[]>('/users').then(setAccounts).catch(() => {});
  }, []);

  useEffect(() => {
    const qs = new URLSearchParams({ limit: '500' });
    if (userFilter) qs.set('user', userFilter);
    if (actionFilter) qs.set('action', actionFilter);
    setEntries(null);
    apiFetch<{ actions: string[]; entries: AuditEntry[] }>(`/users/logs?${qs}`)
      .then((r) => { setEntries(r.entries); setActions(r.actions); setError(null); })
      .catch((e: Error) => setError(e.message));
  }, [userFilter, actionFilter, refreshKey]);

  useEffect(() => {
    if (!entries) return;
    registerExport(() =>
      downloadCsv('activity-log.csv', ['Time', 'User', 'Email', 'Action', 'Detail', 'IP'],
        entries.map((e) => [e.at, e.userName ?? '', e.userEmail ?? '', LABELS[e.action]?.label ?? e.action, e.detail ?? '', e.ip ?? '']))
    );
    return () => registerExport(null);
  }, [entries, registerExport]);

  if (error) return <Card className="p-10 text-center text-crit">{error}</Card>;

  const signIns = entries?.filter((e) => e.action === 'login').length ?? 0;
  const failed = entries?.filter((e) => e.action === 'login_failed').length ?? 0;

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-6">
        <div>
          <Link to="/users" className="mb-2 inline-flex items-center gap-1 text-[13px] font-semibold text-accent hover:underline">
            <ArrowLeft size={14} aria-hidden="true" /> Users
          </Link>
          <h1 className="text-[26px] font-bold tracking-tight">Activity log</h1>
          <p className="mt-1 text-[15px] text-muted">
            Sign-ins, failed sign-ins, account changes and manual syncs ·{' '}
            {entries ? (
              <>
                <span className="font-semibold text-good">{signIns} sign-ins</span>
                {failed > 0 && <span className="font-semibold text-crit"> · {failed} failed</span>}
                <span> in the last {entries.length} entries</span>
              </>
            ) : '…'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm font-semibold text-muted">
            User
            <select
              value={userFilter}
              onChange={(e) => setFilter('user', e.target.value)}
              className="h-10 max-w-[220px] rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-ink outline-none focus:border-accent"
            >
              <option value="">Everyone</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm font-semibold text-muted">
            Action
            <select
              value={actionFilter}
              onChange={(e) => setFilter('action', e.target.value)}
              className="h-10 rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-ink outline-none focus:border-accent"
            >
              <option value="">All actions</option>
              {actions.map((a) => <option key={a} value={a}>{LABELS[a]?.label ?? a}</option>)}
            </select>
          </label>
        </div>
      </section>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-separate border-spacing-0 text-sm">
            <thead>
              <tr className="text-[13px] text-muted">
                <th scope="col" className="w-[190px] border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">When</th>
                <th scope="col" className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">User</th>
                <th scope="col" className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Action</th>
                <th scope="col" className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Detail</th>
                <th scope="col" className="border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">IP</th>
              </tr>
            </thead>
            <tbody>
              {!entries && <tr><td colSpan={5} className="py-8 text-center text-muted">Loading…</td></tr>}
              {entries?.map((e) => {
                const meta = LABELS[e.action] ?? { label: e.action, icon: LogIn, tone: 'text-muted' };
                const Icon = meta.icon;
                return (
                  <tr key={e.id} className={cn(e.action === 'login_failed' && 'bg-crit-soft/50')}>
                    <td className="border-b border-line-soft px-5 py-2.5" title={e.at}>
                      <div className="font-mono text-[13px]">{new Date(e.at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</div>
                      <div className="text-xs text-muted">{formatRelativeTime(e.at)}</div>
                    </td>
                    <td className="border-b border-line-soft px-3 py-2.5">
                      <div className="font-semibold">{e.userName ?? <span className="text-muted">Unknown</span>}</div>
                      <div className="font-mono text-xs text-muted">{e.userEmail ?? '—'}</div>
                    </td>
                    <td className="border-b border-line-soft px-3 py-2.5">
                      <span className={cn('inline-flex items-center gap-1.5 font-semibold', meta.tone)}>
                        <Icon size={15} aria-hidden="true" /> {meta.label}
                      </span>
                    </td>
                    <td className="border-b border-line-soft px-3 py-2.5 text-[13px] text-muted">{e.detail ?? '—'}</td>
                    <td className="border-b border-line-soft px-5 py-2.5 font-mono text-xs text-muted">{e.ip ?? '—'}</td>
                  </tr>
                );
              })}
              {entries && entries.length === 0 && <tr><td colSpan={5} className="py-8 text-center text-muted">No activity yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
