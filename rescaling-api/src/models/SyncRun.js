const pool = require('../db');

async function start() {
  const { rows } = await pool.query('INSERT INTO sync_runs DEFAULT VALUES RETURNING id');
  return rows[0].id;
}

async function finish(id, ok, message) {
  await pool.query('UPDATE sync_runs SET finished_at = now(), ok = $2, message = $3 WHERE id = $1', [
    id,
    ok,
    String(message).slice(0, 500),
  ]);
}

// The latest run (may still be going or have failed) and the latest successful one.
async function status() {
  const cols = `id, started_at AS "startedAt", finished_at AS "finishedAt", ok, message`;
  const [last, lastOk] = await Promise.all([
    pool.query(`SELECT ${cols} FROM sync_runs ORDER BY id DESC LIMIT 1`),
    pool.query(`SELECT ${cols} FROM sync_runs WHERE ok ORDER BY id DESC LIMIT 1`),
  ]);
  return { last: last.rows[0] || null, lastOk: lastOk.rows[0] || null };
}

module.exports = { start, finish, status };
