import { Fragment, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { usePage } from '../lib/pageContext';
import { cn, downloadCsv, fmtNum, fmtPct, longDay } from '../lib/utils';
import KpiCard from '../components/KpiCard';
import ClipsViewer, { MiniClipBar, PlayButton, useClipBars } from '../components/ClipsViewer';
import { Card } from '../components/ui/card';
import type { OperatorMono, ShiftsResponse } from '../types';

// Same path as Rescaling's Data page: all days → one day's operators →
// one operator's monos → that mono's clips.
export default function Shifts() {
  const { refreshKey, registerExport } = usePage();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<ShiftsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<{ serial: string; day: string } | null>(null);
  const requested = params.get('day');
  const openOperator = params.get('operator');

  useEffect(() => {
    apiFetch<ShiftsResponse>(`/shifts${requested ? `?day=${requested}` : ''}`)
      .then((d) => { setData(d); setError(null); })
      .catch((e: Error) => setError(e.message));
  }, [requested, refreshKey]);

  useEffect(() => {
    if (!data) return;
    registerExport(() =>
      requested && data.day
        ? downloadCsv(
            `shifts-${data.day}.csv`,
            ['Day', 'Operator', 'Cameras', 'Shifts', 'Recorded h', 'Approved h', 'Refused h', 'Waiting h', 'Yield'],
            data.operators.map((o) => [o.day, o.name, o.cameras, o.shifts, o.recordedHours, o.approvedHours, o.refusedHours, o.waitingHours, o.yield])
          )
        : downloadCsv(
            'shifts-all-days.csv',
            ['Day', 'Shifts', 'Recorded h', 'Approved h', 'Refused h', 'Approved %'],
            data.days.map((d) => [d.day, d.shifts, d.recorded, d.approved, round1(d.recorded - d.approved), d.recorded ? Math.round((d.approved / d.recorded) * 100) : ''])
          )
    );
    return () => registerExport(null);
  }, [data, requested, registerExport]);

  if (error) return <Card className="p-10 text-center text-crit">{error}</Card>;
  if (!data) return <Spinner />;
  if (!data.day) return <Card className="p-10 text-center text-muted">No shift data yet. Rescaling processes shifts about 2 days late.</Card>;

  const goDay = (day: string | null) => setParams(day ? { day } : {}, { replace: false });
  const toggleOperator = (name: string) =>
    setParams((p) => {
      if (p.get('operator') === name) p.delete('operator');
      else p.set('operator', name);
      return p;
    }, { replace: true });

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3 border-b border-line pb-6">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[13px] text-muted">
          {requested ? <button type="button" onClick={() => goDay(null)} className="font-semibold text-accent hover:underline">All days</button> : <span className="font-semibold text-ink">All days</span>}
          {requested && <><ChevronRight size={13} aria-hidden="true" /><span className="font-semibold text-ink">{longDay(data.day)}</span></>}
        </nav>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[26px] font-bold tracking-tight">
              Shift Performance{requested && <> · <span className="font-mono text-[24px]">{data.day}</span></>}
            </h1>
            <p className="mt-1 text-[15px] text-muted">
              {requested
                ? 'Click an operator to see the monos they recorded with, then play any mono\'s clips.'
                : 'Recorded and approved footage per day. Click a day to see its operators. Rescaling processes shifts about 2 days late.'}
            </p>
          </div>
          {requested && (
            <label className="flex items-center gap-2 text-sm text-muted">
              Day
              <select
                value={data.day}
                onChange={(e) => goDay(e.target.value)}
                className="h-10 rounded-lg border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none focus:border-accent"
              >
                {data.days.map((d, i) => (
                  <option key={d.day} value={d.day}>{d.day}{i === 0 ? ' (Latest processed)' : ''}</option>
                ))}
              </select>
            </label>
          )}
        </div>
      </section>

      {requested ? (
        <DayView data={data} openOperator={openOperator} onToggle={toggleOperator} onPlay={(serial) => setPlaying({ serial, day: data.day! })} />
      ) : (
        <AllDays days={data.days} onPick={goDay} />
      )}

      {playing && <ClipsViewer serial={playing.serial} day={playing.day} onClose={() => setPlaying(null)} />}
    </div>
  );
}

const round1 = (n: number) => Math.round(n * 10) / 10;

function Spinner() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" />
    </div>
  );
}

function AllDays({ days, onPick }: { days: ShiftsResponse['days']; onPick: (day: string) => void }) {
  const maxRec = Math.max(1, ...days.map((d) => d.recorded));
  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="bg-line-soft text-[13px] text-muted">
              <th className="px-5 py-2.5 text-left font-semibold">Day</th>
              <th className="px-3 py-2.5 text-right font-semibold">Shifts</th>
              <th className="w-[260px] px-3 py-2.5 text-left font-semibold">Recorded</th>
              <th className="px-3 py-2.5 text-right font-semibold">Approved</th>
              <th className="px-3 py-2.5 text-right font-semibold">Refused</th>
              <th className="px-3 py-2.5 text-right font-semibold">Approved %</th>
              <th className="w-10 px-3" />
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.day} onClick={() => onPick(d.day)} className="cursor-pointer border-b border-line-soft hover:bg-line-soft/70">
                <td className="px-5 py-3">
                  <button type="button" onClick={(e) => { e.stopPropagation(); onPick(d.day); }} className="font-semibold hover:text-accent">
                    {longDay(d.day)}
                  </button>
                  <span className="ml-2 font-mono text-xs text-muted">{d.day}</span>
                </td>
                <td className="px-3 py-3 text-right font-mono">{fmtNum(d.shifts)}</td>
                <td className="px-3 py-3">
                  <div className="flex items-center gap-3">
                    <span className="w-20 text-right font-mono font-bold">{fmtNum(d.recorded, 1)} h</span>
                    <span className="flex h-1.5 flex-1 overflow-hidden rounded-full bg-line-soft" aria-hidden="true">
                      <span className="flex h-full" style={{ width: `${(d.recorded / maxRec) * 100}%` }}>
                        <span className="h-full bg-good" style={{ width: `${d.recorded ? (d.approved / d.recorded) * 100 : 0}%` }} />
                        <span className="h-full flex-1 bg-crit/60" />
                      </span>
                    </span>
                  </div>
                </td>
                <td className="px-3 py-3 text-right font-mono">{fmtNum(d.approved, 1)} h</td>
                <td className="px-3 py-3 text-right font-mono text-muted">{fmtNum(d.recorded - d.approved, 1)} h</td>
                <td className="px-3 py-3 text-right font-mono font-semibold">{fmtPct(d.recorded ? d.approved / d.recorded : null)}</td>
                <td className="px-3 py-3 text-faint"><ChevronRight size={16} aria-hidden="true" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function DayView({
  data, openOperator, onToggle, onPlay,
}: {
  data: ShiftsResponse;
  openOperator: string | null;
  onToggle: (name: string) => void;
  onPlay: (serial: string) => void;
}) {
  const day = data.day!;
  const ops = data.operators;
  const sum = (k: 'shifts' | 'recordedHours' | 'approvedHours' | 'refusedHours') => ops.reduce((s, o) => s + (o[k] ?? 0), 0);
  const recorded = sum('recordedHours');
  const approved = sum('approvedHours');
  const maxRec = Math.max(1, ...ops.map((o) => o.recordedHours ?? 0));

  return (
    <>
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Shifts" date={day} value={fmtNum(sum('shifts'))} footer={`${ops.length} operators`} />
        <KpiCard label="Recorded Hours" date={day} value={fmtNum(recorded, 1)} unit="h" footer={`${fmtNum(sum('refusedHours'), 1)} h refused`} />
        <KpiCard label="Approved Hours" date={day} value={fmtNum(approved, 1)} unit="h" footer={longDay(day)} />
        <KpiCard label="Yield" date={day} value={fmtPct(recorded ? approved / recorded : null)} footer="approved ÷ recorded" />
      </section>

      <Card>
        <div className="px-5 pt-5 pb-4">
          <h2 className="text-[15px] font-bold">Operators · {longDay(day)}</h2>
          <p className="mt-1 text-[13px] text-muted">Sorted by recorded hours. Click an operator to see their monos.</p>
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
              {ops.map((o) => {
                const open = openOperator === o.name;
                return (
                  <Fragment key={o.operatorId}>
                    <tr
                      onClick={() => onToggle(o.name)}
                      className={cn('cursor-pointer border-b border-line-soft hover:bg-line-soft/70', open && 'bg-accent-soft/60')}
                    >
                      <td className="px-5 py-3 font-semibold">
                        <button type="button" aria-expanded={open} onClick={(e) => { e.stopPropagation(); onToggle(o.name); }} className="inline-flex items-center gap-1.5 hover:text-accent">
                          {open ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
                          {o.name}
                        </button>
                      </td>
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
                    {open && (
                      <tr>
                        <td colSpan={7} className="border-b border-line bg-page px-5 py-3">
                          <OperatorMonos day={day} operator={o.name} onPlay={onPlay} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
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
    </>
  );
}

// One operator's monos on one day, each with a button to play its clips.
function OperatorMonos({ day, operator, onPlay }: { day: string; operator: string; onPlay: (serial: string) => void }) {
  const [monos, setMonos] = useState<OperatorMono[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMonos(null);
    setError(null);
    apiFetch<{ devices: OperatorMono[] }>(`/shifts/devices?day=${day}&operator=${encodeURIComponent(operator)}`)
      .then((r) => setMonos(r.devices))
      .catch((e: Error) => setError(e.message));
  }, [day, operator]);
  const bars = useClipBars(day, (monos ?? []).filter((m) => m.recordedHours).map((m) => m.device));

  if (error) return <p className="text-[13px] text-crit">{error}</p>;
  if (!monos) return <p className="text-[13px] text-muted">Loading monos…</p>;
  if (!monos.length) {
    return <p className="text-[13px] text-muted">No mono detail stored for this day. The dashboard keeps per-mono footage for the last 14 days.</p>;
  }
  return (
    <table className="w-full text-[13px]">
      <thead>
        <tr className="text-xs text-muted">
          <th className="py-1.5 pr-3 text-left font-semibold">Mono</th>
          <th className="px-3 py-1.5 text-right font-semibold">Shifts</th>
          <th className="px-3 py-1.5 text-right font-semibold">Recorded</th>
          <th className="px-3 py-1.5 text-right font-semibold">Approved</th>
          <th className="px-3 py-1.5 text-right font-semibold">Refused</th>
          <th className="px-3 py-1.5 text-right font-semibold">Yield</th>
          <th className="w-[34%] px-3 py-1.5 text-left font-semibold">
            Clips <span className="font-normal">(<span className="text-good">approved</span> · <span className="text-dup">not worn</span> · <span className="text-crit">bad video</span>)</span>
          </th>
          <th className="py-1.5 pl-3"><span className="sr-only">Play</span></th>
        </tr>
      </thead>
      <tbody>
        {monos.map((m) => {
          const y = m.recordedHours ? (m.approvedHours ?? 0) / m.recordedHours : null;
          return (
            <tr key={m.device} className="border-t border-line-soft">
              <td className="py-1.5 pr-3">
                <Link to={`/devices/${encodeURIComponent(m.device)}`} className="font-mono font-semibold hover:text-accent hover:underline">{m.device}</Link>
              </td>
              <td className="px-3 py-1.5 text-right font-mono">{m.shifts}</td>
              <td className="px-3 py-1.5 text-right font-mono font-semibold">{fmtNum(m.recordedHours, 1)} h</td>
              <td className="px-3 py-1.5 text-right font-mono text-good">{fmtNum(m.approvedHours, 1)} h</td>
              <td className="px-3 py-1.5 text-right font-mono text-crit">{fmtNum(m.refusedHours, 1)} h</td>
              <td className={cn('px-3 py-1.5 text-right font-mono font-semibold', y !== null && y < 0.5 && 'text-crit')}>{fmtPct(y)}</td>
              <td className="px-3 py-1.5">
                <MiniClipBar bar={bars?.[m.device]} loading={bars === null} serial={m.device} onClick={() => onPlay(m.device)} />
              </td>
              <td className="py-1.5 pl-3 text-right">
                <PlayButton disabled={!m.recordedHours} onClick={() => onPlay(m.device)} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
