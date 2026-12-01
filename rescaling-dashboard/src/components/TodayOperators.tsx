import { type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowLeftRight, ArrowRight, CheckCircle2 } from 'lucide-react';
import { Card } from './ui/card';
import { cn, fmtNum, longDay } from '../lib/utils';
import type { DaySummary, OperatorSummary } from '../types';

// One day's operators, as in the sheet: Operator | Devices deployed |
// Duplicates | Shared devices, A–Z, flagged rows tinted, then the day total.
// "See all operators" leads to the full per-operator, per-day data.
export default function TodayOperators({
  summary,
  isLatest,
  onOpen,
  id,
}: {
  summary: DaySummary;
  isLatest: boolean;
  onOpen: (op: OperatorSummary) => void;
  id?: string;
}) {
  const ops = [...summary.operators].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  const total = ops.reduce((s, o) => s + o.devices, 0);
  const max = Math.max(1, ...ops.map((o) => o.devices));
  const dupOps = ops.filter((o) => o.duplicates.length).length;
  const sharedDevices = new Set(ops.flatMap((o) => o.shared.map((s) => s.device))).size;
  const flagged = ops.filter((o) => o.duplicates.length || o.shared.length).length;

  return (
    <Card id={id} className="scroll-mt-24 overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-4 px-5 pt-5 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[16px] font-bold">{isLatest ? "Today's Operators" : 'Operators'}</h2>
            <span className="rounded-md bg-line-soft px-2 py-0.5 font-mono text-xs font-semibold text-muted">
              {summary.day} · {longDay(summary.day).split(' ')[0]}
            </span>
          </div>
          <p className="mt-1 text-[13px] text-muted">
            {ops.length} operators · <span className="font-mono font-semibold text-ink">{fmtNum(total)}</span> devices deployed ·{' '}
            {flagged ? <span className="font-semibold text-crit">{flagged} flagged</span> : <span className="font-semibold text-good">no flags</span>}
          </p>
        </div>
        <Link
          to={`/operators?day=${summary.day}`}
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-surface px-4 text-sm font-semibold text-ink hover:border-faint"
        >
          See all operators <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </div>

      <div className="overflow-x-auto border-t border-line">
        <table className="w-full min-w-[760px] border-separate border-spacing-0 text-sm">
          <thead>
            <tr className="text-[13px] text-muted">
              <th scope="col" className="border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Operator</th>
              <th scope="col" className="w-[220px] border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Devices deployed</th>
              <th scope="col" className="border-b border-line bg-line-soft px-3 py-2.5 text-left font-semibold">Duplicates</th>
              <th scope="col" className="border-b border-line bg-line-soft px-5 py-2.5 text-left font-semibold">Shared devices</th>
            </tr>
          </thead>
          <tbody>
            {ops.map((o) => {
              const dup = o.duplicates.length > 0;
              const sh = o.shared.length > 0;
              return (
                <tr
                  key={o.id}
                  tabIndex={0}
                  onClick={() => onOpen(o)}
                  onKeyDown={(e) => e.key === 'Enter' && onOpen(o)}
                  className={cn('cursor-pointer', dup ? 'bg-crit-soft/70' : sh ? 'bg-shared-soft' : 'hover:bg-line-soft/60')}
                >
                  <td
                    className={cn('border-b border-line-soft px-5 py-2.5', (dup || sh) && 'shadow-[inset_3px_0_0_var(--flag)]')}
                    style={{ ['--flag' as string]: dup ? 'var(--color-crit)' : 'var(--color-shared)' }}
                  >
                    <span className={dup || sh ? 'font-bold' : 'font-medium'}>{o.name}</span>
                  </td>
                  <td className="border-b border-line-soft px-3 py-2.5">
                    <div className="flex items-center gap-3">
                      <span className="w-8 text-right font-mono font-bold">{o.devices}</span>
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-line-soft" aria-hidden="true">
                        <span className="block h-full rounded-full bg-heat-3" style={{ width: `${(o.devices / max) * 100}%` }} />
                      </span>
                    </div>
                  </td>
                  <td className="border-b border-line-soft px-3 py-2.5">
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
                  <td className="border-b border-line-soft px-5 py-2.5">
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
          </tbody>
          <tfoot>
            <tr className="bg-line-soft">
              <th scope="row" className="px-5 py-3 text-left font-bold">Total</th>
              <td className="px-3 py-3"><span className="inline-block w-8 text-right font-mono font-bold">{fmtNum(total)}</span></td>
              <td className="px-3 py-3 text-[13px] font-semibold">
                {summary.duplicatePairs ? (
                  <span className="inline-flex items-center gap-1.5 text-crit"><AlertTriangle size={14} aria-hidden="true" />{summary.duplicatePairs} duplicate{summary.duplicatePairs > 1 ? 's' : ''} · {dupOps} operator{dupOps > 1 ? 's' : ''}</span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-good"><CheckCircle2 size={14} aria-hidden="true" />None</span>
                )}
              </td>
              <td className="px-5 py-3 text-[13px] font-semibold">
                {sharedDevices ? (
                  <span className="inline-flex items-center gap-1.5 text-dup"><ArrowLeftRight size={14} aria-hidden="true" />{sharedDevices} shared device{sharedDevices > 1 ? 's' : ''}</span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-good"><CheckCircle2 size={14} aria-hidden="true" />None</span>
                )}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs text-muted">
        <span>Each device counts once per operator per day. Click an operator for their handovers.</span>
        <Link to={`/operators?day=${summary.day}`} className="inline-flex items-center gap-1 text-[13px] font-semibold text-accent hover:underline">
          See all operators and days <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </div>
    </Card>
  );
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
