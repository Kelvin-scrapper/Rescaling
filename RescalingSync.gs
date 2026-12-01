/**
 * Rescaling -> Google Sheets sync
 *
 * Pulls data from the Rescaling API (the same API app.rescaling.ai uses) every 5 minutes
 * and writes it to two tabs:
 *   - "Operators" : per-operator totals (the page's "see=operator" view)
 *   - "Shifts"    : every individual shift row
 *   - "Deployments"    : per day, each operator and how many cameras they deployed
 *   - "Deployment summary" : pivot-style, Day > Operator > devices deployed, day totals + grand total
 *   - "Log YYYY-MM-DD" : one tab per date, each handover (time, device, operator); API returns max 500 per day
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
  summaryDays: 14,                       // days shown in the summary, newest first (1 = today only)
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
    writeSheet(CONFIG.operatorsSheet,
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
    writeSheet(CONFIG.shiftsSheet,
      ['Synced at', 'Day', 'Operator', 'Device', 'Device model', 'Device kind', 'Team', 'Country',
       'Manager', 'Recorded h', 'Approved h', 'Waiting h', 'Refused h', 'Yield', 'Shift ID'],
      shiftRows);

    // 3) Deployments per operator per day (+ full log)
    const depRows = [], perDay = [];
    let logCount = 0;
    const today = Utilities.formatDate(new Date(), CONFIG.timezone, 'yyyy-MM-dd');
    for (let i = 0; i < CONFIG.deploymentDays; i++) {
      const d = shiftDay(today, -i);
      const dep = apiGet('/v1/metrics/deployments?' + qs({ country: CONFIG.country, team: CONFIG.team, day: d }));
      const names = {};
      if (i < CONFIG.summaryDays) perDay.push({ day: d, ops: dep.operators || [], log: dep.deployments || [] });
      (dep.operators || []).forEach(o => {
        names[o.id] = o.name;
        depRows.push([syncedAt, d, o.name, o.deployments, o.id]);
      });
      // One log tab per date, e.g. "Log 2026-12-01"
      const logRows = (dep.deployments || []).map(x =>
        [syncedAt, x.day, x.time, names[x.operator_id] || x.operator_id, x.device_serial,
         x.business_name || '', x.handed_over_at, x.id]);
      if (logRows.length) {
        const logSheet = writeSheet(CONFIG.deploymentLogPrefix + d,
          ['Synced at', 'Day', 'Time', 'Operator', 'Device', 'Business', 'Handed over at (UTC)', 'Deployment ID'],
          logRows);
        // That day's Day > Operator > count summary in columns J:L, beside the log
        writeSummaryBlock(logSheet, 10, [{ day: d, ops: dep.operators || [], log: dep.deployments || [] }], syncedAt);
        logCount += logRows.length;
      }
    }
    writeSheet(CONFIG.deploymentsSheet,
      ['Synced at', 'Day', 'Operator', 'Deployments', 'Operator ID'], depRows);
    writeSummary(CONFIG.summarySheet, perDay, syncedAt);

    Logger.log('Synced %s operators, %s shifts for %s; %s deployment rows', opRows.length, shiftRows.length, day, logCount);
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
