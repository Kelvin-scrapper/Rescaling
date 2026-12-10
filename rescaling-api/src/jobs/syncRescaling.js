// Pulls deployments and shift figures from Rescaling into Postgres every
// SYNC_MINUTES (default 5). Run once by hand with `npm run sync`.
// When run directly, load .env before anything opens the database pool.
if (require.main === module) require('dotenv').config();
const rescaling = require('../utils/rescalingClient');
const Deployment = require('../models/Deployment');
const { completeDay } = require('../utils/fieldDeployments');
const Shift = require('../models/Shift');
const SyncRun = require('../models/SyncRun');
const Footage = require('../models/Footage');
const { daysBack } = require('../utils/dates');
const pushToSheet = require('./pushToSheet');

const settings = () => ({
  country: process.env.RESCALING_COUNTRY || 'KE',
  team: process.env.RESCALING_TEAM || '01a1b640-dfee-7187-9065-443e5efa243a',
  shiftOperator: process.env.RESCALING_SHIFT_OPERATOR || '01a1b74f-2194-7351-aac9-d684515bd049',
  deploymentDays: Number(process.env.DEPLOYMENT_DAYS) || 14,
  shiftDays: Number(process.env.SHIFT_DAYS) || 14,
  // Footage per camera: a bigger download, so refreshed less often.
  footageDays: Number(process.env.FOOTAGE_DAYS) || 14,
  footageEveryMinutes: Number(process.env.FOOTAGE_SYNC_MINUTES) || 30,
});

let running = null;
let lastFootageSync = 0;
let pushing = false;

// Copies the newest days' full handover log to the Google Sheet (if set up),
// in the background so a sync isn't held up by it. Older days don't change.
function pushRecentToSheet() {
  if (pushing || !pushToSheet.enabled()) return;
  pushing = true;
  pushToSheet.afterSync(daysBack(Number(process.env.SHEET_PUSH_DAYS) || 3))
    .catch((err) => console.warn('[sheet] push failed:', err.message))
    .finally(() => { pushing = false; });
}

// Every shift (camera footage) over the last `days` days, page by page.
async function syncFootage(s) {
  const days = daysBack(s.footageDays);
  let cursor = null;
  let saved = 0;
  for (let page = 0; page < 200; page++) {
    const data = await rescaling.get('/v1/catalog/shifts', {
      country: s.country, team: s.team, period: 'all', sort: '-day', limit: 200,
      first_day: days[days.length - 1], last_day: days[0], ...(cursor ? { cursor } : {}),
    });
    saved += await Footage.saveShifts((data.shifts || []).filter((x) => x.id && x.device && x.day));
    cursor = data.next_cursor;
    if (!cursor) break;
  }
  return saved;
}

async function runOnce() {
  const s = settings();
  const runId = await SyncRun.start();
  let deploymentRows = 0;
  let shiftRows = 0;
  let footageRows = null;
  try {
    for (const day of daysBack(s.deploymentDays)) {
      let dep = await rescaling.get('/v1/metrics/deployments', {
        country: s.country, team: s.team, day, limit: 500,
      });
      dep = await completeDay(day, dep, s.team);
      await Deployment.saveDay(day, dep);
      deploymentRows += (dep.deployments || []).length;
    }
    for (const day of daysBack(s.shiftDays)) {
      const bd = await rescaling.get('/v1/catalog/shifts/breakdown', {
        country: s.country, team: s.team, shift_operator: s.shiftOperator, day, by: 'operator', period: 'all',
      });
      shiftRows += await Shift.saveDay(day, bd.rows || []);
    }
    // Per-operator camera return figures (cameras awaiting upload etc.): one call.
    const people = await rescaling.get('/v1/metrics/people', { team: s.team, period: 'all' });
    const peopleRows = await Footage.saveReturnStats(people.people || []);
    if (Date.now() - lastFootageSync >= s.footageEveryMinutes * 60 * 1000) {
      footageRows = await syncFootage(s);
      lastFootageSync = Date.now();
    }
    const message = `${deploymentRows} deployment rows, ${shiftRows} operator-shift rows, ${peopleRows} people` +
      (footageRows === null ? '' : `, ${footageRows} footage rows`);
    await SyncRun.finish(runId, true, message);
    console.info(`[sync] ok: ${message}`);
    if (require.main !== module) pushRecentToSheet();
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
