import { useState  } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { Download, History, LogOut, RefreshCw } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { usePage } from '../lib/pageContext';
import { apiFetch, ApiError } from '../lib/api';
import { cn, formatRelativeTime } from '../lib/utils';
import { Button } from './ui/button';

const NAV = [
  { to: '/', label: 'Overview', end: true },
  { to: '/operators', label: 'Operators' },
  { to: '/devices', label: 'Devices' },
  { to: '/cameras', label: 'Camera health' },
  { to: '/shifts', label: 'Shifts' },
  { to: '/performance', label: 'Performance' },
];

export default function Layout() {
  const { user, logout } = useAuth();
  const { status, reloadStatus, refresh, runExport } = usePage();
  const { pathname } = useLocation();
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const isAdmin = user?.role === 'Admin';
  const nav = isAdmin ? [...NAV, { to: '/users', label: 'Users' }] : NAV;
  const page = pathname.startsWith('/users/logs')
    ? 'Logs'
    : nav.find((n) => ('end' in n && n.end ? pathname === n.to : pathname.startsWith(n.to)))?.label ?? 'Overview';
  const failed = status?.last?.finishedAt && status.last.ok === false;

  const syncNow = async () => {
    setSyncing(true);
    setSyncError(null);
    try {
      await apiFetch('/sync', { method: 'POST' });
    } catch (err) {
      setSyncError(err instanceof ApiError ? err.message : 'Sync failed');
    }
    reloadStatus();
    refresh();
    setSyncing(false);
  };

  return (
    <div className="min-h-screen bg-page font-sans text-ink">
      <header className="sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex min-h-16 max-w-[1400px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-6 lg:px-10">
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-[15px]">
            <Link to="/" className="text-muted hover:text-ink">Rescaling Ops</Link>
            <span className="text-faint">/</span>
            <span className="text-muted">{status?.scope.country ?? '…'}</span>
            <span className="text-faint">/</span>
            <span className="font-semibold">{page}</span>
          </nav>

          <nav aria-label="Main" className="flex items-center gap-1 rounded-lg bg-line-soft p-1">
            {nav.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={'end' in item ? item.end : item.to === '/users'}
                className={({ isActive }) =>
                  cn(
                    'rounded-md px-3 py-1.5 text-sm font-semibold transition-colors',
                    isActive ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'
                  )
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="ml-auto flex flex-wrap items-center gap-2 sm:gap-3">
            <span
              className={cn('hidden items-center gap-1.5 text-[13px] md:inline-flex', failed ? 'text-crit' : 'text-muted')}
              title={status?.last?.message ?? ''}
            >
              <span className={cn('h-2 w-2 rounded-full', failed ? 'bg-crit' : 'bg-good')} aria-hidden="true" />
              {failed ? 'Last sync failed' : `Synced ${formatRelativeTime(status?.lastOk?.finishedAt)}`}
            </span>
            {isAdmin && (
              <Link
                to="/users/logs"
                className={cn(
                  'inline-flex h-10 items-center gap-2 rounded-lg border px-4 text-sm font-semibold',
                  pathname.startsWith('/users/logs') ? 'border-accent bg-accent-soft text-accent-dark' : 'border-line bg-surface hover:border-faint'
                )}
              >
                <History size={16} aria-hidden="true" /> Logs
              </Link>
            )}
            <Button onClick={() => runExport?.()} disabled={!runExport}>
              <Download size={16} aria-hidden="true" /> Export CSV
            </Button>
            {user?.role === 'Admin' && (
              <Button variant="primary" onClick={syncNow} disabled={syncing}>
                <RefreshCw size={16} className={syncing ? 'animate-spin' : ''} aria-hidden="true" />
                {syncing ? 'Syncing…' : 'Sync Live Data'}
              </Button>
            )}
            <Button variant="ghost" onClick={() => void logout()} title={`Signed in as ${user?.email}`}>
              <LogOut size={16} aria-hidden="true" />
              <span className="hidden sm:inline">Sign out</span>
              <span className="sr-only sm:hidden">Sign out</span>
            </Button>
          </div>
        </div>
        {syncError && (
          <div role="alert" className="border-t border-line bg-crit-soft px-4 py-2 text-center text-sm font-semibold text-crit">
            Sync failed: {syncError}
          </div>
        )}
      </header>

      <main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
        <Outlet />
      </main>
    </div>
  );
}
