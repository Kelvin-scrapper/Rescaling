import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CameraOff, PhoneOff, VideoOff, Wrench } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { cn, fmtPct, shortDay } from '../lib/utils';
import type { CamerasOut, EmptySummary } from '../types';

// Overview strip: the camera problems worth acting on today, linking to Camera health.
export default function CameraHealthStrip({ refreshKey }: { refreshKey: number }) {
  const [out, setOut] = useState<CamerasOut | null>(null);
  const [empty, setEmpty] = useState<EmptySummary | null>(null);

  useEffect(() => {
    Promise.all([apiFetch<CamerasOut>('/cameras/out'), apiFetch<EmptySummary>('/cameras/empty?days=14')])
      .then(([o, e]) => { setOut(o); setEmpty(e); })
      .catch(() => {});
  }, [refreshKey]);

  if (!out || !empty) return null;
  const latest = empty.days.find((d) => !d.pending);
  const outOfTouch = out.operators.filter((o) => o.outOfTouch).length;
  const longest = out.cameras.reduce((m, c) => Math.max(m, c.daysOut), 0);

  const items = [
    { to: '/cameras?tab=overdue', icon: CameraOff, n: out.cameras.length, label: 'overdue cameras', sub: out.cameras.length ? `longest ${longest}d` : 'all back', bad: out.cameras.length > 0, tone: 'text-crit' },
    { to: '/cameras?tab=empty', icon: VideoOff, n: latest?.empty ?? 0, label: latest ? `empty deployments on ${shortDay(latest.day)}` : 'empty deployments', sub: latest ? fmtPct(latest.logged ? latest.empty / latest.logged : null) : '—', bad: (latest?.empty ?? 0) > 0, tone: 'text-dup' },
    { to: '/cameras?tab=empty', icon: Wrench, n: empty.devices.length, label: 'likely faulty cameras', sub: 'empty 2+ days', bad: empty.devices.length > 0, tone: 'text-dup' },
    { to: '/cameras?tab=return', icon: PhoneOff, n: outOfTouch, label: 'operators out of touch', sub: 'no phone contact', bad: outOfTouch > 0, tone: 'text-crit' },
  ];

  return (
    <section aria-label="Camera health" className="flex flex-wrap items-stretch gap-2 rounded-2xl border border-line bg-surface p-2">
      <span className="flex items-center px-3 text-sm font-bold">Camera health</span>
      {items.map((it) => (
        <Link
          key={it.label}
          to={it.to}
          className={cn('flex min-w-[200px] flex-1 items-center gap-3 rounded-xl px-3 py-2.5 hover:bg-line-soft', it.bad && 'bg-line-soft/60')}
        >
          <it.icon size={18} className={it.bad ? it.tone : 'text-good'} aria-hidden="true" />
          <span className="min-w-0">
            <span className="block text-sm"><b className={cn('font-mono text-base', it.bad ? it.tone : 'text-good')}>{it.n}</b> {it.label}</span>
            <span className="block font-mono text-xs text-muted">{it.sub}</span>
          </span>
        </Link>
      ))}
      <Link to="/cameras" className="flex items-center gap-1 px-3 text-[13px] font-semibold text-accent hover:underline">
        Details <ArrowRight size={14} aria-hidden="true" />
      </Link>
    </section>
  );
}
