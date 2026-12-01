// Pulls deployments and shift figures from Rescaling into Postgres every
// SYNC_MINUTES (default 5). Run once by hand with `npm run sync`.
// When run directly, load .env before anything opens the database pool.
if (require.main === module) require('dotenv').config();
const rescaling = require('../utils/rescalingClient');
const Deployment = require('../models/Deployment');
const Shift = require('../models/Shift');
const SyncRun = require('../models/SyncRun');
const { daysBack } = require('../utils/dates');

const settings = () => ({
  country: process.env.RESCALING_COUNTRY || 'KE',
  team: process.env.RESCALING_TEAM || '01a1b640-dfee-7187-9065-443e5efa243a',
  shiftOperator: process.env.RESCALING_SHIFT_OPERATOR || '01a1b74f-2194-7351-aac9-d684515bd049',
  deploymentDays: Number(process.env.DEPLOYMENT_DAYS) || 14,
  shiftDays: Number(process.env.SHIFT_DAYS) || 14,
});

let running = null;

async function runOnce() {
  const s = settings();
  const runId = await SyncRun.start();
  let deploymentRows = 0;
  let shiftRows = 0;
  try {
    for (const day of daysBack(s.deploymentDays)) {
      const dep = await rescaling.get('/v1/metrics/deployments', {
        country: s.country, team: s.team, day, limit: 500,
      });
      await Deployment.saveDay(day, dep);
      deploymentRows += (dep.deployments || []).length;
    }
    for (const day of daysBack(s.shiftDays)) {
      const bd = await rescaling.get('/v1/catalog/shifts/breakdown', {
        country: s.country, team: s.team, shift_operator: s.shiftOperator, day, by: 'operator', period: 'all',
      });
      shiftRows += await Shift.saveDay(day, bd.rows || []);
    }
    const message = `${deploymentRows} deployment rows, ${shiftRows} operator-shift rows`;
    await SyncRun.finish(runId, true, message);
    console.info(`[sync] ok: ${message}`);
    return { ok: true, message };
  } catch (err) {
    await SyncRun.finish(runId, false, err.message);
    console.error('[sync] failed:', err.message);
    return { ok: false, message: err.message };
  }
}

// One sync at a time: a second caller (timer or "Sync now") waits for the running one.
function syncRescaling() {
  if (!running) running = runOnce().finally(() => { running = null; });
  return running;
}

function startRescalingSync() {
  const minutes = Number(process.env.SYNC_MINUTES) || 5;
  const run = () => syncRescaling().catch((err) => console.error('[sync] crashed:', err));
  run();
  setInterval(run, minutes * 60 * 1000).unref();
}

module.exports = { syncRescaling, startRescalingSync };

// `npm run sync`: one run, then exit.
if (require.main === module) {
  syncRescaling()
    .then((r) => { process.exitCode = r.ok ? 0 : 1; })
    .finally(() => require('../db').end());
}
