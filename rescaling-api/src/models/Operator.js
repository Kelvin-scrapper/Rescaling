const pool = require('../db');

// Operators with deployments since `fromDay`, busiest first.
async function list(fromDay) {
  const { rows } = await pool.query(
    `SELECT o.id, o.name, SUM(c.deployments)::int AS handovers, COUNT(*)::int AS "activeDays"
     FROM deployment_counts c JOIN operators o ON o.id = c.operator_id
     WHERE c.day >= $1
     GROUP BY o.id, o.name
     ORDER BY handovers DESC, lower(o.name)`,
    [fromDay]
  );
  return rows;
}

// One operator's devices since `fromDay`: per day (devices, handovers, flags)
// and per device (which days it went out, how often).
async function history(operatorId, fromDay) {
  const [op, counts, pairs, shared] = await Promise.all([
    pool.query('SELECT id, name FROM operators WHERE id = $1', [operatorId]),
    // Rescaling's own count: complete, but counts a repeated device twice.
    pool.query(
      'SELECT day, deployments FROM deployment_counts WHERE operator_id = $1 AND day >= $2',
      [operatorId, fromDay]
    ),
    // Stored log rows, one per (day, device).
    pool.query(
      `SELECT day, device_serial AS device, COUNT(*)::int AS handovers,
              MIN(local_time) AS "firstTime", MAX(local_time) AS "lastTime"
       FROM deployments WHERE operator_id = $1 AND day >= $2
       GROUP BY day, device_serial`,
      [operatorId, fromDay]
    ),
    // Devices another operator also deployed on the same day.
    pool.query(
      `SELECT d.day, d.device_serial AS device, array_agg(DISTINCT o2.name) AS "with"
       FROM deployments d
       JOIN deployments d2 ON d2.day = d.day AND d2.device_serial = d.device_serial AND d2.operator_id <> d.operator_id
       JOIN operators o2 ON o2.id = d2.operator_id
       WHERE d.operator_id = $1 AND d.day >= $2
       GROUP BY d.day, d.device_serial`,
      [operatorId, fromDay]
    ),
  ]);
  if (!op.rows[0]) return null;

  const sharedKey = new Map(shared.rows.map((s) => [`${s.day}|${s.device}`, s.with]));

  const byDay = new Map();
  for (const c of counts.rows) {
    byDay.set(c.day, { day: c.day, handovers: c.deployments, devices: c.deployments, duplicates: 0, shared: 0, stored: 0 });
  }
  const byDevice = new Map();
  for (const p of pairs.rows) {
    const d = byDay.get(p.day) || { day: p.day, handovers: 0, devices: 0, duplicates: 0, shared: 0, stored: 0 };
    d.stored += p.handovers;
    if (p.handovers > 1) {
      d.duplicates += 1;
      d.devices -= p.handovers - 1; // each device counts once per day
    }
    const sharedWith = sharedKey.get(`${p.day}|${p.device}`) || null;
    if (sharedWith) d.shared += 1;
    byDay.set(p.day, d);

    if (!byDevice.has(p.device)) byDevice.set(p.device, { device: p.device, handovers: 0, days: [] });
    const dev = byDevice.get(p.device);
    dev.handovers += p.handovers;
    dev.days.push({ day: p.day, handovers: p.handovers, sharedWith });
  }

  // Every handover the server has seen is kept, so Rescaling's 500-a-day cap
  // doesn't apply here: a day is only partial if fewer rows are stored than
  // Rescaling counts for this operator (the server missed them before they
  // dropped off Rescaling's list).
  const days = [...byDay.values()]
    .map(({ stored, ...d }) => ({ ...d, partial: stored < d.handovers }))
    .sort((a, b) => (a.day < b.day ? 1 : -1));
  const devices = [...byDevice.values()]
    .map((d) => {
      d.days.sort((a, b) => (a.day < b.day ? -1 : 1));
      return {
        ...d,
        daysOut: d.days.length,
        firstDay: d.days[0].day,
        lastDay: d.days[d.days.length - 1].day,
        repeated: d.days.some((x) => x.handovers > 1),
        shared: d.days.some((x) => x.sharedWith),
      };
    })
    .sort((a, b) => b.daysOut - a.daysOut || b.handovers - a.handovers || a.device.localeCompare(b.device));

  return {
    operator: op.rows[0],
    from: fromDay,
    days,
    devices,
    totals: {
      devices: days.reduce((s, d) => s + d.devices, 0),
      handovers: days.reduce((s, d) => s + d.handovers, 0),
      uniqueDevices: devices.length,
      activeDays: days.filter((d) => d.handovers > 0).length,
      duplicates: days.reduce((s, d) => s + d.duplicates, 0),
      shared: days.reduce((s, d) => s + d.shared, 0),
    },
  };
}

module.exports = { list, history };
