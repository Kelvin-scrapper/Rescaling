const SyncRun = require('../models/SyncRun');
const AuditLog = require('../models/AuditLog');
const { syncRescaling } = require('../jobs/syncRescaling');

// GET /sync/status: last runs, plus what is being synced (for page headers).
async function status(req, res) {
  res.json({
    ...(await SyncRun.status()),
    scope: {
      country: process.env.RESCALING_COUNTRY || 'KE',
      team: process.env.RESCALING_TEAM || '01a1b640-dfee-7187-9065-443e5efa243a',
      timezone: process.env.TIMEZONE || 'Africa/Nairobi',
      syncMinutes: Number(process.env.SYNC_MINUTES) || 5,
    },
  });
}

// POST /sync (Admin): run a sync now and wait for it.
async function runNow(req, res) {
  const result = await syncRescaling();
  await AuditLog.record({ user: req.user, action: 'sync_manual', detail: result.ok ? 'ok' : `failed: ${result.message}`, ip: req.ip });
  res.status(result.ok ? 200 : 502).json(result);
}

module.exports = { status, runNow };
