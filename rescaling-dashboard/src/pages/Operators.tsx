import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Search } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { usePage } from '../lib/pageContext';
import { downloadCsv, fmtNum } from '../lib/utils';
import OperatorsByDay from '../components/OperatorsByDay';
import OperatorPanel from '../components/OperatorPanel';
import { Card } from '../components/ui/card';
import type { DaySummary, OperatorListItem } from '../types';

const DAYS = 14;

// "See all operators": pick an operator for their detailed device history,
// or read every operator's figures day by day.
export default function Operators() {
  const { refreshKey, registerExport } = usePage();
  const [params] = useSearchParams();
  const [summaries, setSummaries] = useState<DaySummary[] | null>(null);
  const [open, setOpen] = useState<{ id: string; name: string; day: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const day = params.get('day') || summaries?.[0]?.day || null;

  useEffect(() => {
    apiFetch<DaySummary[]>(`/deployments/summaries?days=${DAYS}`)
      .then((s) => { setSummaries(s); setError(null); })
      .catch((e: Error) => setError(e.message));
  }, [refreshKey]);

  // Export CSV: every operator, every day, in the sheet's layout.
  useEffect(() => {
    if (!summaries?.length) return;
    registerExport(() =>
      downloadCsv(
        `operators-by-day-${summaries[summaries.length - 1].day}_to_${summaries[0].day}.csv`,
        ['Day', 'Operator', 'Devices deployed', 'Duplicates', 'Shared devices'],
        summaries.flatMap((s) =>
          [...s.operators]
            .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
            .map((o) => [
              s.day,
              o.name,
              o.devices,
              o.duplicates.map((d) => `${d.times - 1} (${d.device})`).join('; '),
              o.shared.map((x) => `${x.device} (with ${x.with.join(', ')})`).join('; '),
            ])
        )
      )
    );
    return () => registerExport(null);
  }, [summaries, registerExport]);

  if (error && !summaries) return <Card className="p-10 text-center text-crit">{error}</Card>;
  if (!summaries) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" />
      </div>
    );
  }

  const operatorCount = new Set(summaries.flatMap((s) => s.operators.map((o) => o.id))).size;
  const total = summaries.reduce((sum, s) => sum + s.operators.reduce((a, o) => a + o.devices, 0), 0);

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-6">
        <div>
          <Link to={day ? `/?day=${day}` : '/'} className="mb-2 inline-flex items-center gap-1 text-[13px] font-semibold text-accent hover:underline">
            <ArrowLeft size={14} aria-hidden="true" /> Back to overview
          </Link>
          <h1 className="text-[26px] font-bold tracking-tight">All Operators</h1>
          <p className="mt-1 text-[15px] text-muted">
            {operatorCount} operators · {summaries.length} active days ·{' '}
            <span className="font-mono font-semibold text-ink">{fmtNum(total)}</span> devices deployed
          </p>
        </div>
        {summaries.length > 0 && (
          <span className="font-mono text-[13px] text-muted">
            {summaries[summaries.length - 1].day} to {summaries[0].day}
          </span>
        )}
      </section>

      <OperatorPicker refreshKey={refreshKey} />

      <OperatorsByDay
        id="by-day"
        summaries={summaries}
        selectedDay={day}
        onOpen={(o, d) => setOpen({ id: o.id, name: o.name, day: d })}
      />

      {open && <OperatorPanel day={open.day} operatorId={open.id} name={open.name} onClose={() => setOpen(null)} />}
    </div>
  );
}

// "Choose an operator": opens their device history (devices by day, device tracker).
function OperatorPicker({ refreshKey }: { refreshKey: number }) {
  const [query, setQuery] = useState('');
  const [range, setRange] = useState(DAYS);
  const [operators, setOperators] = useState<OperatorListItem[] | null>(null);

  useEffect(() => {
    apiFetch<{ operators: OperatorListItem[] }>(`/operators?days=${range}`)
      .then((r) => setOperators(r.operators))
      .catch(() => setOperators([]));
  }, [range, refreshKey]);

  const q = query.trim().toLowerCase();
  const list = [...(operators ?? [])]
    .filter((o) => !q || o.name.toLowerCase().includes(q))
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  const max = Math.max(1, ...(operators ?? []).map((o) => o.handovers));

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5 pb-4">
        <div>
          <h2 className="text-[15px] font-bold">Choose an operator</h2>
          <p className="mt-1 text-[13px] text-muted">See the devices they deployed, day by day, and track each device across days.</p>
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
          <label className="flex items-center gap-2 text-sm font-semibold text-muted">
            Show last
            <select
              value={range}
              onChange={(e) => setRange(Number(e.target.value))}
              className="h-9 rounded-lg border border-line bg-surface px-2 text-sm font-semibold text-ink outline-none focus:border-accent"
            >
              {[7, 14, 30, 60].map((n) => <option key={n} value={n}>{n} days</option>)}
            </select>
          </label>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-2 px-5 pb-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {!operators && <p className="col-span-full py-6 text-center text-muted">Loading…</p>}
        {list.map((o) => (
          <Link
            key={o.id}
            to={`/operators/${encodeURIComponent(o.id)}?days=${range}`}
            className="group flex items-center gap-3 rounded-xl border border-line px-3 py-2.5 hover:border-accent hover:bg-accent-soft/40"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[11px] font-bold text-accent-dark" aria-hidden="true">
              {o.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase()}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold group-hover:text-accent-dark">{o.name}</span>
              <span className="mt-1 flex items-center gap-2">
                <span className="h-1 flex-1 overflow-hidden rounded-full bg-line-soft" aria-hidden="true">
                  <span className="block h-full rounded-full bg-heat-3" style={{ width: `${(o.handovers / max) * 100}%` }} />
                </span>
                <span className="font-mono text-[11px] text-muted">{o.handovers} · {o.activeDays}d</span>
              </span>
            </span>
          </Link>
        ))}
        {operators && list.length === 0 && <p className="col-span-full py-6 text-center text-muted">No operators match.</p>}
      </div>
    </Card>
  );
}
