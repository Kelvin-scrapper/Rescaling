const User = require('../models/User');
const AuditLog = require('../models/AuditLog');
const { isAllowedEmail, domainMessage } = require('../utils/emailDomain');

// All endpoints here are Admin-only (see routes/users.js).

function validPassword(p) {
  return typeof p === 'string' && p.length >= User.MIN_PASSWORD_LENGTH && p.length <= User.MAX_PASSWORD_LENGTH;
}
const passwordRule = `Password must be ${User.MIN_PASSWORD_LENGTH}–${User.MAX_PASSWORD_LENGTH} characters`;

// GET /users
async function list(req, res) {
  res.json(await User.list());
}

// POST /users { name, email, role, password }
async function create(req, res) {
  const { name, email, role, password } = req.body ?? {};
  const cleanName = typeof name === 'string' ? name.trim() : '';
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!cleanName || cleanName.length > 100) return res.status(400).json({ error: 'Name is required (up to 100 characters)' });
  if (!cleanEmail || cleanEmail.length > User.MAX_EMAIL_LENGTH || !/^[^\s@]+@[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ error: 'A valid email is required' });
  }
  if (!isAllowedEmail(cleanEmail)) return res.status(400).json({ error: domainMessage() });
  if (!User.ROLES.includes(role)) return res.status(400).json({ error: `Role must be one of ${User.ROLES.join(', ')}` });
  if (!validPassword(password)) return res.status(400).json({ error: passwordRule });
  if (await User.findByEmail(cleanEmail)) return res.status(409).json({ error: 'An account with this email already exists' });

  const created = await User.create({ name: cleanName, email: cleanEmail, password, role });
  await AuditLog.record({ user: req.user, action: 'user_created', detail: `${cleanEmail} (${role})`, ip: req.ip });
  res.status(201).json(await User.findById(created.id));
}

// PATCH /users/:id { name?, role?, active?, password? }
async function update(req, res) {
  const id = Number(req.params.id);
  const target = Number.isInteger(id) ? await User.findById(id) : null;
  if (!target) return res.status(404).json({ error: 'User not found' });

  const { name, role, active, password } = req.body ?? {};
  const changes = {};
  if (name !== undefined) {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) return res.status(400).json({ error: 'Name is required (up to 100 characters)' });
    changes.name = name.trim();
  }
  if (role !== undefined) {
    if (!User.ROLES.includes(role)) return res.status(400).json({ error: `Role must be one of ${User.ROLES.join(', ')}` });
    changes.role = role;
  }
  if (active !== undefined) {
    if (typeof active !== 'boolean') return res.status(400).json({ error: 'active must be true or false' });
    changes.active = active;
  }
  if (password !== undefined) {
    if (!validPassword(password)) return res.status(400).json({ error: passwordRule });
    changes.password = password;
  }

  const self = target.id === req.user.id;
  if (self && (changes.active === false || (changes.role && changes.role !== 'Admin'))) {
    return res.status(400).json({ error: "You can't deactivate your own account or remove your own Admin role" });
  }
  // Always keep at least one active Admin.
  const losesAdmin =
    target.role === 'Admin' && target.active && (changes.active === false || (changes.role && changes.role !== 'Admin'));
  if (losesAdmin && (await User.countActiveAdmins()) <= 1) {
    return res.status(400).json({ error: 'There must always be at least one active Admin' });
  }
  if (changes.active === true && !isAllowedEmail(target.email)) {
    return res.status(400).json({ error: domainMessage() });
  }

  await User.update(id, changes);

  const ip = req.ip;
  if (changes.password) await AuditLog.record({ user: req.user, action: 'password_reset', detail: target.email, ip });
  if (changes.active === false && target.active) await AuditLog.record({ user: req.user, action: 'user_deactivated', detail: target.email, ip });
  if (changes.active === true && !target.active) await AuditLog.record({ user: req.user, action: 'user_reactivated', detail: target.email, ip });
  const edits = [];
  if (changes.name && changes.name !== target.name) edits.push(`name → ${changes.name}`);
  if (changes.role && changes.role !== target.role) edits.push(`role ${target.role} → ${changes.role}`);
  if (edits.length) await AuditLog.record({ user: req.user, action: 'user_updated', detail: `${target.email}: ${edits.join(', ')}`, ip });

  res.json(await User.findById(id));
}

// GET /users/logs?user=<id>&action=<action>&limit=200
async function logs(req, res) {
  const userId = req.query.user ? Number(req.query.user) : null;
  if (userId !== null && !Number.isInteger(userId)) return res.status(400).json({ error: 'user must be a user id' });
  const action = typeof req.query.action === 'string' && req.query.action ? req.query.action : null;
  if (action && !AuditLog.ACTIONS.includes(action)) return res.status(400).json({ error: 'Unknown action' });
  const limit = Math.min(Math.max(Number(req.query.limit) || 200, 1), 1000);
  res.json({ actions: AuditLog.ACTIONS, entries: await AuditLog.list({ userId, action, limit }) });
}

module.exports = { list, create, update, logs };
