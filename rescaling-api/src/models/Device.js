const pool = require('../db');

// Serials seen in stored deployments that contain `q`, most recently deployed first.
async function search(q, limit = 20) {
  const { rows } = await pool.query(
    `SELECT device_serial AS device, COUNT(*)::int AS handovers,
            COUNT(DISTINCT day)::int AS "daysOut", MAX(day) AS "lastDay"
     FROM deployments
     WHERE device_serial ILIKE '%' || $1 || '%'
     GROUP BY device_serial
     ORDER BY MAX(day) DESC, device_serial
     LIMIT $2`,
    [q, limit]
  );
  return rows;
}

// Every stored handover of one device, newest first.
async function deployments(serial) {
  const { rows } = await pool.query(
    `SELECT d.id, d.day, d.local_time AS time, d.handed_over_at AS "handedOverAt",
            d.operator_id AS "operatorId", o.name AS operator, d.business_name AS "businessName"
     FROM deployments d JOIN operators o ON o.id = d.operator_id
     WHERE upper(d.device_serial) = upper($1)
     ORDER BY d.day DESC, d.handed_over_at DESC NULLS LAST, d.local_time DESC`,
    [serial]
  );
  return rows;
}

module.exports = { search, deployments };
