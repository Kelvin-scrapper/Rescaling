const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('./config');

function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// Very small brute-force guard: max 10 failed logins per IP per 15 minutes.
const failures = new Map();
function tooManyFailures(ip) {
  const f = failures.get(ip);
  if (!f) return false;
  if (Date.now() - f.since > 15 * 60 * 1000) { failures.delete(ip); return false; }
  return f.count >= 10;
}
function recordFailure(ip) {
  const f = failures.get(ip) || { count: 0, since: Date.now() };
  f.count++;
  failures.set(ip, f);
}

function loginHandler(req, res) {
  const ip = req.ip;
  if (tooManyFailures(ip)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
  const { username, password } = req.body || {};
  if (!safeEqual(username || '', config.dashboardUser) || !safeEqual(password || '', config.dashboardPassword)) {
    recordFailure(ip);
    return res.status(401).json({ error: 'Wrong username or password' });
  }
  failures.delete(ip);
  const token = jwt.sign({ sub: username }, config.jwtSecret, { expiresIn: '12h' });
  res.json({ token, user: username });
}

function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  try {
    req.user = jwt.verify(token, config.jwtSecret).sub;
    next();
  } catch {
    res.status(401).json({ error: 'Please log in' });
  }
}

module.exports = { loginHandler, requireAuth };
