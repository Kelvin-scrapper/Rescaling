import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, Check, TriangleAlert } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { usePage } from '../lib/pageContext';
import { cn, downloadCsv, fmtNum, fmtPct, longDay } from '../lib/utils';
import KpiCard from '../components/KpiCard';
import { Card } from '../components/ui/card';
import type { PerformanceFigures, PerformanceOperator, PerformanceResponse } from '../types';

const RANGES = [7, 14, 30];
const NO_MANAGER = 'No manager set';

type SortKey = 'name' | 'cameras' | 'shifts' | 'recordedHours' | 'approvedHours' | 'refusedHours' | 'yield' | 'hoursPerCamera';

const COLUMNS: { key: SortKey; label: string; className: string }[] = [
  { key: 'name', label: 'Operator', className: 'px-5 text-left' },
  { key: 'hoursPerCamera', label: 'Approved h per camera', className: 'w-[260px] px-3 text-left' },
  { key: 'yield', label: 'Yield', className: 'px-3 pr-[76px] text-right' },
  { key: 'approvedHours', label: 'Approved h', className: 'px-3 text-right' },
  { key: 'refusedHours', label: 'Refused h', className: 'px-3 text-right' },
  { key: 'recordedHours', label: 'Recorded h', className: 'px-3 text-right' },
  { key: 'cameras', label: 'Camera-days', className: 'px-3 text-right' },
  { key: 'shifts', label: 'Shifts', className: 'px-3 text-right' },
];

const diff = (now: number | null | undefined, before: number | null | undefined) =>
  now === null || now === undefined || before === null || before === undefined ? null : now - before;

// Team managers and operators over a period: hours per camera against the target, yield, and the
// change from the period before.
export default function Performance() {
  const { refreshKey, registerExport } = usePage();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<PerformanceResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'hoursPerCamera', desc: true });
  const asked = Number(params.get('days'));
  const days = RANGES.includes(asked) ? asked : 14;
  const manager = params.get('manager');

  useEffect(() => {
    let stale = false;
    apiFetch<PerformanceResponse>(`/shifts/performance?days=${days}`)
      .then((d) => { if (!stale) { setData(d); setError(null); } })
      .catch((e: Error) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [days, refreshKey]);

  useEffect(() => {
    if (!data?.to) return;
    registerExport(() =>
      downloadCsv(
        `performance-${data.from}-to-${data.to}.csv`,
        ['Operator', 'Team manager', 'Approved h per camera', 'Previous period', 'On target', 'Yield', 'Previous yield', 'Approved h', 'Refused h', 'Waiting h', 'Recorded h', 'Camera-days', 'Shifts', 'Days worked'],
        data.operators.map((o) => [
          o.name, o.manager ?? '', o.hoursPerCamera?.toFixed(2), o.previous?.hoursPerCamera?.toFixed(2), onTarget(o, data.target) ? 'yes' : 'no',
          o.yield?.toFixed(3), o.previous?.yield?.toFixed(3), o.approvedHours, o.refusedHours, o.waitingHours, o.recordedHours, o.cameras, o.shifts, o.days,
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
  if (!data.to || !data.from) return <Card className="p-10 text-center text-muted">No shift data yet. Rescaling processes shifts about 2 days late.</Card>;

  const { totals: t, previous: p, target } = data;
  const period = `${data.days}d`;
  const before = `vs the ${data.days} days before`;
  const met = data.operators.filter((o) => onTarget(o, target)).length;
  // A picked manager with no footage in this period shows every operator again.
  const picked = data.managers.find((m) => managerName(m.name) === manager) ?? null;
  const rows = sortRows(picked ? data.operators.filter((o) => o.manager === picked.name) : data.operators, sort);
  const managers = [...data.managers].sort((a, b) => (b.hoursPerCamera ?? -1) - (a.hoursPerCamera ?? -1));
  const pickManager = (name: string | null) =>
    setParams((q) => {
      if (name === null || name === manager) q.delete('manager');
      else q.set('manager', name);
      return q;
    }, { replace: true });
  const scale = Math.max(target * 1.25, ...data.operators.map((o) => o.hoursPerCamera ?? 0));
  const sortBy = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: key !== 'name' }));

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-6">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight">Performance</h1>
          <p className="mt-1 text-[15px] text-muted">
            {longDay(data.from)} to {longDay(data.to)}, the latest day Rescaling has processed. {data.comparable && data.prevFrom && data.prevTo
              ? `Changes compare with ${longDay(data.prevFrom)} to ${longDay(data.prevTo)}.`
              : `There isn't enough stored history to compare with the ${data.days} days before.`}
            {data.firstDay && data.firstDay > data.from && ` Data starts ${longDay(data.firstDay)}.`}
          </p>
        </div>
        <div role="group" aria-label="Period" className="flex items-center gap-0.5 rounded-lg bg-line-soft p-1">
          {RANGES.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={days === r}
              onClick={() => setParams((q) => { q.set('days', String(r)); return q; }, { replace: true })}
              className={cn('rounded-md px-3 py-1.5 text-sm font-semibold', days === r ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}
            >
              {r} days
            </button>
          ))}
        </div>
      </section>

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Approved hours per camera" date={period}
          value={fmtNum(t.hoursPerCamera, 2)} unit={`h a day · target ${target}`}
          footer={<Change value={diff(t.hoursPerCamera, p?.hoursPerCamera)} digits={2} unit=" h" after={before} />}
        />
        <KpiCard
          label="Yield" date={period}
          value={fmtPct(t.yield)} unit="of reviewed hours"
          footer={<Change value={pts(diff(t.yield, p?.yield))} digits={1} unit=" pts" after={before} />}
        />
        <KpiCard
          label="Approved hours" date={period}
          value={fmtNum(t.approvedHours, 1)} unit={`of ${fmtNum(t.recordedHours, 1)} h recorded`}
          footer={<Change value={diff(t.approvedHours, p?.approvedHours)} digits={1} unit=" h" after={before} />}
        />
        <KpiCard
          label="Operators on target" date={period}
          value={fmtNum(met)} unit={`of ${data.operators.length}`}
          footer={`${data.operators.length - met} below ${target} h per camera`}
        />
      </section>

      <Card className="overflow-hidden">
        <div className="px-5 pt-5 pb-4">
          <h2 className="text-[15px] font-bold">Team managers</h2>
          <p className="mt-1 text-[13px] text-muted">
            Each manager's operators added together. Teams are who each operator reports to in Rescaling today. Click a manager to see only their operators.
          </p>
        </div>
        <div className="overflow-x-auto border-t border-line">
          <table className="w-full min-w-[960px] text-sm">
            <thead>
              <tr className="bg-line-soft text-[13px] text-muted">
                <th scope="col" className="px-5 py-2.5 text-left font-semibold">Team manager</th>
                {COLUMNS.slice(1).map((c) => (
                  <th key={c.key} scope="col" className={cn('py-2.5 font-semibold', c.className)}>{c.label}</th>
                ))}
                <th scope="col" className="px-3 py-2.5 text-right font-semibold">Operators on target</th>
                <th scope="col" className="px-5 py-2.5 text-left font-semibold">Status</th>
              </tr>
            </thead>
            <tbody>
              {managers.map((m) => {
                const name = managerName(m.name);
                const active = picked === m;
                return (
                  <tr key={name} onClick={() => pickManager(name)} className={cn('cursor-pointer border-b border-line-soft hover:bg-line-soft/70', active && 'bg-accent-soft/60')}>
                    <td className="whitespace-nowrap px-5 py-3 font-semibold">
                      <button type="button" aria-pressed={active} onClick={(e) => { e.stopPropagation(); pickManager(name); }} className="hover:text-accent hover:underline">
                        {name}
                      </button>
                    </td>
                    <RateCells row={m} target={target} scale={scale} />
                    <td className="px-3 py-3 text-right font-mono">{fmtNum(m.cameras)}</td>
                    <td className="px-3 py-3 text-right font-mono">{fmtNum(m.shifts)}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-right font-mono">{m.onTarget} of {m.operators}</td>
                    <td className="whitespace-nowrap px-5 py-3 text-[13px] font-semibold"><Status row={m} target={target} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="px-5 pt-5 pb-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-[15px] font-bold">Operators{picked && ` · ${managerName(picked.name)}`}</h2>
            {picked && (
              <button type="button" onClick={() => pickManager(null)} className="text-[13px] font-semibold text-accent hover:underline">Show all operators</button>
            )}
          </div>
          <p className="mt-1 text-[13px] text-muted">
            Approved h per camera is approved hours ÷ cameras with footage, per day; the mark on each bar is the {target} h target. Yield is approved ÷ (approved + refused).
            {t.waitingHours > 0 && ` ${fmtNum(t.waitingHours, 1)} h still await review, so the newest days can rise.`}
          </p>
        </div>
        <div className="overflow-x-auto border-t border-line">
          <table className="w-full min-w-[960px] text-sm">
            <thead>
              <tr className="bg-line-soft text-[13px] text-muted">
                {COLUMNS.map((c) => {
                  const active = sort.key === c.key;
                  return (
                    <th key={c.key} scope="col" aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : 'none'} className={cn('py-2.5 font-semibold', c.className)}>
                      <button type="button" onClick={() => sortBy(c.key)} className={cn('inline-flex items-center gap-1 hover:text-ink', active && 'text-ink')}>
                        {c.label}
                        {active && (sort.desc ? <ArrowDown size={13} aria-hidden="true" /> : <ArrowUp size={13} aria-hidden="true" />)}
                      </button>
                    </th>
                  );
                })}
                <th scope="col" className="px-5 py-2.5 text-left font-semibold">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((o) => (
                <tr key={o.operatorId} className="border-b border-line-soft hover:bg-line-soft/70">
                  <td className="whitespace-nowrap px-5 py-3 font-semibold">
                    <Link to={`/operators/${encodeURIComponent(o.operatorId)}`} className="hover:text-accent hover:underline">{o.name}</Link>
                    <div className="text-xs font-normal text-muted">{o.manager ?? NO_MANAGER}</div>
                  </td>
                  <RateCells row={o} target={target} scale={scale} />
                  <td className="px-3 py-3 text-right font-mono">{fmtNum(o.cameras)}</td>
                  <td className="px-3 py-3 text-right font-mono">{fmtNum(o.shifts)}</td>
                  <td className="whitespace-nowrap px-5 py-3 text-[13px] font-semibold">
                    <Status row={o} target={target} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

const managerName = (name: string | null) => name ?? NO_MANAGER;

// Hours per camera (with the target mark), yield, and hours: the same in both tables.
function RateCells({ row, target, scale }: { row: PerformanceFigures & { previous: PerformanceFigures | null }; target: number; scale: number }) {
  return (
    <>
      <td className="px-3 py-3">
        <div className="flex items-center gap-3">
          <span className="w-10 text-right font-mono font-bold">{fmtNum(row.hoursPerCamera, 2)}</span>
          <span className="relative h-2 flex-1 rounded-full bg-line-soft" aria-hidden="true">
            <span className="block h-full rounded-full bg-accent" style={{ width: `${((row.hoursPerCamera ?? 0) / scale) * 100}%` }} />
            <span className="absolute -top-1 h-4 w-0.5 bg-ink" style={{ left: `${(target / scale) * 100}%` }} />
          </span>
          <span className="w-14 text-xs"><Change value={diff(row.hoursPerCamera, row.previous?.hoursPerCamera)} digits={2} unit="" /></span>
        </div>
      </td>
      <td className="whitespace-nowrap px-3 py-3 text-right font-mono">
        <span className="font-semibold">{fmtPct(row.yield)}</span>
        <span className="ml-2 inline-block w-14 text-left text-xs"><Change value={pts(diff(row.yield, row.previous?.yield))} digits={1} unit="" /></span>
      </td>
      <td className="px-3 py-3 text-right font-mono">{fmtNum(row.approvedHours, 1)}</td>
      <td className="px-3 py-3 text-right font-mono text-muted">{fmtNum(row.refusedHours, 1)}</td>
      <td className="px-3 py-3 text-right font-mono">{fmtNum(row.recordedHours, 1)}</td>
    </>
  );
}

function Status({ row, target }: { row: { hoursPerCamera: number | null }; target: number }) {
  return onTarget(row, target)
    ? <span className="inline-flex items-center gap-1 text-good"><Check size={14} aria-hidden="true" /> On target</span>
    : <span className="inline-flex items-center gap-1 text-dup"><TriangleAlert size={14} aria-hidden="true" /> Below target</span>;
}

const onTarget = (x: { hoursPerCamera: number | null }, target: number) => x.hoursPerCamera !== null && x.hoursPerCamera >= target;
const pts = (n: number | null) => (n === null ? null : n * 100);

// Operators with no figure always go last.
function sortRows(list: PerformanceOperator[], { key, desc }: { key: SortKey; desc: boolean }) {
  return [...list].sort((a, b) => {
    const x = a[key], y = b[key];
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    const c = typeof x === 'string' ? x.localeCompare(String(y)) : x - Number(y);
    return (desc ? -c : c) || a.name.localeCompare(b.name);
  });
}

function Change({ value, digits, unit, after }: { value: number | null; digits: number; unit: string; after?: string }) {
  if (value === null) return after ? <span>No earlier period</span> : null;
  const flat = Number(Math.abs(value).toFixed(digits)) === 0;
  return (
    <span className="font-mono">
      <span className={flat ? 'text-muted' : value > 0 ? 'text-good' : 'text-crit'}>
        {flat ? (after ? 'no change' : '=') : `${value > 0 ? '▲' : '▼'} ${fmtNum(Math.abs(value), digits)}${unit}`}
      </span>
      {after && <span className="font-sans text-muted"> {after}</span>}
    </span>
  );
}
