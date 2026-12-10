// The workers under an operator and their hours, straight from Rescaling's
// shift catalogue. Nothing is stored: answers are only kept for a few minutes.
const pool = require('../db');
const rescaling = require('./rescalingClient');
const { daysBack } = require('./dates');

const TEAM = () => process.env.RESCALING_TEAM || '01a1b640-dfee-7187-9065-443e5efa243a';

const KEEP_MS = 5 * 60 * 1000;
const cache = new Map(); // key -> { at, promise }

// Runs make() unless the same answer was fetched in the last few minutes.
function remember(key, make) {
  const now = Date.now();
  for (const [k, v] of cache) if (now - v.at > KEEP_MS) cache.delete(k);
  if (!cache.has(key)) {
    const promise = make();
    cache.set(key, { at: now, promise });
    promise.catch(() => cache.delete(key)); // a failure is not remembered
  }
  return cache.get(key).promise;
}

const handoversOn = (day) =>
  remember(`handovers ${day}`, async () => {
    const { rows = [] } = await rescaling.get('/v1/field/deployments', { from: day, to: day });
    return rows
      .filter((r) => r.worker_id && r.device_serial && (!r.team_id || r.team_id === TEAM()))
      .map((r) => ({ worker: r.worker_id, mono: r.device_serial, operator: String(r.deployed_by_name || '').trim().toLowerCase() }));
  });

// The shift catalogue doesn't say which mono a worker wore, so it comes from
// the handovers over from..to: the ones this operator made, or else anyone's.
async function monosFor(operatorName, from, to) {
  const today = daysBack(1)[0];
  const days = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to < today ? to : today}T00:00:00Z`); t += 86400000) {
    days.push(new Date(t).toISOString().slice(0, 10));
  }
  const all = [];
  const run = async () => {
    for (let day = days.shift(); day; day = days.shift()) {
      // Without a day's handovers the hours are still worth showing.
      all.push(...await handoversOn(day).catch((err) => { console.warn(`[workers] ${day}: no handovers (${err.message})`); return []; }));
    }
  };
  await Promise.all(Array.from({ length: 4 }, run));
  const own = String(operatorName || '').trim().toLowerCase();
  const byWorker = new Map();
  for (const h of all) byWorker.set(h.worker, [...(byWorker.get(h.worker) || []), h]);
  return (workerId) => {
    const list = byWorker.get(workerId) || [];
    const mine = list.filter((h) => h.operator === own);
    return [...new Set((mine.length ? mine : list).map((h) => h.mono))].sort();
  };
}

async function load(operatorId, from, to) {
  const { rows: [op] } = await pool.query('SELECT name FROM operators WHERE id = $1', [operatorId]);
  const monos = await monosFor(op?.name, from, to);
  const data = await rescaling.get('/v1/catalog/shifts/breakdown', {
    country: process.env.RESCALING_COUNTRY || 'KE',
    team: TEAM(),
    shift_operator: process.env.RESCALING_SHIFT_OPERATOR || '01a1b74f-2194-7351-aac9-d684515bd049',
    by: 'worker', period: 'all', operator: operatorId, first_day: from, last_day: to,
  });
  return (data.rows || [])
    .map(({ key, name, values: v = {} }) => ({
      workerId: key || null,
      name: name || 'Worker not recorded',
      monos: key ? monos(key) : [],
      approvedHours: v.approved_hours ?? 0,
      recordedHours: v.recorded_hours ?? 0,
      refusedHours: v.refused_hours ?? 0,
      waitingHours: v.waiting_hours ?? 0,
      cameras: v.cameras ?? 0,
      shifts: v.shifts ?? 0,
      yield: v.reviewed_hours ? v.yield ?? null : null,
    }))
    .sort((a, b) => b.approvedHours - a.approvedHours || b.recordedHours - a.recordedHours || a.name.localeCompare(b.name));
}

// Workers of one operator over from..to, most approved hours first.
function workersOf(operatorId, from, to) {
  return remember(`${operatorId} ${from} ${to}`, () => load(operatorId, from, to));
}

module.exports = { workersOf };
