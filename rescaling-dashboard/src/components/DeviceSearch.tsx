import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { cn, shortDay } from '../lib/utils';
import type { DeviceSearchResult } from '../types';

// Serial search with suggestions; Enter opens the typed serial even if it isn't suggested.
export default function DeviceSearch({ autoFocus = false, className }: { autoFocus?: boolean; className?: string }) {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<DeviceSearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    window.clearTimeout(timer.current);
    const term = q.trim();
    if (term.length < 3 || !/^[A-Za-z0-9_-]+$/.test(term)) { setResults([]); return; }
    timer.current = window.setTimeout(() => {
      apiFetch<DeviceSearchResult[]>(`/devices?q=${encodeURIComponent(term)}`)
        .then((r) => { setResults(r); setActive(0); })
        .catch(() => setResults([]));
    }, 200);
    return () => window.clearTimeout(timer.current);
  }, [q]);

  const go = (serial: string) => {
    const s = serial.trim().toUpperCase();
    if (!s) return;
    setOpen(false);
    setQ('');
    navigate(`/devices/${encodeURIComponent(s)}`);
  };

  return (
    <div className={cn('relative', className)}>
      <form
        role="search"
        onSubmit={(e) => { e.preventDefault(); go(open && results[active] ? results[active].device : q); }}
      >
        <label className="relative block">
          <span className="sr-only">Search a device serial</span>
          <Search size={16} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-faint" aria-hidden="true" />
          <input
            value={q}
            autoFocus={autoFocus}
            onChange={(e) => { setQ(e.target.value); setOpen(true); }}
            onFocus={() => setOpen(true)}
            onBlur={() => window.setTimeout(() => setOpen(false), 150)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
              if (e.key === 'Escape') setOpen(false);
            }}
            placeholder="Search a device serial, e.g. 2597452"
            aria-autocomplete="list"
            aria-expanded={open && results.length > 0}
            className="h-12 w-full rounded-xl border border-line bg-surface pr-4 pl-10 font-mono text-[15px] outline-none focus:border-accent"
          />
        </label>
      </form>
      {open && results.length > 0 && (
        <ul role="listbox" className="absolute top-full right-0 left-0 z-20 mt-1 max-h-80 overflow-auto rounded-xl border border-line bg-surface p-1 shadow-xl">
          {results.map((r, i) => (
            <li key={r.device} role="option" aria-selected={i === active}>
              <button
                type="button"
                onMouseDown={(e) => { e.preventDefault(); go(r.device); }}
                onMouseEnter={() => setActive(i)}
                className={cn('flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left', i === active && 'bg-accent-soft')}
              >
                <span className="font-mono text-sm font-semibold">{r.device}</span>
                <span className="text-xs text-muted">out {r.daysOut} day{r.daysOut === 1 ? '' : 's'} · last <span className="font-mono">{shortDay(r.lastDay)}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
