const pool = require('../db');

// Saves one day of Rescaling's per-operator shift breakdown.
async function saveDay(day, rows) {
  rows = rows.filter((r) => r.key && (r.values?.shifts || r.values?.recorded_hours));
  if (!rows.length) return 0;
  const v = (k) => rows.map((r) => r.values?.[k] ?? null);
  await pool.query(
    `INSERT INTO operators (id, name) SELECT * FROM unnest($1::text[], $2::text[])
     ON CONFLICT (id) DO NOTHING`,
    [rows.map((r) => r.key), rows.map((r) => r.name || r.key)]
  );
  await pool.query(
    `INSERT INTO operator_shifts (day, operator_id, cameras, shifts, recorded_hours, approved_hours,
                                  waiting_hours, refused_hours, reviewed_hours, yield, synced_at)
     SELECT $1::date, t.*, now() FROM unnest($2::text[], $3::int[], $4::int[], $5::numeric[], $6::numeric[],
                                            $7::numeric[], $8::numeric[], $9::numeric[], $10::numeric[]) AS t
     ON CONFLICT (day, operator_id) DO UPDATE SET
       cameras = EXCLUDED.cameras, shifts = EXCLUDED.shifts, recorded_hours = EXCLUDED.recorded_hours,
       approved_hours = EXCLUDED.approved_hours, waiting_hours = EXCLUDED.waiting_hours,
       refused_hours = EXCLUDED.refused_hours, reviewed_hours = EXCLUDED.reviewed_hours,
       yield = EXCLUDED.yield, synced_at = now()`,
    [day, rows.map((r) => r.key), v('cameras'), v('shifts'), v('recorded_hours'), v('approved_hours'),
     v('waiting_hours'), v('refused_hours'), v('reviewed_hours'), v('yield')]
  );
  return rows.length;
}

// Days that have shift data, newest first, with totals.
async function listDays(limit = 60) {
  const { rows } = await pool.query(
    `SELECT day, SUM(shifts)::int AS shifts, SUM(recorded_hours) AS recorded, SUM(approved_hours) AS approved
     FROM operator_shifts GROUP BY day ORDER BY day DESC LIMIT $1`,
    [limit]
  );
  return rows;
}

async function forDay(day) {
  const { rows } = await pool.query(
    `SELECT s.day, s.operator_id AS "operatorId", o.name, s.cameras, s.shifts,
            s.recorded_hours AS "recordedHours", s.approved_hours AS "approvedHours",
            s.waiting_hours AS "waitingHours", s.refused_hours AS "refusedHours",
            s.reviewed_hours AS "reviewedHours", s.yield
     FROM operator_shifts s JOIN operators o ON o.id = s.operator_id
     WHERE s.day = $1 ORDER BY s.recorded_hours DESC NULLS LAST`,
    [day]
  );
  return rows;
}

// Each operator's figures added up over from..to (one operator when operatorId is given),
// with the team manager Rescaling says they report to now. A manager who also
// deploys cameras counts in their own team.
async function totals(from, to, operatorId = null) {
  const { rows } = await pool.query(
    `SELECT s.operator_id AS "operatorId", o.name,
            CASE WHEN r.roles LIKE '%manager%' THEN r.name ELSE NULLIF(r.reports_to, '') END AS manager,
            COUNT(*)::int AS days,
            COALESCE(SUM(s.cameras), 0)::int AS cameras, COALESCE(SUM(s.shifts), 0)::int AS shifts,
            COALESCE(SUM(s.recorded_hours), 0) AS "recordedHours", COALESCE(SUM(s.approved_hours), 0) AS "approvedHours",
            COALESCE(SUM(s.refused_hours), 0) AS "refusedHours", COALESCE(SUM(s.waiting_hours), 0) AS "waitingHours"
     FROM operator_shifts s JOIN operators o ON o.id = s.operator_id
     LEFT JOIN operator_return_stats r ON r.operator_id = s.operator_id
     WHERE s.day BETWEEN $1::date AND $2::date AND ($3::text IS NULL OR s.operator_id = $3)
     GROUP BY s.operator_id, o.name, r.roles, r.name, r.reports_to ORDER BY o.name`,
    [from, to, operatorId]
  );
  return rows;
}

// Figures for every day that has shift data, newest first.
async function dayTotals(operatorId = null) {
  const { rows } = await pool.query(
    `SELECT day, 1::int AS days,
            COALESCE(SUM(cameras), 0)::int AS cameras, COALESCE(SUM(shifts), 0)::int AS shifts,
            COALESCE(SUM(recorded_hours), 0) AS "recordedHours", COALESCE(SUM(approved_hours), 0) AS "approvedHours",
            COALESCE(SUM(refused_hours), 0) AS "refusedHours", COALESCE(SUM(waiting_hours), 0) AS "waitingHours"
     FROM operator_shifts WHERE ($1::text IS NULL OR operator_id = $1)
     GROUP BY day ORDER BY day DESC`,
    [operatorId]
  );
  return rows;
}

// Each operator's approved hours on each day of from..to.
async function approvedByDay(from, to, operatorId = null) {
  const { rows } = await pool.query(
    `SELECT operator_id AS "operatorId", day, COALESCE(approved_hours, 0) AS "approvedHours"
     FROM operator_shifts
     WHERE day BETWEEN $1::date AND $2::date AND ($3::text IS NULL OR operator_id = $3)`,
    [from, to, operatorId]
  );
  return rows;
}

module.exports = { saveDay, listDays, forDay, dayTotals, approvedByDay, totals };
