import { useEffect, useState  } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiFetch } from '../lib/api';
import { usePage } from '../lib/pageContext';
import { downloadCsv, fmtNum, fmtPct, longDay } from '../lib/utils';
import KpiCard from '../components/KpiCard';
import { Card } from '../components/ui/card';
import type { ShiftsResponse } from '../types';

export default function Shifts() {
  const { refreshKey, registerExport } = usePage();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<ShiftsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requested = params.get('day');

  useEffect(() => {
    apiFetch<ShiftsResponse>(`/shifts${requested ? `?day=${requested}` : ''}`)
      .then((d) => { setData(d); setError(null); })
      .catch((e: Error) => setError(e.message));
  }, [requested, refreshKey]);

  useEffect(() => {
    if (!data?.day) return;
    registerExport(() =>
      downloadCsv(
        `shifts-${data.day}.csv`,
        ['Day', 'Operator', 'Cameras', 'Shifts', 'Recorded h', 'Approved h', 'Refused h', 'Waiting h', 'Yield'],
        data.operators.map((o) => [o.day, o.name, o.cameras, o.shifts, o.recordedHours, o.approvedHours, o.refusedHours, o.waitingHours, o.yield])
      )
    );
    return () => registerExport(null);
  }, [data, registerExport]);

  if (error) return <Card className="p-10 text-center text-crit">{error}</Card>;
  if (!data) return <div className="flex min-h-[50vh] items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" /></div>;
  if (!data.day) return <Card className="p-10 text-center text-muted">No shift data yet. Rescaling processes shifts about 2 days late.</Card>;

  const ops = data.operators;
  const sum = (k: 'shifts' | 'recordedHours' | 'approvedHours' | 'refusedHours') => ops.reduce((s, o) => s + (o[k] ?? 0), 0);
  const recorded = sum('recordedHours');
  const approved = sum('approvedHours');
  const maxRec = Math.max(1, ...ops.map((o) => o.recordedHours ?? 0));

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-6">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight">
            Shift Performance · <span className="font-mono text-[24px]">{data.day}</span>
          </h1>
          <p className="mt-1 text-[15px] text-muted">Recorded and approved footage per operator. Rescaling processes shifts about 2 days late.</p>
        </div>
        <label className="flex items-center gap-2 text-sm text-muted">
          Day
          <select
            value={data.day}
            onChange={(e) => setParams({ day: e.target.value }, { replace: true })}
            className="h-10 rounded-lg border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none focus:border-accent"
          >
            {data.days.map((d, i) => (
              <option key={d.day} value={d.day}>{d.day}{i === 0 ? ' (Latest processed)' : ''}</option>
            ))}
          </select>
        </label>
      </section>

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Shifts" date={data.day} value={fmtNum(sum('shifts'))} footer={`${ops.length} operators`} />
        <KpiCard label="Recorded Hours" date={data.day} value={fmtNum(recorded, 1)} unit="h" footer={`${fmtNum(sum('refusedHours'), 1)} h refused`} />
        <KpiCard label="Approved Hours" date={data.day} value={fmtNum(approved, 1)} unit="h" footer={longDay(data.day)} />
        <KpiCard label="Yield" date={data.day} value={fmtPct(recorded ? approved / recorded : null)} footer="approved ÷ recorded" />
      </section>

      <Card>
        <div className="px-5 pt-5 pb-4">
          <h2 className="text-[15px] font-bold">Operators · {longDay(data.day)}</h2>
          <p className="mt-1 text-[13px] text-muted">Sorted by recorded hours</p>
        </div>
        <div className="overflow-x-auto border-t border-line">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="bg-line-soft text-[13px] text-muted">
                <th className="px-5 py-2.5 text-left font-semibold">Operator</th>
                <th className="px-3 py-2.5 text-right font-semibold">Cameras</th>
                <th className="px-3 py-2.5 text-right font-semibold">Shifts</th>
                <th className="w-[220px] px-3 py-2.5 text-left font-semibold">Recorded h</th>
                <th className="px-3 py-2.5 text-right font-semibold">Approved h</th>
                <th className="px-3 py-2.5 text-right font-semibold">Refused h</th>
                <th className="w-[170px] px-5 py-2.5 text-left font-semibold">Yield</th>
              </tr>
            </thead>
            <tbody>
              {ops.map((o) => (
                <tr key={o.operatorId} className="border-b border-line-soft hover:bg-line-soft/70">
                  <td className="px-5 py-3 font-semibold">{o.name}</td>
                  <td className="px-3 py-3 text-right font-mono">{fmtNum(o.cameras)}</td>
                  <td className="px-3 py-3 text-right font-mono">{fmtNum(o.shifts)}</td>
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-3">
                      <span className="w-14 text-right font-mono font-bold">{fmtNum(o.recordedHours, 1)}</span>
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-line-soft">
                        <span className="block h-full rounded-full bg-heat-3" style={{ width: `${((o.recordedHours ?? 0) / maxRec) * 100}%` }} />
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-3 text-right font-mono">{fmtNum(o.approvedHours, 1)}</td>
                  <td className="px-3 py-3 text-right font-mono text-muted">{fmtNum(o.refusedHours, 1)}</td>
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-2">
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-line-soft">
                        <span className="block h-full rounded-full bg-heat-4" style={{ width: `${Math.round((o.yield ?? 0) * 100)}%` }} />
                      </span>
                      <span className="w-10 text-right font-mono text-[13px] font-semibold">{fmtPct(o.yield)}</span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-line-soft font-bold">
                <td className="px-5 py-3">Total</td>
                <td className="px-3 py-3 text-right font-mono">{fmtNum(ops.reduce((s, o) => s + (o.cameras ?? 0), 0))}</td>
                <td className="px-3 py-3 text-right font-mono">{fmtNum(sum('shifts'))}</td>
                <td className="px-3 py-3 font-mono"><span className="inline-block w-14 text-right">{fmtNum(recorded, 1)}</span></td>
                <td className="px-3 py-3 text-right font-mono">{fmtNum(approved, 1)}</td>
                <td className="px-3 py-3 text-right font-mono">{fmtNum(sum('refusedHours'), 1)}</td>
                <td className="px-5 py-3 text-right font-mono">{fmtPct(recorded ? approved / recorded : null)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>
    </div>
  );
}
