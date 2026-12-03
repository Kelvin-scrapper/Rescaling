import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CameraOff, Clock, PhoneOff, Wrench } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { usePage } from '../lib/pageContext';
import { cn, downloadCsv, fmtNum, fmtPct, longDay, shortDay } from '../lib/utils';
import KpiCard from '../components/KpiCard';
import { Card } from '../components/ui/card';
import type { CamerasOut, CardUploads, EmptyDay, EmptySummary } from '../types';

const RANGES = [7, 14, 30];
type Tab = 'overdue' | 'empty' | 'cards' | 'return';

// Camera health: cameras not back, deployments that recorded nothing, and
// Rescaling's per-operator upload figures.
export default function Cameras() {
  const { refreshKey, registerExport } = usePage();
  const [params, setParams] = useSearchParams();
  const tab = (['overdue', 'empty', 'cards', 'return'].includes(params.get('tab') ?? '') ? params.get('tab') : 'overdue') as Tab;
  const [cards, setCards] = useState<CardUploads | null>(null);
  const range = RANGES.includes(Number(params.get('days'))) ? Number(params.get('days')) : 14;
  const [out, setOut] = useState<CamerasOut | null>(null);
  const [empty, setEmpty] = useState<EmptySummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const set = (k: string, v: string) => setParams((p) => { p.set(k, v); return p; }, { replace: true });

  useEffect(() => {
    Promise.all([apiFetch<CamerasOut>('/cameras/out'), apiFetch<EmptySummary>(`/cameras/empty?days=${range}`)])
      .then(([o, e]) => { setOut(o); setEmpty(e); setError(null); })
      .catch((e: Error) => setError(e.message));
  }, [range, refreshKey]);

  // Card states come live from Rescaling; load them for the tab count too.
  useEffect(() => {
    apiFetch<CardUploads>('/cameras/cards?days=30').then(setCards).catch(() => setCards(null));
  }, [refreshKey]);

  useEffect(() => {
    if (!out || !empty) return;
    registerExport(() => {
      if (tab === 'overdue') {
        downloadCsv('overdue-cameras.csv', ['Device', 'Operator', 'Last deployed', 'Days out', 'Last footage'],
          out.cameras.map((c) => [c.device, c.operator, c.lastDeployed, c.daysOut, c.lastFootage ?? 'none']));
      } else if (tab === 'cards' && cards) {
        downloadCsv('card-uploads-30d.csv', ['Day', 'Uploaded', 'Still uploading', 'Incomplete', 'Mismatch', 'Hours on problem cards'],
          cards.days.map((d) => [d.day, d.uploaded, d.uploading, d.incomplete, d.mismatch, d.problemRecordedHours]));
      } else if (tab === 'empty') {
        downloadCsv(`empty-deployments-${range}d.csv`, ['Operator', 'Deployments', 'Empty', 'Empty %'],
          empty.operators.map((o) => [o.name, o.deployments, o.empty, Math.round(o.rate * 1000) / 10]));
      } else {
        downloadCsv('camera-returns.csv', ['Operator', 'Awaiting upload', 'Median days waiting', 'Median days until upload', 'No later upload', 'Last heard', 'Out of touch'],
          out.operators.map((o) => [o.name, o.outNow, o.outMedianDays, o.backMedianDays, o.notBack, o.lastHeardAt ?? '', o.outOfTouch ? 'yes' : '']));
      }
    });
    return () => registerExport(null);
  }, [out, empty, cards, tab, range, registerExport]);

  if (error) return <Card className="p-10 text-center text-crit">{error}</Card>;
  if (!out || !empty) {
    return <div className="flex min-h-[50vh] items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" /></div>;
  }

  const processed = empty.days.filter((d) => !d.pending);
  const latest = processed[0];
  const emptyTotal = processed.reduce((s, d) => s + d.empty, 0);
  const loggedTotal = processed.reduce((s, d) => s + d.logged, 0);
  const outOfTouch = out.operators.filter((o) => o.outOfTouch).length;
  const longest = out.cameras.reduce((m, c) => Math.max(m, c.daysOut), 0);

  const TABS: { key: Tab; label: string; count: number; tone: string }[] = [
    { key: 'overdue', label: 'Overdue cameras', count: out.cameras.length, tone: 'text-crit' },
    { key: 'empty', label: 'Empty deployments', count: emptyTotal, tone: 'text-dup' },
    { key: 'cards', label: 'Stuck card uploads', count: cards ? cards.totals.stuckUploading + cards.totals.incomplete : 0, tone: 'text-crit' },
    { key: 'return', label: 'Uploads by operator', count: outOfTouch, tone: 'text-crit' },
  ];

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-6">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight">Camera health</h1>
          <p className="mt-1 text-[15px] text-muted">
            Cameras that haven't come back, and deployments that recorded nothing. Footage processed through{' '}
            <span className="font-mono font-semibold text-ink">{out.processedThrough ?? '—'}</span> (Rescaling runs ~2 days behind).
          </p>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Overdue cameras"
          value={<span className={out.cameras.length ? 'text-crit' : 'text-good'}>{fmtNum(out.cameras.length)}</span>}
          footer={out.cameras.length ? `longest out ${longest} days` : 'all cameras accounted for'}
        />
        <KpiCard
          label="Empty deployments"
          date={latest?.day}
          value={<span className={latest?.empty ? 'text-dup' : 'text-good'}>{fmtNum(latest?.empty)}</span>}
          unit={latest ? `of ${fmtNum(latest.logged)} · ${fmtPct(latest.logged ? latest.empty / latest.logged : null)}` : undefined}
          footer={`${fmtNum(emptyTotal)} in ${processed.length} processed days · ${fmtPct(loggedTotal ? emptyTotal / loggedTotal : null)}`}
        />
        <KpiCard
          label="Likely faulty cameras"
          value={<span className={empty.devices.length ? 'text-dup' : 'text-good'}>{fmtNum(empty.devices.length)}</span>}
          footer="empty on 2+ days"
        />
        <KpiCard
          label="Operators out of touch"
          value={<span className={outOfTouch ? 'text-crit' : 'text-good'}>{fmtNum(outOfTouch)}</span>}
          footer="no contact from their phone"
        />
      </section>

      <div role="tablist" aria-label="Camera health" className="flex flex-wrap gap-1 self-start rounded-xl bg-line-soft p-1">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => set('tab', t.key)}
            className={cn('inline-flex h-9 items-center gap-2 rounded-lg px-4 text-sm font-semibold', tab === t.key ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}
          >
            {t.label}
            <span className={cn('font-mono text-xs', t.count ? t.tone : 'text-faint')}>{t.count}</span>
          </button>
        ))}
      </div>

      {tab === 'overdue' && <Overdue data={out} />}
      {tab === 'empty' && <Empty data={empty} range={range} onRange={(r) => set('days', String(r))} />}
      {tab === 'cards' && <CardsTab data={cards} />}
      {tab === 'return' && <Returns data={out} />}
    </div>
  );
}

// ---------- Overdue cameras ----------
function Overdue({ data }: { data: CamerasOut }) {
  const max = Math.max(1, ...data.cameras.map((c) => c.daysOut));
  return (
    <Card className="overflow-hidden">
      <div className="px-5 pt-5 pb-4">
        <h2 className="inline-flex items-center gap-2 text-[15px] font-bold"><CameraOff size={17} className="text-crit" aria-hidden="true" /> Overdue cameras</h2>
        <p className="mt-1 text-[13px] text-muted">
          The camera's latest handover is on a processed day, and no footage has arrived since. It may still be in the field, lost, or its card was never uploaded.
        </p>
      </div>
      <div className="overflow-x-auto border-t border-line">
        <table className="w-full min-w-[760px] border-separate border-spacing-0 text-sm">
          <thead>
            <tr className="text-[13px] text-muted">
              <th className="border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Device</th>
              <th className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Last handed out by</th>
              <th className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Last deployed</th>
              <th className="w-[240px] border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Days out</th>
              <th className="border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Last footage</th>
            </tr>
          </thead>
          <tbody>
            {data.cameras.map((c) => (
              <tr key={c.device} className={c.daysOut >= 7 ? 'bg-crit-soft/60' : ''}>
                <td className="border-b border-line-soft px-5 py-2.5">
                  <Link to={`/devices/${encodeURIComponent(c.device)}`} className="font-mono text-[13px] font-semibold hover:text-accent hover:underline">{c.device}</Link>
                </td>
                <td className="border-b border-line-soft px-3 py-2.5">
                  <Link to={`/operators/${encodeURIComponent(c.operatorId)}?days=30`} className="font-semibold hover:text-accent hover:underline">{c.operator}</Link>
                </td>
                <td className="border-b border-line-soft px-3 py-2.5 font-mono text-[13px]">{c.lastDeployed} <span className="text-muted">{c.time}</span></td>
                <td className="border-b border-line-soft px-3 py-2.5">
                  <div className="flex items-center gap-3">
                    <span className={cn('w-10 text-right font-mono font-bold', c.daysOut >= 7 ? 'text-crit' : 'text-dup')}>{c.daysOut}d</span>
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-line-soft" aria-hidden="true">
                      <span className={cn('block h-full rounded-full', c.daysOut >= 7 ? 'bg-crit' : 'bg-shared')} style={{ width: `${(c.daysOut / max) * 100}%` }} />
                    </span>
                  </div>
                </td>
                <td className="border-b border-line-soft px-5 py-2.5 font-mono text-[13px]">
                  {c.lastFootage ?? <span className="font-sans text-crit">None since {data.footageFrom}</span>}
                </td>
              </tr>
            ))}
            {data.cameras.length === 0 && <tr><td colSpan={5} className="py-10 text-center text-good">No overdue cameras.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="px-5 py-3 text-xs text-muted">
        Cameras handed out after {data.processedThrough ?? 'the last processed day'} aren't listed yet: their footage hasn't been processed. Tracking starts {data.footageFrom ?? 'at the first footage sync'}.
      </p>
    </Card>
  );
}

// ---------- Empty deployments ----------
function Empty({ data, range, onRange }: { data: EmptySummary; range: number; onRange: (r: number) => void }) {
  const processedDays = data.days.filter((d) => !d.pending);
  const [day, setDay] = useState<string | null>(processedDays[0]?.day ?? null);
  const [list, setList] = useState<EmptyDay | null>(null);

  useEffect(() => {
    if (!day) return;
    setList(null);
    apiFetch<EmptyDay>(`/cameras/empty/${day}`).then(setList).catch(() => setList(null));
  }, [day]);

  const maxRate = Math.max(0.01, ...processedDays.map((d) => (d.logged ? d.empty / d.logged : 0)));
  const ops = data.operators.filter((o) => o.empty > 0);
  const maxOp = Math.max(0.01, ...ops.map((o) => o.rate));

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5 pb-4">
          <div>
            <h2 className="text-[15px] font-bold">Empty deployments by day</h2>
            <p className="mt-1 text-[13px] text-muted">A deployment is empty when its camera recorded {data.minHours} h or less that day. Click a day to see them.</p>
          </div>
          <div role="radiogroup" aria-label="Number of days" className="flex items-center gap-0.5 rounded-lg bg-line-soft p-1">
            {RANGES.map((r) => (
              <button key={r} type="button" role="radio" aria-checked={r === range} onClick={() => onRange(r)}
                className={cn('h-8 rounded-md px-3 text-[13px] font-semibold', r === range ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}>
                {r} days
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto px-5 pb-5">
          <div className="flex min-w-max items-end gap-1.5">
            {[...data.days].reverse().map((d) => {
              const rate = d.logged ? d.empty / d.logged : 0;
              const isSel = d.day === day;
              return (
                <button
                  key={d.day}
                  type="button"
                  disabled={d.pending}
                  onClick={() => setDay(d.day)}
                  aria-pressed={isSel}
                  title={d.pending ? `${d.day}: footage not processed yet` : `${d.day}: ${d.empty} of ${d.logged} empty (${Math.round(rate * 100)}%)`}
                  className={cn('flex w-[64px] shrink-0 flex-col items-center gap-1.5 rounded-xl border px-1 py-2',
                    isSel ? 'border-accent bg-accent-soft' : d.pending ? 'border-dashed border-line bg-surface' : 'border-line bg-surface hover:border-faint')}
                >
                  <span className="font-mono text-xs font-semibold">{shortDay(d.day)}</span>
                  <span className="flex h-16 w-6 items-end overflow-hidden rounded bg-line-soft" aria-hidden="true">
                    {!d.pending && <span className="w-full rounded bg-shared" style={{ height: `${(rate / maxRate) * 100}%` }} />}
                  </span>
                  {d.pending ? (
                    <span className="text-[11px] font-semibold text-muted">pending</span>
                  ) : (
                    <>
                      <span className="font-mono text-[13px] font-bold text-dup">{d.empty}</span>
                      <span className="font-mono text-[11px] text-muted">{Math.round(rate * 100)}%</span>
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </Card>

      {day && (
        <Card className="overflow-hidden">
          <div className="px-5 pt-5 pb-4">
            <h2 className="text-[15px] font-bold">Empty on {longDay(day)} <span className="font-mono text-[13px] text-muted">{day}</span></h2>
            <p className="mt-1 text-[13px] text-muted">{list ? `${list.rows.length} deployments with no footage` : 'Loading…'}</p>
          </div>
          <div className="max-h-[480px] overflow-auto border-t border-line">
            <table className="w-full min-w-[640px] border-separate border-spacing-0 text-sm">
              <thead className="sticky top-0">
                <tr className="text-[13px] text-muted">
                  <th className="border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Operator</th>
                  <th className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Time</th>
                  <th className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Device</th>
                  <th className="border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Last footage before</th>
                </tr>
              </thead>
              <tbody>
                {list?.rows.map((r) => (
                  <tr key={r.id} className="hover:bg-line-soft/60">
                    <td className="border-b border-line-soft px-5 py-2">
                      <Link to={`/operators/${encodeURIComponent(r.operatorId)}?day=${day}&days=14`} className="font-semibold hover:text-accent hover:underline">{r.operator}</Link>
                    </td>
                    <td className="border-b border-line-soft px-3 py-2 font-mono text-[13px]">{r.time}</td>
                    <td className="border-b border-line-soft px-3 py-2">
                      <Link to={`/devices/${encodeURIComponent(r.device)}`} className="font-mono text-[13px] font-semibold hover:text-accent hover:underline">{r.device}</Link>
                    </td>
                    <td className="border-b border-line-soft px-5 py-2 font-mono text-[13px]">{r.lastFootageBefore ?? <span className="font-sans text-crit">none on record</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card className="overflow-hidden">
          <div className="px-5 pt-5 pb-4">
            <h2 className="text-[15px] font-bold">By operator</h2>
            <p className="mt-1 text-[13px] text-muted">Processed days in the last {data.rangeDays} days, most empty first.</p>
          </div>
          <div className="max-h-[520px] overflow-auto border-t border-line">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead className="sticky top-0">
                <tr className="text-[13px] text-muted">
                  <th className="border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Operator</th>
                  <th className="border-b border-line bg-line-soft px-3 py-2.5 text-right font-semibold">Empty</th>
                  <th className="w-[180px] border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Share</th>
                </tr>
              </thead>
              <tbody>
                {ops.map((o) => (
                  <tr key={o.id}>
                    <td className="border-b border-line-soft px-5 py-2">
                      <Link to={`/operators/${encodeURIComponent(o.id)}?days=${data.rangeDays}`} className="font-semibold hover:text-accent hover:underline">{o.name}</Link>
                    </td>
                    <td className="border-b border-line-soft px-3 py-2 text-right font-mono text-[13px]"><b>{o.empty}</b> <span className="text-muted">/ {o.deployments}</span></td>
                    <td className="border-b border-line-soft px-5 py-2">
                      <div className="flex items-center gap-2">
                        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-line-soft" aria-hidden="true">
                          <span className={cn('block h-full rounded-full', o.rate >= 0.1 ? 'bg-crit' : 'bg-shared')} style={{ width: `${(o.rate / maxOp) * 100}%` }} />
                        </span>
                        <span className={cn('w-10 text-right font-mono text-xs font-semibold', o.rate >= 0.1 && 'text-crit')}>{fmtPct(o.rate)}</span>
                      </div>
                    </td>
                  </tr>
                ))}
                {ops.length === 0 && <tr><td colSpan={3} className="py-8 text-center text-good">No empty deployments.</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>

        <Card className="overflow-hidden">
          <div className="px-5 pt-5 pb-4">
            <h2 className="inline-flex items-center gap-2 text-[15px] font-bold"><Wrench size={16} className="text-dup" aria-hidden="true" /> Likely faulty cameras</h2>
            <p className="mt-1 text-[13px] text-muted">Came back empty on 2 or more days, whoever deployed them.</p>
          </div>
          <div className="max-h-[520px] overflow-auto border-t border-line">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead className="sticky top-0">
                <tr className="text-[13px] text-muted">
                  <th className="border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Device</th>
                  <th className="border-b border-line bg-line-soft px-3 py-2.5 text-right font-semibold">Empty days</th>
                  <th className="border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Deployed by</th>
                </tr>
              </thead>
              <tbody>
                {data.devices.map((d) => (
                  <tr key={d.device} className={d.emptyDays / d.daysOut >= 0.5 ? 'bg-shared-soft' : ''}>
                    <td className="border-b border-line-soft px-5 py-2">
                      <Link to={`/devices/${encodeURIComponent(d.device)}`} className="font-mono text-[13px] font-semibold hover:text-accent hover:underline">{d.device}</Link>
                    </td>
                    <td className="border-b border-line-soft px-3 py-2 text-right font-mono text-[13px]"><b className="text-dup">{d.emptyDays}</b> <span className="text-muted">of {d.daysOut}</span></td>
                    <td className="border-b border-line-soft px-5 py-2 text-[13px] text-muted">{d.operators.join(', ')}</td>
                  </tr>
                ))}
                {data.devices.length === 0 && <tr><td colSpan={3} className="py-8 text-center text-good">None.</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
}

// ---------- Stuck SD-card uploads ----------
function CardsTab({ data }: { data: CardUploads | null }) {
  if (!data) {
    return <Card className="p-10 text-center text-muted">Loading card uploads from Rescaling…</Card>;
  }
  const t = data.totals;
  const problemDays = data.days.filter((d) => d.uploading || d.incomplete || d.mismatch);
  const maxProblem = Math.max(1, ...problemDays.map((d) => d.uploading + d.incomplete + d.mismatch));

  return (
    <div className="flex flex-col gap-6">
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Still uploading"
          value={<span className={t.stuckUploading ? 'text-crit' : 'text-good'}>{fmtNum(t.uploading)}</span>}
          footer={t.stuckUploading ? `${t.stuckUploading} for a day or more` : 'none stuck'}
        />
        <KpiCard
          label="Incomplete uploads"
          date={`${data.rangeDays}d`}
          value={<span className={t.incomplete ? 'text-crit' : 'text-good'}>{fmtNum(t.incomplete)}</span>}
          footer="upload started, not all files arrived"
        />
        <KpiCard
          label="Mismatched cards"
          date={`${data.rangeDays}d`}
          value={<span className={t.mismatch ? 'text-dup' : 'text-good'}>{fmtNum(t.mismatch)}</span>}
          footer="card doesn't match its handover"
        />
        <KpiCard
          label="Footage on problem cards"
          date={`${data.rangeDays}d`}
          value={fmtNum(t.problemRecordedHours, 0)}
          unit="h"
          footer={`${fmtNum(t.uploaded)} cards uploaded fine`}
        />
      </section>

      <Card className="overflow-hidden">
        <div className="px-5 pt-5 pb-4">
          <h2 className="text-[15px] font-bold">Problem cards by day</h2>
          <p className="mt-1 text-[13px] text-muted">
            Days in the last {data.rangeDays} with cards still uploading, incomplete or mismatched. A card still uploading a day or more later is likely stuck: the operator should re-insert it or retry the upload.
          </p>
        </div>
        <div className="overflow-x-auto border-t border-line">
          <table className="w-full min-w-[820px] border-separate border-spacing-0 text-sm">
            <thead>
              <tr className="text-[13px] text-muted">
                <th className="border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Recorded day</th>
                <th className="border-b border-line bg-line-soft px-3 py-2.5 text-right font-semibold">Still uploading</th>
                <th className="border-b border-line bg-line-soft px-3 py-2.5 text-right font-semibold">Incomplete</th>
                <th className="border-b border-line bg-line-soft px-3 py-2.5 text-right font-semibold">Mismatch</th>
                <th className="w-[200px] border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Problem cards</th>
                <th className="border-b border-line bg-line-soft px-3 py-2.5 text-right font-semibold">Hours on them</th>
                <th className="border-b border-line bg-line-soft px-5 py-2.5 text-right font-semibold">Uploaded fine</th>
              </tr>
            </thead>
            <tbody>
              {problemDays.map((d) => {
                const stuck = d.uploading > 0 && d.ageDays >= 1;
                const n = d.uploading + d.incomplete + d.mismatch;
                return (
                  <tr key={d.day} className={stuck ? 'bg-crit-soft/60' : ''}>
                    <td className="border-b border-line-soft px-5 py-2.5">
                      <span className="font-mono text-[13px] font-semibold">{d.day}</span>
                      <span className="ml-2 text-xs text-muted">{d.ageDays === 0 ? 'today' : `${d.ageDays}d ago`}</span>
                    </td>
                    <td className={cn('border-b border-line-soft px-3 py-2.5 text-right font-mono', stuck && 'font-bold text-crit')}>
                      {d.uploading || <span className="text-faint">—</span>}
                      {stuck && <span className="ml-1 font-sans text-xs font-semibold">stuck</span>}
                    </td>
                    <td className={cn('border-b border-line-soft px-3 py-2.5 text-right font-mono', d.incomplete > 0 && 'font-bold text-crit')}>{d.incomplete || <span className="text-faint">—</span>}</td>
                    <td className={cn('border-b border-line-soft px-3 py-2.5 text-right font-mono', d.mismatch > 0 && 'font-bold text-dup')}>{d.mismatch || <span className="text-faint">—</span>}</td>
                    <td className="border-b border-line-soft px-3 py-2.5">
                      <span className="flex h-2 overflow-hidden rounded-full bg-line-soft" aria-hidden="true" style={{ width: `${(n / maxProblem) * 100}%`, minWidth: 6 }}>
                        <span className="h-full bg-crit" style={{ width: `${((d.uploading + d.incomplete) / n) * 100}%` }} />
                        <span className="h-full flex-1 bg-shared" />
                      </span>
                    </td>
                    <td className="border-b border-line-soft px-3 py-2.5 text-right font-mono text-[13px]">{fmtNum(d.problemRecordedHours, 1)}</td>
                    <td className="border-b border-line-soft px-5 py-2.5 text-right font-mono text-[13px] text-muted">{fmtNum(d.uploaded)}</td>
                  </tr>
                );
              })}
              {problemDays.length === 0 && <tr><td colSpan={7} className="py-10 text-center text-good">No stuck or failed card uploads.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="flex items-start gap-1.5 px-5 py-3 text-xs text-muted">
          <AlertTriangle size={13} className="mt-px shrink-0" aria-hidden="true" />
          Rescaling shows these as team totals only. Seeing which operator or device each card belongs to needs Rescaling's pay-view permission ("staff:pay.read") on the account this dashboard syncs with.
        </p>
      </Card>
    </div>
  );
}

// ---------- Rescaling's per-operator upload figures ----------
function Returns({ data }: { data: CamerasOut }) {
  return (
    <Card className="overflow-hidden">
      <div className="px-5 pt-5 pb-4">
        <h2 className="text-[15px] font-bold">Uploads by operator</h2>
        <p className="mt-1 text-[13px] text-muted">Rescaling's own figures since the team started: cameras still awaiting upload, how fast cards come back, and phone contact.</p>
      </div>
      <div className="overflow-x-auto border-t border-line">
        <table className="w-full min-w-[860px] border-separate border-spacing-0 text-sm">
          <thead>
            <tr className="text-[13px] text-muted">
              <th className="border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Operator</th>
              <th className="border-b border-line bg-line-soft px-3 py-2.5 text-right font-semibold">Awaiting upload</th>
              <th className="border-b border-line bg-line-soft px-3 py-2.5 text-right font-semibold">Median days waiting</th>
              <th className="border-b border-line bg-line-soft px-3 py-2.5 text-right font-semibold">Median days until upload</th>
              <th className="border-b border-line bg-line-soft px-3 py-2.5 text-right font-semibold">No later upload</th>
              <th className="border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Phone</th>
            </tr>
          </thead>
          <tbody>
            {data.operators.map((o) => (
              <tr key={o.id} className={o.outOfTouch ? 'bg-crit-soft/50' : ''}>
                <td className="border-b border-line-soft px-5 py-2.5">
                  <Link to={`/operators/${encodeURIComponent(o.id)}?days=30`} className="font-semibold hover:text-accent hover:underline">{o.name}</Link>
                  {o.reportsTo && <div className="text-xs text-muted">reports to {o.reportsTo}</div>}
                </td>
                <td className="border-b border-line-soft px-3 py-2.5 text-right font-mono font-bold">{fmtNum(o.outNow)}</td>
                <td className={cn('border-b border-line-soft px-3 py-2.5 text-right font-mono', (o.outMedianDays ?? 0) >= 2 && 'font-bold text-crit')}>{fmtNum(o.outMedianDays, 1)}</td>
                <td className={cn('border-b border-line-soft px-3 py-2.5 text-right font-mono', (o.backMedianDays ?? 0) >= 2 && 'font-bold text-dup')}>{fmtNum(o.backMedianDays, 1)}</td>
                <td className="border-b border-line-soft px-3 py-2.5 text-right font-mono">{fmtNum(o.notBack)} <span className="text-xs text-muted">/ {fmtNum(o.handovers)}</span></td>
                <td className="border-b border-line-soft px-5 py-2.5 text-[13px]">
                  {o.outOfTouch ? (
                    <span className="inline-flex items-center gap-1.5 font-semibold text-crit"><PhoneOff size={14} aria-hidden="true" /> Nothing for {o.daysSinceHeard ?? '?'} day{o.daysSinceHeard === 1 ? '' : 's'}</span>
                  ) : o.lastHeardAt ? (
                    <span className="inline-flex items-center gap-1.5 text-muted"><Clock size={14} aria-hidden="true" /> {o.daysSinceHeard === 0 ? 'today' : `${o.daysSinceHeard}d ago`}</span>
                  ) : (
                    <span className="text-faint">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="flex items-center gap-1.5 px-5 py-3 text-xs text-muted">
        <AlertTriangle size={13} aria-hidden="true" /> "No later upload" counts handovers whose card never came back afterwards.
      </p>
    </Card>
  );
}
