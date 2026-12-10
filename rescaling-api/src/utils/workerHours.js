// The workers under an operator and their hours, straight from Rescaling's
// shift catalogue. Nothing is stored: answers are only kept for a few minutes.
const rescaling = require('./rescalingClient');

const KEEP_MS = 5 * 60 * 1000;
const cache = new Map(); // "operator from to" -> { at, promise }

async function load(operatorId, from, to) {
  const data = await rescaling.get('/v1/catalog/shifts/breakdown', {
    country: process.env.RESCALING_COUNTRY || 'KE',
    team: process.env.RESCALING_TEAM || '01a1b640-dfee-7187-9065-443e5efa243a',
    shift_operator: process.env.RESCALING_SHIFT_OPERATOR || '01a1b74f-2194-7351-aac9-d684515bd049',
    by: 'worker', period: 'all', operator: operatorId, first_day: from, last_day: to,
  });
  return (data.rows || [])
    .map(({ key, name, values: v = {} }) => ({
      workerId: key || null,
      name: name || 'Worker not recorded',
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
  const now = Date.now();
  for (const [k, v] of cache) if (now - v.at > KEEP_MS) cache.delete(k);
  const key = `${operatorId} ${from} ${to}`;
  if (!cache.has(key)) {
    const promise = load(operatorId, from, to);
    cache.set(key, { at: now, promise });
    promise.catch(() => cache.delete(key)); // a failure is not remembered
  }
  return cache.get(key).promise;
}

module.exports = { workersOf };
