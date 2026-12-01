import React, { useCallback, useEffect, useState } from 'react';
import { api, auth, AuthError, timeAgo } from './api.js';
import Login from './Login.jsx';
import Deployments from './Deployments.jsx';
import Shifts from './Shifts.jsx';

const TABS = [
  { id: 'deployments', label: 'Deployments' },
  { id: 'shifts', label: 'Shift performance' },
];

export default function App() {
  const [loggedIn, setLoggedIn] = useState(!!auth.token);
  const [tab, setTab] = useState(() => (location.hash.slice(1) === 'shifts' ? 'shifts' : 'deployments'));
  const [status, setStatus] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [, tick] = useState(0);

  const onError = useCallback((e) => {
    if (e instanceof AuthError) setLoggedIn(false);
    else console.error(e);
  }, []);

  const loadStatus = useCallback(() => {
    api('/status').then(setStatus).catch(onError);
  }, [onError]);

  useEffect(() => {
    if (!loggedIn) return;
    loadStatus();
    // The server syncs every 5 minutes; refresh the view every minute.
    const id = setInterval(() => { loadStatus(); setRefreshKey((k) => k + 1); }, 60_000);
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => { clearInterval(id); clearInterval(t); };
  }, [loggedIn, loadStatus]);

  useEffect(() => { location.hash = tab; }, [tab]);

  if (!loggedIn) return <Login onLogin={() => setLoggedIn(true)} />;

  const syncNow = async () => {
    setSyncing(true);
    try {
      await api('/sync', { method: 'POST' });
      loadStatus();
      setRefreshKey((k) => k + 1);
    } catch (e) { onError(e); }
    setSyncing(false);
  };

  const last = status?.last;
  const failed = last && last.finished_at && last.ok === false;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden="true" />
          <span>Field Dashboard</span>
        </div>
        <nav className="tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id}
              className={tab === t.id ? 'tab active' : 'tab'} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>
        <div className="topbar-right">
          <span className={`sync-status ${failed ? 'bad' : 'good'}`} title={last?.message || ''}>
            <span className="dot" aria-hidden="true" />
            {failed ? 'Last sync failed' : `Synced ${timeAgo(status?.lastOk?.finished_at)}`}
          </span>
          <button className="btn" onClick={syncNow} disabled={syncing}>
            {syncing ? 'Syncing…' : 'Sync now'}
          </button>
          <button className="btn ghost" onClick={() => { auth.token = null; setLoggedIn(false); }}>
            Log out
          </button>
        </div>
      </header>
      <main className="content">
        {tab === 'deployments'
          ? <Deployments refreshKey={refreshKey} onError={onError} />
          : <Shifts refreshKey={refreshKey} onError={onError} />}
      </main>
    </div>
  );
}
