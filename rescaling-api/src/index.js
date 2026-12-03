require('dotenv').config();

// Without this every login would fail with an opaque 500 when signing the token.
if (!process.env.JWT_SECRET) {
  console.error('JWT_SECRET is not set — refusing to start. Add it to .env (see .env.example).');
  process.exit(1);
}

const express = require('express');
const cors = require('cors');
const pool = require('./db');
const authRoutes = require('./routes/auth');
const deploymentsRoutes = require('./routes/deployments');
const shiftsRoutes = require('./routes/shifts');
const operatorsRoutes = require('./routes/operators');
const usersRoutes = require('./routes/users');
const devicesRoutes = require('./routes/devices');
const camerasRoutes = require('./routes/cameras');
const syncRoutes = require('./routes/sync');
const { startRescalingSync } = require('./jobs/syncRescaling');
const TokenBlacklist = require('./models/TokenBlacklist');

const app = express();
const PORT = process.env.PORT || 3000;

// Number of reverse proxies in front of the API (e.g. 1 for nginx/Traefik/a
// platform load balancer), so req.ip, which the login rate limit is keyed on,
// is the real client. Leave unset if the API is reached directly.
const trustProxyHops = Number(process.env.TRUST_PROXY);
if (Number.isInteger(trustProxyHops) && trustProxyHops > 0) {
  app.set('trust proxy', trustProxyHops);
}

const allowedOrigins = process.env.FRONTEND_ORIGIN
  ? process.env.FRONTEND_ORIGIN.split(',').map((origin) => origin.trim())
  : true;
app.use(cors({ origin: allowedOrigins }));
app.use(express.json());

app.use('/auth', authRoutes);
app.use('/deployments', deploymentsRoutes);
app.use('/shifts', shiftsRoutes);
app.use('/operators', operatorsRoutes);
app.use('/users', usersRoutes);
app.use('/devices', devicesRoutes);
app.use('/cameras', camerasRoutes);
app.use('/sync', syncRoutes);

app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', db: 'connected' });
  } catch (err) {
    res.status(500).json({ status: 'error', db: 'disconnected', error: err.message });
  }
});

app.use((err, req, res, next) => {
  // Client mistakes from express.json() are 4xx, not server errors.
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body must be valid JSON' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body is too large' });
  }
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

// Tests import the app without starting the server or the sync timer.
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Rescaling API listening on port ${PORT}`);
  });
  if (process.env.DISABLE_SYNC !== 'true') startRescalingSync();
  setInterval(() => TokenBlacklist.purgeExpired().catch(() => {}), 6 * 60 * 60 * 1000).unref();
}

module.exports = app;
