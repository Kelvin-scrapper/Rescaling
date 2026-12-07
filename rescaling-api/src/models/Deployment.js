const pool = require('../db');

// ---------- Writes (used by the sync job) ----------

// Saves one day as returned by Rescaling's /v1/metrics/deployments.
// Log rows already stored are kept: every sync returns the newest 500, so
// syncing through the day captures the full log even on busy days.
async function saveDay(day, { operators = [], deployments = [], total = 0, truncated = false }) {
  const client = typeof pool.connect === 'function' ? await pool.connect() : pool;
  try {
    await client.query('BEGIN');
    if (operators.length) {
      await client.query(
        `INSERT INTO operators (id, name) SELECT * FROM unnest($1::text[], $2::text[])
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
        [operators.map((o) => o.id), operators.map((o) => o.name)]
      );
      await client.query(
        `INSERT INTO deployment_counts (day, operator_id, deployments, synced_at)
         SELECT $1::date, ids.id, ids.n, now() FROM unnest($2::text[], $3::int[]) AS ids(id, n)
         ON CONFLICT (day, operator_id) DO UPDATE SET deployments = EXCLUDED.deployments, synced_at = now()`,
        [day, operators.map((o) => o.id), operators.map((o) => o.deployments)]
      );
    }
    if (deployments.length) {
      await client.query(
        `INSERT INTO deployments (id, day, operator_id, device_serial, handed_over_at, local_time, business_name)
         SELECT * FROM unnest($1::text[], $2::date[], $3::text[], $4::text[], $5::timestamptz[], $6::text[], $7::text[])
         ON CONFLICT (id) DO UPDATE SET handed_over_at = COALESCE(EXCLUDED.handed_over_at, deployments.handed_over_at)`,
        [
          deployments.map((x) => x.id),
          deployments.map((x) => x.day || day),
          deployments.map((x) => x.operator_id),
          deployments.map((x) => x.device_serial ?? null),
          // Rescaling calls the handover timestamp deployed_at.
          deployments.map((x) => x.deployed_at ?? x.handed_over_at ?? null),
          deployments.map((x) => x.time ?? null),
          deployments.map((x) => x.business_name || null),
        ]
      );
    }
    await client.query(
      `INSERT INTO deployment_days (day, total, truncated, synced_at) VALUES ($1, $2, $3, now())
       ON CONFLICT (day) DO UPDATE SET total = EXCLUDED.total, truncated = EXCLUDED.truncated, synced_at = now()`,
      [day, total, !!truncated]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    if (client !== pool) client.release();
  }
}

// ---------- Reads (used by the dashboard) ----------

// One row per day, newest first: devices deployed (each device once per
// operator), duplicates, shared devices, and how much of the log is stored.
async function listDays(limit = 30) {
  const { rows } = await pool.query(
    `WITH d AS (SELECT * FROM deployment_days WHERE total > 0 ORDER BY day DESC LIMIT $1),
     raw AS (SELECT day, SUM(deployments)::int AS raw, COUNT(*)::int AS operators
             FROM deployment_counts WHERE day IN (SELECT day FROM d) GROUP BY day),
     pairs AS (SELECT day, operator_id, device_serial, COUNT(*) AS c
               FROM deployments WHERE day IN (SELECT day FROM d) GROUP BY 1, 2, 3),
     dups AS (SELECT day, SUM(c - 1)::int AS extra FROM pairs WHERE c > 1 GROUP BY day),
     shared AS (SELECT day, COUNT(*)::int AS shared FROM
                  (SELECT day, device_serial FROM deployments WHERE day IN (SELECT day FROM d)
                   GROUP BY 1, 2 HAVING COUNT(DISTINCT operator_id) > 1) s GROUP BY day),
     logged AS (SELECT day, COUNT(*)::int AS logged FROM deployments
                WHERE day IN (SELECT day FROM d) GROUP BY day)
     SELECT d.day, d.total, d.synced_at AS "syncedAt",
            COALESCE(raw.operators, 0) AS operators,
            COALESCE(raw.raw, 0) - COALESCE(dups.extra, 0) AS devices,
            COALESCE(dups.extra, 0) AS duplicates,
            COALESCE(shared.shared, 0) AS shared,
            COALESCE(logged.logged, 0) AS logged
     FROM d LEFT JOIN raw USING (day) LEFT JOIN dups USING (day)
            LEFT JOIN shared USING (day) LEFT JOIN logged USING (day)
     ORDER BY d.day DESC`,
    [limit]
  );
  return rows.map((r) => ({ ...r, complete: r.logged >= r.total }));
}

// Operator x day grid for the last `limit` days that had deployments.
// Each cell: devices deployed (each device once), duplicates, shared devices.
async function matrix(limit = 14) {
  const { rows } = await pool.query(
    `WITH d AS (SELECT day FROM deployment_days WHERE total > 0 ORDER BY day DESC LIMIT $1),
     pairs AS (SELECT day, operator_id, device_serial, COUNT(*) AS c
               FROM deployments WHERE day IN (SELECT day FROM d) GROUP BY 1, 2, 3),
     extra AS (SELECT day, operator_id, SUM(c - 1)::int AS dups FROM pairs WHERE c > 1 GROUP BY 1, 2),
     shared_dev AS (SELECT day, device_serial FROM deployments WHERE day IN (SELECT day FROM d)
                    GROUP BY 1, 2 HAVING COUNT(DISTINCT operator_id) > 1),
     op_shared AS (SELECT p.day, p.operator_id, COUNT(*)::int AS shared
                   FROM pairs p JOIN shared_dev s ON s.day = p.day AND s.device_serial = p.device_serial
                   GROUP BY 1, 2)
     SELECT c.day, c.operator_id AS "operatorId", o.name,
            c.deployments - COALESCE(e.dups, 0) AS devices,
            COALESCE(e.dups, 0) AS duplicates, COALESCE(s.shared, 0) AS shared
     FROM deployment_counts c
     JOIN operators o ON o.id = c.operator_id
     LEFT JOIN extra e ON e.day = c.day AND e.operator_id = c.operator_id
     LEFT JOIN op_shared s ON s.day = c.day AND s.operator_id = c.operator_id
     WHERE c.day IN (SELECT day FROM d)`,
    [limit]
  );
  const days = [...new Set(rows.map((r) => r.day))].sort();
  const byOp = new Map();
  for (const r of rows) {
    if (!byOp.has(r.operatorId)) byOp.set(r.operatorId, { id: r.operatorId, name: r.name, cells: {}, total: 0, activeDays: 0 });
    const op = byOp.get(r.operatorId);
    op.cells[r.day] = { devices: r.devices, duplicates: r.duplicates, shared: r.shared };
    op.total += r.devices;
    if (r.devices > 0) op.activeDays += 1;
  }
  const operators = [...byOp.values()]
    .map((o) => ({ ...o, avgPerDay: o.activeDays ? Math.round((o.total / o.activeDays) * 10) / 10 : 0 }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const dayTotals = Object.fromEntries(days.map((day) => [day, operators.reduce((s, o) => s + (o.cells[day]?.devices || 0), 0)]));
  return { days, operators, dayTotals, grandTotal: operators.reduce((s, o) => s + o.total, 0) };
}

// Per-operator figures for one day, with the devices behind each flag.
async function daySummary(day) {
  const [ops, pairs, shared, status, unique] = await Promise.all([
    pool.query(
      `SELECT c.operator_id AS id, o.name, c.deployments AS raw
       FROM deployment_counts c JOIN operators o ON o.id = c.operator_id
       WHERE c.day = $1 ORDER BY lower(o.name)`,
      [day]
    ),
    pool.query(
      `SELECT operator_id, device_serial, COUNT(*)::int AS c FROM deployments
       WHERE day = $1 GROUP BY 1, 2 HAVING COUNT(*) > 1`,
      [day]
    ),
    pool.query(
      `SELECT device_serial, array_agg(DISTINCT operator_id) AS ops FROM deployments
       WHERE day = $1 GROUP BY 1 HAVING COUNT(DISTINCT operator_id) > 1`,
      [day]
    ),
    pool.query(
      `SELECT d.total, d.synced_at, (SELECT COUNT(*)::int FROM deployments WHERE day = $1) AS logged
       FROM deployment_days d WHERE d.day = $1`,
      [day]
    ),
    pool.query('SELECT COUNT(DISTINCT device_serial)::int AS n FROM deployments WHERE day = $1', [day]),
  ]);
  const nameOf = Object.fromEntries(ops.rows.map((o) => [o.id, o.name]));
  const s = status.rows[0];
  return {
    day,
    total: s?.total ?? 0,
    logged: s?.logged ?? 0,
    complete: s ? s.logged >= s.total : true,
    syncedAt: s?.synced_at ?? null,
    uniqueDevices: unique.rows[0].n,
    // Repeated (operator, device) pairs, and how many log rows they cover.
    duplicatePairs: pairs.rows.length,
    flaggedHandovers: pairs.rows.reduce((sum, p) => sum + p.c, 0),
    operators: ops.rows.map((o) => {
      const mine = pairs.rows.filter((p) => p.operator_id === o.id);
      const extra = mine.reduce((sum, p) => sum + p.c - 1, 0);
      return {
        id: o.id,
        name: o.name,
        raw: o.raw,
        devices: o.raw - extra,
        duplicates: mine.map((p) => ({ device: p.device_serial, times: p.c })),
        shared: shared.rows
          .filter((r) => r.ops.includes(o.id))
          .map((r) => ({ device: r.device_serial, with: r.ops.filter((x) => x !== o.id).map((x) => nameOf[x] || x) })),
      };
    }),
  };
}

// The stored log for a day (optionally one operator), newest first, each row
// marked if it's a repeat or a device another operator also deployed.
async function dayLog(day, operatorId = null) {
  const { rows } = await pool.query(
    `SELECT d.id, d.local_time AS time, d.handed_over_at AS "handedOverAt", d.device_serial AS device,
            d.business_name AS "businessName", d.operator_id AS "operatorId", o.name AS operator,
            COUNT(*) OVER (PARTITION BY d.operator_id, d.device_serial)::int AS "sameOperatorCount",
            (SELECT array_agg(DISTINCT o2.name) FROM deployments d2 JOIN operators o2 ON o2.id = d2.operator_id
              WHERE d2.day = d.day AND d2.device_serial = d.device_serial AND d2.operator_id <> d.operator_id
            ) AS "sharedWith",
            fs.recorded AS "recordedHours", fs.approved AS "approvedHours"
     FROM deployments d JOIN operators o ON o.id = d.operator_id
     LEFT JOIN LATERAL (
       SELECT ROUND(SUM(s.recorded_hours), 2) AS recorded, ROUND(SUM(s.approved_hours), 2) AS approved
       FROM device_shifts s WHERE s.day = d.day AND s.device_serial = d.device_serial
       HAVING COUNT(*) > 0
     ) fs ON true
     WHERE d.day = $1 AND ($2::text IS NULL OR d.operator_id = $2)
     ORDER BY d.handed_over_at DESC NULLS LAST, d.local_time DESC`,
    [day, operatorId]
  );
  return rows;
}

// daySummary for each of the last `limit` days that had deployments, newest first.
async function daySummaries(limit = 14) {
  const days = await listDays(limit);
  return Promise.all(days.map((d) => daySummary(d.day)));
}

module.exports = { saveDay, listDays, matrix, daySummary, daySummaries, dayLog };
