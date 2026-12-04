const Device = require('../models/Device');
const Footage = require('../models/Footage');
const rescaling = require('../utils/rescalingClient');
const { isDay } = require('../utils/dates');
const { streamPath } = require('../utils/clipStream');

const SERIAL = /^[A-Za-z0-9_-]{3,40}$/;

const scope = () => ({
  country: process.env.RESCALING_COUNTRY || 'KE',
  team: process.env.RESCALING_TEAM || '01a1b640-dfee-7187-9065-443e5efa243a',
});

// GET /devices?q=2597 — serial search (for the search box).
async function search(req, res) {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q.length < 3) return res.json([]);
  if (!/^[A-Za-z0-9_-]+$/.test(q)) return res.status(400).json({ error: 'Search with letters and numbers only' });
  res.json(await Device.search(q));
}

// Rescaling's shifts (footage) for one serial, all periods, newest first.
async function footage(serial) {
  const shifts = [];
  let cursor = null;
  let total = null;
  for (let page = 0; page < 10; page++) {
    const data = await rescaling.get('/v1/catalog/shifts', {
      ...scope(), period: 'all', sort: '-day', limit: 200, q: serial, ...(cursor ? { cursor } : {}),
    });
    total = total || data.total?.values || null;
    for (const s of data.shifts || []) {
      if (String(s.device).toUpperCase() !== serial.toUpperCase()) continue; // q is a text search
      shifts.push({
        id: s.id,
        day: s.day,
        operator: s.operator || null,
        manager: s.declared_manager_name || null,
        model: s.device_model || null,
        kind: s.device_kind || null,
        recordedHours: s.values?.recorded_hours ?? null,
        approvedHours: s.values?.approved_hours ?? null,
        refusedHours: s.values?.refused_hours ?? null,
        waitingHours: s.values?.waiting_hours ?? null,
        yield: s.values?.yield ?? null,
      });
    }
    cursor = data.next_cursor;
    if (!cursor) break;
  }
  return { shifts, total };
}

// GET /devices/:serial — everything about one device: who deployed it and
// when (stored log), and its footage per shift (live from Rescaling).
async function show(req, res) {
  const serial = String(req.params.serial || '').trim().toUpperCase();
  if (!SERIAL.test(serial)) return res.status(400).json({ error: 'Not a valid device serial' });

  const deployments = await Device.deployments(serial);
  let shifts = [];
  let footageError = null;
  try {
    shifts = (await footage(serial)).shifts;
  } catch (err) {
    footageError = 'Could not load footage from Rescaling right now';
    console.warn('[devices] footage lookup failed:', err.message);
  }
  if (!deployments.length && !shifts.length) {
    return res.status(404).json({ error: footageError || 'No deployments or footage found for this device' });
  }

  // One row per day: who deployed it, and whose footage it carried.
  const days = new Map();
  const dayRow = (day) => {
    if (!days.has(day)) days.set(day, { day, deployments: [], shifts: [] });
    return days.get(day);
  };
  for (const d of deployments) dayRow(d.day).deployments.push(d);
  for (const s of shifts) dayRow(s.day).shifts.push(s);
  const timeline = [...days.values()]
    .sort((a, b) => (a.day < b.day ? 1 : -1))
    .map((r) => {
      const deployers = [...new Set(r.deployments.map((d) => d.operator))];
      const footageOps = [...new Set(r.shifts.map((s) => s.operator).filter(Boolean))];
      return {
        ...r,
        flags: {
          repeated: r.deployments.length > deployers.length, // same operator handed it out twice
          sharedDeploy: deployers.length > 1,                // two operators handed it out
          operatorMismatch: deployers.length > 0 && footageOps.length > 0 && !footageOps.some((o) => deployers.some((d) => d.toLowerCase() === o.toLowerCase())),
        },
      };
    });

  const sum = (k) => Math.round(shifts.reduce((s, x) => s + (x[k] || 0), 0) * 10) / 10;
  const recorded = sum('recordedHours');
  const approved = sum('approvedHours');
  const byOperator = new Map();
  for (const d of deployments) {
    const o = byOperator.get(d.operatorId) || { id: d.operatorId, name: d.operator, handovers: 0, days: new Set(), lastDay: d.day };
    o.handovers += 1;
    o.days.add(d.day);
    if (d.day > o.lastDay) o.lastDay = d.day;
    byOperator.set(d.operatorId, o);
  }

  res.json({
    device: serial.toUpperCase(),
    model: shifts.find((s) => s.model)?.model ?? null,
    kind: shifts.find((s) => s.kind)?.kind ?? null,
    footageError,
    totals: {
      handovers: deployments.length,
      daysDeployed: new Set(deployments.map((d) => d.day)).size,
      operators: byOperator.size,
      firstDeployed: deployments.length ? deployments[deployments.length - 1].day : null,
      lastDeployed: deployments[0]?.day ?? null,
      shifts: shifts.length,
      recordedHours: recorded,
      approvedHours: approved,
      refusedHours: sum('refusedHours'),
      yield: recorded ? Math.round((approved / recorded) * 1000) / 1000 : null,
      flaggedDays: timeline.filter((t) => t.flags.repeated || t.flags.sharedDeploy || t.flags.operatorMismatch).length,
    },
    operators: [...byOperator.values()]
      .map((o) => ({ id: o.id, name: o.name, handovers: o.handovers, days: o.days.size, lastDay: o.lastDay }))
      .sort((a, b) => b.days - a.days || a.name.localeCompare(b.name)),
    timeline,
  });
}

const signedUrl = (link) => (link && link.link === 'signed' && link.url ? link.url : null);

// GET /devices/:serial/clips?day=YYYY-MM-DD — every clip the mono recorded
// that day (live from Rescaling), with its review outcome and playable video.
// Rescaling's video links are signed and expire within the hour, so the
// dashboard asks again when one stops working.
async function clips(req, res) {
  const serial = String(req.params.serial || '').trim().toUpperCase();
  if (!SERIAL.test(serial)) return res.status(400).json({ error: 'Not a valid device serial' });
  if (!isDay(req.query.day)) return res.status(400).json({ error: 'day must be YYYY-MM-DD' });
  const day = req.query.day;

  const found = await rescaling.get('/v1/catalog/shifts', {
    ...scope(), q: serial, first_day: day, last_day: day, sort: 'day', limit: 50,
  });
  const shifts = (found.shifts || []).filter(
    (s) => String(s.device).toUpperCase() === serial && s.day === day
  );

  let outcomes = null;
  const out = [];
  for (const s of shifts) {
    const data = await rescaling.get('/v1/catalog/clips', { shift: s.id, video: 'true' });
    outcomes = outcomes || data.outcomes || null;
    const detail = (data.shifts || []).find((x) => x.id === s.id) || { clips: [], rejections: [] };
    const list = (detail.clips || [])
      .map((c) => ({
        id: c.id,
        order: c.order,
        seconds: c.seconds ?? 0,
        outcome: c.outcome || 'waiting',
        reason: c.reason || null,
        refusal: c.refusal || null,
        capturedAt: c.captured_at || null,
        video: signedUrl(c.playback?.video?.video),
        // Same clip converted to H.264 by this API, for browsers that can't play H.265.
        stream: streamPath(signedUrl(c.playback?.video?.video)),
        still: signedUrl(c.stills?.first_frame),
      }))
      .sort((a, b) => a.order - b.order);
    out.push({
      id: s.id,
      operator: s.operator || null,
      manager: s.declared_manager_name || null,
      recordedHours: s.values?.recorded_hours ?? null,
      approvedHours: s.values?.approved_hours ?? null,
      refusedHours: s.values?.refused_hours ?? null,
      waitingHours: s.values?.waiting_hours ?? null,
      yield: s.values?.yield ?? null,
      clips: list,
      rejections: (detail.rejections || []).map((r) => ({
        outcome: r.outcome, reason: r.reason || null, refusal: r.refusal || null, clips: r.clips ?? 0, hours: r.hours ?? 0,
      })),
    });
  }
  res.json({
    device: serial,
    day,
    outcomes: outcomes || [
      { key: 'approved', label: 'Approved' }, { key: 'not_worn', label: 'Not worn' },
      { key: 'bad_video', label: 'Bad video' }, { key: 'waiting', label: 'Waiting' },
    ],
    shifts: out,
  });
}

// Clip outcomes per shift, run-length encoded: [[outcome, seconds], ...].
// A processed day doesn't change, so results are kept for 15 minutes.
const barCache = new Map();
const BAR_TTL_MS = 15 * 60 * 1000;

async function shiftBar(shiftId) {
  const hit = barCache.get(shiftId);
  if (hit && Date.now() - hit.at < BAR_TTL_MS) return hit.bar;
  const data = await rescaling.get('/v1/catalog/clips', { shift: shiftId });
  const detail = (data.shifts || []).find((x) => x.id === shiftId) || { clips: [] };
  const runs = [];
  let count = 0;
  for (const c of [...(detail.clips || [])].sort((a, b) => a.order - b.order)) {
    count += 1;
    const outcome = c.outcome || 'waiting';
    const secs = Math.round(c.seconds || 0);
    const last = runs[runs.length - 1];
    if (last && last[0] === outcome) last[1] += secs;
    else runs.push([outcome, secs]);
  }
  const bar = { clips: count, runs };
  if (barCache.size > 3000) barCache.clear();
  barCache.set(shiftId, { at: Date.now(), bar });
  return bar;
}

// Runs `fn` over `items`, at most `limit` at a time.
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// GET /devices/clipbars?day=YYYY-MM-DD&serials=A,B,C — each mono's clip bar
// for that day (outcome runs), for the small bars on mono rows.
async function clipBars(req, res) {
  if (!isDay(req.query.day)) return res.status(400).json({ error: 'day must be YYYY-MM-DD' });
  const serials = [...new Set(String(req.query.serials || '').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean))];
  if (!serials.length || serials.length > 80 || !serials.every((x) => SERIAL.test(x))) {
    return res.status(400).json({ error: 'serials must be 1–80 device serials, comma-separated' });
  }
  const rows = await Footage.shiftIds(req.query.day, serials);
  const bars = await mapLimit(rows, 6, (r) => shiftBar(r.id).catch(() => null));
  const out = {};
  rows.forEach((r, i) => {
    const b = bars[i];
    if (!b) return;
    const cur = out[r.device] || { clips: 0, runs: [] };
    cur.clips += b.clips;
    cur.runs.push(...b.runs);
    out[r.device] = cur;
  });
  res.json({ day: req.query.day, bars: out });
}

module.exports = { search, show, clips, clipBars };
