import React, { useEffect, useRef, useState } from 'react';
import { fmtDay, fmtNum } from './api.js';

// Single-series bar chart: devices deployed per day. Click a bar to select that day.
export default function DayChart({ days, selected, onSelect }) {
  const wrapRef = useRef(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState(null);

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, e.contentRect.width)));
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, []);

  const data = [...days].reverse(); // oldest -> newest
  const H = 180, padL = 36, padR = 8, padT = 10, padB = 24;
  const plotW = width - padL - padR, plotH = H - padT - padB;
  const max = Math.max(10, ...data.map((d) => d.devices));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const slot = plotW / Math.max(1, data.length);
  const barW = Math.max(3, Math.min(28, slot - 2)); // 2px gap between bars
  const y = (v) => padT + plotH - (v / top) * plotH;
  const ticks = [];
  for (let v = 0; v <= top; v += step) ticks.push(v);
  const labelEvery = Math.ceil(data.length / Math.max(1, Math.floor(plotW / 70)));

  return (
    <div className="chart" ref={wrapRef}>
      <svg width={width} height={H} role="img" aria-label="Devices deployed per day">
        {ticks.map((v) => (
          <g key={v}>
            <line x1={padL} x2={width - padR} y1={y(v)} y2={y(v)} className="grid" />
            <text x={padL - 6} y={y(v) + 4} textAnchor="end" className="axis">{fmtNum(v)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = padL + i * slot + (slot - barW) / 2;
          const h = Math.max(0, y(0) - y(d.devices));
          const r = Math.min(4, barW / 2, h);
          const isSel = d.day === selected;
          return (
            <g key={d.day} className="bar-g" onClick={() => onSelect(d.day)}
               onMouseEnter={() => setHover({ d, x: x + barW / 2 })} onMouseLeave={() => setHover(null)}>
              {/* hit target bigger than the bar */}
              <rect x={padL + i * slot} y={padT} width={slot} height={plotH} fill="transparent" />
              {h > 0 && (
                <path className={isSel ? 'bar selected' : 'bar'}
                  d={`M${x},${y(0)} V${y(d.devices) + r} Q${x},${y(d.devices)} ${x + r},${y(d.devices)}
                      H${x + barW - r} Q${x + barW},${y(d.devices)} ${x + barW},${y(d.devices) + r} V${y(0)} Z`} />
              )}
              {(i % labelEvery === 0 || isSel) && (
                <text x={x + barW / 2} y={H - 6} textAnchor="middle" className={isSel ? 'axis sel' : 'axis'}>
                  {new Date(d.day + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}
                </text>
              )}
            </g>
          );
        })}
        <line x1={padL} x2={width - padR} y1={y(0)} y2={y(0)} className="baseline" />
      </svg>
      {hover && (
        <div className="tooltip" style={{ left: Math.min(Math.max(hover.x, 80), width - 80), top: 4 }}>
          <strong>{fmtDay(hover.d.day)}</strong>
          <div>{fmtNum(hover.d.devices)} devices deployed</div>
          <div>{hover.d.operators} operators</div>
          {hover.d.duplicates > 0 && <div>⚠ {hover.d.duplicates} duplicate(s)</div>}
          {hover.d.shared > 0 && <div>⇄ {hover.d.shared} shared device(s)</div>}
        </div>
      )}
    </div>
  );
}

function niceStep(max) {
  const raw = max / 4;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw);
}
