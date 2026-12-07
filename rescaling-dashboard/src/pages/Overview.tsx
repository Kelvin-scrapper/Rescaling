import { useEffect, useState  } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, Download } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { usePage } from '../lib/pageContext';
import { downloadCsv, fmtNum, fmtPct } from '../lib/utils';
import KpiCard from '../components/KpiCard';
import TodayOperators from '../components/TodayOperators';
import CameraHealthStrip from '../components/CameraHealthStrip';
import OperatorPanel from '../components/OperatorPanel';
import { Card } from '../components/ui/card';
import type { DayRow, DaySummary, LogRow, ShiftsResponse } from '../types';

const WINDOW_DAYS = 14;

export default function Overview() {
  const { refreshKey, status, registerExport } = usePage();
  const [params, setParams] = useSearchParams();
  const [days, setDays] = useState<DayRow[] | null>(null);
  const [summary, setSummary] = useState<DaySummary | null>(null);
  const [shifts, setShifts] = useState<ShiftsResponse | null>(null);
  const [open, setOpen] = useState<{ id: string; name: string; day: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const day = params.get('day') || days?.[0]?.day || null;
  const setDay = (d: string) => setParams((p) => { p.set('day', d); return p; }, { replace: true });

  useEffect(() => {
    Promise.all([apiFetch<DayRow[]>('/deployments/days?limit=30'), apiFetch<ShiftsResponse>('/shifts')])
      .then(([d, s]) => { setDays(d); setShifts(s); setError(null); })
      .catch((e: Error) => setError(e.message));
  }, [refreshKey]);

  useEffect(() => {
    if (!day) return;
    apiFetch<DaySummary>(`/deployments/summary?day=${day}`).then(setSummary).catch((e: Error) => setError(e.message));
  }, [day, refreshKey]);

  // Shift figures for the selected day, if Rescaling has processed it yet.
  const [dayShifts, setDayShifts] = useState<ShiftsResponse | null>(null);
  const processed = !!day && !!shifts?.days.some((s) => s.day === day);
  useEffect(() => {
    if (!day || !processed) { setDayShifts(null); return; }
    apiFetch<ShiftsResponse>(`/shifts?day=${day}`).then(setDayShifts).catch(() => setDayShifts(null));
  }, [day, processed, refreshKey]);

  // Export CSV: the selected day's operators, in the sheet's layout.
  useEffect(() => {
    if (!summary) return;
    registerExport(() =>
      downloadCsv(
        `operators-${summary.day}.csv`,
        ['Operator', 'Devices deployed', 'Duplicates', 'Shared devices'],
        [...summary.operators]
          .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
          .map((o) => [
            o.name,
            o.devices,
            o.duplicates.map((d) => `${d.times - 1} (${d.device})`).join('; '),
            o.shared.map((x) => `${x.device} (with ${x.with.join(', ')})`).join('; '),
          ])
      )
    );
    return () => registerExport(null);
  }, [summary, registerExport]);

  // Every handover of the selected day, in the sheet's "Log" tab layout. The
  // server keeps rows Rescaling's own list (newest 500 a day) has dropped.
  const [logBusy, setLogBusy] = useState(false);
  const downloadLog = async () => {
    if (!day) return;
    setLogBusy(true);
    try {
      const rows = await apiFetch<LogRow[]>(`/deployments/log?day=${day}`);
      const pad = (n: number) => String(n).padStart(2, '0');
      const now = new Date();
      const syncedAt = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
      downloadCsv(
        `log-${day}.csv`,
        // Columns A–H match the sheet's Log tab, so the file can be imported
        // into "Log <day>" as-is (File > Import > Replace current sheet).
        ['Synced at', 'Day', 'Time', 'Operator', 'Device', 'Business', 'Handed over at (UTC)', 'Deployment ID', 'Duplicate', 'Shared with'],
        rows.map((r) => [
          syncedAt, day, r.time, r.operator, r.device, r.businessName ?? '', r.handedOverAt, r.id,
          r.sameOperatorCount > 1 ? `x${r.sameOperatorCount}` : '', (r.sharedWith ?? []).join(', '),
        ])
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLogBusy(false);
    }
  };

  if (error && !days) return <Card className="p-10 text-center text-crit">{error}</Card>;
  if (!days) return <Loading />;
  if (!days.length) return <Card className="p-10 text-center text-muted">Waiting for the first sync from Rescaling…</Card>;

  const dayRow = days.find((d) => d.day === day);
  const window = days.slice(0, WINDOW_DAYS);
  const windowTotal = window.reduce((s, d) => s + d.devices, 0);
  const avgPerDay = window.length ? windowTotal / window.length : 0;
  const latestProcessed = shifts?.days[0]?.day;
  const sumShift = (k: 'approvedHours' | 'recordedHours') => (dayShifts?.operators ?? []).reduce((s, o) => s + (o[k] ?? 0), 0);
  const approved = sumShift('approvedHours');
  const recorded = sumShift('recordedHours');
  const scope = status?.scope;

  return (
    <div className="flex flex-col gap-6">
      {/* Title row */}
      <section className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-6">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight">
            Daily Field Operations Summary · <span className="font-mono text-[24px]">{day}</span>
          </h1>
          <p className="mt-1 text-[15px] text-muted">
            Country {scope?.country ?? '…'} · Team {scope?.team.slice(0, 8) ?? '…'} · Timezone {scope?.timezone ?? '…'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono text-[13px] text-muted">
            {window[window.length - 1]?.day} to {window[0]?.day}
          </span>
          <label className="flex items-center gap-2 text-sm text-muted">
            Day
            <select
              value={day ?? ''}
              onChange={(e) => setDay(e.target.value)}
              className="h-10 rounded-lg border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none focus:border-accent"
            >
              {days.map((d, i) => (
                <option key={d.day} value={d.day}>{d.day}{i === 0 ? ' (Latest)' : ''}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={downloadLog}
            disabled={!day || logBusy}
            title="Every handover of this day as a CSV, in the sheet's Log layout"
            className="flex h-10 items-center gap-2 rounded-lg border border-line bg-surface px-3 text-sm font-medium hover:bg-line-soft disabled:opacity-50"
          >
            <Download size={16} aria-hidden="true" /> {logBusy ? 'Preparing…' : `Full log${dayRow ? ` (${fmtNum(dayRow.logged)})` : ''}`}
          </button>
        </div>
      </section>

      {/* KPI cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Camera Deployments"
          date={day ?? undefined}
          value={fmtNum(dayRow?.devices)}
          footer={`${fmtNum(avgPerDay)}/day avg · ${fmtNum(windowTotal)} in ${WINDOW_DAYS}d`}
        />
        <KpiCard
          label="Same-Day Duplicates"
          date={day ?? undefined}
          value={<span className={summary?.duplicatePairs ? 'text-dup' : 'text-good'}>{fmtNum(summary?.duplicatePairs)}</span>}
          unit={summary?.duplicatePairs ? 'Flagged' : 'None'}
          footer={`${fmtNum(summary?.flaggedHandovers)} flagged handovers${dayRow?.shared ? ` · ${dayRow.shared} shared` : ''}`}
          action={
            (summary?.duplicatePairs || dayRow?.shared) ? (
              <a href="#operators" className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">
                Inspect <ArrowRight size={14} aria-hidden="true" />
              </a>
            ) : null
          }
        />
        {processed && dayShifts ? (
          <KpiCard
            label="Approved Hours & Yield"
            date={day ?? undefined}
            value={fmtNum(approved, 1)}
            unit={`h · ${fmtPct(recorded ? approved / recorded : null)} yield`}
            footer={`${fmtNum(recorded, 1)} h recorded`}
            action={
              <Link to={`/shifts?day=${day}`} className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">
                Details <ArrowRight size={14} aria-hidden="true" />
              </Link>
            }
          />
        ) : (
          <KpiCard
            label="Approved Hours & Yield"
            date={day ?? undefined}
            value={<span className="text-muted">Pending</span>}
            unit={<span className="font-mono text-xs text-faint">~2d lag</span>}
            footer={<span className="font-sans">Latest processed</span>}
            action={
              latestProcessed ? (
                <Link to={`/shifts?day=${latestProcessed}`} className="inline-flex items-center gap-1 font-mono font-semibold text-accent hover:underline">
                  {latestProcessed} <ArrowRight size={14} aria-hidden="true" />
                </Link>
              ) : null
            }
          />
        )}
        <KpiCard
          label="Active Operators & Fleet"
          date={day ?? undefined}
          value={fmtNum(dayRow?.operators)}
          unit="operators"
          footer={`${fmtNum(summary?.uniqueDevices)} unique device serials`}
        />
      </section>

      <CameraHealthStrip refreshKey={refreshKey} />

      {summary && summary.day === day && (
        <TodayOperators
          id="operators"
          summary={summary}
          isLatest={day === days[0]?.day}
          onOpen={(o) => setOpen({ id: o.id, name: o.name, day: summary.day })}
        />
      )}

      {open && <OperatorPanel day={open.day} operatorId={open.id} name={open.name} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Loading() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" />
    </div>
  );
}
