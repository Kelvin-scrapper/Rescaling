import React, { useEffect, useMemo, useState } from 'react';
import { api, downloadCsv, fmtDay, fmtNum } from './api.js';
import DayChart from './DayChart.jsx';
import OperatorPanel from './OperatorPanel.jsx';

export default function Deployments({ refreshKey, onError }) {
  const [days, setDays] = useState([]);
  const [day, setDay] = useState(null);
  const [summary, setSummary] = useState(null);
  const [query, setQuery] = useState('');
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [sort, setSort] = useState({ key: 'name', dir: 1 });
  const [openOp, setOpenOp] = useState(null);

  useEffect(() => {
    api('/days?n=30').then((d) => {
      const withData = d.filter((x) => x.total > 0);
      setDays(withData);
      setDay((cur) => cur || withData[0]?.day || null);
    }).catch(onError);
  }, [refreshKey, onError]);

  useEffect(() => {
    if (!day) return;
    api('/summary?day=' + day).then(setSummary).catch(onError);
  }, [day, refreshKey, onError]);

  const dayInfo = days.find((d) => d.day === day);

  const rows = useMemo(() => {
    let ops = summary?.operators || [];
    if (query) ops = ops.filter((o) => o.name.toLowerCase().includes(query.toLowerCase()));
    if (flaggedOnly) ops = ops.filter((o) => o.duplicates.length || o.shared.length);
    const val = (o) => ({ name: o.name.toLowerCase(), devices: o.devices, duplicates: o.duplicates.length,
                          shared: o.shared.length })[sort.key];
    return [...ops].sort((a, b) => (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * sort.dir);
  }, [summary, query, flaggedOnly, sort]);

  const setSortKey = (key) => setSort((s) => ({ key, dir: s.key === key ? -s.dir : key === 'name' ? 1 : -1 }));
  const arrow = (key) => (sort.key === key ? (sort.dir === 1 ? ' ▲' : ' ▼') : '');

  const exportCsv = () => downloadCsv(`deployments-${day}.csv`,
    ['Day', 'Operator', 'Devices deployed', 'Raw deployments', 'Duplicates', 'Shared devices'],
    (summary?.operators || []).map((o) => [
      day, o.name, o.devices, o.raw,
      o.duplicates.map((d) => `${d.device} (${d.times}x)`).join('; '),
      o.shared.map((s) => `${s.device} (with ${s.with.join(', ')})`).join('; '),
    ]));

  if (!days.length) return <div className="card empty">Waiting for the first sync…</div>;

  const flaggedCount = (summary?.operators || []).filter((o) => o.duplicates.length || o.shared.length).length;

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <h2>Devices deployed per day</h2>
          <span className="muted">Click a bar to open that day</span>
        </div>
        <DayChart days={days} selected={day} onSelect={setDay} />
      </section>

      <div className="day-bar">
        <label className="day-select">
          <span className="muted">Day</span>
          <select value={day || ''} onChange={(e) => setDay(e.target.value)}>
            {days.map((d) => <option key={d.day} value={d.day}>{fmtDay(d.day)} · {d.devices} devices</option>)}
          </select>
        </label>
        {dayInfo && !dayInfo.complete && (
          <span className="note" title="Rescaling only returns the newest 500 deployments per request. Days synced while they happen are captured in full.">
            ⓘ Log has {fmtNum(dayInfo.logged)} of {fmtNum(dayInfo.total)} deployments; duplicates among the rest can't be checked
          </span>
        )}
      </div>

      {dayInfo && (
        <section className="kpis">
          <Kpi label="Devices deployed" value={fmtNum(dayInfo.devices)} sub="each device counted once per operator" />
          <Kpi label="Active operators" value={fmtNum(dayInfo.operators)} />
          <Kpi label="Duplicates" value={fmtNum(dayInfo.duplicates)} tone={dayInfo.duplicates ? 'critical' : null}
               icon={dayInfo.duplicates ? '⚠' : null} sub="same operator, same device" />
          <Kpi label="Shared devices" value={fmtNum(dayInfo.shared)} tone={dayInfo.shared ? 'serious' : null}
               icon={dayInfo.shared ? '⇄' : null} sub="deployed by 2+ operators" />
        </section>
      )}

      <section className="card">
        <div className="card-head">
          <h2>Operators · {day && fmtDay(day)}</h2>
          <div className="filters">
            <input className="search" placeholder="Search operator" value={query} onChange={(e) => setQuery(e.target.value)} />
            <label className="check">
              <input type="checkbox" checked={flaggedOnly} onChange={(e) => setFlaggedOnly(e.target.checked)} />
              Flagged only ({flaggedCount})
            </label>
            <button className="btn" onClick={exportCsv}>Export CSV</button>
          </div>
        </div>
        <div className="table-wrap">
          <table className="ops-table">
            <thead>
              <tr>
                <th><button onClick={() => setSortKey('name')}>Operator{arrow('name')}</button></th>
                <th className="num"><button onClick={() => setSortKey('devices')}>Devices deployed{arrow('devices')}</button></th>
                <th><button onClick={() => setSortKey('duplicates')}>Duplicates{arrow('duplicates')}</button></th>
                <th><button onClick={() => setSortKey('shared')}>Shared devices{arrow('shared')}</button></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((o) => (
                <tr key={o.id} className={o.duplicates.length ? 'flag-critical' : o.shared.length ? 'flag-serious' : ''}
                    onClick={() => setOpenOp(o)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setOpenOp(o)}>
                  <td className="op-name">{o.name}
                    {(o.duplicates.length > 0 || o.shared.length > 0) && (
                      <div className="m-flags">
                        {o.duplicates.map((d) => <span key={d.device} className="badge critical">⚠ {d.device} ×{d.times}</span>)}
                        {o.shared.map((s) => <span key={s.device} className="badge serious">⇄ {s.device} (with {s.with.join(', ')})</span>)}
                      </div>
                    )}
                  </td>
                  <td className="num strong">{o.devices}
                    {o.raw !== o.devices && <span className="muted small"> ({o.raw} incl. repeats)</span>}</td>
                  <td>{o.duplicates.length ? (
                    <span className="badge critical">⚠ {o.duplicates.map((d) => `${d.device} ×${d.times}`).join(', ')}</span>
                  ) : <span className="muted">—</span>}</td>
                  <td>{o.shared.length ? (
                    <span className="badge serious">⇄ {o.shared.map((s) => `${s.device} (with ${s.with.join(', ')})`).join('; ')}</span>
                  ) : <span className="muted">—</span>}</td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={4} className="muted center">No operators match</td></tr>}
            </tbody>
            {summary && !query && !flaggedOnly && (
              <tfoot>
                <tr>
                  <td>Total</td>
                  <td className="num">{fmtNum(summary.operators.reduce((s, o) => s + o.devices, 0))}</td>
                  <td>{dayInfo?.duplicates || ''}</td>
                  <td>{dayInfo?.shared ? `${dayInfo.shared} shared device(s)` : ''}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      {openOp && <OperatorPanel day={day} op={openOp} onClose={() => setOpenOp(null)} onError={onError} />}
    </div>
  );
}

function Kpi({ label, value, sub, tone, icon }) {
  return (
    <div className={`kpi card ${tone || ''}`}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{icon && <span className="kpi-icon" aria-hidden="true">{icon}</span>}{value}</div>
      {sub && <div className="kpi-sub">{sub}</div>}
    </div>
  );
}
