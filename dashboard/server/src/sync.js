// Pulls data from Rescaling and stores it in Postgres. Runs every SYNC_MINUTES.
const config = require('./config');
const rescaling = require('./rescaling');
const { pool } = require('./db');

function localToday() {
  // 'YYYY-MM-DD' in the configured timezone
  return new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone }).format(new Date());
}

function daysBack(n) {
  const out = [];
  const t = new Date(localToday() + 'T00:00:00Z');
  for (let i = 0; i < n; i++) {
    const d = new Date(t);
    d.setUTCDate(d.getUTCDate() - i);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

async function syncDeploymentDay(client, day) {
  const dep = await rescaling.get('/v1/metrics/deployments', {
    country: config.country, team: config.team, day, limit: 500,
  });
  const ops = dep.operators || [];
  const rows = dep.deployments || [];

  await client.query('BEGIN');
  try {
    if (ops.length) {
      await client.query(
        `INSERT INTO operators (id, name)
         SELECT * FROM unnest($1::text[], $2::text[])
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
        [ops.map((o) => o.id), ops.map((o) => o.name)]
      );
      await client.query(
        `INSERT INTO deployment_counts (day, operator_id, deployments, synced_at)
         SELECT $1::date, * , now() FROM unnest($2::text[], $3::int[])
         ON CONFLICT (day, operator_id) DO UPDATE SET deployments = EXCLUDED.deployments, synced_at = now()`,
        [day, ops.map((o) => o.id), ops.map((o) => o.deployments)]
      );
    }
    if (rows.length) {
      // New rows are added; rows seen before are kept. Because every sync returns the
      // newest 500, syncing all day long captures the full log even on busy days.
      await client.query(
        `INSERT INTO deployments (id, day, operator_id, device_serial, handed_over_at, local_time, business_name)
         SELECT * FROM unnest($1::text[], $2::date[], $3::text[], $4::text[], $5::timestamptz[], $6::text[], $7::text[])
         ON CONFLICT (id) DO NOTHING`,
        [
          rows.map((x) => x.id),
          rows.map((x) => x.day || day),
          rows.map((x) => x.operator_id),
          rows.map((x) => x.device_serial),
          rows.map((x) => x.handed_over_at),
          rows.map((x) => x.time),
          rows.map((x) => x.business_name || null),
        ]
      );
    }
    await client.query(
      `INSERT INTO deployment_days (day, total, truncated, synced_at) VALUES ($1, $2, $3, now())
       ON CONFLICT (day) DO UPDATE SET total = EXCLUDED.total, truncated = EXCLUDED.truncated, synced_at = now()`,
      [day, dep.total || 0, !!dep.truncated]
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  }
  return rows.length;
}

async function syncShiftDay(client, day) {
  const bd = await rescaling.get('/v1/catalog/shifts/breakdown', {
    country: config.country, team: config.team, shift_operator: config.shiftOperator,
    day, by: 'operator', period: 'all',
  });
  const rows = (bd.rows || []).filter((r) => r.key && (r.values?.shifts || r.values?.recorded_hours));
  if (!rows.length) return 0;
  const v = (k) => rows.map((r) => r.values?.[k] ?? null);
  await client.query(
    `INSERT INTO operators (id, name) SELECT * FROM unnest($1::text[], $2::text[])
     ON CONFLICT (id) DO NOTHING`,
    [rows.map((r) => r.key), rows.map((r) => r.name || r.key)]
  );
  await client.query(
    `INSERT INTO operator_shifts (day, operator_id, cameras, shifts, recorded_hours, approved_hours,
                                  waiting_hours, refused_hours, reviewed_hours, yield, synced_at)
     SELECT $1::date, *, now() FROM unnest($2::text[], $3::int[], $4::int[], $5::numeric[], $6::numeric[],
                                          $7::numeric[], $8::numeric[], $9::numeric[], $10::numeric[])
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

let running = false;

async function runSync() {
  if (running) return { skipped: true };
  running = true;
  const { rows: [run] } = await pool.query('INSERT INTO sync_runs DEFAULT VALUES RETURNING id');
  const client = await pool.connect();
  let deployments = 0, shiftRows = 0;
  try {
    for (const day of daysBack(config.deploymentDays)) deployments += await syncDeploymentDay(client, day);
    for (const day of daysBack(config.shiftDays)) shiftRows += await syncShiftDay(client, day);
    const msg = `${deployments} deployment rows, ${shiftRows} operator-shift rows`;
    await pool.query('UPDATE sync_runs SET finished_at = now(), ok = true, message = $2 WHERE id = $1', [run.id, msg]);
    console.log(`[sync] ok: ${msg}`);
    return { ok: true, message: msg };
  } catch (e) {
    await pool.query('UPDATE sync_runs SET finished_at = now(), ok = false, message = $2 WHERE id = $1',
      [run.id, String(e.message).slice(0, 500)]);
    console.error('[sync] failed:', e.message);
    return { ok: false, message: e.message };
  } finally {
    client.release();
    running = false;
  }
}

function startScheduler() {
  runSync();
  setInterval(runSync, config.syncMinutes * 60 * 1000);
}

module.exports = { runSync, startScheduler, localToday };
