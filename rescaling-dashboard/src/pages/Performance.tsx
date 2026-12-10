import { Fragment, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronLeft, ChevronRight, Download, TriangleAlert } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { usePage } from '../lib/pageContext';
import { cn, downloadCsv, fmtNum, fmtPct, longDay, shortDay } from '../lib/utils';
import KpiCard from '../components/KpiCard';
import { Card } from '../components/ui/card';
import type { AllWorkersResponse, OperatorPerformanceResponse, OperatorWorkersResponse, PerformanceFigures, PerformanceOperator, PerformanceResponse, WorkerHours } from '../types';

const VIEWS = [['day', 'Daily'], ['week', 'Weekly'], ['7', '7 days'], ['14', '14 days'], ['30', '30 days']];
const NO_MANAGER = 'No manager set';

type SortKey = 'name' | 'cameras' | 'shifts' | 'recordedHours' | 'approvedHours' | 'refusedHours' | 'yield' | 'hoursPerCamera';

const COLUMNS: { key: SortKey; label: string; className: string }[] = [
  { key: 'name', label: 'Operator', className: 'px-5 text-left' },
  { key: 'approvedHours', label: 'Approved h', className: 'px-3 text-right' },
  { key: 'hoursPerCamera', label: 'Approved h per camera', className: 'w-[260px] px-3 text-left' },
  { key: 'yield', label: 'Yield', className: 'px-3 pr-[76px] text-right' },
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
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'approvedHours', desc: true });
  const asked = params.get('view');
  const view = VIEWS.some(([v]) => v === asked) ? asked! : 'day';
  const date = params.get('date');
  const manager = params.get('manager');
  const openOperator = params.get('operator');

  useEffect(() => {
    let stale = false;
    const query = view === 'day' || view === 'week' ? `view=${view}${date ? `&date=${date}` : ''}` : `days=${view}`;
    apiFetch<PerformanceResponse>(`/shifts/performance?${query}`)
      .then((d) => { if (!stale) { setData(d); setError(null); } })
      .catch((e: Error) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [view, date, refreshKey]);

  useEffect(() => {
    if (!data?.to) return;
    const weekDays = data.view === 'week' && data.from ? daysFrom(data.from) : [];
    const hours = hoursByDay(data);
    registerExport(() =>
      downloadCsv(
        `performance-${data.from}-to-${data.to}.csv`,
        ['Operator', 'Team manager', 'Approved h', ...weekDays.map((d) => `Approved h ${d}`), 'Approved h per camera', 'Previous period', 'On target', 'Yield', 'Previous yield', 'Refused h', 'Waiting h', 'Recorded h', 'Camera-days', 'Shifts', 'Days worked'],
        data.operators.map((o) => [
          o.name, o.manager ?? '', o.approvedHours, ...weekDays.map((d) => hours.get(`${o.operatorId} ${d}`)), o.hoursPerCamera?.toFixed(2), o.previous?.hoursPerCamera?.toFixed(2), onTarget(o, data.target) ? 'yes' : 'no',
          o.yield?.toFixed(3), o.previous?.yield?.toFixed(3), o.refusedHours, o.waitingHours, o.recordedHours, o.cameras, o.shifts, o.days,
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
  const { from, to } = data;
  const isDay = data.view === 'day';
  const isWeek = data.view === 'week';
  const weekEnd = addDays(from, 6);
  const unfinished = isWeek && to < weekEnd;
  const period = isDay ? shortDay(to) : isWeek ? 'week' : `${data.view}d`;
  const before = isDay ? `vs ${data.prevTo ? longDay(data.prevTo) : ''}`
    : isWeek ? (unfinished ? 'vs same days last week' : 'vs the week before') : `vs the ${data.view} days before`;
  const met = data.operators.filter((o) => onTarget(o, target)).length;
  // A picked manager with no footage in this period shows every operator again.
  const picked = data.managers.find((m) => managerName(m.name) === manager) ?? null;
  const rows = sortRows(picked ? data.operators.filter((o) => o.manager === picked.name) : data.operators, sort);
  const managers = [...data.managers].sort((a, b) => (b.hoursPerCamera ?? -1) - (a.hoursPerCamera ?? -1));
  const goTo = (d: string | null) => d && setParams((q) => { q.set('date', d); return q; });
  const toggleOperator = (id: string) =>
    setParams((q) => {
      if (q.get('operator') === id) q.delete('operator');
      else q.set('operator', id);
      return q;
    }, { replace: true });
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
            {isDay ? longDay(to) : `${longDay(from)} to ${longDay(isWeek ? weekEnd : to)}`}
            {unfinished ? `, processed through ${longDay(to)} so far.` : to === data.lastDay ? ', the latest day Rescaling has processed.' : '.'}
            {data.comparable && data.prevFrom && data.prevTo
              ? ` Changes compare with ${isDay ? longDay(data.prevTo) : `${longDay(data.prevFrom)} to ${longDay(data.prevTo)}`}.`
              : ' There is no earlier data to compare with.'}
            {!isDay && data.firstDay && data.firstDay > from && ` Data starts ${longDay(data.firstDay)}.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {(isDay || isWeek) && (
            <div className="flex items-center gap-1">
              <button type="button" aria-label={isDay ? 'Earlier day' : 'Earlier week'} disabled={!data.prevDate} onClick={() => goTo(data.prevDate)} className={ARROW}>
                <ChevronLeft size={18} aria-hidden="true" />
              </button>
              <input
                type="date"
                aria-label={isDay ? 'Day' : 'Any day in the week'}
                value={isDay ? to : from}
                min={data.firstDay ?? undefined}
                max={data.lastDay ?? undefined}
                onChange={(e) => e.target.value && goTo(e.target.value)}
                className="h-10 rounded-lg border border-line bg-surface px-3 font-mono text-[13px] outline-none focus:border-accent"
              />
              <button type="button" aria-label={isDay ? 'Later day' : 'Later week'} disabled={!data.nextDate} onClick={() => goTo(data.nextDate)} className={ARROW}>
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            </div>
          )}
          <div role="group" aria-label="Period" className="flex items-center gap-0.5 rounded-lg bg-line-soft p-1">
            {VIEWS.map(([v, label]) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setParams((q) => { q.set('view', v); return q; }, { replace: true })}
                className={cn('rounded-md px-3 py-1.5 text-sm font-semibold', view === v ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Approved hours" date={period}
          value={fmtNum(t.approvedHours, 1)} unit={`of ${fmtNum(t.recordedHours, 1)} h recorded`}
          footer={<Change value={diff(t.approvedHours, p?.approvedHours)} digits={1} unit=" h" after={before} />}
        />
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
            <span className="ml-auto"><ExportWorkers key={`${from} ${to}`} from={from} to={to} /></span>
          </div>
          <p className="mt-1 text-[13px] text-muted">
            Approved h per camera is approved hours ÷ cameras with footage, per day; the mark on each bar is the {target} h target. Yield is approved ÷ (approved + refused).
            {t.waitingHours > 0 && ` ${fmtNum(t.waitingHours, 1)} h still await review, so the newest days can rise.`} Click an operator for their workers and their own performance by day or week.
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
              {rows.map((o) => {
                const open = openOperator === o.operatorId;
                return (
                  <Fragment key={o.operatorId}>
                    <tr onClick={() => toggleOperator(o.operatorId)} className={cn('cursor-pointer border-b border-line-soft hover:bg-line-soft/70', open && 'bg-accent-soft/60')}>
                      <td className="whitespace-nowrap px-5 py-3 font-semibold">
                        <button type="button" aria-expanded={open} onClick={(e) => { e.stopPropagation(); toggleOperator(o.operatorId); }} className="inline-flex items-center gap-1.5 hover:text-accent">
                          {open ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
                          {o.name}
                        </button>
                        <div className="pl-[21px] text-xs font-normal text-muted">{o.manager ?? NO_MANAGER}</div>
                      </td>
                      <RateCells row={o} target={target} scale={scale} />
                      <td className="px-3 py-3 text-right font-mono">{fmtNum(o.cameras)}</td>
                      <td className="px-3 py-3 text-right font-mono">{fmtNum(o.shifts)}</td>
                      <td className="whitespace-nowrap px-5 py-3 text-[13px] font-semibold"><Status row={o} target={target} /></td>
                    </tr>
                    {open && (
                      <tr>
                        <td colSpan={COLUMNS.length + 1} className="border-b border-line bg-page px-5 py-4">
                          <OperatorPanel key={`${data.view} ${to}`} id={o.operatorId} name={o.name} startView={isWeek ? 'week' : 'day'} startDate={to} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {isWeek && <WeekGrid data={data} from={from} rows={rows} team={picked ? managerName(picked.name) : null} />}
      {(isDay || isWeek) && <History data={data} selected={from} onPick={goTo} />}
    </div>
  );
}

const ARROW = 'flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-surface hover:border-faint disabled:opacity-40';

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const daysFrom = (monday: string) => Array.from({ length: 7 }, (_, i) => addDays(monday, i));
const hoursByDay = (data: PerformanceResponse) => new Map(data.approvedByDay.map((x) => [`${x.operatorId} ${x.day}`, x.approvedHours]));

const mondayOf = (day: string) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

type DatedFigures = OperatorPerformanceResponse['days'][number];

// Days added up into Monday-to-Sunday weeks, newest first; each is dated by its Monday.
function toWeeks(days: DatedFigures[]): DatedFigures[] {
  return [...new Set(days.map((d) => mondayOf(d.date)))].map((date) => {
    const list = days.filter((d) => mondayOf(d.date) === date);
    const sum = (k: 'days' | 'cameras' | 'shifts' | 'recordedHours' | 'approvedHours' | 'refusedHours' | 'waitingHours') => list.reduce((n, d) => n + d[k], 0);
    const approvedHours = sum('approvedHours'), refusedHours = sum('refusedHours'), cameras = sum('cameras');
    const reviewed = approvedHours + refusedHours;
    return {
      date, approvedHours, refusedHours, cameras, days: sum('days'), shifts: sum('shifts'), recordedHours: sum('recordedHours'), waitingHours: sum('waitingHours'),
      yield: reviewed ? approvedHours / reviewed : null,
      hoursPerCamera: cameras ? approvedHours / cameras : null,
    };
  });
}

// One operator's performance on a chosen day or week, above a list of their days or weeks.
function OperatorPanel({ id, name, startView, startDate }: { id: string; name: string; startView: 'day' | 'week'; startDate: string }) {
  const { refreshKey } = usePage();
  const [data, setData] = useState<OperatorPerformanceResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState(startView);
  const [date, setDate] = useState(startDate);

  useEffect(() => {
    let stale = false;
    apiFetch<OperatorPerformanceResponse>(`/shifts/performance/operators/${encodeURIComponent(id)}`)
      .then((d) => { if (!stale) { setData(d); setError(null); } })
      .catch((e: Error) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [id, refreshKey]);

  if (error) return <p className="text-[13px] text-crit">{error}</p>;
  if (!data) return <p className="text-[13px] text-muted">Loading performance…</p>;
  if (!data.days.length) return <p className="text-[13px] text-muted">No footage from {name} yet.</p>;

  const weekly = view === 'week';
  const { target } = data;
  const all = weekly ? toWeeks(data.days) : data.days;
  const selected = weekly ? mondayOf(date) : date;
  const current = all.find((d) => d.date === selected);
  const earlier = all.find((d) => d.date < selected)?.date;
  const later = all.filter((d) => d.date > selected).pop()?.date;
  const label = (d: string) => (weekly ? `${longDay(d)} to ${longDay(addDays(d, 6))}` : longDay(d));
  // The newest 30, or 30 around the selection when it is older than those.
  const at = all.findIndex((d) => d.date <= selected);
  const list = all.slice(at >= 30 ? at - 15 : 0).slice(0, 30);
  const max = Math.max(1, ...list.map((d) => d.approvedHours));
  const num = 'px-3 py-1.5 text-right font-mono';
  const figures: [string, string][] = current
    ? [
        ['Approved hours', fmtNum(current.approvedHours, 1)],
        ['Approved hours per camera', fmtNum(current.hoursPerCamera, 2)],
        ['Yield', fmtPct(current.yield)],
        ['Refused h', fmtNum(current.refusedHours, 1)],
        ['Waiting h', fmtNum(current.waitingHours, 1)],
        ['Recorded h', fmtNum(current.recordedHours, 1)],
        [weekly ? 'Camera-days' : 'Cameras', fmtNum(current.cameras)],
        ['Shifts', fmtNum(current.shifts)],
      ]
    : [];

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 pb-3">
        <div role="group" aria-label={`Period for ${name}`} className="flex items-center gap-0.5 rounded-lg bg-line-soft p-1">
          {([['day', 'Daily'], ['week', 'Weekly']] as const).map(([v, text]) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={cn('rounded-md px-3 py-1.5 text-sm font-semibold', view === v ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}
            >
              {text}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <button type="button" aria-label={weekly ? 'Earlier week' : 'Earlier day'} disabled={!earlier} onClick={() => earlier && setDate(earlier)} className={ARROW}>
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <input
            type="date"
            aria-label={weekly ? `Any day in the week, for ${name}` : `Day, for ${name}`}
            value={date}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            className="h-10 rounded-lg border border-line bg-surface px-3 font-mono text-[13px] outline-none focus:border-accent"
          />
          <button type="button" aria-label={weekly ? 'Later week' : 'Later day'} disabled={!later} onClick={() => later && setDate(later)} className={ARROW}>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
        <Link to={`/operators/${encodeURIComponent(id)}`} className="ml-auto text-[13px] font-semibold text-accent hover:underline">Deployments and devices</Link>
      </div>

      <div className="mb-4 rounded-lg border border-line bg-surface px-4 py-3" aria-live="polite">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
          <h3 className="font-bold">{name} · {label(selected)}</h3>
          {current && <span className="font-semibold"><Status row={current} target={target} /></span>}
          {weekly && current && <span className="text-muted">{current.days} of 7 days with footage</span>}
          {!weekly && current && (
            <Link to={`/shifts?day=${selected}&operator=${encodeURIComponent(name)}`} className="font-semibold text-accent hover:underline">Monos and clips</Link>
          )}
        </div>
        {current ? (
          <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-3">
            {figures.map(([text, value], i) => (
              <div key={text}>
                <dt className="text-xs text-muted">{text}</dt>
                <dd className={cn('font-bold', i === 0 ? 'text-[24px] leading-tight' : 'text-[17px] leading-[30px]')}>{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="mt-2 text-[13px] text-muted">
            No footage {weekly ? 'that week' : 'that day'}, or Rescaling has not processed it yet. The latest is {label(all[0].date)}.
          </p>
        )}
      </div>

      {current && <OperatorWorkers key={`${selected} ${view}`} id={id} name={name} from={selected} to={weekly ? addDays(selected, 6) : selected} />}

      <h4 className="pb-1 text-[13px] font-bold">{weekly ? 'All weeks' : 'All days'}</h4>
      <table className="w-full text-[13px]">
        <thead>
          <tr className="text-xs text-muted">
            <th scope="col" className="px-2 py-1.5 text-left font-semibold">{weekly ? 'Week' : 'Day'}</th>
            <th scope="col" className="w-[26%] px-3 py-1.5 text-left font-semibold">Approved hours</th>
            <th scope="col" className="px-3 py-1.5 text-right font-semibold">Approved hours per camera</th>
            <th scope="col" className="px-3 py-1.5 text-right font-semibold">Yield</th>
            <th scope="col" className="px-3 py-1.5 text-right font-semibold">Refused h</th>
            <th scope="col" className="px-3 py-1.5 text-right font-semibold">Waiting h</th>
            <th scope="col" className="px-3 py-1.5 text-right font-semibold">Recorded h</th>
            <th scope="col" className="px-3 py-1.5 text-right font-semibold">{weekly ? 'Camera-days' : 'Cameras'}</th>
            <th scope="col" className="px-3 py-1.5 text-right font-semibold">Shifts</th>
            <th scope="col" className="px-3 py-1.5 text-left font-semibold">Status</th>
          </tr>
        </thead>
        <tbody>
          {list.map((d) => (
            <tr key={d.date} onClick={() => setDate(d.date)} className={cn('cursor-pointer border-t border-line-soft hover:bg-line-soft/70', d.date === selected && 'bg-accent-soft/60')}>
              <td className="whitespace-nowrap px-2 py-1.5">
                <button type="button" aria-pressed={d.date === selected} onClick={(e) => { e.stopPropagation(); setDate(d.date); }} className="font-semibold hover:text-accent hover:underline">
                  {label(d.date)}
                </button>
              </td>
              <td className="px-3 py-1.5">
                <div className="flex items-center gap-3">
                  <span className="w-12 text-right font-mono font-bold">{fmtNum(d.approvedHours, 1)}</span>
                  <span className="h-2 flex-1" aria-hidden="true">
                    <span className="block h-full rounded-r-full bg-accent" style={{ width: `${(d.approvedHours / max) * 100}%` }} />
                  </span>
                </div>
              </td>
              <td className={num}>{fmtNum(d.hoursPerCamera, 2)}</td>
              <td className={num}>{fmtPct(d.yield)}</td>
              <td className={cn(num, 'text-muted')}>{fmtNum(d.refusedHours, 1)}</td>
              <td className={cn(num, 'text-muted')}>{fmtNum(d.waitingHours, 1)}</td>
              <td className={num}>{fmtNum(d.recordedHours, 1)}</td>
              <td className={num}>{fmtNum(d.cameras)}</td>
              <td className={num}>{fmtNum(d.shifts)}</td>
              <td className="whitespace-nowrap px-3 py-1.5 font-semibold"><Status row={d} target={target} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const WORKER_COLUMNS = ['Worker', 'Worker ID', 'Mono', 'Recorded h', 'Approved h', 'Yield', 'Refused h', 'Waiting h', 'Shifts', 'Cameras'];
const workerCells = (w: WorkerHours) => [w.name, w.workerId, w.monos.join(', '), w.recordedHours, w.approvedHours, w.yield?.toFixed(3), w.refusedHours, w.waitingHours, w.shifts, w.cameras];
const FIRST_WORKERS = 20;

// The workers under one operator over from..to, with their approved and recorded hours.
function OperatorWorkers({ id, name, from, to }: { id: string; name: string; from: string; to: string }) {
  const { refreshKey } = usePage();
  const [list, setList] = useState<WorkerHours[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let stale = false;
    apiFetch<OperatorWorkersResponse>(`/shifts/performance/operators/${encodeURIComponent(id)}/workers?from=${from}&to=${to}`)
      .then((d) => { if (!stale) { setList(d.workers); setError(null); } })
      .catch((e: Error) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [id, from, to, refreshKey]);

  const num = 'px-3 py-1.5 text-right font-mono';
  const footage = list?.filter((w) => w.recordedHours > 0).length ?? 0;
  const max = Math.max(1, ...(list ?? []).map((w) => w.recordedHours));
  const times = new Map<string, number>();
  list?.forEach((w) => times.set(w.name, (times.get(w.name) ?? 0) + 1));

  return (
    <div className="mb-5">
      <div className="flex flex-wrap items-baseline justify-between gap-3 pb-1">
        <h4 className="text-[13px] font-bold">
          Workers{' '}
          {list && <span className="font-normal text-muted">· {list.length} ({footage} with footage)</span>}
        </h4>
        {list && list.length > 0 && (
          <button
            type="button"
            onClick={() => downloadCsv(`workers-${name.replace(/[^\w]+/g, '-')}-${from}-to-${to}.csv`, ['Operator', 'From', 'To', ...WORKER_COLUMNS], list.map((w) => [name, from, to, ...workerCells(w)]))}
            className="inline-flex items-center gap-1 text-[13px] font-semibold text-accent hover:underline"
          >
            <Download size={14} aria-hidden="true" /> Export these workers
          </button>
        )}
      </div>
      {error ? <p className="py-2 text-[13px] text-crit">Couldn't load the workers: {error}</p>
        : !list ? <p className="py-2 text-[13px] text-muted">Loading workers…</p>
        : !list.length ? <p className="py-2 text-[13px] text-muted">Rescaling has no workers for this period.</p>
        : (
          <>
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-xs text-muted">
                  <th scope="col" className="px-2 py-1.5 text-left font-semibold">Worker</th>
                  <th scope="col" className="px-3 py-1.5 text-left font-semibold">Mono</th>
                  <th scope="col" className="px-3 py-1.5 text-right font-semibold">Recorded hours</th>
                  <th scope="col" className="px-3 py-1.5 text-right font-semibold">Approved hours</th>
                  <th scope="col" className="w-[26%] px-3 py-1.5 text-left font-semibold">
                    <span className="inline-flex items-center gap-1.5"><span className="h-2 w-3 rounded-sm bg-accent" aria-hidden="true" />approved of <span className="h-2 w-3 rounded-sm bg-accent/25" aria-hidden="true" />recorded</span>
                  </th>
                  <th scope="col" className="px-3 py-1.5 text-right font-semibold">Yield</th>
                  <th scope="col" className="px-3 py-1.5 text-right font-semibold">Refused h</th>
                  <th scope="col" className="px-3 py-1.5 text-right font-semibold">Waiting h</th>
                  <th scope="col" className="px-3 py-1.5 text-right font-semibold">Shifts</th>
                </tr>
              </thead>
              <tbody>
                {(showAll ? list : list.slice(0, FIRST_WORKERS)).map((w) => (
                  <tr key={w.workerId ?? 'none'} className="border-t border-line-soft">
                    <td className="px-2 py-1.5 font-semibold" title={w.workerId ? `Worker ID ${w.workerId}` : undefined}>
                      {w.name}
                      {/* Different workers can share a name: the end of the ID tells them apart. */}
                      {times.get(w.name)! > 1 && w.workerId && <span className="ml-1.5 font-mono text-xs font-normal text-faint">…{w.workerId.slice(-4)}</span>}
                    </td>
                    <td className="px-3 py-1.5 font-mono">{w.monos.length ? w.monos.join(', ') : <span className="text-faint">—</span>}</td>
                    <td className={num}>{fmtNum(w.recordedHours, 1)}</td>
                    <td className={cn(num, 'font-bold')}>{fmtNum(w.approvedHours, 1)}</td>
                    <td className="px-3 py-1.5">
                      <span className="relative block h-2" aria-hidden="true">
                        <span className="absolute inset-y-0 left-0 rounded-r-full bg-accent/25" style={{ width: `${(w.recordedHours / max) * 100}%` }} />
                        <span className="absolute inset-y-0 left-0 rounded-r-full bg-accent" style={{ width: `${(w.approvedHours / max) * 100}%` }} />
                      </span>
                    </td>
                    <td className={num}>{fmtPct(w.yield)}</td>
                    <td className={cn(num, 'text-muted')}>{fmtNum(w.refusedHours, 1)}</td>
                    <td className={cn(num, 'text-muted')}>{fmtNum(w.waitingHours, 1)}</td>
                    <td className={num}>{fmtNum(w.shifts)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {list.length > FIRST_WORKERS && (
              <button type="button" onClick={() => setShowAll(!showAll)} className="mt-2 px-2 text-[13px] font-semibold text-accent hover:underline">
                {showAll ? `Show the first ${FIRST_WORKERS}` : `Show all ${list.length} workers`}
              </button>
            )}
          </>
        )}
    </div>
  );
}

// Every operator's workers for the page's period, as one spreadsheet file.
function ExportWorkers({ from, to }: { from: string; to: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const d = await apiFetch<AllWorkersResponse>(`/shifts/performance/workers?from=${from}&to=${to}`);
      downloadCsv(`workers-${from}-to-${to}.csv`, ['Operator', 'Team manager', 'From', 'To', ...WORKER_COLUMNS], d.workers.map((w) => [w.operator, w.manager, from, to, ...workerCells(w)]));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-3 text-[13px]">
      {error && <span role="alert" className="text-crit">{error}</span>}
      <button type="button" disabled={busy} onClick={run} className="inline-flex items-center gap-1 font-semibold text-accent hover:underline disabled:opacity-60">
        <Download size={14} aria-hidden="true" /> {busy ? 'Getting workers…' : 'Export all workers'}
      </button>
    </span>
  );
}

// Approved hours per operator for each day of the week, with the week's total.
function WeekGrid({ data, from, rows, team }: { data: PerformanceResponse; from: string; rows: PerformanceOperator[]; team: string | null }) {
  const days = daysFrom(from);
  const hours = hoursByDay(data);
  const list = [...rows].sort((a, b) => b.approvedHours - a.approvedHours);
  const dayTotal = (d: string) => {
    const found = list.map((o) => hours.get(`${o.operatorId} ${d}`)).filter((h) => h !== undefined);
    return found.length ? found.reduce((s, h) => s + h, 0) : null;
  };
  return (
    <Card className="overflow-hidden">
      <div className="px-5 pt-5 pb-4">
        <h2 className="text-[15px] font-bold">Approved hours each day{team && ` · ${team}`}</h2>
        <p className="mt-1 text-[13px] text-muted">Monday to Sunday. A dash means no footage that day, or not processed yet.</p>
      </div>
      <div className="overflow-x-auto border-t border-line">
        <table className="w-full min-w-[860px] text-sm">
          <thead>
            <tr className="bg-line-soft text-[13px] text-muted">
              <th scope="col" className="px-5 py-2.5 text-left font-semibold">Operator</th>
              {days.map((d) => <th key={d} scope="col" className="whitespace-nowrap px-3 py-2.5 text-right font-semibold">{longDay(d)}</th>)}
              <th scope="col" className="px-5 py-2.5 text-right font-semibold text-ink">Week total</th>
            </tr>
          </thead>
          <tbody>
            {list.map((o) => (
              <tr key={o.operatorId} className="border-b border-line-soft hover:bg-line-soft/70">
                <td className="whitespace-nowrap px-5 py-2.5 font-semibold">{o.name}</td>
                {days.map((d) => {
                  const h = hours.get(`${o.operatorId} ${d}`);
                  return <td key={d} className={cn('px-3 py-2.5 text-right font-mono', h === undefined && 'text-faint')}>{fmtNum(h, 1)}</td>;
                })}
                <td className="px-5 py-2.5 text-right font-mono font-bold">{fmtNum(o.approvedHours, 1)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-line-soft font-bold">
              <td className="px-5 py-3">Total</td>
              {days.map((d) => <td key={d} className="px-3 py-3 text-right font-mono">{fmtNum(dayTotal(d), 1)}</td>)}
              <td className="px-5 py-3 text-right font-mono">{fmtNum(list.reduce((s, o) => s + o.approvedHours, 0), 1)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </Card>
  );
}

// Everyone's totals for recent days or weeks; click one to open it.
function History({ data, selected, onPick }: { data: PerformanceResponse; selected: string; onPick: (date: string) => void }) {
  const weekly = data.view === 'week';
  const max = Math.max(1, ...data.history.map((h) => h.approvedHours));
  return (
    <Card className="overflow-hidden">
      <div className="px-5 pt-5 pb-4">
        <h2 className="text-[15px] font-bold">Approved hours by {weekly ? 'week' : 'day'}</h2>
        <p className="mt-1 text-[13px] text-muted">All operators, {weekly ? 'last 12 weeks, Monday to Sunday' : 'last 30 days with data'}. Click a {weekly ? 'week' : 'day'} to open it.</p>
      </div>
      <div className="overflow-x-auto border-t border-line">
        <table className="w-full min-w-[860px] text-sm">
          <thead>
            <tr className="bg-line-soft text-[13px] text-muted">
              <th scope="col" className="px-5 py-2.5 text-left font-semibold">{weekly ? 'Week' : 'Day'}</th>
              <th scope="col" className="w-[300px] px-3 py-2.5 text-left font-semibold">Approved h</th>
              <th scope="col" className="px-3 py-2.5 text-right font-semibold">Refused h</th>
              <th scope="col" className="px-3 py-2.5 text-right font-semibold">Waiting h</th>
              <th scope="col" className="px-3 py-2.5 text-right font-semibold">Recorded h</th>
              <th scope="col" className="px-3 py-2.5 text-right font-semibold">Yield</th>
              <th scope="col" className="px-5 py-2.5 text-right font-semibold">Approved h per camera</th>
              {weekly && <th scope="col" className="px-5 py-2.5 text-right font-semibold">Days with data</th>}
            </tr>
          </thead>
          <tbody>
            {data.history.map((h) => (
              <tr key={h.date} onClick={() => onPick(h.date)} className={cn('cursor-pointer border-b border-line-soft hover:bg-line-soft/70', h.date === selected && 'bg-accent-soft/60')}>
                <td className="whitespace-nowrap px-5 py-2.5 font-semibold">
                  <button type="button" aria-pressed={h.date === selected} onClick={(e) => { e.stopPropagation(); onPick(h.date); }} className="hover:text-accent hover:underline">
                    {longDay(h.date)}{weekly && ` to ${longDay(addDays(h.date, 6))}`}
                  </button>
                </td>
                <td className="px-3 py-2.5">
                  <div className="flex items-center gap-3">
                    <span className="w-16 text-right font-mono font-bold">{fmtNum(h.approvedHours, 1)}</span>
                    <span className="h-2 flex-1" aria-hidden="true">
                      <span className="block h-full rounded-r-full bg-accent" style={{ width: `${(h.approvedHours / max) * 100}%` }} />
                    </span>
                  </div>
                </td>
                <td className="px-3 py-2.5 text-right font-mono text-muted">{fmtNum(h.refusedHours, 1)}</td>
                <td className="px-3 py-2.5 text-right font-mono text-muted">{fmtNum(h.waitingHours, 1)}</td>
                <td className="px-3 py-2.5 text-right font-mono">{fmtNum(h.recordedHours, 1)}</td>
                <td className="px-3 py-2.5 text-right font-mono">{fmtPct(h.yield)}</td>
                <td className="px-5 py-2.5 text-right font-mono">{fmtNum(h.hoursPerCamera, 2)}</td>
                {weekly && <td className="px-5 py-2.5 text-right font-mono">{h.days} of 7</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

const managerName = (name: string | null) => name ?? NO_MANAGER;

// Hours per camera (with the target mark), yield, and hours: the same in both tables.
function RateCells({ row, target, scale }: { row: PerformanceFigures & { previous: PerformanceFigures | null }; target: number; scale: number }) {
  return (
    <>
      <td className="px-3 py-3 text-right font-mono font-bold">{fmtNum(row.approvedHours, 1)}</td>
      <td className="px-3 py-3">
        <div className="flex items-center gap-3">
          <span className="w-10 text-right font-mono">{fmtNum(row.hoursPerCamera, 2)}</span>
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
