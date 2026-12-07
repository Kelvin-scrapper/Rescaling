/**
 * Rescaling -> Google Sheets sync
 *
 * Pulls data from the Rescaling API (the same API app.rescaling.ai uses) every 5 minutes
 * and writes it to these tabs. NOTHING IS THROWN AWAY: each run refreshes the
 * recent days (last 14) and keeps every older day already in the sheet, so the
 * sheet grows into a full history from the day collection started.
 *   - "Operators" : per-operator totals (the page's "see=operator" view)
 *   - "Shifts"    : every individual shift row
 *   - "Deployments"    : per day, each operator and how many cameras they deployed
 *   - "Deployment summary" : pivot-style, Day > Operator > devices deployed, day totals + grand total
 *   - "Log YYYY-MM-DD" : one tab per date, each handover (time, device, operator)
 *
 * No 500 limit: Rescaling's handover list only returns a day's newest 500, but
 * every row a sync has seen stays in its Log tab, and the internal server
 * (which stores every handover) pushes full days in through doPost(). So the
 * Log tabs hold the whole day even on busy days (550+ handovers).
 *
 * SETUP (one time):
 *   1. Open your Google Sheet > Extensions > Apps Script, paste this file, save.
 *   2. Run setCredentials() once (edit the two values first, run, then blank them out again).
 *   3. Run installTrigger() once and approve the permissions prompt.
 *   Done. syncRescaling() now runs every 5 minutes. Run it by hand any time to test.
 */

// ---------- Filters (same as the page URL) ----------
const CONFIG = {
  country: 'KE',
  team: '01a1b640-dfee-7187-9065-443e5efa243a',
  shift_operator: '01a1b74f-2194-7351-aac9-d684515bd049',
  period: 'all',
  // Operators + Shifts: last N days (Rescaling processes shifts ~2 days late, so today is often 0)
  days: 14,
  timezone: 'Africa/Nairobi',
  operatorsSheet: 'Operators',
  shiftsSheet: 'Shifts',
  maxShiftPages: 50, // 200 shifts per page
  // Deployments: how many days back to pull (1 = today only)
  deploymentDays: 14,
  deploymentsSheet: 'Deployments',       // per day, per operator: how many deployed
  deploymentLogPrefix: 'Log ',           // one tab per date: "Log 2026-12-01" (every handover)
  summarySheet: 'Deployment summary',    // pivot-style: Day > Operator > devices, day totals, grand total
};

const API = 'https://api.rescaling.ai';

// ---------- One-time setup ----------
function setCredentials() {
  PropertiesService.getScriptProperties().setProperties({
    RESCALING_USERNAME: 'PUT_USERNAME_HERE',
    RESCALING_PASSWORD: 'PUT_PASSWORD_HERE',
  });
  PropertiesService.getScriptProperties().deleteProperty('RESCALING_TOKEN');
  Logger.log('Credentials saved. Now remove them from the code above.');
}

function installTrigger() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'syncRescaling')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('syncRescaling').timeBased().everyMinutes(5).create();
  Logger.log('Trigger installed: syncRescaling every 5 minutes.');
}

function removeTrigger() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'syncRescaling')
    .forEach(t => ScriptApp.deleteTrigger(t));
}

// ---------- Main job ----------
function syncRescaling() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return; // previous run still going
  try {
    const todayStr = Utilities.formatDate(new Date(), CONFIG.timezone, 'yyyy-MM-dd');
    const days = [];
    for (let i = 0; i < CONFIG.days; i++) days.push(shiftDay(todayStr, -i));
    const day = days[days.length - 1] + ' to ' + days[0];
    const scope = {
      country: CONFIG.country,
      team: CONFIG.team,
      shift_operator: CONFIG.shift_operator,
    };
    const syncedAt = Utilities.formatDate(new Date(), CONFIG.timezone, 'yyyy-MM-dd HH:mm:ss');

    // 1) Per-operator breakdown, one row per day per operator (empty days skipped)
    const opRows = [];
    days.forEach(d => {
      const bd = apiGet('/v1/catalog/shifts/breakdown?' + qs(Object.assign({}, scope, { day: d, by: 'operator', period: CONFIG.period })));
      (bd.rows || []).forEach(r => {
        const v = r.values || {};
        if (!(v.shifts || v.recorded_hours)) return;
        opRows.push([syncedAt, d, r.name, r.key, v.cameras, v.shifts, v.recorded_hours, v.approved_hours,
                     v.waiting_hours, v.refused_hours, v.reviewed_hours, v.yield]);
      });
    });
    writeKeepingOlder(CONFIG.operatorsSheet, days[days.length - 1],
      ['Synced at', 'Day', 'Operator', 'Operator ID', 'Cameras', 'Shifts', 'Recorded h', 'Approved h',
       'Waiting h', 'Refused h', 'Reviewed h', 'Yield'],
      opRows);

    // 2) Individual shifts (paginated)
    const shiftRows = [];
    let cursor = null, pages = 0;
    do {
      const params = Object.assign({}, scope, { first_day: days[days.length - 1], last_day: days[0],
                                                period: CONFIG.period, sort: '-day', limit: 200 });
      if (cursor) params.cursor = cursor;
      const page = apiGet('/v1/catalog/shifts?' + qs(params));
      (page.shifts || []).forEach(s => {
        const v = s.values || {};
        shiftRows.push([syncedAt, s.day, s.operator || '', s.device, s.device_model, s.device_kind,
          s.team_name, s.country_code, s.declared_manager_name || '', v.recorded_hours, v.approved_hours,
          v.waiting_hours, v.refused_hours, v.yield, s.id]);
      });
      cursor = page.next_cursor;
      pages++;
    } while (cursor && pages < CONFIG.maxShiftPages);
    writeKeepingOlder(CONFIG.shiftsSheet, days[days.length - 1],
      ['Synced at', 'Day', 'Operator', 'Device', 'Device model', 'Device kind', 'Team', 'Country',
       'Manager', 'Recorded h', 'Approved h', 'Waiting h', 'Refused h', 'Yield', 'Shift ID'],
      shiftRows);

    // 3) Deployments per operator per day (+ full log)
    const depRows = [], perDay = [];
    let logCount = 0;
    const today = Utilities.formatDate(new Date(), CONFIG.timezone, 'yyyy-MM-dd');
    for (let i = 0; i < CONFIG.deploymentDays; i++) {
      const d = shiftDay(today, -i);
      const r = syncDeploymentDay(d, syncedAt);
      (r.dep.operators || []).forEach(o => depRows.push([syncedAt, d, o.name, o.deployments, o.id]));
      perDay.push({ day: d, ops: r.dep.operators || [], log: r.log });
      logCount += r.log.length;
    }
    const firstDepDay = shiftDay(today, -(CONFIG.deploymentDays - 1));
    const olderDep = writeKeepingOlder(CONFIG.deploymentsSheet, firstDepDay,
      ['Synced at', 'Day', 'Operator', 'Deployments', 'Operator ID'], depRows);
    // The summary covers every day: recent ones from this run, older ones from
    // the kept Deployments rows and each day's Log tab.
    writeSummary(CONFIG.summarySheet, perDay.concat(olderSummaryDays(olderDep)), syncedAt);

    Logger.log('Synced %s operators, %s shifts for %s; %s deployment rows', opRows.length, shiftRows.length, day, logCount);
  } finally {
    lock.releaseLock();
  }
}

// One day's handovers: fetches Rescaling's list and merges it with the rows
// the day's Log tab already holds and any rows the internal server pushed
// (`extra`). Rescaling sends only the newest 500 a day, so on busy days the
// early ones drop off its list; merged rows are never dropped. Rewrites the
// "Log yyyy-MM-dd" tab with that day's summary beside it.
function syncDeploymentDay(d, syncedAt, extra) {
  const dep = apiGet('/v1/metrics/deployments?' + qs({ country: CONFIG.country, team: CONFIG.team, day: d }));
  const names = {};
  (dep.operators || []).forEach(o => { names[o.id] = o.name; });
  const log = mergeLog(CONFIG.deploymentLogPrefix + d, (dep.deployments || []).concat(extra || []), names);
  const logRows = log.map(x =>
    [syncedAt, x.day, x.time, names[x.operator_id] || x.operator_name || x.operator_id, x.device_serial,
     x.business_name || '', x.handed_over_at, x.id]);
  if (logRows.length) {
    const logSheet = writeSheet(CONFIG.deploymentLogPrefix + d,
      ['Synced at', 'Day', 'Time', 'Operator', 'Device', 'Business', 'Handed over at (UTC)', 'Deployment ID'],
      logRows);
    // That day's Day > Operator > count summary in columns J:N, beside the log
    writeSummaryBlock(logSheet, 10, [{ day: d, ops: dep.operators || [], log: log }], syncedAt);
    if (logRows.length < (dep.total || 0)) {
      Logger.log('%s: Rescaling counts %s handovers, the log holds %s (%s early ones missing: the server push or a Full log CSV from the dashboard fills them)',
        d, String(dep.total), String(logRows.length), String(dep.total - logRows.length));
    }
  }
  return { dep: dep, log: log };
}

// ---------- Push from the internal server ----------
// The internal server (Rescaling Ops) keeps every handover it has seen. After
// each of its syncs it POSTs each day's rows here, so the Log tabs hold the
// whole day even when Rescaling's list has dropped the early ones. It can also
// send every day it holds at once (`npm run push:sheet -- --all` on the server).
//
// SETUP (one time):
//   1. Run setPushSecret() once (edit the value first, run, then blank it again).
//   2. Deploy > New deployment > type "Web app": Execute as "Me",
//      Who has access "Anyone". Copy the web app URL.
//   3. Put the URL and the same secret in the server's deploy/.env as
//      SHEET_PUSH_URL and SHEET_PUSH_SECRET, then restart the api container.
// After editing this script later: Deploy > Manage deployments > edit >
// Version "New version", so the web app runs the new code (the URL stays).
function setPushSecret() {
  PropertiesService.getScriptProperties().setProperty('SHEET_PUSH_SECRET', 'PUT_A_LONG_RANDOM_SECRET_HERE');
  Logger.log('Push secret saved. Now remove it from the code above.');
}

// Body: { secret, day: "yyyy-MM-dd", rows: [{ id, time, operator, operator_id,
//         device, business, handed_over_at }] }
function doPost(e) {
  const reply = (obj) => ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return reply({ ok: false, error: 'not JSON' });
  }
  const secret = PropertiesService.getScriptProperties().getProperty('SHEET_PUSH_SECRET');
  if (!secret || body.secret !== secret) return reply({ ok: false, error: 'wrong secret' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.day)) || !Array.isArray(body.rows)) {
    return reply({ ok: false, error: 'needs day and rows' });
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(150000)) return reply({ ok: false, error: 'busy, try again' });
  try {
    const extra = body.rows.filter(r => r && r.id).map(r => ({
      id: String(r.id), day: body.day, time: String(r.time || ''), operator_id: String(r.operator_id || ''),
      operator_name: String(r.operator || ''), device_serial: String(r.device || ''),
      business_name: String(r.business || ''), handed_over_at: String(r.handed_over_at || ''),
    }));
    const syncedAt = Utilities.formatDate(new Date(), CONFIG.timezone, 'yyyy-MM-dd HH:mm:ss');
    const r = syncDeploymentDay(body.day, syncedAt, extra);
    return reply({ ok: true, day: body.day, rows: r.log.length, rescalingTotal: r.dep.total || 0 });
  } catch (err) {
    return reply({ ok: false, error: String(err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

// ---------- API helpers ----------
function login() {
  const p = PropertiesService.getScriptProperties();
  const user = p.getProperty('RESCALING_USERNAME');
  const pass = p.getProperty('RESCALING_PASSWORD');
  if (!user || !pass) throw new Error('No credentials. Run setCredentials() first.');
  const res = UrlFetchApp.fetch(API + '/v1/access/sessions', {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ app: 'catalyst', username: user.trim().toLowerCase(), password: pass }),
    muteHttpExceptions: true,
  });
  const body = JSON.parse(res.getContentText() || '{}');
  const code = res.getResponseCode();
  if (code < 200 || code >= 300) {
    throw new Error('Login failed: ' + code + ' ' + (body.error ? body.error.message : ''));
  }
  const token = (body.data || body).session_token;
  if (!token) throw new Error('Login returned no session token: ' + res.getContentText().slice(0, 200));
  p.setProperty('RESCALING_TOKEN', token);
  return token;
}

function apiGet(path, retried) {
  const p = PropertiesService.getScriptProperties();
  const token = p.getProperty('RESCALING_TOKEN') || login();
  const res = UrlFetchApp.fetch(API + path, {
    headers: { authorization: 'Bearer ' + token },
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  if (code === 401 && !retried) { // token expired -> log in again once
    p.deleteProperty('RESCALING_TOKEN');
    return apiGet(path, true);
  }
  const body = JSON.parse(res.getContentText() || '{}');
  if (code < 200 || code >= 300) throw new Error('API ' + code + ' on ' + path + ': ' + (body.error ? body.error.message : ''));
  return body.data !== undefined ? body.data : body;
}

function shiftDay(ymd, delta) {
  const d = new Date(ymd + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

function qs(obj) {
  return Object.keys(obj)
    .filter(k => obj[k] !== '' && obj[k] !== null && obj[k] !== undefined)
    .map(k => encodeURIComponent(k) + '=' + encodeURIComponent(obj[k]))
    .join('&');
}

// ---------- Pivot-style summary ----------
function writeSummary(name, perDay, syncedAt) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  sh.clear(); // values + old formatting
  writeSummaryBlock(sh, 1, perDay, syncedAt);
  sh.setFrozenRows(1);
}

// Writes the Day > Operator > Devices deployed > Duplicates table into 4 columns from startCol.
// A device deployed more than once by the same operator on the same day counts as ONE;
// the repeats are listed in the Duplicates column and the operator's row is highlighted red.
// (An operator with both duplicates and shared devices stays red.)
// Devices also deployed by a DIFFERENT operator that day go in "Shared devices" (row highlighted orange).
function writeSummaryBlock(sh, startCol, perDay, syncedAt) {
  perDay = perDay.filter(p => p.ops.length);
  const W = 5;
  const data = [['Day', 'Operator', 'Devices deployed', 'Duplicates', 'Shared devices']];
  const totalRows = [], flagRows = [], sharedRows = [];
  let grand = 0;
  perDay.forEach(({ day, ops, log }) => {
    // count each (operator, device) pair in that day's log, and which operators used each device
    const seen = {}, opsByDevice = {}, nameOf = {};
    ops.forEach(o => { nameOf[o.id] = o.name; });
    (log || []).forEach(x => {
      const k = x.operator_id + '|' + x.device_serial;
      seen[k] = (seen[k] || 0) + 1;
      (opsByDevice[x.device_serial] = opsByDevice[x.device_serial] || {})[x.operator_id] = true;
    });
    let daySharedDevices = 0;
    Object.keys(opsByDevice).forEach(dev => { if (Object.keys(opsByDevice[dev]).length > 1) daySharedDevices++; });
    const sorted = ops.slice().sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    let dayTotal = 0, dayDups = 0;
    sorted.forEach((o, i) => {
      const dupDevs = [];
      let extra = 0;
      Object.keys(seen).forEach(k => {
        const [op, dev] = k.split('|');
        if (op === o.id && seen[k] > 1) { dupDevs.push(dev); extra += seen[k] - 1; }
      });
      // devices this operator deployed that another operator also deployed the same day
      const shared = [];
      Object.keys(opsByDevice).forEach(dev => {
        const users = Object.keys(opsByDevice[dev]);
        if (users.length > 1 && opsByDevice[dev][o.id]) {
          const others = users.filter(u => u !== o.id).map(u => nameOf[u] || u);
          shared.push(dev + ' (with ' + others.join(', ') + ')');
        }
      });
      const unique = o.deployments - extra;
      data.push([i === 0 ? day : '', o.name, unique, extra ? extra + ' (' + dupDevs.join(', ') + ')' : '',
                 shared.join('; ')]);
      if (extra) flagRows.push(data.length);
      else if (shared.length) sharedRows.push(data.length);
      dayTotal += unique;
      dayDups += extra;
    });
    data.push([day + ' Total', '', dayTotal, dayDups || '',
               daySharedDevices ? daySharedDevices + ' shared device(s)' : '']);
    totalRows.push(data.length);
    grand += dayTotal;
  });
  data.push(['Grand Total', '', grand, '', '']);
  const c = startCol;
  sh.getRange(1, c, data.length, W).setValues(data);
  sh.getRange(1, c, 1, W).setFontWeight('bold').setBackground('#dfe3ea');
  totalRows.forEach(r => sh.getRange(r, c, 1, W).setBackground('#eef0f4').setFontWeight('bold'));
  flagRows.forEach(r => sh.getRange(r, c, 1, W).setBackground('#fcdede').setFontWeight('bold'));
  sharedRows.forEach(r => sh.getRange(r, c, 1, W).setBackground('#fde9c8').setFontWeight('bold'));
  sh.getRange(data.length, c, 1, W).setFontWeight('bold').setBackground('#dfe3ea');
  sh.getRange(data.length + 2, c).setValue('Synced at ' + syncedAt).setFontColor('#888888');
  sh.autoResizeColumns(c, W);
}

// ---------- Sheet helper ----------
// The day's log: the given rows (Rescaling's, plus any the server pushed) and
// the rows the tab already holds that those don't include. Newest first.
function mergeLog(tabName, deployments, names) {
  const byId = {};
  deployments.forEach(x => { byId[x.id] = x; });
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(tabName);
  const saved = sh && sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 8).getDisplayValues() : [];
  if (saved.length) {
    const idOf = {};
    Object.keys(names).forEach(id => { idOf[names[id]] = id; });
    saved.forEach(r => {
      const id = String(r[7] || '');
      if (!id || byId[id]) return;
      const name = String(r[3] || '');
      byId[id] = {
        id: id, day: r[1], time: r[2].replace(/^(\d):/, '0$1:'),
        operator_id: idOf[name] || name, operator_name: name,
        device_serial: String(r[4] || ''), business_name: String(r[5] || ''), handed_over_at: r[6],
      };
    });
  }
  return Object.keys(byId).map(k => byId[k])
    .sort((a, b) => String(b.time).localeCompare(String(a.time)) || String(b.id).localeCompare(String(a.id)));
}

// Writes `rows` (the days this run refreshed, from firstDay on) and keeps every
// row already in the tab for an earlier day, so history is never lost.
// Column B must be the Day. Returns the kept older rows.
function writeKeepingOlder(name, firstDay, header, rows) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  let older = [];
  if (sh && sh.getLastRow() > 1) {
    older = sh.getRange(2, 1, sh.getLastRow() - 1, header.length).getValues()
      .filter(r => { const d = dayText(r[1]); return d && d < firstDay; })
      .map(r => { r[1] = dayText(r[1]); return r; })
      .sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0));   // newest first
  }
  writeSheet(name, header, rows.concat(older));
  return older;
}

// A Day cell as yyyy-MM-dd (Sheets turns typed dates into Date values).
function dayText(v) {
  if (v instanceof Date) return Utilities.formatDate(v, SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  const t = String(v || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : '';
}

// Summary entries for days older than this run: operator counts from the kept
// Deployments rows, handovers from that day's Log tab. Newest first.
function olderSummaryDays(olderDepRows) {
  const byDay = {};
  olderDepRows.forEach(r => {
    (byDay[r[1]] = byDay[r[1]] || []).push({ id: String(r[4]), name: String(r[2]), deployments: Number(r[3]) || 0 });
  });
  return Object.keys(byDay).sort().reverse().map(day => {
    const ops = byDay[day], names = {};
    ops.forEach(o => { names[o.id] = o.name; });
    return { day: day, ops: ops, log: mergeLog(CONFIG.deploymentLogPrefix + day, [], names) };
  });
}

function writeSheet(name, header, rows) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  sh.clear(); // values + formatting (summary rows move as data grows)
  const data = [header].concat(rows);
  sh.getRange(1, 1, data.length, header.length).setValues(data);
  sh.getRange(1, 1, 1, header.length).setFontWeight('bold');
  sh.setFrozenRows(1);
  return sh;
}
