const pool = require('../db');

// A deployment "has footage" when its camera recorded more than this many hours
// that day. 0.1 h matches Rescaling's own "with footage" rate (94.0% vs 93.9%
// on a test day); counting any shift at all overstates it (98.6%).
const MIN_HOURS = 0.1;

// ---------- Writes (sync job) ----------

async function saveShifts(shifts) {
  if (!shifts.length) return 0;
  const col = (fn) => shifts.map(fn);
  await pool.query(
    `INSERT INTO device_shifts (id, day, device_serial, operator_name, card_upload_id, recorded_hours, approved_hours, refused_hours, synced_at)
     SELECT t.*, now() FROM unnest($1::text[], $2::date[], $3::text[], $4::text[], $5::text[], $6::numeric[], $7::numeric[], $8::numeric[]) AS t
     ON CONFLICT (id) DO UPDATE SET
       day = EXCLUDED.day, device_serial = EXCLUDED.device_serial, operator_name = EXCLUDED.operator_name,
       recorded_hours = EXCLUDED.recorded_hours, approved_hours = EXCLUDED.approved_hours,
       refused_hours = EXCLUDED.refused_hours, synced_at = now()`,
    [
      col((s) => s.id), col((s) => s.day), col((s) => s.device), col((s) => s.operator || null),
      col((s) => s.card_upload_id || null), col((s) => s.values?.recorded_hours ?? null),
      col((s) => s.values?.approved_hours ?? null), col((s) => s.values?.refused_hours ?? null),
    ]
  );
  return shifts.length;
}

async function saveReturnStats(people) {
  const rows = people.filter((p) => p.id);
  if (!rows.length) return 0;
  const col = (fn) => rows.map(fn);
  await pool.query(
    `INSERT INTO operator_return_stats (operator_id, name, roles, reports_to, handovers, out_now, out_median_days, back,
                                       back_median_days, not_back, unknown_device, last_heard_at, out_of_touch, synced_at)
     SELECT t.*, now() FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::int[], $6::int[], $7::numeric[], $8::int[],
                                   $9::numeric[], $10::int[], $11::int[], $12::timestamptz[], $13::boolean[]) AS t
     ON CONFLICT (operator_id) DO UPDATE SET
       name = EXCLUDED.name, roles = EXCLUDED.roles, reports_to = EXCLUDED.reports_to, handovers = EXCLUDED.handovers,
       out_now = EXCLUDED.out_now, out_median_days = EXCLUDED.out_median_days, back = EXCLUDED.back,
       back_median_days = EXCLUDED.back_median_days, not_back = EXCLUDED.not_back, unknown_device = EXCLUDED.unknown_device,
       last_heard_at = EXCLUDED.last_heard_at, out_of_touch = EXCLUDED.out_of_touch, synced_at = now()`,
    [
      col((p) => p.id), col((p) => p.name || p.id), col((p) => (p.roles || []).join(',')), col((p) => p.reports_to || null),
      col((p) => p.handovers ?? null), col((p) => p.out_now ?? null), col((p) => p.out_median_days ?? null), col((p) => p.back ?? null),
      col((p) => p.back_median_days ?? null), col((p) => p.not_back ?? null), col((p) => p.unknown_device ?? null),
      col((p) => p.last_heard_at || null), col((p) => !!p.out_of_touch),
    ]
  );
  return rows.length;
}

// ---------- Reads ----------

// The newest day Rescaling has processed footage for, and the oldest day we hold.
async function coverage() {
  const { rows } = await pool.query('SELECT MIN(day) AS "from", MAX(day) AS "through" FROM device_shifts');
  return rows[0];
}

// Deployments since `fromDay` that produced no footage, by day / operator / device.
async function emptyDeployments(fromDay) {
  const cov = await coverage();
  const through = cov.through; // days after this aren't processed yet
  const params = [fromDay, MIN_HOURS];
  const withFootage = `
    WITH fs AS (SELECT day, device_serial FROM device_shifts WHERE day >= $1
                GROUP BY 1, 2 HAVING SUM(recorded_hours) > $2),
    dd AS (SELECT d.*, (fs.device_serial IS NOT NULL) AS has_footage
           FROM deployments d LEFT JOIN fs ON fs.day = d.day AND fs.device_serial = d.device_serial
           WHERE d.day >= $1)`;
  const [days, ops, devices] = await Promise.all([
    pool.query(
      `${withFootage}
       SELECT dd.day, COUNT(*)::int AS logged, COUNT(*) FILTER (WHERE has_footage)::int AS "withFootage",
              COUNT(*) FILTER (WHERE NOT has_footage)::int AS empty,
              MAX(dday.total) AS total
       FROM dd LEFT JOIN deployment_days dday ON dday.day = dd.day
       GROUP BY dd.day ORDER BY dd.day DESC`,
      params
    ),
    pool.query(
      `${withFootage}
       SELECT dd.operator_id AS id, o.name, COUNT(*)::int AS deployments,
              COUNT(*) FILTER (WHERE NOT has_footage)::int AS empty
       FROM dd JOIN operators o ON o.id = dd.operator_id
       WHERE ($3::date IS NOT NULL AND dd.day <= $3)
       GROUP BY dd.operator_id, o.name
       ORDER BY empty DESC, lower(o.name)`,
      [...params, through]
    ),
    // Cameras that came back empty on 2+ processed days: likely faulty.
    pool.query(
      `${withFootage}
       SELECT device_serial AS device, COUNT(DISTINCT day) FILTER (WHERE NOT has_footage)::int AS "emptyDays",
              COUNT(DISTINCT day)::int AS "daysOut", MAX(day) FILTER (WHERE NOT has_footage) AS "lastEmpty",
              array_agg(DISTINCT o.name) FILTER (WHERE NOT has_footage) AS operators
       FROM dd JOIN operators o ON o.id = dd.operator_id
       WHERE ($3::date IS NOT NULL AND dd.day <= $3)
       GROUP BY device_serial
       HAVING COUNT(DISTINCT day) FILTER (WHERE NOT has_footage) >= 2
       ORDER BY "emptyDays" DESC, "lastEmpty" DESC
       LIMIT 100`,
      [...params, through]
    ),
  ]);
  return {
    processedThrough: through,
    footageFrom: cov.from,
    days: days.rows.map((d) => ({ ...d, pending: !through || d.day > through })),
    operators: ops.rows.map((o) => ({ ...o, rate: o.deployments ? Math.round((o.empty / o.deployments) * 1000) / 1000 : 0 })),
    devices: devices.rows,
  };
}

// The empty deployments of one processed day.
async function emptyOnDay(day) {
  const { rows } = await pool.query(
    `SELECT d.id, d.local_time AS time, d.device_serial AS device, d.operator_id AS "operatorId", o.name AS operator,
            (SELECT MAX(s.day) FROM device_shifts s WHERE s.device_serial = d.device_serial AND s.recorded_hours > $2 AND s.day < d.day)
              AS "lastFootageBefore"
     FROM deployments d JOIN operators o ON o.id = d.operator_id
     WHERE d.day = $1
       AND NOT EXISTS (SELECT 1 FROM device_shifts s WHERE s.day = d.day AND s.device_serial = d.device_serial
                       GROUP BY s.day HAVING SUM(s.recorded_hours) > $2)
     ORDER BY lower(o.name), d.local_time`,
    [day, MIN_HOURS]
  );
  return rows;
}

// Cameras whose latest handover has no footage since, on a day already
// processed: still in the field, lost, or the card never uploaded.
async function overdueCameras() {
  const cov = await coverage();
  if (!cov.through) return { processedThrough: null, cameras: [] };
  const { rows } = await pool.query(
    `WITH last AS (
       SELECT DISTINCT ON (device_serial) device_serial, day, local_time, operator_id
       FROM deployments ORDER BY device_serial, day DESC, handed_over_at DESC NULLS LAST, local_time DESC
     ),
     fs AS (SELECT day, device_serial FROM device_shifts GROUP BY 1, 2 HAVING SUM(recorded_hours) > $3)
     SELECT l.device_serial AS device, l.day AS "lastDeployed", l.local_time AS time,
            l.operator_id AS "operatorId", o.name AS operator,
            (SELECT MAX(fs.day) FROM fs WHERE fs.device_serial = l.device_serial) AS "lastFootage",
            (CURRENT_DATE - l.day)::int AS "daysOut"
     FROM last l JOIN operators o ON o.id = l.operator_id
     WHERE l.day <= $1 AND l.day >= $2
       AND NOT EXISTS (SELECT 1 FROM fs WHERE fs.device_serial = l.device_serial AND fs.day >= l.day)
     ORDER BY l.day ASC, lower(o.name)`,
    [cov.through, cov.from, MIN_HOURS]
  );
  return { processedThrough: cov.through, footageFrom: cov.from, cameras: rows };
}

// Rescaling's per-operator return figures (operators only, not managers).
async function returnStats() {
  const { rows } = await pool.query(
    `SELECT operator_id AS id, name, reports_to AS "reportsTo", handovers, out_now AS "outNow",
            out_median_days AS "outMedianDays", back, back_median_days AS "backMedianDays",
            not_back AS "notBack", last_heard_at AS "lastHeardAt", out_of_touch AS "outOfTouch", synced_at AS "syncedAt"
     FROM operator_return_stats
     WHERE roles LIKE '%operator%' AND roles NOT LIKE '%manager%'
     ORDER BY out_of_touch DESC, out_now DESC, lower(name)`
  );
  return rows;
}

// The monos one operator's footage came from on one day (stored shifts).
async function operatorDevices(day, operatorName) {
  const { rows } = await pool.query(
    `SELECT device_serial AS device, COUNT(*)::int AS shifts,
            ROUND(SUM(recorded_hours), 2) AS "recordedHours",
            ROUND(SUM(approved_hours), 2) AS "approvedHours",
            ROUND(SUM(refused_hours), 2) AS "refusedHours"
     FROM device_shifts
     WHERE day = $1 AND lower(operator_name) = lower($2)
     GROUP BY device_serial
     ORDER BY SUM(recorded_hours) DESC NULLS LAST, device_serial`,
    [day, operatorName]
  );
  return rows;
}

// The stored shift ids of some devices on one day (for their clip bars).
async function shiftIds(day, serials) {
  const { rows } = await pool.query(
    `SELECT id, device_serial AS device FROM device_shifts
     WHERE day = $1 AND device_serial = ANY($2::text[]) AND recorded_hours > 0
     ORDER BY device_serial, id`,
    [day, serials]
  );
  return rows;
}

module.exports = { MIN_HOURS, operatorDevices, shiftIds, saveShifts, saveReturnStats, coverage, emptyDeployments, emptyOnDay, overdueCameras, returnStats };
