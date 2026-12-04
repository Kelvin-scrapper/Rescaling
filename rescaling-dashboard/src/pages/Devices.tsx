import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, ArrowLeftRight, Camera, UserX } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import { usePage } from '../lib/pageContext';
import { cn, downloadCsv, fmtNum, fmtPct, longDay } from '../lib/utils';
import KpiCard from '../components/KpiCard';
import DeviceSearch from '../components/DeviceSearch';
import ClipsViewer, { PlayButton } from '../components/ClipsViewer';
import { Card } from '../components/ui/card';
import type { DeviceHistory } from '../types';

// /devices: search. /devices/:serial: everything about one device.
export default function Devices() {
  const { serial } = useParams();
  return serial ? <DeviceDetail serial={serial} /> : <DeviceHome />;
}

function DeviceHome() {
  return (
    <div className="flex flex-col gap-6">
      <section className="border-b border-line pb-6">
        <h1 className="text-[26px] font-bold tracking-tight">Devices</h1>
        <p className="mt-1 text-[15px] text-muted">Look up any camera to see who deployed it, on which days, and the footage it recorded.</p>
      </section>
      <Card className="flex flex-col items-center gap-4 px-6 py-14 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-soft text-accent-dark" aria-hidden="true">
          <Camera size={26} />
        </span>
        <div>
          <h2 className="text-lg font-bold">Find a device</h2>
          <p className="mt-1 text-sm text-muted">Type at least 3 characters of the serial. Part of the number is enough.</p>
        </div>
        <DeviceSearch autoFocus className="w-full max-w-[560px]" />
      </Card>
    </div>
  );
}

function DeviceDetail({ serial }: { serial: string }) {
  const { refreshKey, registerExport } = usePage();
  const [data, setData] = useState<DeviceHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setError(null);
    apiFetch<DeviceHistory>(`/devices/${encodeURIComponent(serial)}`)
      .then(setData)
      .catch((e) => setError(e instanceof ApiError && e.status === 404 ? `No deployments or footage found for ${serial}.` : (e as Error).message));
  }, [serial, refreshKey]);

  useEffect(() => {
    if (!data) return;
    registerExport(() =>
      downloadCsv(`${data.device}-history.csv`, ['Day', 'Deployed by', 'Handover times', 'Footage operator', 'Recorded h', 'Approved h', 'Yield', 'Flags'],
        data.timeline.map((t) => [
          t.day,
          [...new Set(t.deployments.map((d) => d.operator))].join('; '),
          t.deployments.map((d) => d.time).join(' '),
          [...new Set(t.shifts.map((s) => s.operator ?? ''))].join('; '),
          t.shifts.reduce((s, x) => s + (x.recordedHours ?? 0), 0) || '',
          t.shifts.reduce((s, x) => s + (x.approvedHours ?? 0), 0) || '',
          t.shifts.length === 1 ? t.shifts[0].yield ?? '' : '',
          flagLabels(t.flags).join('; '),
        ]))
    );
    return () => registerExport(null);
  }, [data, registerExport]);

  const header = (
    <section className="flex flex-col gap-4 border-b border-line pb-6">
      <Link to="/devices" className="inline-flex items-center gap-1 self-start text-[13px] font-semibold text-accent hover:underline">
        <ArrowLeft size={14} aria-hidden="true" /> Devices
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-mono text-[26px] font-bold tracking-tight">{data?.device ?? serial.toUpperCase()}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-[15px] text-muted">
            {data?.model && <span className="rounded-md bg-line-soft px-2 py-0.5 font-mono text-xs font-semibold text-ink">{data.model}</span>}
            {data?.kind && <span className="rounded-md bg-line-soft px-2 py-0.5 font-mono text-xs font-semibold text-ink">{data.kind.replace('_', ' ')}</span>}
            {data?.totals.firstDeployed && (
              <span>Deployed {longDay(data.totals.firstDeployed)} → {longDay(data.totals.lastDeployed!)}</span>
            )}
          </p>
        </div>
        <DeviceSearch className="w-full max-w-[420px]" />
      </div>
    </section>
  );

  if (error) return <div className="flex flex-col gap-6">{header}<Card className="p-10 text-center text-muted">{error}</Card></div>;
  if (!data) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <div className="flex min-h-[30vh] items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" /></div>
      </div>
    );
  }

  const t = data.totals;
  const maxRec = Math.max(1, ...data.timeline.map((d) => d.shifts.reduce((s, x) => s + (x.recordedHours ?? 0), 0)));

  return (
    <div className="flex flex-col gap-6">
      {header}

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Days deployed" value={fmtNum(t.daysDeployed)} footer={`${fmtNum(t.handovers)} handovers`} />
        <KpiCard label="Deployed by" value={fmtNum(t.operators)} unit={t.operators === 1 ? 'operator' : 'operators'} footer={data.operators[0] ? `mostly ${data.operators[0].name}` : '—'} />
        <KpiCard
          label="Footage"
          value={fmtNum(t.recordedHours, 1)}
          unit="h recorded"
          footer={`${fmtNum(t.approvedHours, 1)} h approved · ${fmtPct(t.yield)} yield`}
        />
        <KpiCard
          label="Flagged days"
          value={<span className={t.flaggedDays ? 'text-dup' : 'text-good'}>{fmtNum(t.flaggedDays)}</span>}
          footer={`${fmtNum(t.shifts)} shifts processed`}
        />
      </section>

      {data.footageError && (
        <p className="rounded-lg bg-shared-soft px-4 py-3 text-sm text-dup">{data.footageError}. Deployments below are from the stored log.</p>
      )}

      {/* Who deployed it */}
      <Card>
        <div className="px-5 pt-5 pb-3">
          <h2 className="text-[15px] font-bold">Who deployed it</h2>
        </div>
        <div className="flex flex-wrap gap-2 px-5 pb-5">
          {data.operators.map((o) => (
            <Link
              key={o.id}
              to={`/operators/${encodeURIComponent(o.id)}?days=30`}
              className="flex items-center gap-3 rounded-xl border border-line px-3 py-2 hover:border-accent hover:bg-accent-soft/40"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent-soft text-[11px] font-bold text-accent-dark" aria-hidden="true">
                {o.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase()}
              </span>
              <span>
                <span className="block text-sm font-semibold">{o.name}</span>
                <span className="block font-mono text-xs text-muted">{o.days} day{o.days === 1 ? '' : 's'} · last {o.lastDay}</span>
              </span>
            </Link>
          ))}
          {data.operators.length === 0 && <p className="text-sm text-muted">No deployments in the stored log.</p>}
        </div>
      </Card>

      {/* Day-by-day history */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5 pb-4">
          <div>
            <h2 className="text-[15px] font-bold">History by day</h2>
            <p className="mt-1 text-[13px] text-muted">Who handed it out, and the footage Rescaling recorded from it that day.</p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
            <span className="inline-flex items-center gap-1"><AlertTriangle size={13} className="text-crit" aria-hidden="true" /> handed out twice</span>
            <span className="inline-flex items-center gap-1"><ArrowLeftRight size={13} className="text-dup" aria-hidden="true" /> two operators</span>
            <span className="inline-flex items-center gap-1"><UserX size={13} className="text-dup" aria-hidden="true" /> footage credited to someone else</span>
          </div>
        </div>
        <div className="overflow-x-auto border-t border-line">
          <table className="w-full min-w-[900px] border-separate border-spacing-0 text-sm">
            <thead>
              <tr className="text-[13px] text-muted">
                <th scope="col" className="w-[150px] border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Day</th>
                <th scope="col" className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Deployed by</th>
                <th scope="col" className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Footage</th>
                <th scope="col" className="w-[200px] border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Recorded / approved</th>
                <th scope="col" className="border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Flags</th>
              </tr>
            </thead>
            <tbody>
              {data.timeline.map((row) => {
                const deployers = groupBy(row.deployments, (d) => d.operatorId);
                const rec = row.shifts.reduce((s, x) => s + (x.recordedHours ?? 0), 0);
                const appr = row.shifts.reduce((s, x) => s + (x.approvedHours ?? 0), 0);
                const f = row.flags;
                return (
                  <tr key={row.day} className={cn(f.repeated ? 'bg-crit-soft/60' : (f.sharedDeploy || f.operatorMismatch) && 'bg-shared-soft')}>
                    <td className="border-b border-line-soft px-5 py-2.5 align-top">
                      <div className="font-mono text-[13px] font-semibold">{row.day}</div>
                      <div className="text-xs text-muted">{longDay(row.day).split(' ')[0]}</div>
                    </td>
                    <td className="border-b border-line-soft px-3 py-2.5 align-top">
                      {deployers.length ? (
                        <div className="flex flex-col gap-1">
                          {deployers.map(([opId, ds]) => (
                            <div key={opId}>
                              <Link to={`/operators/${encodeURIComponent(opId)}?day=${row.day}&days=30`} className="font-semibold hover:text-accent hover:underline">{ds[0].operator}</Link>
                              <span className="ml-2 font-mono text-xs text-muted">{ds.map((d) => d.time).join(', ')}</span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[13px] text-muted">Not in the deployment log</span>
                      )}
                    </td>
                    <td className="border-b border-line-soft px-3 py-2.5 align-top text-[13px]">
                      {row.shifts.length ? (
                        <div className="flex flex-col items-start gap-1.5">
                          {row.shifts.map((s) => (
                            <div key={s.id}>
                              <span className="font-semibold">{s.operator ?? 'Unknown operator'}</span>
                              {s.manager && <span className="text-muted"> · {s.manager}</span>}
                            </div>
                          ))}
                          <PlayButton onClick={() => setPlaying(row.day)} />
                        </div>
                      ) : (
                        <span className="text-muted">Not processed yet</span>
                      )}
                    </td>
                    <td className="border-b border-line-soft px-3 py-2.5 align-top">
                      {row.shifts.length ? (
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-line-soft" aria-hidden="true">
                              <span className="flex h-full" style={{ width: `${(rec / maxRec) * 100}%` }}>
                                <span className="h-full bg-heat-4" style={{ width: `${rec ? (appr / rec) * 100 : 0}%` }} />
                                <span className="h-full flex-1 bg-heat-2" />
                              </span>
                            </span>
                          </div>
                          <div className="mt-1 font-mono text-xs">
                            <b>{fmtNum(rec, 1)} h</b> / {fmtNum(appr, 1)} h · {fmtPct(rec ? appr / rec : null)}
                          </div>
                        </div>
                      ) : (
                        <span className="text-faint">—</span>
                      )}
                    </td>
                    <td className="border-b border-line-soft px-5 py-2.5 align-top text-[13px]">
                      <div className="flex flex-col gap-1">
                        {f.repeated && <span className="inline-flex items-center gap-1 font-semibold text-crit"><AlertTriangle size={13} aria-hidden="true" /> Handed out twice</span>}
                        {f.sharedDeploy && <span className="inline-flex items-center gap-1 font-semibold text-dup"><ArrowLeftRight size={13} aria-hidden="true" /> Two operators</span>}
                        {f.operatorMismatch && <span className="inline-flex items-center gap-1 font-semibold text-dup"><UserX size={13} aria-hidden="true" /> Footage credited to someone else</span>}
                        {!f.repeated && !f.sharedDeploy && !f.operatorMismatch && <span className="text-faint">—</span>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="px-5 py-3 text-xs text-muted">
          Footage comes live from Rescaling, which processes shifts about 2 days late. Deployments come from the stored log, which starts on the first sync.
        </p>
      </Card>
      {playing && <ClipsViewer serial={data.device} day={playing} onClose={() => setPlaying(null)} />}
    </div>
  );
}

function groupBy<T>(items: T[], key: (t: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(it);
  }
  return [...m.entries()];
}

function flagLabels(f: { repeated: boolean; sharedDeploy: boolean; operatorMismatch: boolean }) {
  const out: string[] = [];
  if (f.repeated) out.push('Handed out twice');
  if (f.sharedDeploy) out.push('Two operators');
  if (f.operatorMismatch) out.push('Footage credited to someone else');
  return out;
}
