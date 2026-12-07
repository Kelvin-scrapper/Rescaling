import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, ArrowLeftRight, ChevronDown, ChevronRight, Download, Search } from 'lucide-react';
import { Card } from './ui/card';
import { Button } from './ui/button';
import { cn, downloadCsv, fmtNum, longDay } from '../lib/utils';
import type { DaySummary, OperatorSummary } from '../types';

type Filter = 'all' | 'flagged' | 'duplicates' | 'shared';

const isDup = (o: OperatorSummary) => o.duplicates.length > 0;
const isShared = (o: OperatorSummary) => o.shared.length > 0;
const matches = (o: OperatorSummary, f: Filter) =>
  f === 'all' || (f === 'flagged' && (isDup(o) || isShared(o))) || (f === 'duplicates' && isDup(o)) || (f === 'shared' && isShared(o));

// Day > Operator table (like the sheet): each day's operators A–Z with devices
// deployed (each device once), duplicates and shared devices, then a day total row.
export default function OperatorsByDay({
  summaries,
  selectedDay,
  onOpen,
  id,
}: {
  summaries: DaySummary[];
  selectedDay: string | null;
  onOpen: (op: OperatorSummary, day: string) => void;
  id?: string;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(summaries.slice(0, 2).map((s) => s.day)));

  // Picking a day elsewhere on the page opens it here too.
  useEffect(() => {
    if (selectedDay) setExpanded((e) => (e.has(selectedDay) ? e : new Set(e).add(selectedDay)));
  }, [selectedDay]);

  const all = summaries.flatMap((s) => s.operators);
  const counts = {
    all: all.length,
    flagged: all.filter((o) => isDup(o) || isShared(o)).length,
    duplicates: all.filter(isDup).length,
    shared: all.filter(isShared).length,
  };
  const grand = summaries.reduce((sum, s) => sum + s.operators.reduce((a, o) => a + o.devices, 0), 0);
  const max = Math.max(1, ...all.map((o) => o.devices));

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return summaries
      .map((s) => ({
        s,
        rows: [...s.operators]
          .filter((o) => matches(o, filter) && (!q || o.name.toLowerCase().includes(q)))
          .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase())),
      }))
      .filter((g) => g.rows.length > 0 || (filter === 'all' && !q));
  }, [summaries, query, filter]);

  // Searching or filtering shows every matching day opened up.
  const narrowing = filter !== 'all' || query.trim() !== '';
  const isOpen = (day: string) => narrowing || expanded.has(day);
  const toggle = (day: string) =>
    setExpanded((e) => {
      const next = new Set(e);
      if (next.has(day)) next.delete(day);
      else next.add(day);
      return next;
    });
  const allOpen = summaries.every((s) => expanded.has(s.day));

  const exportCsv = () =>
    downloadCsv(
      `operators-by-day-${summaries[summaries.length - 1]?.day}_to_${summaries[0]?.day}.csv`,
      ['Day', 'Operator', 'Devices deployed', 'Handovers incl. repeats', 'Duplicates', 'Shared devices'],
      summaries.flatMap((s) => [
        ...[...s.operators]
          .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
          .map((o) => [
            s.day,
            o.name,
            o.devices,
            o.raw,
            o.duplicates.map((d) => `${d.device} (x${d.times})`).join('; '),
            o.shared.map((x) => `${x.device} (with ${x.with.join(', ')})`).join('; '),
          ]),
        [`${s.day} Total`, '', s.operators.reduce((a, o) => a + o.devices, 0), '', s.duplicatePairs || '', sharedCount(s) ? `${sharedCount(s)} shared device(s)` : ''],
      ])
    );

  const FILTERS: { key: Filter; label: string; tone?: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'flagged', label: 'Flagged' },
    { key: 'duplicates', label: 'Duplicates', tone: 'text-crit' },
    { key: 'shared', label: 'Shared', tone: 'text-dup' },
  ];

  return (
    <Card id={id} className="scroll-mt-24">
      <div className="flex flex-wrap items-start justify-between gap-4 px-5 pt-5 pb-4">
        <div>
          <h2 className="text-[15px] font-bold">Operators by Day</h2>
          <p className="mt-1 text-[13px] text-muted">
            {summaries.length} days · <span className="font-mono font-semibold text-ink">{fmtNum(grand)}</span> devices ·{' '}
            <span className={counts.flagged ? 'font-semibold text-crit' : 'font-semibold text-good'}>
              {counts.flagged ? `${counts.flagged} flagged operator-days` : 'no flags'}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative">
            <span className="sr-only">Search operator</span>
            <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint" aria-hidden="true" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search operator"
              className="h-9 w-48 rounded-lg border border-line bg-page pr-3 pl-9 text-sm outline-none focus:border-accent focus:bg-surface"
            />
          </label>
          <div role="tablist" aria-label="Filter operators" className="flex items-center gap-0.5 rounded-lg bg-line-soft p-1">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={filter === f.key}
                onClick={() => setFilter(f.key)}
                disabled={f.key !== 'all' && counts[f.key] === 0}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[13px] font-semibold transition-colors disabled:opacity-40',
                  filter === f.key ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'
                )}
              >
                {f.label}
                <span className={cn('font-mono text-[11px]', filter === f.key ? f.tone ?? 'text-muted' : 'text-faint')}>{counts[f.key]}</span>
              </button>
            ))}
          </div>
          {!narrowing && (
            <Button
              className="h-9 px-3"
              onClick={() => setExpanded(allOpen ? new Set() : new Set(summaries.map((s) => s.day)))}
            >
              {allOpen ? 'Collapse all' : 'Expand all'}
            </Button>
          )}
          <Button className="h-9 px-3" onClick={exportCsv}>
            <Download size={15} aria-hidden="true" /> CSV
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto border-t border-line">
        <table className="w-full min-w-[860px] border-separate border-spacing-0 text-sm">
          <thead>
            <tr className="text-[13px] text-muted">
              <th className="w-[180px] whitespace-nowrap border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Day</th>
              <th className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Operator</th>
              <th className="w-[200px] border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Devices deployed</th>
              <th className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Duplicates</th>
              <th className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Shared devices</th>
            </tr>
          </thead>
          <tbody>
            {groups.map(({ s, rows }) => {
              const open = isOpen(s.day);
              const dayDevices = s.operators.reduce((a, o) => a + o.devices, 0);
              const dayFlags = s.operators.filter((o) => isDup(o) || isShared(o)).length;
              const shared = sharedCount(s);
              return (
                <Fragment key={s.day}>
                  {open &&
                    rows.map((o, i) => {
                      const dup = isDup(o), sh = isShared(o);
                      return (
                        <tr
                          key={o.id}
                          tabIndex={0}
                          onClick={() => onOpen(o, s.day)}
                          onKeyDown={(e) => e.key === 'Enter' && onOpen(o, s.day)}
                          className={cn(
                            'group cursor-pointer',
                            dup ? 'bg-crit-soft/70' : sh ? 'bg-shared-soft' : 'hover:bg-line-soft/60'
                          )}
                        >
                          {i === 0 && (
                            <th
                              scope="rowgroup"
                              rowSpan={rows.length}
                              className={cn(
                                'border-b border-line bg-surface px-5 py-2.5 text-left align-top font-normal',
                                s.day === selectedDay && 'bg-accent-soft/50'
                              )}
                            >
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); toggle(s.day); }}
                                disabled={narrowing}
                                aria-expanded={open}
                                className="sticky top-20 flex items-start gap-1.5 text-left"
                              >
                                {!narrowing && <ChevronDown size={16} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />}
                                <span>
                                  <span className="block font-mono text-[13px] font-semibold">{s.day}</span>
                                  <span className="block text-xs text-muted">{longDay(s.day).split(' ')[0]}</span>
                                </span>
                              </button>
                            </th>
                          )}
                          <td className={cn('border-b border-line-soft px-3 py-2', (dup || sh) && 'shadow-[inset_3px_0_0_var(--flag)]')}
                              style={{ ['--flag' as string]: dup ? 'var(--color-crit)' : 'var(--color-shared)' }}>
                            <span className={cn((dup || sh) ? 'font-bold' : 'font-medium')}>{o.name}</span>
                          </td>
                          <td className="border-b border-line-soft px-3 py-2">
                            <div className="flex items-center gap-3">
                              <span className="w-8 text-right font-mono font-bold">{o.devices}</span>
                              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-line-soft">
                                <span className="block h-full rounded-full bg-heat-3" style={{ width: `${(o.devices / max) * 100}%` }} />
                              </span>
                            </div>
                          </td>
                          <td className="border-b border-line-soft px-3 py-2">
                            {dup ? (
                              <div className="flex flex-wrap gap-1.5">
                                {o.duplicates.map((d) => (
                                  <Chip key={d.device} tone="crit" icon={<AlertTriangle size={12} />}>
                                    <span className="text-ink">{d.device}</span> <b>×{d.times}</b>
                                  </Chip>
                                ))}
                              </div>
                            ) : (
                              <span className="text-faint">—</span>
                            )}
                          </td>
                          <td className="border-b border-line-soft px-3 py-2">
                            {sh ? (
                              <div className="flex flex-wrap gap-1.5">
                                {o.shared.map((x) => (
                                  <Chip key={x.device} tone="shared" icon={<ArrowLeftRight size={12} />}>
                                    <span className="text-ink">{x.device}</span>
                                    <span className="font-sans font-semibold">with {x.with.join(', ')}</span>
                                  </Chip>
                                ))}
                              </div>
                            ) : (
                              <span className="text-faint">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}

                  {/* Day total (also the collapsed view of a day) */}
                  <tr className="bg-line-soft">
                    <th scope="row" className="whitespace-nowrap border-b border-line px-5 py-2.5 text-left">
                      {open ? (
                        <span className="font-mono text-[13px] font-bold">{s.day} Total</span>
                      ) : (
                        <button type="button" onClick={() => toggle(s.day)} aria-expanded={false} className="flex items-center gap-1.5 text-left">
                          <ChevronRight size={16} className="shrink-0 text-muted" aria-hidden="true" />
                          <span className="font-mono text-[13px] font-bold">{s.day}</span>
                          <span className="text-xs font-normal text-muted">{longDay(s.day).split(' ')[0]}</span>
                        </button>
                      )}
                    </th>
                    <td className="border-b border-line px-3 py-2.5 text-[13px] text-muted">
                      {s.operators.length} operators
                      {!open && dayFlags > 0 && <span className="ml-2 font-semibold text-crit">· {dayFlags} flagged</span>}
                    </td>
                    <td className="border-b border-line px-3 py-2.5">
                      <span className="inline-block w-8 text-right font-mono font-bold">{fmtNum(dayDevices)}</span>
                    </td>
                    <td className="border-b border-line px-3 py-2.5 text-[13px] font-semibold">
                      {s.duplicatePairs ? <span className="text-crit">{s.duplicatePairs} duplicate{s.duplicatePairs > 1 ? 's' : ''}</span> : <span className="text-faint">—</span>}
                    </td>
                    <td className="border-b border-line px-3 py-2.5 text-[13px] font-semibold">
                      {shared ? <span className="text-dup">{shared} shared device{shared > 1 ? 's' : ''}</span> : <span className="text-faint">—</span>}
                      {!s.complete && (
                        <span className="ml-2 font-normal text-muted" title="Rows the dashboard stored / handovers Rescaling counts. Every handover is kept once synced; missing ones dropped off Rescaling's list (newest 500 a day) before a sync saw them.">
                          · log {fmtNum(s.logged)}/{fmtNum(s.total)}
                        </span>
                      )}
                    </td>
                  </tr>
                </Fragment>
              );
            })}
            {groups.length === 0 && (
              <tr><td colSpan={5} className="py-10 text-center text-muted">No operators match.</td></tr>
            )}
          </tbody>
          {!narrowing && (
            <tfoot>
              <tr>
                <th scope="row" className="px-5 py-3 text-left text-[13px] font-bold">Grand Total</th>
                <td />
                <td className="px-3 py-3"><span className="inline-block w-8 text-right font-mono font-bold">{fmtNum(grand)}</span></td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <p className="px-5 py-3 text-xs text-muted">
        Devices deployed counts each device once per operator per day. Click an operator to see their handovers.
      </p>
    </Card>
  );
}

function sharedCount(s: DaySummary) {
  return new Set(s.operators.flatMap((o) => o.shared.map((x) => x.device))).size;
}

function Chip({ tone, icon, children }: { tone: 'crit' | 'shared'; icon: ReactNode; children: ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border bg-surface px-2 py-0.5 font-mono text-xs',
        tone === 'crit' ? 'border-crit/30 text-crit' : 'border-shared/60 text-dup'
      )}
    >
      <span aria-hidden="true">{icon}</span>
      {children}
    </span>
  );
}
