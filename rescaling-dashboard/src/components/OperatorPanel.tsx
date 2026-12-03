import { useEffect, useState  } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowLeftRight, ArrowRight, Download, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { downloadCsv, longDay } from '../lib/utils';
import { Button } from './ui/button';
import type { LogRow } from '../types';

// Slide-over: one operator's handovers on one day, repeats and shared devices flagged.
export default function OperatorPanel({
  day,
  operatorId,
  name,
  onClose,
}: {
  day: string;
  operatorId: string;
  name: string;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<LogRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRows(null);
    apiFetch<LogRow[]>(`/deployments/log?day=${day}&operator=${encodeURIComponent(operatorId)}`)
      .then(setRows)
      .catch((e: Error) => setError(e.message));
  }, [day, operatorId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const devices = rows ? new Set(rows.map((r) => r.device)).size : null;
  const dupRows = rows?.filter((r) => r.sameOperatorCount > 1).length ?? 0;

  return (
    <div className="fixed inset-0 z-30 flex justify-end bg-ink/25" onClick={onClose}>
      <aside
        role="dialog"
        aria-label={`${name} handovers on ${day}`}
        className="flex h-full w-full max-w-[520px] flex-col gap-4 overflow-y-auto bg-surface p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">{name}</h2>
            <p className="text-sm text-muted">
              {longDay(day)} · <span className="font-mono">{rows ? `${devices} devices · ${rows.length} handovers` : 'loading…'}</span>
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-2 text-muted hover:bg-line-soft">
            <X size={18} />
          </button>
        </div>

        {dupRows > 0 && (
          <div className="flex gap-2 rounded-lg bg-crit-soft p-3 text-sm text-crit">
            <AlertTriangle size={18} className="mt-px shrink-0" aria-hidden="true" />
            {dupRows} handovers repeat a device this operator already deployed today. Each device counts once.
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <Link
            to={`/operators/${encodeURIComponent(operatorId)}?day=${day}`}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-accent-dark px-4 text-sm font-semibold text-white hover:bg-ink"
          >
            Track {name.split(' ')[0]}'s devices by day <ArrowRight size={16} aria-hidden="true" />
          </Link>
          {rows && rows.length > 0 && (
            <Button
              onClick={() =>
                downloadCsv(`${name}-${day}.csv`, ['Time', 'Device', 'Flag', 'Business'], rows.map((r) => [r.time, r.device, flagText(r), r.businessName ?? '']))
              }
            >
              <Download size={16} aria-hidden="true" /> Export CSV
            </Button>
          )}
        </div>

        {error && <p className="text-sm text-crit">{error}</p>}

        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-left text-[13px] text-muted">
              <th className="py-2 pr-3 font-semibold">Time</th>
              <th className="py-2 pr-3 font-semibold">Device</th>
              <th className="py-2 font-semibold">Flag</th>
            </tr>
          </thead>
          <tbody>
            {!rows && !error && (
              <tr><td colSpan={3} className="py-6 text-center text-muted">Loading…</td></tr>
            )}
            {rows?.map((r) => (
              <tr
                key={r.id}
                className={
                  r.sameOperatorCount > 1
                    ? 'bg-crit-soft shadow-[inset_3px_0_0_var(--color-crit)]'
                    : r.sharedWith
                      ? 'bg-shared-soft shadow-[inset_3px_0_0_var(--color-shared)]'
                      : 'border-b border-line-soft'
                }
              >
                <td className="py-2 pr-3 pl-2 font-mono text-[13px]">{r.time}</td>
                <td className="py-2 pr-3 font-mono text-[13px]">
                  <Link to={`/devices/${encodeURIComponent(r.device)}`} className="hover:text-accent hover:underline" title="See this device's full history">{r.device}</Link>
                </td>
                <td className="py-2 text-[13px]">
                  {r.sameOperatorCount > 1 && (
                    <span className="inline-flex items-center gap-1 font-semibold text-crit">
                      <AlertTriangle size={14} aria-hidden="true" /> Duplicate ×{r.sameOperatorCount}
                    </span>
                  )}
                  {r.sharedWith && (
                    <span className="inline-flex items-center gap-1 font-semibold text-dup">
                      <ArrowLeftRight size={14} aria-hidden="true" /> Also {r.sharedWith.join(', ')}
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {rows && rows.length === 0 && (
              <tr><td colSpan={3} className="py-6 text-center text-muted">No handovers stored for this day.</td></tr>
            )}
          </tbody>
        </table>
      </aside>
    </div>
  );
}

function flagText(r: LogRow) {
  const f: string[] = [];
  if (r.sameOperatorCount > 1) f.push(`Duplicate x${r.sameOperatorCount}`);
  if (r.sharedWith) f.push(`Also deployed by ${r.sharedWith.join(', ')}`);
  return f.join('; ');
}
