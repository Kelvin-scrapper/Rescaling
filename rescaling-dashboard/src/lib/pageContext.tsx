// Shared between the header (Layout) and the page below it:
// - refreshKey: bumps after "Sync Live Data" and every minute, so pages reload
// - registerExport: the page tells the header what "Export CSV" downloads
// - status: last sync run + what is being synced (country/team/timezone)
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode  } from 'react';
import { apiFetch } from './api';
import type { SyncStatus } from '../types';

interface PageContextType {
  refreshKey: number;
  refresh: () => void;
  status: SyncStatus | null;
  reloadStatus: () => void;
  registerExport: (fn: (() => void) | null) => void;
  runExport: (() => void) | null;
}

const PageContext = createContext<PageContextType | undefined>(undefined);

export function PageProvider({ children }: { children: ReactNode }) {
  const [refreshKey, setRefreshKey] = useState(0);
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [runExport, setRunExport] = useState<(() => void) | null>(null);
  const exportRef = useRef<(() => void) | null>(null);

  const reloadStatus = useCallback(() => {
    apiFetch<SyncStatus>('/sync/status').then(setStatus).catch(() => {});
  }, []);

  useEffect(() => {
    reloadStatus();
    // The API syncs every few minutes; pick up new data once a minute.
    const id = setInterval(() => {
      reloadStatus();
      setRefreshKey((k) => k + 1);
    }, 60_000);
    return () => clearInterval(id);
  }, [reloadStatus]);

  const registerExport = useCallback((fn: (() => void) | null) => {
    exportRef.current = fn;
    setRunExport(() => (fn ? () => exportRef.current?.() : null));
  }, []);

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);

  return (
    <PageContext.Provider value={{ refreshKey, refresh, status, reloadStatus, registerExport, runExport }}>
      {children}
    </PageContext.Provider>
  );
}

export function usePage() {
  const ctx = useContext(PageContext);
  if (!ctx) throw new Error('usePage must be used inside PageProvider');
  return ctx;
}
