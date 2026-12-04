import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, ExternalLink, Film, Play, X } from 'lucide-react';
import { API_BASE_URL, apiFetch } from '../lib/api';
import { cn, fmtNum, fmtPct, longDay } from '../lib/utils';
import type { Clip, ClipShift, DeviceClips } from '../types';

// Colours and labels for Rescaling's clip review outcomes.
export const OUTCOME: Record<string, { label: string; bar: string; text: string }> = {
  approved: { label: 'Approved', bar: 'bg-good', text: 'text-good' },
  not_worn: { label: 'Not worn', bar: 'bg-shared', text: 'text-dup' },
  bad_video: { label: 'Bad video', bar: 'bg-crit', text: 'text-crit' },
  waiting: { label: 'Waiting', bar: 'bg-faint', text: 'text-muted' },
};
const outcomeOf = (k: string) => OUTCOME[k] ?? { label: humanize(k), bar: 'bg-faint', text: 'text-muted' };

// Rescaling's reviewer reason codes, in plain words.
const REASONS: Record<string, string> = {
  imu_propped_static: 'Propped up, not moving',
  vlm_off_head: 'Off the head',
  wrong_frame_count: 'Broken file',
  vlm_unclear_view: 'Unclear view',
  vlm_no_clear_view: 'No clear view',
  pov_not_allowed: 'Point of view not allowed',
  strobe_detected: 'Strobe / flicker',
};
export const reasonLabel = (r: string | null) => (r ? REASONS[r] ?? humanize(r) : '');
function humanize(s: string) {
  const t = s.replace(/^(vlm|imu)_/, '').replace(/_/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const clock = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Africa/Nairobi', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
const duration = (sec: number) => {
  const s = Math.round(sec);
  if (s >= 3600) return `${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(2, '0')} m`;
  return s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
};

// Rescaling's clips are H.265. If this browser can't play them, use the API's
// H.264 conversion for the rest of the session.
const CONVERT_KEY = 'clips.convert';
const linkExpired = (url: string | null) => {
  const e = url ? Number(new URL(url).searchParams.get('Expires')) : 0;
  return !!e && e * 1000 < Date.now() + 30_000;
};
const MEDIA_ERRORS: Record<number, string> = { 1: 'stopped', 2: 'network error', 3: 'could not decode the video', 4: 'video format not supported' };

type Filter = { kind: 'all' } | { kind: 'outcome'; key: string } | { kind: 'reason'; key: string };

// Full-screen player for everything one mono recorded on one day: the clip
// bar (coloured by review outcome), why footage was refused, and each clip's
// video. Video links from Rescaling expire within the hour, so a link that
// stops working triggers one fresh lookup.
export default function ClipsViewer({ serial, day, onClose }: { serial: string; day: string; onClose: () => void }) {
  const [data, setData] = useState<DeviceClips | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [shiftIdx, setShiftIdx] = useState(0);
  const [clipId, setClipId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>({ kind: 'all' });
  const [autoNext, setAutoNext] = useState(true);
  const retried = useRef(false);
  const [convert, setConvert] = useState(() => sessionStorage.getItem(CONVERT_KEY) === '1');
  const [videoError, setVideoError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setError(null);
    apiFetch<DeviceClips>(`/devices/${encodeURIComponent(serial)}/clips?day=${day}`)
      .then((d) => setData(d))
      .catch((e: Error) => setError(e.message));
  }, [serial, day, reload]);

  const shift: ClipShift | undefined = data?.shifts[shiftIdx];
  const clips = useMemo(() => shift?.clips ?? [], [shift]);
  const visible = useMemo(
    () =>
      clips.filter((c) =>
        filter.kind === 'all' ? true : filter.kind === 'outcome' ? c.outcome === filter.key : c.reason === filter.key
      ),
    [clips, filter]
  );
  const current = clips.find((c) => c.id === clipId) ?? null;

  // Start on the first clip of a shift.
  useEffect(() => {
    if (clips.length && !clips.some((c) => c.id === clipId)) setClipId(clips[0].id);
  }, [clips, clipId]);

  const step = useCallback(
    (dir: 1 | -1) => {
      if (!visible.length) return;
      const i = visible.findIndex((c) => c.id === clipId);
      const next = visible[i === -1 ? 0 : i + dir];
      if (next) setClipId(next.id);
    },
    [visible, clipId]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowLeft') step(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, step]);

  // Keep the playing clip in view in the list.
  useEffect(() => {
    listRef.current?.querySelector(`[data-clip="${CSS.escape(clipId ?? '')}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [clipId]);

  const pickFilter = (f: Filter) => {
    setFilter(f);
    const first = clips.find((c) => (f.kind === 'all' ? true : f.kind === 'outcome' ? c.outcome === f.key : c.reason === f.key));
    if (first) setClipId(first.id);
  };

  useEffect(() => setVideoError(null), [clipId, convert]);

  const switchToConverted = (on: boolean) => {
    setConvert(on);
    if (on) sessionStorage.setItem(CONVERT_KEY, '1');
    else sessionStorage.removeItem(CONVERT_KEY);
  };

  const onVideoError = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const code = e.currentTarget.error?.code ?? 0;
    // Links expire hourly: fetch fresh ones once.
    if (linkExpired(current?.video ?? null) && !retried.current) {
      retried.current = true;
      setReload((n) => n + 1);
      return;
    }
    // The browser can't play H.265: switch to the converted copy.
    if (!convert && current?.stream && (code === 3 || code === 4)) {
      switchToConverted(true);
      return;
    }
    setVideoError(`Couldn't play this clip: ${MEDIA_ERRORS[code] ?? `error ${code}`}${convert ? ' (converted copy)' : ''}.`);
  };
  const videoSrc = current ? (convert && current.stream ? `${API_BASE_URL}${current.stream}` : current.video) : null;

  const totalSec = clips.reduce((s, c) => s + c.seconds, 0) || 1;
  const counts = clips.reduce<Record<string, number>>((m, c) => ((m[c.outcome] = (m[c.outcome] ?? 0) + 1), m), {});

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-3 sm:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Clips for ${serial} on ${day}`}
        className="flex h-full max-h-[920px] w-full max-w-[1280px] flex-col overflow-hidden rounded-2xl bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 className="inline-flex items-center gap-2 text-[17px] font-bold">
              <Film size={18} className="text-accent" aria-hidden="true" />
              <span className="font-mono">{serial}</span>
              <span className="font-normal text-muted">· {longDay(day)}</span>
            </h2>
            {shift && (
              <p className="mt-1 text-[13px] text-muted">
                <span className="font-semibold text-ink">{shift.operator ?? 'Unknown operator'}</span>
                {shift.manager && <> · manager {shift.manager}</>} · recorded <b className="font-mono text-ink">{fmtNum(shift.recordedHours, 1)} h</b> · approved{' '}
                <b className="font-mono text-good">{fmtNum(shift.approvedHours, 1)} h</b> · refused{' '}
                <b className="font-mono text-crit">{fmtNum(shift.refusedHours, 1)} h</b> · yield <b className="font-mono text-ink">{fmtPct(shift.yield)}</b>
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Link to={`/devices/${encodeURIComponent(serial)}`} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-3 text-[13px] font-semibold hover:border-faint">
              Device history <ExternalLink size={13} aria-hidden="true" />
            </Link>
            <button type="button" onClick={onClose} aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-line-soft hover:text-ink">
              <X size={18} />
            </button>
          </div>
        </div>

        {error && <div className="p-10 text-center text-crit">{error}</div>}
        {!error && !data && (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-muted">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" />
            Loading clips from Rescaling…
          </div>
        )}
        {data && data.shifts.length === 0 && (
          <div className="flex flex-1 items-center justify-center p-10 text-center text-muted">
            Rescaling has no footage for this mono on {longDay(day)} yet. It processes shifts about 2 days late.
          </div>
        )}

        {shift && (
          <div className="flex min-h-0 flex-1 flex-col">
            {data!.shifts.length > 1 && (
              <div className="flex gap-1 border-b border-line px-5 py-2">
                {data!.shifts.map((s, i) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => { setShiftIdx(i); setFilter({ kind: 'all' }); setClipId(null); }}
                    className={cn('rounded-md px-3 py-1.5 text-[13px] font-semibold', i === shiftIdx ? 'bg-accent-soft text-accent-dark' : 'text-muted hover:bg-line-soft')}
                  >
                    Shift {i + 1} · {s.operator ?? '?'} · {fmtNum(s.recordedHours, 1)} h
                  </button>
                ))}
              </div>
            )}

            {/* Clip bar */}
            <div className="border-b border-line px-5 py-3">
              <div className="flex h-7 w-full gap-px overflow-hidden rounded-md bg-line-soft" role="list" aria-label="Clips in recording order">
                {clips.map((c) => {
                  const dim = filter.kind !== 'all' && !visible.includes(c);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      role="listitem"
                      onClick={() => setClipId(c.id)}
                      title={`#${c.order} · ${clock(c.capturedAt)} · ${duration(c.seconds)} · ${outcomeOf(c.outcome).label}${c.reason ? ` — ${reasonLabel(c.reason)}` : ''}`}
                      className={cn('h-full min-w-[2px] transition-opacity', outcomeOf(c.outcome).bar, dim && 'opacity-25', c.id === clipId && 'relative z-10 outline-2 outline-ink')}
                      style={{ flexGrow: c.seconds, flexBasis: 0 }}
                    />
                  );
                })}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <FilterChip active={filter.kind === 'all'} onClick={() => pickFilter({ kind: 'all' })}>
                  All <span className="font-mono text-[11px] opacity-70">{clips.length}</span>
                </FilterChip>
                {Object.keys(OUTCOME).filter((k) => counts[k]).map((k) => (
                  <FilterChip key={k} active={filter.kind === 'outcome' && filter.key === k} onClick={() => pickFilter({ kind: 'outcome', key: k })}>
                    <span className={cn('h-2.5 w-2.5 rounded-full', OUTCOME[k].bar)} aria-hidden="true" /> {OUTCOME[k].label}{' '}
                    <span className="font-mono text-[11px] opacity-70">{counts[k]}</span>
                  </FilterChip>
                ))}
                <span className="ml-auto font-mono text-xs text-muted">{duration(totalSec)} of footage</span>
              </div>
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px]">
              {/* Player */}
              <div className="flex min-h-0 flex-col gap-3 overflow-auto p-5">
                <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black">
                  {current && videoSrc ? (
                    <video
                      key={`${current.id}-${convert ? 'h264' : 'orig'}`}
                      src={videoSrc}
                      poster={current.still ?? undefined}
                      controls
                      autoPlay
                      muted // clips have no sound; muted autoplay is never blocked
                      preload="auto"
                      playsInline
                      onLoadedData={() => { retried.current = false; }}
                      onError={onVideoError}
                      onEnded={() => autoNext && step(1)}
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-sm text-white/70">
                      {current ? 'Rescaling has no video for this clip.' : 'Pick a clip'}
                    </div>
                  )}
                  {videoError && (
                    <div className="absolute inset-x-0 bottom-14 mx-auto w-fit max-w-[90%] rounded-lg bg-ink/85 px-3 py-2 text-center text-[13px] text-white">
                      {videoError}
                    </div>
                  )}
                </div>
                {current && (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="text-[13px]">
                      <span className="font-mono font-semibold">#{current.order}</span>
                      <span className="text-muted"> · {clock(current.capturedAt)} · {duration(current.seconds)} · </span>
                      <span className={cn('font-semibold', outcomeOf(current.outcome).text)}>{outcomeOf(current.outcome).label}</span>
                      {current.reason && <span className="text-muted"> — {reasonLabel(current.reason)}</span>}
                    </div>
                    <div className="flex items-center gap-2">
                      {current?.stream && (
                        <button type="button" onClick={() => switchToConverted(!convert)} className="mr-1 text-[13px] font-semibold text-accent-dark hover:underline">
                          {convert ? 'Converted copy · use original' : 'Not playing? Use converted copy'}
                        </button>
                      )}
                      <label className="mr-2 inline-flex items-center gap-1.5 text-[13px] text-muted">
                        <input type="checkbox" checked={autoNext} onChange={(e) => setAutoNext(e.target.checked)} className="accent-accent" />
                        Play next automatically
                      </label>
                      <button type="button" onClick={() => step(-1)} aria-label="Previous clip" className="flex h-9 w-9 items-center justify-center rounded-lg border border-line hover:border-faint">
                        <ChevronLeft size={16} />
                      </button>
                      <button type="button" onClick={() => step(1)} aria-label="Next clip" className="flex h-9 w-9 items-center justify-center rounded-lg border border-line hover:border-faint">
                        <ChevronRight size={16} />
                      </button>
                    </div>
                  </div>
                )}

                {/* Why footage was refused */}
                {shift.rejections.length > 0 && (
                  <div className="rounded-xl border border-line">
                    <div className="border-b border-line px-4 py-2.5 text-[13px] font-bold">Why footage was refused</div>
                    <table className="w-full text-[13px]">
                      <tbody>
                        {[...shift.rejections].sort((a, b) => b.hours - a.hours).map((r) => {
                          const active = filter.kind === 'reason' && filter.key === r.reason;
                          return (
                            <tr
                              key={`${r.outcome}-${r.reason}`}
                              onClick={() => r.reason && pickFilter(active ? { kind: 'all' } : { kind: 'reason', key: r.reason })}
                              className={cn('cursor-pointer border-b border-line-soft last:border-0 hover:bg-line-soft/70', active && 'bg-accent-soft')}
                            >
                              <td className="px-4 py-2">
                                <span className="inline-flex items-center gap-2">
                                  <span className={cn('h-2.5 w-2.5 rounded-full', outcomeOf(r.outcome).bar)} aria-hidden="true" />
                                  <span className="font-semibold">{reasonLabel(r.reason) || outcomeOf(r.outcome).label}</span>
                                  <span className="text-muted">{outcomeOf(r.outcome).label}</span>
                                </span>
                              </td>
                              <td className="px-2 py-2 text-right font-mono">{r.clips} clips</td>
                              <td className="px-2 py-2 text-right font-mono">{fmtNum(r.hours * 60, 0)} min</td>
                              <td className="px-4 py-2 text-right font-mono text-muted">{fmtPct(shift.recordedHours ? r.hours / shift.recordedHours : null)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    <p className="px-4 py-2 text-xs text-muted">Click a reason to see and play only those clips.</p>
                  </div>
                )}
              </div>

              {/* Clip list */}
              <div ref={listRef} className="min-h-0 overflow-auto border-t border-line lg:border-t-0 lg:border-l">
                <div className="sticky top-0 z-10 border-b border-line bg-surface px-4 py-2 text-[13px] font-semibold text-muted">
                  {visible.length} clip{visible.length === 1 ? '' : 's'}
                </div>
                {visible.map((c) => (
                  <ClipRow key={c.id} clip={c} active={c.id === clipId} onClick={() => setClipId(c.id)} />
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function ClipRow({ clip, active, onClick }: { clip: Clip; active: boolean; onClick: () => void }) {
  const o = outcomeOf(clip.outcome);
  return (
    <button
      type="button"
      data-clip={clip.id}
      onClick={onClick}
      className={cn('flex w-full items-center gap-3 border-b border-line-soft px-4 py-2 text-left hover:bg-line-soft/70', active && 'bg-accent-soft')}
    >
      <span className={cn('relative h-12 w-20 shrink-0 overflow-hidden rounded-md bg-line-soft', active && 'ring-2 ring-accent')}>
        {clip.still && <img src={clip.still} alt="" loading="lazy" className="h-full w-full object-cover" />}
        <span className={cn('absolute inset-x-0 bottom-0 h-1', o.bar)} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px]">
          <span className="font-mono font-semibold">#{clip.order}</span>
          <span className="text-muted"> · {clock(clip.capturedAt)} · {duration(clip.seconds)}</span>
        </span>
        <span className={cn('block truncate text-xs font-semibold', o.text)}>
          {o.label}
          {clip.reason && <span className="font-normal text-muted"> — {reasonLabel(clip.reason)}</span>}
        </span>
      </span>
    </button>
  );
}

function FilterChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[13px] font-semibold',
        active ? 'border-accent bg-accent-soft text-accent-dark' : 'border-line text-muted hover:text-ink'
      )}
    >
      {children}
    </button>
  );
}

// Opens the clip player for a mono (used on the Shifts, Operator and Device pages).
export function PlayButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      disabled={disabled}
      className="inline-flex h-7 items-center gap-1 rounded-md border border-accent/40 bg-accent-soft px-2.5 text-xs font-semibold text-accent-dark hover:border-accent disabled:cursor-not-allowed disabled:opacity-40"
    >
      <Play size={12} aria-hidden="true" className="fill-current" /> Play clips
    </button>
  );
}

// ---------- Small clip bars on mono rows ----------
export interface ClipBarData {
  clips: number;
  runs: [string, number][]; // [outcome, seconds], in recording order
}

// Clip bars for these monos on one day, loaded after the table shows.
// null while loading; a mono without footage has no entry.
export function useClipBars(day: string | null, serials: string[]) {
  const [bars, setBars] = useState<Record<string, ClipBarData> | null>(null);
  const key = [...new Set(serials)].sort().join(',');
  useEffect(() => {
    if (!day || !key) { setBars({}); return; }
    let live = true;
    setBars(null);
    apiFetch<{ bars: Record<string, ClipBarData> }>(`/devices/clipbars?day=${day}&serials=${encodeURIComponent(key)}`)
      .then((r) => live && setBars(r.bars))
      .catch(() => live && setBars({}));
    return () => { live = false; };
  }, [day, key]);
  return bars;
}

// A mono's clips at a glance: green approved, amber not worn, red bad video.
// Clicking it opens the player.
export function MiniClipBar({ bar, loading, onClick, serial }: { bar?: ClipBarData; loading: boolean; onClick: () => void; serial: string }) {
  if (!bar) {
    return loading
      ? <span className="block h-3 w-full animate-pulse rounded-sm bg-line-soft" aria-label="Loading clips" />
      : <span className="text-xs text-faint">—</span>;
  }
  const total = bar.runs.reduce((s, r) => s + r[1], 0) || 1;
  const pct = (k: string) => Math.round((bar.runs.filter((r) => r[0] === k).reduce((s, r) => s + r[1], 0) / total) * 100);
  return (
    <span className="flex items-center gap-2">
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onClick(); }}
        title={`${bar.clips} clips · ${pct('approved')}% approved · ${pct('not_worn')}% not worn · ${pct('bad_video')}% bad video — click to play`}
        aria-label={`Play clips for ${serial}`}
        className="flex h-3 min-w-[120px] flex-1 gap-px overflow-hidden rounded-sm bg-line-soft hover:ring-2 hover:ring-accent/40"
      >
        {bar.runs.map(([k, s], i) => (
          <span key={i} className={cn('h-full min-w-px', outcomeOf(k).bar)} style={{ flexGrow: s, flexBasis: 0 }} />
        ))}
      </button>
      <span className="w-8 text-right font-mono text-[11px] text-muted">{bar.clips}</span>
    </span>
  );
}
