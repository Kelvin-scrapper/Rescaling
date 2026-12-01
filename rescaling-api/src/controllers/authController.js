const User = require('../models/User');
const TokenBlacklist = require('../models/TokenBlacklist');
const AuditLog = require('../models/AuditLog');
const { signAccessToken } = require('../utils/jwt');
const { isAllowedEmail, domainMessage } = require('../utils/emailDomain');

async function login(req, res) {
  // req.body is undefined when the request has no JSON body / wrong Content-Type.
  const { email, password } = req.body ?? {};
  if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
    return res.status(400).json({ error: 'email and password are required' });
  }
  if (email.length > User.MAX_EMAIL_LENGTH || password.length > User.MAX_PASSWORD_LENGTH) {
    return res.status(400).json({ error: 'email or password is too long' });
  }

  const normalizedEmail = email.trim().toLowerCase();
  // Outside the company domain: refused before any account lookup.
  if (!isAllowedEmail(normalizedEmail)) {
    console.warn(`[auth] login refused for non-company email ${JSON.stringify(normalizedEmail)} from ${req.ip}`);
    await AuditLog.record({ email: normalizedEmail, action: 'login_failed', detail: 'email outside allowed domain', ip: req.ip });
    return res.status(403).json({ error: domainMessage() });
  }
  const user = await User.findByEmail(normalizedEmail);
  const passwordMatches = await User.verifyPassword(user, password);

  if (!user || !passwordMatches) {
    // Same message either way, so this can't be used to discover which emails exist.
    const reason = user ? 'wrong password' : 'unknown email';
    console.warn(`[auth] failed login (${reason}) for ${JSON.stringify(normalizedEmail)} from ${req.ip}`);
    await AuditLog.record({ user, email: normalizedEmail, action: 'login_failed', detail: reason, ip: req.ip });
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  if (user.deactivated_at) {
    await AuditLog.record({ user, action: 'login_failed', detail: 'account deactivated', ip: req.ip });
    return res.status(403).json({ error: 'This account has been deactivated. Contact your administrator.' });
  }

  await User.touchLogin(user.id);
  await AuditLog.record({ user, action: 'login', ip: req.ip });
  const { token } = signAccessToken(user);
  res.json({ user: { id: user.id, name: user.name, email: user.email, role: user.role }, token });
}

async function logout(req, res) {
  const { jti, exp } = req.tokenMeta;
  await TokenBlacklist.revoke(jti, new Date(exp * 1000));
  await AuditLog.record({ user: req.user, action: 'logout', ip: req.ip });
  res.status(204).send();
}

async function me(req, res) {
  res.json(req.user);
}

// A fresh token for a still-valid session, so nobody is signed out mid-task.
async function refresh(req, res) {
  const { token } = signAccessToken(req.user);
  res.json({ user: req.user, token });
}

module.exports = { login, logout, me, refresh };
