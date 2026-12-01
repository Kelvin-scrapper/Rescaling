import React, { useEffect, useState } from 'react';
import { api, downloadCsv, fmtDay, fmtNum } from './api.js';

export default function Shifts({ refreshKey, onError }) {
  const [day, setDay] = useState(null);
  const [data, setData] = useState(null);

  useEffect(() => {
    api('/shifts' + (day ? '?day=' + day : '')).then((d) => {
      setData(d);
      if (!day && d.day) setDay(d.day);
    }).catch(onError);
  }, [day, refreshKey, onError]);

  if (!data) return <div className="card empty">Loading…</div>;
  if (!data.days.length) return <div className="card empty">No shift data yet. Rescaling processes shifts about 2 days late.</div>;

  const ops = data.operators;
  const sum = (k) => ops.reduce((s, o) => s + (Number(o[k]) || 0), 0);
  const totalYield = sum('recorded_hours') ? sum('approved_hours') / sum('recorded_hours') : null;

  return (
    <div className="stack">
      <div className="day-bar">
        <label className="day-select">
          <span className="muted">Day</span>
          <select value={day || ''} onChange={(e) => setDay(e.target.value)}>
            {data.days.map((d) => <option key={d.day} value={d.day}>{fmtDay(d.day)} · {d.shifts} shifts</option>)}
          </select>
        </label>
        <span className="note">ⓘ Rescaling processes shifts about 2 days late, so recent days appear later.</span>
      </div>

      <section className="kpis">
        <Tile label="Shifts" value={fmtNum(sum('shifts'))} />
        <Tile label="Recorded hours" value={fmtNum(sum('recorded_hours'), 1)} />
        <Tile label="Approved hours" value={fmtNum(sum('approved_hours'), 1)} />
        <Tile label="Yield" value={totalYield === null ? '—' : Math.round(totalYield * 100) + '%'} sub="approved ÷ recorded" />
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Operators · {fmtDay(data.day)}</h2>
          <button className="btn" onClick={() => downloadCsv(`shifts-${data.day}.csv`,
            ['Day', 'Operator', 'Cameras', 'Shifts', 'Recorded h', 'Approved h', 'Refused h', 'Waiting h', 'Yield'],
            ops.map((o) => [o.day, o.name, o.cameras, o.shifts, o.recorded_hours, o.approved_hours,
                            o.refused_hours, o.waiting_hours, o.yield]))}>
            Export CSV
          </button>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Operator</th><th className="num">Cameras</th><th className="num">Shifts</th>
                <th className="num">Recorded h</th><th className="num">Approved h</th>
                <th className="num">Refused h</th><th>Yield</th>
              </tr>
            </thead>
            <tbody>
              {ops.map((o) => (
                <tr key={o.operator_id}>
                  <td className="op-name">{o.name}</td>
                  <td className="num">{fmtNum(o.cameras)}</td>
                  <td className="num">{fmtNum(o.shifts)}</td>
                  <td className="num">{fmtNum(o.recorded_hours, 1)}</td>
                  <td className="num">{fmtNum(o.approved_hours, 1)}</td>
                  <td className="num">{fmtNum(o.refused_hours, 1)}</td>
                  <td>
                    <div className="yield">
                      <div className="yield-track"><div className="yield-fill" style={{ width: `${Math.round((o.yield || 0) * 100)}%` }} /></div>
                      <span className="num">{o.yield === null ? '—' : Math.round(o.yield * 100) + '%'}</span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Tile({ label, value, sub }) {
  return (
    <div className="kpi card">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      {sub && <div className="kpi-sub">{sub}</div>}
    </div>
  );
}
