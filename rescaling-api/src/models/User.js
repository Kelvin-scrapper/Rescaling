const bcrypt = require('bcrypt');
const pool = require('../db');
const { isAllowedEmail, domainMessage } = require('../utils/emailDomain');

const SALT_ROUNDS = 10;
const ROLES = ['Admin', 'Viewer'];

const MAX_EMAIL_LENGTH = 254;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

// Checked against when the email doesn't exist, so a failed login takes about
// as long whether or not the account exists.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', SALT_ROUNDS);

async function findByEmail(email) {
  const { rows } = await pool.query(
    'SELECT id, name, email, role, password_hash, deactivated_at FROM users WHERE lower(email) = lower($1)',
    [email]
  );
  return rows[0] || null;
}

// The signed-in user for an authenticated request. Deactivated accounts
// aren't returned, so their sessions end on the next request.
async function findActiveById(id) {
  const { rows } = await pool.query(
    'SELECT id, name, email, role FROM users WHERE id = $1 AND deactivated_at IS NULL',
    [id]
  );
  return rows[0] || null;
}

async function count() {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM users');
  return rows[0].count;
}

async function create({ name, email, password, role }) {
  if (!isAllowedEmail(email)) throw new Error(domainMessage());
  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
  const { rows } = await pool.query(
    `INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, $4)
     RETURNING id, name, email, role`,
    [name, email, passwordHash, role]
  );
  return rows[0];
}

// Only the fields given are changed. `active: false` deactivates, `true` reactivates.
async function update(id, { name, role, password, active }) {
  const values = [id];
  const sets = [];
  const set = (column, value) => {
    values.push(value);
    sets.push(`${column} = $${values.length}`);
  };
  if (name !== undefined) set('name', name);
  if (role !== undefined) set('role', role);
  if (password !== undefined) set('password_hash', await bcrypt.hash(password, SALT_ROUNDS));
  if (active === false) sets.push('deactivated_at = COALESCE(deactivated_at, now())');
  if (active === true) sets.push('deactivated_at = NULL');
  if (!sets.length) return findActiveById(id);
  const { rows } = await pool.query(
    `UPDATE users SET ${sets.join(', ')} WHERE id = $1 RETURNING id, name, email, role`,
    values
  );
  return rows[0] || null;
}

async function verifyPassword(user, password) {
  return bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
}

module.exports = {
  ROLES,
  MAX_EMAIL_LENGTH,
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH,
  findByEmail,
  findActiveById,
  count,
  create,
  update,
  verifyPassword,
};
