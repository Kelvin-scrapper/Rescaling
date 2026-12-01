const express = require('express');
const { pool } = require('./db');
const { runSync } = require('./sync');

const router = express.Router();
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
  console.error(e);
  res.status(500).json({ error: 'Server error' });
});

// Last sync status
router.get('/status', wrap(async (req, res) => {
  const { rows: [last] } = await pool.query('SELECT * FROM sync_runs ORDER BY id DESC LIMIT 1');
  const { rows: [lastOk] } = await pool.query(
    'SELECT * FROM sync_runs WHERE ok ORDER BY id DESC LIMIT 1');
  res.json({ last: last || null, lastOk: lastOk || null });
}));

// Trigger a sync now
router.post('/sync', wrap(async (req, res) => {
  res.json(await runSync());
}));

// One row per day: devices deployed (unique), duplicates, shared devices, log completeness
router.get('/days', wrap(async (req, res) => {
  const n = Math.min(Number(req.query.n) || 30, 120);
  const { rows } = await pool.query(`
    WITH d AS (SELECT * FROM deployment_days ORDER BY day DESC LIMIT $1),
    raw AS (SELECT day, sum(deployments)::int raw, count(*)::int operators
            FROM deployment_counts WHERE day IN (SELECT day FROM d) GROUP BY day),
    pairs AS (SELECT day, operator_id, device_serial, count(*) c
              FROM deployments WHERE day IN (SELECT day FROM d) GROUP BY 1,2,3),
    dups AS (SELECT day, sum(c - 1)::int extra FROM pairs WHERE c > 1 GROUP BY day),
    shared AS (SELECT day, count(*)::int shared FROM
                 (SELECT day, device_serial FROM deployments WHERE day IN (SELECT day FROM d)
                  GROUP BY 1,2 HAVING count(DISTINCT operator_id) > 1) s GROUP BY day),
    logged AS (SELECT day, count(*)::int logged FROM deployments WHERE day IN (SELECT day FROM d) GROUP BY day)
    SELECT d.day, d.total, d.synced_at,
           coalesce(raw.operators, 0) operators,
           coalesce(raw.raw, 0) - coalesce(dups.extra, 0) AS devices,
           coalesce(dups.extra, 0) duplicates,
           coalesce(shared.shared, 0) shared,
           coalesce(logged.logged, 0) logged
    FROM d LEFT JOIN raw USING (day) LEFT JOIN dups USING (day)
           LEFT JOIN shared USING (day) LEFT JOIN logged USING (day)
    ORDER BY d.day DESC`, [n]);
  res.json(rows.map((r) => ({ ...r, complete: r.logged >= r.total })));
}));

// Per-operator summary for one day
router.get('/summary', wrap(async (req, res) => {
  const day = req.query.day;
  if (!isDay(day)) return res.status(400).json({ error: 'day must be YYYY-MM-DD' });
  const [{ rows: ops }, { rows: pairs }, { rows: shared }, { rows: [status] }] = await Promise.all([
    pool.query(`SELECT c.operator_id id, o.name, c.deployments raw
                FROM deployment_counts c JOIN operators o ON o.id = c.operator_id
                WHERE c.day = $1 ORDER BY lower(o.name)`, [day]),
    pool.query(`SELECT operator_id, device_serial, count(*)::int c FROM deployments
                WHERE day = $1 GROUP BY 1,2 HAVING count(*) > 1`, [day]),
    pool.query(`SELECT device_serial, array_agg(DISTINCT operator_id) ops FROM deployments
                WHERE day = $1 GROUP BY 1 HAVING count(DISTINCT operator_id) > 1`, [day]),
    pool.query(`SELECT d.*, (SELECT count(*)::int FROM deployments WHERE day = $1) logged
                FROM deployment_days d WHERE day = $1`, [day]),
  ]);
  const name = Object.fromEntries(ops.map((o) => [o.id, o.name]));
  const result = ops.map((o) => {
    const mine = pairs.filter((p) => p.operator_id === o.id);
    const extra = mine.reduce((s, p) => s + p.c - 1, 0);
    return {
      id: o.id,
      name: o.name,
      raw: o.raw,
      devices: o.raw - extra,
      duplicates: mine.map((p) => ({ device: p.device_serial, times: p.c })),
      shared: shared.filter((s) => s.ops.includes(o.id)).map((s) => ({
        device: s.device_serial,
        with: s.ops.filter((x) => x !== o.id).map((x) => name[x] || x),
      })),
    };
  });
  res.json({
    day,
    total: status?.total ?? 0,
    logged: status?.logged ?? 0,
    complete: status ? status.logged >= status.total : true,
    syncedAt: status?.synced_at ?? null,
    operators: result,
  });
}));

// Deployment log for a day (optionally one operator), with flags per row
router.get('/deployments', wrap(async (req, res) => {
  const { day, operator } = req.query;
  if (!isDay(day)) return res.status(400).json({ error: 'day must be YYYY-MM-DD' });
  const { rows } = await pool.query(`
    SELECT d.id, d.local_time AS time, d.handed_over_at, d.device_serial AS device, d.business_name,
           d.operator_id, o.name AS operator,
           count(*) OVER (PARTITION BY d.operator_id, d.device_serial)::int AS same_operator_count,
           (SELECT array_agg(DISTINCT o2.name) FROM deployments d2 JOIN operators o2 ON o2.id = d2.operator_id
             WHERE d2.day = d.day AND d2.device_serial = d.device_serial AND d2.operator_id <> d.operator_id
           ) AS shared_with
    FROM deployments d JOIN operators o ON o.id = d.operator_id
    WHERE d.day = $1 AND ($2::text IS NULL OR d.operator_id = $2)
    ORDER BY d.handed_over_at DESC`, [day, operator || null]);
  res.json(rows);
}));

// Shift performance per operator for a day + which days have data
router.get('/shifts', wrap(async (req, res) => {
  const { rows: days } = await pool.query(
    `SELECT day, sum(shifts)::int shifts, sum(recorded_hours) recorded, sum(approved_hours) approved
     FROM operator_shifts GROUP BY day ORDER BY day DESC LIMIT 60`);
  const day = isDay(req.query.day) ? req.query.day : days[0]?.day;
  const { rows } = day ? await pool.query(
    `SELECT s.*, o.name FROM operator_shifts s JOIN operators o ON o.id = s.operator_id
     WHERE s.day = $1 ORDER BY s.recorded_hours DESC NULLS LAST`, [day]) : { rows: [] };
  res.json({ day: day || null, days, operators: rows });
}));

module.exports = router;
