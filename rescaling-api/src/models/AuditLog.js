const pool = require('../db');

// Actions written to the log (shown to Admins on the Logs page).
const ACTIONS = [
  'login',          // signed in
  'login_failed',   // wrong password / unknown email / other domain / deactivated
  'logout',
  'user_created',
  'user_updated',   // name or role changed
  'password_reset',
  'user_deactivated',
  'user_reactivated',
  'sync_manual',    // "Sync Live Data"
];

// Never throws: a logging failure must not break the request it describes.
async function record({ user = null, email = null, action, detail = null, ip = null }) {
  try {
    await pool.query(
      'INSERT INTO audit_log (user_id, user_email, action, detail, ip) VALUES ($1, $2, $3, $4, $5)',
      [user?.id ?? null, user?.email ?? email ?? null, action, detail, ip]
    );
  } catch (err) {
    console.error('[audit] could not record', action, err.message);
  }
}

// Newest first. Optional filters: one user, one action.
async function list({ userId = null, action = null, limit = 200 } = {}) {
  const { rows } = await pool.query(
    `SELECT a.id, a.at, a.user_id AS "userId", a.user_email AS "userEmail", u.name AS "userName",
            a.action, a.detail, a.ip
     FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
     WHERE ($1::int IS NULL OR a.user_id = $1) AND ($2::text IS NULL OR a.action = $2)
     ORDER BY a.at DESC, a.id DESC
     LIMIT $3`,
    [userId, action, limit]
  );
  return rows;
}

module.exports = { ACTIONS, record, list };
