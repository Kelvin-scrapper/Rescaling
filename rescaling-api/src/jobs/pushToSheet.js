// Sends the stored handover log to the "Rescaling daily data" Google Sheet.
//
// Rescaling's deployments list only returns a day's newest 500 handovers, so
// on busy days the sheet (which reads Rescaling directly) misses the early
// ones. This server keeps every handover it has seen, so after each sync it
// POSTs each day's rows to the sheet's Apps Script web app, which merges them
// into that day's "Log" tab. See doPost() in RescalingSync.gs.
//
// Off unless SHEET_PUSH_URL and SHEET_PUSH_SECRET are set. A day is only sent
// again when its row count has changed since the last successful send.
//
// `npm run push:sheet` sends the last DEPLOYMENT_DAYS days now;
// `npm run push:sheet -- --all` sends every day in the database (first setup).
if (require.main === module) require('dotenv').config();
const pool = require('../db');

const sentCounts = new Map(); // day -> row count last sent

const enabled = () => Boolean(process.env.SHEET_PUSH_URL && process.env.SHEET_PUSH_SECRET);

async function dayRows(day) {
  const { rows } = await pool.query(
    `SELECT d.id, d.local_time AS time, o.name AS operator, d.operator_id, d.device_serial AS device,
            COALESCE(d.business_name, '') AS business,
            to_char(d.handed_over_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS handed_over_at
     FROM deployments d JOIN operators o ON o.id = d.operator_id
     WHERE d.day = $1
     ORDER BY d.handed_over_at DESC NULLS LAST, d.local_time DESC`,
    [day]
  );
  return rows;
}

async function pushDay(day, { force = false } = {}) {
  const rows = await dayRows(day);
  if (!rows.length) return { day, skipped: 'no rows' };
  if (!force && sentCounts.get(day) === rows.length) return { day, skipped: 'unchanged' };
  // Apps Script answers a POST with a redirect to the result; fetch follows it.
  const res = await fetch(process.env.SHEET_PUSH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: process.env.SHEET_PUSH_SECRET, day, rows }),
    signal: AbortSignal.timeout(240_000),
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`sheet answered ${res.status} with non-JSON (is the web app deployed with access "Anyone"?)`);
  }
  if (!body.ok) throw new Error(`sheet refused ${day}: ${body.error}`);
  sentCounts.set(day, rows.length);
  return { day, sent: rows.length, sheetRows: body.rows, rescalingTotal: body.rescalingTotal };
}

// Sends each day in turn; one failing day doesn't stop the rest.
async function pushDays(days, opts) {
  const results = [];
  for (const day of days) {
    try {
      results.push(await pushDay(day, opts));
    } catch (err) {
      results.push({ day, error: err.message });
    }
  }
  return results;
}

// Called after each sync. Never throws: the sheet is a copy, not the source.
async function afterSync(days) {
  if (!enabled()) return;
  const results = await pushDays(days);
  const sent = results.filter((r) => r.sent);
  const failed = results.filter((r) => r.error);
  if (sent.length) console.info(`[sheet] sent ${sent.map((r) => `${r.day} (${r.sent})`).join(', ')}`);
  failed.forEach((r) => console.warn(`[sheet] ${r.day}: ${r.error}`));
}

async function allDays() {
  const { rows } = await pool.query(`SELECT DISTINCT to_char(day, 'YYYY-MM-DD') AS day FROM deployments ORDER BY 1 DESC`);
  return rows.map((r) => r.day);
}

module.exports = { afterSync, pushDays, enabled };

if (require.main === module) {
  (async () => {
    if (!enabled()) throw new Error('Set SHEET_PUSH_URL and SHEET_PUSH_SECRET first');
    const { daysBack } = require('../utils/dates');
    const days = process.argv.includes('--all') ? await allDays() : daysBack(Number(process.env.DEPLOYMENT_DAYS) || 14);
    console.log(`Sending ${days.length} day(s) to the sheet...`);
    for (const day of days) {
      const [r] = await pushDays([day], { force: true });
      if (r.error) console.log(`  ✗ ${day}: ${r.error}`);
      else if (r.skipped) console.log(`  - ${day}: ${r.skipped}`);
      else console.log(`  ✓ ${day}: sent ${r.sent}, sheet log now ${r.sheetRows} (Rescaling counts ${r.rescalingTotal})`);
    }
  })()
    .catch((err) => { console.error(err.message); process.exitCode = 1; })
    .finally(() => pool.end());
}
