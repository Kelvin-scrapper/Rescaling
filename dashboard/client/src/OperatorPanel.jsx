import React, { useEffect, useState } from 'react';
import { api, downloadCsv, fmtDay } from './api.js';

// Slide-over panel: one operator's deployments on one day, with duplicate/shared rows flagged.
export default function OperatorPanel({ day, op, onClose, onError }) {
  const [rows, setRows] = useState(null);

  useEffect(() => {
    api(`/deployments?day=${day}&operator=${encodeURIComponent(op.id)}`).then(setRows).catch(onError);
  }, [day, op.id, onError]);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="overlay" onClick={onClose}>
      <aside className="panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`${op.name} deployments`}>
        <div className="panel-head">
          <div>
            <h2>{op.name}</h2>
            <div className="muted">{fmtDay(day)} · {op.devices} devices deployed
              {op.raw !== op.devices && ` (${op.raw} incl. repeats)`}</div>
          </div>
          <button className="btn ghost" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {rows && (
          <button className="btn" onClick={() => downloadCsv(`${op.name}-${day}.csv`,
            ['Time', 'Device', 'Flag', 'Business'],
            rows.map((r) => [r.time, r.device, flagText(r), r.business_name || '']))}>
            Export CSV
          </button>
        )}
        <div className="table-wrap">
          <table>
            <thead><tr><th>Time</th><th>Device</th><th>Flag</th></tr></thead>
            <tbody>
              {!rows && <tr><td colSpan={3} className="muted center">Loading…</td></tr>}
              {rows?.map((r) => (
                <tr key={r.id} className={r.same_operator_count > 1 ? 'flag-critical' : r.shared_with ? 'flag-serious' : ''}>
                  <td>{r.time}</td>
                  <td className="mono">{r.device}</td>
                  <td>
                    {r.same_operator_count > 1 && <span className="badge critical">⚠ Duplicate ×{r.same_operator_count}</span>}
                    {r.shared_with && <span className="badge serious">⇄ Also {r.shared_with.join(', ')}</span>}
                  </td>
                </tr>
              ))}
              {rows && !rows.length && <tr><td colSpan={3} className="muted center">No log rows stored for this day</td></tr>}
            </tbody>
          </table>
        </div>
      </aside>
    </div>
  );
}

function flagText(r) {
  const f = [];
  if (r.same_operator_count > 1) f.push(`Duplicate x${r.same_operator_count}`);
  if (r.shared_with) f.push(`Also deployed by ${r.shared_with.join(', ')}`);
  return f.join('; ');
}
