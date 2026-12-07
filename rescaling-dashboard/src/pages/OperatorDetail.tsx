import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, ArrowLeftRight, Download, Search } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { usePage } from '../lib/pageContext';
import { cn, downloadCsv, fmtNum, fmtPct, longDay, shortDay } from '../lib/utils';
import KpiCard from '../components/KpiCard';
import ClipsViewer, { MiniClipBar, PlayButton, useClipBars } from '../components/ClipsViewer';
import { Card } from '../components/ui/card';
import { Button } from '../components/ui/button';
import type { LogRow, OperatorHistory, OperatorListItem, TrackedDevice } from '../types';

const RANGES = [7, 14, 30, 60];
type DeviceFilter = 'all' | 'repeated' | 'shared' | 'regular';

// Every calendar day from `from`, `n` days long (oldest first).
function calendar(from: string, n: number) {
  const start = new Date(`${from}T00:00:00Z`);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(start);
    d.setUTCDate(d.getUTCDate() + i);
    return d.toISOString().slice(0, 10);
  });
}
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });

export default function OperatorDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { refreshKey, registerExport } = usePage();
  const [params, setParams] = useSearchParams();
  const range = RANGES.includes(Number(params.get('days'))) ? Number(params.get('days')) : 14;
  const [data, setData] = useState<OperatorHistory | null>(null);
  const [operators, setOperators] = useState<OperatorListItem[]>([]);
  const [log, setLog] = useState<LogRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<DeviceFilter>('all');
  const [playing, setPlaying] = useState<{ serial: string; day: string } | null>(null);

  const setParam = (key: string, value: string) =>
    setParams((p) => { p.set(key, value); return p; }, { replace: true });

  useEffect(() => {
    setError(null);
    Promise.all([
      apiFetch<OperatorHistory>(`/operators/${encodeURIComponent(id)}?days=${range}`),
      apiFetch<{ operators: OperatorListItem[] }>(`/operators?days=${range}`),
    ])
      .then(([h, list]) => { setData(h); setOperators(list.operators); })
      .catch((e: Error) => setError(e.message));
  }, [id, range, refreshKey]);

  const activeDays = data?.days.filter((d) => d.handovers > 0) ?? [];
  const day = params.get('day') && data?.days.some((d) => d.day === params.get('day')) ? params.get('day')! : activeDays[0]?.day ?? null;
  const selectDay = (d: string) => setParam('day', d);

  // The selected day's handovers.
  useEffect(() => {
    if (!day) { setLog(null); return; }
    setLog(null);
    apiFetch<LogRow[]>(`/deployments/log?day=${day}&operator=${encodeURIComponent(id)}`).then(setLog).catch(() => setLog([]));
  }, [id, day, refreshKey]);

  const bars = useClipBars(day, (log ?? []).filter((r) => r.recordedHours).map((r) => r.device));

  const deviceByName = useMemo(() => new Map((data?.devices ?? []).map((d) => [d.device, d])), [data]);

  useEffect(() => {
    if (!data) return;
    registerExport(() =>
      downloadCsv(
        `${data.operator.name}-devices-last-${data.rangeDays}-days.csv`,
        ['Device', 'Days out', 'Handovers', 'First day', 'Last day', 'Days', 'Repeated same day', 'Shared with another operator'],
        data.devices.map((d) => [
          d.device, d.daysOut, d.handovers, d.firstDay, d.lastDay,
          d.days.map((x) => (x.handovers > 1 ? `${x.day} (x${x.handovers})` : x.day)).join(' '),
          d.repeated ? 'yes' : '', d.shared ? 'yes' : '',
        ])
      )
    );
    return () => registerExport(null);
  }, [data, registerExport]);

  if (error) return <Card className="p-10 text-center text-crit">{error}</Card>;
  if (!data) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" />
      </div>
    );
  }

  const cal = calendar(data.from, data.rangeDays);
  const dayMap = new Map(data.days.map((d) => [d.day, d]));
  const maxDay = Math.max(1, ...data.days.map((d) => d.devices));
  const t = data.totals;
  const selected = day ? dayMap.get(day) : undefined;

  const devices = data.devices.filter((d) =>
    (filter === 'all' || (filter === 'repeated' && d.repeated) || (filter === 'shared' && d.shared) || (filter === 'regular' && d.daysOut >= 3)) &&
    (!query.trim() || d.device.toLowerCase().includes(query.trim().toLowerCase()))
  );
  const counts = {
    all: data.devices.length,
    repeated: data.devices.filter((d) => d.repeated).length,
    shared: data.devices.filter((d) => d.shared).length,
    regular: data.devices.filter((d) => d.daysOut >= 3).length,
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Header: back, operator picker, range */}
      <section className="flex flex-col gap-4 border-b border-line pb-6">
        <Link to="/operators" className="inline-flex items-center gap-1 self-start text-[13px] font-semibold text-accent hover:underline">
          <ArrowLeft size={14} aria-hidden="true" /> All operators
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[26px] font-bold tracking-tight">{data.operator.name}</h1>
            <p className="mt-1 text-[15px] text-muted">
              Devices deployed in the last {data.rangeDays} days ·{' '}
              <span className="font-mono">{data.from} to {cal[cal.length - 1]}</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm font-semibold text-muted">
              Operator
              <select
                value={id}
                onChange={(e) => navigate(`/operators/${encodeURIComponent(e.target.value)}?days=${range}`)}
                className="h-10 max-w-[240px] rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-ink outline-none focus:border-accent"
              >
                {!operators.some((o) => o.id === id) && <option value={id}>{data.operator.name}</option>}
                {operators.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </label>
            <div role="radiogroup" aria-label="Number of days" className="flex items-center gap-0.5 rounded-lg bg-line-soft p-1">
              {RANGES.map((r) => (
                <button
                  key={r}
                  type="button"
                  role="radio"
                  aria-checked={r === range}
                  onClick={() => setParams({ days: String(r) }, { replace: true })}
                  className={cn('h-8 rounded-md px-3 text-[13px] font-semibold', r === range ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}
                >
                  {r} days
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Totals for the range */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Devices deployed" date={`${data.rangeDays}d`} value={fmtNum(t.devices)} footer={`${fmtNum(t.handovers)} handovers incl. repeats`} />
        <KpiCard label="Different devices" date={`${data.rangeDays}d`} value={fmtNum(t.uniqueDevices)} unit="serials" footer={`${counts.regular} out on 3+ days`} />
        <KpiCard
          label="Active days"
          date={`${data.rangeDays}d`}
          value={fmtNum(t.activeDays)}
          unit={`of ${data.rangeDays}`}
          footer={`${fmtNum(t.activeDays ? t.devices / t.activeDays : 0, 1)} devices/day avg`}
        />
        <KpiCard
          label="Flags"
          date={`${data.rangeDays}d`}
          value={<span className={t.duplicates ? 'text-dup' : 'text-good'}>{fmtNum(t.duplicates)}</span>}
          unit={t.duplicates === 1 ? 'duplicate' : 'duplicates'}
          footer={`${fmtNum(t.shared)} shared with others`}
        />
      </section>

      {/* Day strip */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5 pb-4">
          <div>
            <h2 className="text-[15px] font-bold">Deployments by day</h2>
            <p className="mt-1 text-[13px] text-muted">Click a date to see the devices deployed that day.</p>
          </div>
          <div className="flex items-center gap-4 text-xs text-muted">
            <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-crit" aria-hidden="true" /> duplicate</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-shared" aria-hidden="true" /> shared</span>
          </div>
        </div>
        <div className="overflow-x-auto px-5 pb-5">
          <div className="flex min-w-max gap-1.5">
            {cal.map((d) => {
              const info = dayMap.get(d);
              const n = info?.devices ?? 0;
              const isSel = d === day;
              return (
                <button
                  key={d}
                  type="button"
                  disabled={!info}
                  onClick={() => selectDay(d)}
                  aria-pressed={isSel}
                  title={info ? `${d}: ${n} devices${info.duplicates ? `, ${info.duplicates} duplicate` : ''}${info.shared ? `, ${info.shared} shared` : ''}` : `${d}: no deployments`}
                  className={cn(
                    'relative flex w-[60px] shrink-0 flex-col items-center gap-1.5 rounded-xl border px-1 pt-2 pb-2 transition-colors',
                    isSel ? 'border-accent bg-accent-soft' : info ? 'border-line bg-surface hover:border-faint' : 'border-transparent bg-line-soft/60',
                    !info && 'cursor-default'
                  )}
                >
                  <span className={cn('text-[11px] font-semibold', isSel ? 'text-accent-dark' : 'text-muted')}>{weekday(d)}</span>
                  <span className={cn('font-mono text-xs font-semibold', isSel ? 'text-accent-dark' : 'text-ink')}>{shortDay(d)}</span>
                  <span className="flex h-12 w-5 items-end overflow-hidden rounded bg-line-soft" aria-hidden="true">
                    <span className={cn('w-full rounded', isSel ? 'bg-accent-dark' : 'bg-heat-3')} style={{ height: `${(n / maxDay) * 100}%` }} />
                  </span>
                  <span className={cn('font-mono text-[13px] font-bold', info ? 'text-ink' : 'text-faint')}>{info ? n : '–'}</span>
                  {info && (info.duplicates > 0 || info.shared > 0) && (
                    <span className="absolute top-1 right-1 flex gap-0.5" aria-hidden="true">
                      {info.duplicates > 0 && <span className="h-2 w-2 rounded-full bg-crit" />}
                      {info.shared > 0 && <span className="h-2 w-2 rounded-full bg-shared" />}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </Card>

      {/* Devices on the selected day */}
      {day && (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5 pb-4">
            <div>
              <h2 className="text-[15px] font-bold">Devices on {longDay(day)} <span className="font-mono text-[13px] font-semibold text-muted">{day}</span></h2>
              <p className="mt-1 text-[13px] text-muted">
                <span className="font-mono font-semibold text-ink">{selected?.devices ?? 0}</span> devices · {selected?.handovers ?? 0} handovers
                {selected?.duplicates ? <span className="font-semibold text-crit"> · {selected.duplicates} duplicate</span> : null}
                {selected?.shared ? <span className="font-semibold text-dup"> · {selected.shared} shared</span> : null}
              </p>
            </div>
            {log && log.length > 0 && (
              <Button
                className="h-9 px-3"
                onClick={() =>
                  downloadCsv(`${data.operator.name}-${day}.csv`, ['Time', 'Device', 'Recorded h', 'Approved h', 'Flag', 'Other days out'], log.map((r) => [
                    r.time, r.device, r.recordedHours, r.approvedHours, rowFlag(r),
                    (deviceByName.get(r.device)?.days ?? []).filter((x) => x.day !== day).map((x) => x.day).join(' '),
                  ]))
                }
              >
                <Download size={15} aria-hidden="true" /> CSV
              </Button>
            )}
          </div>
          {selected?.partial && (
            <p className="mx-5 mb-3 rounded-lg bg-line-soft px-3 py-2 text-xs text-muted">
              Some of this day's handovers dropped off Rescaling's list (newest 500 a day) before the dashboard stored them, so a few may be missing below. The count above is complete.
            </p>
          )}
          <div className="overflow-x-auto border-t border-line">
            <table className="w-full min-w-[1040px] border-separate border-spacing-0 text-sm">
              <thead>
                <tr className="text-[13px] text-muted">
                  <th scope="col" className="w-[90px] border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Time</th>
                  <th scope="col" className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Device</th>
                  <th scope="col" className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Footage</th>
                  <th scope="col" className="w-[26%] border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Clips</th>
                  <th scope="col" className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Flag</th>
                  <th scope="col" className="border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Other days this device went out</th>
                </tr>
              </thead>
              <tbody>
                {!log && <tr><td colSpan={6} className="py-8 text-center text-muted">Loading…</td></tr>}
                {log?.map((r) => {
                  const others = (deviceByName.get(r.device)?.days ?? []).filter((x) => x.day !== day);
                  const dup = r.sameOperatorCount > 1;
                  return (
                    <tr key={r.id} className={dup ? 'bg-crit-soft/70' : r.sharedWith ? 'bg-shared-soft' : ''}>
                      <td className="border-b border-line-soft px-5 py-2 font-mono text-[13px]">{r.time}</td>
                      <td className="border-b border-line-soft px-3 py-2 font-mono text-[13px] font-semibold">
                        <Link to={`/devices/${encodeURIComponent(r.device)}`} className="hover:text-accent hover:underline" title="See this device's full history">{r.device}</Link>
                      </td>
                      <td className="border-b border-line-soft px-3 py-2 text-[13px] whitespace-nowrap">
                        {r.recordedHours ? (
                          <span className="inline-flex items-center gap-2">
                            <span className="font-mono">
                              <b>{fmtNum(r.recordedHours, 1)} h</b>
                              <span className="text-muted"> · {fmtPct(r.approvedHours !== null ? r.approvedHours / r.recordedHours : null)}</span>
                            </span>
                            <PlayButton onClick={() => setPlaying({ serial: r.device, day })} />
                          </span>
                        ) : (
                          <span className="text-faint" title="No footage stored for this device on this day (Rescaling processes shifts about 2 days late)">No footage yet</span>
                        )}
                      </td>
                      <td className="border-b border-line-soft px-3 py-2">
                        {r.recordedHours ? (
                          <MiniClipBar bar={bars?.[r.device]} loading={bars === null} serial={r.device} onClick={() => setPlaying({ serial: r.device, day })} />
                        ) : (
                          <span className="text-xs text-faint">—</span>
                        )}
                      </td>
                      <td className="border-b border-line-soft px-3 py-2 text-[13px]">
                        {dup && <span className="inline-flex items-center gap-1 font-semibold text-crit"><AlertTriangle size={13} aria-hidden="true" /> Duplicate ×{r.sameOperatorCount}</span>}
                        {r.sharedWith && <span className="inline-flex items-center gap-1 font-semibold text-dup"><ArrowLeftRight size={13} aria-hidden="true" /> Also {r.sharedWith.join(', ')}</span>}
                        {!dup && !r.sharedWith && <span className="text-faint">—</span>}
                      </td>
                      <td className="border-b border-line-soft px-5 py-2">
                        {others.length ? (
                          <div className="flex flex-wrap gap-1">
                            {others.map((x) => (
                              <DateChip key={x.day} day={x.day} onClick={() => selectDay(x.day)} />
                            ))}
                          </div>
                        ) : (
                          <span className="text-[13px] text-muted">First time in this range</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {log && log.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-muted">No handovers stored for this day.</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {playing && <ClipsViewer serial={playing.serial} day={playing.day} onClose={() => setPlaying(null)} />}

      {/* Device tracker */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5 pb-4">
          <div>
            <h2 className="text-[15px] font-bold">Device tracker</h2>
            <p className="mt-1 text-[13px] text-muted">Every device {data.operator.name} deployed in the last {data.rangeDays} days, and the days it went out.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative">
              <span className="sr-only">Search device serial</span>
              <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint" aria-hidden="true" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search serial"
                className="h-9 w-44 rounded-lg border border-line bg-page pr-3 pl-9 font-mono text-[13px] outline-none focus:border-accent focus:bg-surface"
              />
            </label>
            <div role="tablist" aria-label="Filter devices" className="flex items-center gap-0.5 rounded-lg bg-line-soft p-1">
              {([['all', 'All'], ['regular', '3+ days'], ['repeated', 'Duplicates'], ['shared', 'Shared']] as [DeviceFilter, string][]).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={filter === k}
                  onClick={() => setFilter(k)}
                  disabled={k !== 'all' && counts[k] === 0}
                  className={cn('inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[13px] font-semibold disabled:opacity-40', filter === k ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}
                >
                  {label} <span className="font-mono text-[11px] text-faint">{counts[k]}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="max-h-[640px] overflow-auto border-t border-line">
          <table className="w-full min-w-[860px] border-separate border-spacing-0 text-sm">
            <thead className="sticky top-0 z-10">
              <tr className="text-[13px] text-muted">
                <th scope="col" className="border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Device</th>
                <th scope="col" className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Days out</th>
                <th scope="col" className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">
                  Timeline <span className="font-mono font-normal">{shortDay(cal[0])} → {shortDay(cal[cal.length - 1])}</span>
                </th>
                <th scope="col" className="border-b border-line bg-line-soft px-3 py-2.5 text-right font-semibold">Handovers</th>
                <th scope="col" className="border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Last out</th>
              </tr>
            </thead>
            <tbody>
              {devices.map((d) => (
                <DeviceRow key={d.device} d={d} cal={cal} selectedDay={day} onSelectDay={selectDay} />
              ))}
              {devices.length === 0 && <tr><td colSpan={5} className="py-8 text-center text-muted">No devices match.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function DeviceRow({ d, cal, selectedDay, onSelectDay }: { d: TrackedDevice; cal: string[]; selectedDay: string | null; onSelectDay: (day: string) => void }) {
  const byDay = new Map(d.days.map((x) => [x.day, x]));
  return (
    <tr className="hover:bg-line-soft/60">
      <td className="border-b border-line-soft px-5 py-2">
        <Link to={`/devices/${encodeURIComponent(d.device)}`} className="font-mono text-[13px] font-semibold hover:text-accent hover:underline" title="See this device's full history">{d.device}</Link>
        <span className="ml-2 inline-flex gap-1 align-middle">
          {d.repeated && <AlertTriangle size={13} className="text-crit" aria-label="deployed twice on the same day" />}
          {d.shared && <ArrowLeftRight size={13} className="text-dup" aria-label="also deployed by another operator" />}
        </span>
      </td>
      <td className="border-b border-line-soft px-3 py-2 font-mono text-[13px] font-bold">{d.daysOut}</td>
      <td className="border-b border-line-soft px-3 py-2">
        <div className="flex gap-[3px]">
          {cal.map((day) => {
            const x = byDay.get(day);
            const cls = !x ? 'bg-line-soft' : x.handovers > 1 ? 'bg-crit' : x.sharedWith ? 'bg-shared' : 'bg-heat-3';
            return x ? (
              <button
                key={day}
                type="button"
                onClick={() => onSelectDay(day)}
                title={`${day}${x.handovers > 1 ? ` · deployed ${x.handovers}×` : ''}${x.sharedWith ? ` · also ${x.sharedWith.join(', ')}` : ''}`}
                aria-label={`Show ${day}`}
                className={cn('h-4 w-2.5 rounded-sm hover:scale-125', cls, day === selectedDay && 'ring-2 ring-accent-dark ring-offset-1')}
              />
            ) : (
              <span key={day} className={cn('h-4 w-2.5 rounded-sm', cls)} aria-hidden="true" />
            );
          })}
        </div>
      </td>
      <td className="border-b border-line-soft px-3 py-2 text-right font-mono text-[13px]">{d.handovers}</td>
      <td className="border-b border-line-soft px-5 py-2">
        <DateChip day={d.lastDay} onClick={() => onSelectDay(d.lastDay)} />
      </td>
    </tr>
  );
}

function DateChip({ day, onClick }: { day: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-md border border-line bg-surface px-1.5 py-0.5 font-mono text-xs font-semibold text-accent-dark hover:border-accent hover:bg-accent-soft"
    >
      {shortDay(day)}
    </button>
  );
}

function rowFlag(r: LogRow) {
  const f: string[] = [];
  if (r.sameOperatorCount > 1) f.push(`Duplicate x${r.sameOperatorCount}`);
  if (r.sharedWith) f.push(`Also deployed by ${r.sharedWith.join(', ')}`);
  return f.join('; ');
}
