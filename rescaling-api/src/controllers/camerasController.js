const Footage = require('../models/Footage');
const rescaling = require('../utils/rescalingClient');
const { daysBack, isDay, localToday } = require('../utils/dates');

const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);

// GET /cameras/empty?days=14 — deployments that produced no footage:
// per day, per operator, and cameras that came back empty on 2+ days.
async function empty(req, res) {
  const n = Math.min(Math.max(Number(req.query.days) || 14, 1), 90);
  const from = daysBack(n)[n - 1];
  res.json({ rangeDays: n, from, minHours: Footage.MIN_HOURS, ...(await Footage.emptyDeployments(from)) });
}

// GET /cameras/empty/:day — the empty deployments of one day.
async function emptyDay(req, res) {
  if (!isDay(req.params.day)) return res.status(400).json({ error: 'day must be YYYY-MM-DD' });
  const cov = await Footage.coverage();
  if (!cov.through || req.params.day > cov.through) {
    return res.json({ day: req.params.day, pending: true, processedThrough: cov.through, rows: [] });
  }
  res.json({ day: req.params.day, pending: false, processedThrough: cov.through, rows: await Footage.emptyOnDay(req.params.day) });
}

// GET /cameras/out — cameras overdue (no footage since their last handover)
// plus Rescaling's per-operator "awaiting upload" figures.
async function out(req, res) {
  const today = localToday();
  const [overdue, operators] = await Promise.all([Footage.overdueCameras(), Footage.returnStats()]);
  res.json({
    today,
    processedThrough: overdue.processedThrough,
    footageFrom: overdue.footageFrom ?? null,
    cameras: overdue.cameras.map((c) => ({ ...c, daysOut: daysBetween(c.lastDeployed, today) })),
    operators: operators.map((o) => ({
      ...o,
      daysSinceHeard: o.lastHeardAt ? Math.max(0, Math.floor((Date.now() - new Date(o.lastHeardAt)) / 86400000)) : null,
    })),
  });
}

// GET /cameras/cards?days=30 — SD-card uploads by state per day (live from
// Rescaling): uploaded, still uploading, incomplete, mismatch. Rescaling only
// gives team-level counts to accounts without pay access, so there is no
// per-card or per-operator detail here.
async function cards(req, res) {
  const n = Math.min(Math.max(Number(req.query.days) || 30, 1), 90);
  const team = process.env.RESCALING_TEAM || '01a1b640-dfee-7187-9065-443e5efa243a';
  const overview = await rescaling.get('/v1/metrics/overview', { days: n });
  const byDay = new Map();
  for (const c of overview.cards || []) {
    if (c.team && c.team !== team) continue;
    const d = byDay.get(c.day) || { day: c.day, uploaded: 0, uploading: 0, incomplete: 0, mismatch: 0, other: 0, problemRecordedHours: 0, problemApprovedHours: 0 };
    const key = ['uploaded', 'uploading', 'incomplete', 'mismatch'].includes(c.state) ? c.state : 'other';
    d[key] += c.cards || 0;
    if (key !== 'uploaded') {
      d.problemRecordedHours += c.recorded_h || 0;
      d.problemApprovedHours += c.approved_h || 0;
    }
    byDay.set(c.day, d);
  }
  const today = localToday();
  const days = [...byDay.values()]
    .map((d) => ({
      ...d,
      problemRecordedHours: Math.round(d.problemRecordedHours * 10) / 10,
      problemApprovedHours: Math.round(d.problemApprovedHours * 10) / 10,
      ageDays: daysBetween(d.day, today),
    }))
    .sort((a, b) => (a.day < b.day ? 1 : -1));
  const sum = (k) => days.reduce((s, d) => s + d[k], 0);
  res.json({
    rangeDays: n,
    today,
    days,
    totals: {
      uploaded: sum('uploaded'),
      uploading: sum('uploading'),
      // Still uploading a day or more after the recording day: likely stuck.
      stuckUploading: days.filter((d) => d.ageDays >= 1).reduce((s, d) => s + d.uploading, 0),
      incomplete: sum('incomplete'),
      mismatch: sum('mismatch'),
      problemRecordedHours: Math.round(sum('problemRecordedHours') * 10) / 10,
    },
  });
}

module.exports = { empty, emptyDay, out, cards };
