// End-to-end tests for every API endpoint. Run with `npm test`.
// Tests within a describe run in order and share state (tokens, synced data).
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers/testServer');
const { daysBack } = require('../src/utils/dates');

let t;
const tokens = {};
const [today, yesterday] = daysBack(2);

// Rescaling data for "today":
// - Evaline deployed DEV-1 twice (a duplicate) and DEV-2 once -> 2 devices, 3 raw
// - Dennis and Wycliffe both deployed DEV-9 (a shared device)
const ops = [
  { id: 'op-e', name: 'Evaline Gakui', deployments: 3 },
  { id: 'op-d', name: 'Dennis Simiyu', deployments: 1 },
  { id: 'op-w', name: 'Wycliffe', deployments: 1 },
];
const row = (id, op, dev, minute) => ({
  id, day: today, operator_id: op, device_serial: dev,
  deployed_at: `${today}T09:${String(minute).padStart(2, '0')}:00Z`, time: `12:${minute}`, business_name: null,
});

before(async () => {
  console.warn = () => {};
  console.info = () => {};
  t = await startTestServer();
  t.fake.deployments[today] = {
    total: 5,
    truncated: false,
    operators: ops,
    deployments: [
      row('d1', 'op-e', 'DEV-1', 10),
      row('d2', 'op-e', 'DEV-1', 11),
      row('d3', 'op-e', 'DEV-2', 12),
      row('d4', 'op-d', 'DEV-9', 13),
      row('d5', 'op-w', 'DEV-9', 14),
    ],
  };
  // Footage per camera: DEV-1 recorded 5 h today; DEV-9 only 0.05 h (counts as
  // empty); DEV-2 nothing. DEV-7 recorded yesterday (a day with no deployments).
  const shift = (id, day, device, hours, operator) => ({ id, day, device, card_upload_id: `c-${id}`, operator,
    values: { recorded_hours: hours, approved_hours: hours / 2, refused_hours: hours / 2 } });
  t.fake.footage = [
    shift('f1', today, 'DEV-1', 5, 'Evaline Gakui'),
    shift('f2', today, 'DEV-9', 0.05, 'Dennis Simiyu'),
    shift('f3', yesterday, 'DEV-7', 3, 'Someone'),
  ];
  t.fake.people = [
    { id: 'op-e', name: 'Evaline Gakui', roles: ['operator'], handovers: 40, out_now: 3, out_median_days: 0.2, back: 37, back_median_days: 0.5, not_back: 2, last_heard_at: new Date().toISOString(), out_of_touch: false },
    { id: 'op-w', name: 'Wycliffe', roles: ['operator'], handovers: 10, out_now: 5, out_median_days: 4, back: 5, back_median_days: 1.5, not_back: 4, last_heard_at: new Date(Date.now() - 5 * 86400000).toISOString(), out_of_touch: true },
    { id: 'mgr', name: 'A Manager', roles: ['manager', 'operator'], handovers: 999, out_now: 99 },
  ];
  t.fake.shifts[yesterday] = [
    { key: 'op-e', name: 'Evaline Gakui', values: { cameras: 5, shifts: 4, recorded_hours: 20, approved_hours: 15, waiting_hours: 0, refused_hours: 5, reviewed_hours: 20, yield: 0.75 } },
    { key: 'op-x', name: 'Nobody', values: { shifts: 0, recorded_hours: 0 } }, // empty rows are skipped
  ];
});

after(() => t.stop());

describe('health', () => {
  it('reports the database as connected', async () => {
    const res = await t.request('GET', '/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.db, 'connected');
  });
});

describe('auth', () => {
  it('rejects a missing body', async () => {
    const res = await t.request('POST', '/auth/login', null, {});
    assert.equal(res.status, 400);
  });

  it('rejects a wrong password with a generic message', async () => {
    const res = await t.request('POST', '/auth/login', null, { email: 'admin@execo.com', password: 'nope-nope' });
    assert.equal(res.status, 401);
    assert.equal(res.body.error, 'Invalid email or password');
  });

  it('signs in (email is case-insensitive)', async () => {
    const res = await t.request('POST', '/auth/login', null, { email: ' Admin@Execo.COM ', password: 'password123' });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.role, 'Admin');
    assert.ok(res.body.token);
    tokens.admin = res.body.token;
    tokens.viewer = await t.login('viewer@execo.com');
  });

  it('returns the signed-in user', async () => {
    const res = await t.request('GET', '/auth/me', tokens.viewer);
    assert.equal(res.status, 200);
    assert.equal(res.body.email, 'viewer@execo.com');
  });

  it('requires a token on data endpoints', async () => {
    for (const p of ['/deployments/days', '/shifts', '/sync/status']) {
      assert.equal((await t.request('GET', p)).status, 401, p);
    }
  });
});

describe('execo.com accounts only', () => {
  const { signAccessToken } = require('../src/utils/jwt');
  const { isAllowedEmail } = require('../src/utils/emailDomain');
  const User = require('../src/models/User');

  it('refuses sign-in from another domain, even with the right password', async () => {
    const res = await t.request('POST', '/auth/login', null, { email: 'olly@gmail.com', password: 'password123' });
    assert.equal(res.status, 403);
    assert.match(res.body.error, /@execo\.com/);
  });

  it('shuts out an existing outside account that still holds a valid token', async () => {
    const { rows } = await t.db.query(`SELECT id, email FROM users WHERE email = 'olly@gmail.com'`);
    const { token } = signAccessToken(rows[0]);
    const res = await t.request('GET', '/deployments/days', token);
    assert.equal(res.status, 401);
  });

  it('matches the domain exactly', () => {
    assert.equal(isAllowedEmail('Jane.Doe@EXECO.com'), true);
    for (const bad of ['jane@mail.execo.com', 'jane@execo.com.evil.io', 'jane@notexeco.com', 'execo.com', '@execo.com', 'jane@gmail.com']) {
      assert.equal(isAllowedEmail(bad), false, bad);
    }
  });

  it('cannot create an account outside the domain', async () => {
    await assert.rejects(
      User.create({ name: 'X', email: 'x@gmail.com', password: 'password123', role: 'Viewer' }),
      /@execo\.com/
    );
  });
});

describe('sync', () => {
  it('is Admin-only', async () => {
    const res = await t.request('POST', '/sync', tokens.viewer);
    assert.equal(res.status, 403);
  });

  it('pulls deployments and shifts into the database', async () => {
    const res = await t.request('POST', '/sync', tokens.admin);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.ok, true);
    const { rows } = await t.db.query('SELECT COUNT(*)::int AS n FROM deployments');
    assert.equal(rows[0].n, 5);
  });

  it('reports the last run', async () => {
    const res = await t.request('GET', '/sync/status', tokens.viewer);
    assert.equal(res.body.last.ok, true);
    assert.ok(res.body.lastOk.finishedAt);
    assert.equal(res.body.scope.country, 'KE');
  });

  it('keeps log rows that later drop out of Rescaling\'s newest-500 window', async () => {
    const day = t.fake.deployments[today];
    t.fake.deployments[today] = { ...day, deployments: day.deployments.slice(0, 2) };
    await t.request('POST', '/sync', tokens.admin);
    const { rows } = await t.db.query('SELECT COUNT(*)::int AS n FROM deployments');
    assert.equal(rows[0].n, 5);
    t.fake.deployments[today] = day;
  });

  it('saves the deployed_at Rescaling sends, and rebuilds missing ones from the local time', async () => {
    let { rows } = await t.db.query(`SELECT handed_over_at FROM deployments WHERE id = 'd4'`);
    assert.equal(new Date(rows[0].handed_over_at).toISOString(), `${today}T09:13:00.000Z`);
    // A row stored before the fix: no timestamp. The startup repair in init.sql fills it.
    await t.db.query(`UPDATE deployments SET handed_over_at = NULL, local_time = '07:05' WHERE id = 'd1'`);
    const sql = require('fs').readFileSync(require('path').join(__dirname, '../db/init.sql'), 'utf8');
    await t.db.exec(sql.slice(sql.indexOf('-- deployed_at fix')));
    ({ rows } = await t.db.query(`SELECT handed_over_at FROM deployments WHERE id = 'd1'`));
    assert.equal(new Date(rows[0].handed_over_at).toISOString(), `${today}T04:05:00.000Z`, '07:05 Nairobi = 04:05 UTC');
    // The next sync puts back Rescaling's exact time for rows it still lists.
    await t.request('POST', '/sync', tokens.admin);
    ({ rows } = await t.db.query(`SELECT handed_over_at, local_time FROM deployments WHERE id = 'd1'`));
    assert.equal(new Date(rows[0].handed_over_at).toISOString(), `${today}T09:10:00.000Z`);
    await t.db.query(`UPDATE deployments SET local_time = '12:10' WHERE id = 'd1'`);
  });

  it('fills a day cut at 500 from the full field list', async () => {
    const day = t.fake.deployments[today];
    // Rescaling's metrics list is cut off and misses d0, an early handover.
    t.fake.deployments[today] = { ...day, total: 6, truncated: true };
    t.fake.field[today] = {
      truncated: false,
      rows: [
        { id: 'd0', team_id: 'other-team', deployed_by_name: 'Evaline Gakui', device_serial: 'DEV-X', handed_over_at: `${today}T03:00:00Z`, local_day: today },
        { id: 'd0', team_id: '01a1b640-dfee-7187-9065-443e5efa243a', deployed_by_name: 'evaline gakui ', device_serial: 'DEV-5', handed_over_at: `${today}T04:05:00Z`, local_day: today, business_name: 'Shop' },
        { id: 'd1', team_id: '01a1b640-dfee-7187-9065-443e5efa243a', deployed_by_name: 'Evaline Gakui', device_serial: 'DEV-1', handed_over_at: `${today}T09:10:00Z`, local_day: today },
        { id: 'dz', team_id: '01a1b640-dfee-7187-9065-443e5efa243a', deployed_by_name: 'Somebody Unknown', device_serial: 'DEV-Z', handed_over_at: `${today}T05:00:00Z`, local_day: today },
      ],
    };
    try {
      const res = await t.request('POST', '/sync', tokens.admin);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const { rows } = await t.db.query(`SELECT operator_id, device_serial, local_time, business_name, handed_over_at FROM deployments WHERE id = 'd0'`);
      assert.equal(rows.length, 1, 'the early handover is stored');
      assert.deepEqual([rows[0].operator_id, rows[0].device_serial, rows[0].local_time, rows[0].business_name], ['op-e', 'DEV-5', '07:05', 'Shop']);
      assert.equal(new Date(rows[0].handed_over_at).toISOString(), `${today}T04:05:00.000Z`);
      const { rows: days } = await t.db.query('SELECT truncated FROM deployment_days WHERE day = $1', [today]);
      assert.equal(days[0].truncated, false, 'day is complete: 6 of 6 stored');
      assert.equal((await t.db.query(`SELECT 1 FROM deployments WHERE id = 'dz'`)).rows.length, 0, 'unknown deployer skipped');
    } finally {
      await t.db.query(`DELETE FROM deployments WHERE id = 'd0'`);
      t.fake.deployments[today] = day;
      delete t.fake.field[today];
      await t.request('POST', '/sync', tokens.admin);
    }
  });

  it('records a failed run', async () => {
    const original = t.fake.deployments[today];
    t.fake.deployments[today] = null;
    const brokenGet = require.cache[require.resolve('../src/utils/rescalingClient.js')].exports;
    const realGet = brokenGet.get;
    brokenGet.get = async () => { throw new Error('Rescaling is down'); };
    const res = await t.request('POST', '/sync', tokens.admin);
    brokenGet.get = realGet;
    t.fake.deployments[today] = original;
    assert.equal(res.status, 502);
    assert.match(res.body.message, /Rescaling is down/);
    const status = await t.request('GET', '/sync/status', tokens.admin);
    assert.equal(status.body.last.ok, false);
    assert.ok(status.body.lastOk, 'the last successful run is still reported');
  });
});

describe('deployments', () => {
  it('lists days with devices counted once per operator', async () => {
    const res = await t.request('GET', '/deployments/days', tokens.viewer);
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 1, 'days with no deployments are left out');
    const d = res.body[0];
    assert.equal(d.day, today);
    assert.equal(d.devices, 4); // 5 raw minus Evaline's repeat
    assert.equal(d.duplicates, 1);
    assert.equal(d.shared, 1);
    assert.equal(d.operators, 3);
    assert.equal(d.complete, true);
  });

  it('flags duplicates and shared devices per operator', async () => {
    const res = await t.request('GET', `/deployments/summary?day=${today}`, tokens.viewer);
    assert.equal(res.status, 200);
    const by = Object.fromEntries(res.body.operators.map((o) => [o.name, o]));
    assert.equal(by['Evaline Gakui'].devices, 2);
    assert.equal(by['Evaline Gakui'].raw, 3);
    assert.deepEqual(by['Evaline Gakui'].duplicates, [{ device: 'DEV-1', times: 2 }]);
    assert.deepEqual(by['Dennis Simiyu'].shared, [{ device: 'DEV-9', with: ['Wycliffe'] }]);
    assert.deepEqual(by['Wycliffe'].shared, [{ device: 'DEV-9', with: ['Dennis Simiyu'] }]);
    assert.equal(by['Dennis Simiyu'].devices, 1, 'a shared device still counts for each operator');
  });

  it('summarises the day for the KPI cards', async () => {
    const res = await t.request('GET', `/deployments/summary?day=${today}`, tokens.viewer);
    assert.equal(res.body.uniqueDevices, 3); // DEV-1, DEV-2, DEV-9
    assert.equal(res.body.duplicatePairs, 1);
    assert.equal(res.body.flaggedHandovers, 2);
  });

  it('builds the operator x day matrix', async () => {
    const res = await t.request('GET', '/deployments/matrix?days=14', tokens.viewer);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.days, [today]);
    assert.equal(res.body.grandTotal, 4);
    assert.equal(res.body.dayTotals[today], 4);
    const ev = res.body.operators.find((o) => o.name === 'Evaline Gakui');
    assert.deepEqual(ev.cells[today], { devices: 2, duplicates: 1, shared: 0 });
    assert.equal(ev.total, 2);
    assert.equal(ev.avgPerDay, 2);
    assert.equal(res.body.operators[0].name, 'Evaline Gakui', 'sorted by total, highest first');
    const dn = res.body.operators.find((o) => o.name === 'Dennis Simiyu');
    assert.equal(dn.cells[today].shared, 1);
  });

  it('returns per-day summaries for the by-day table', async () => {
    const res = await t.request('GET', '/deployments/summaries?days=14', tokens.viewer);
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 1);
    assert.equal(res.body[0].day, today);
    assert.equal(res.body[0].operators.length, 3);
  });

  it('returns an operator\'s log with row flags', async () => {
    const res = await t.request('GET', `/deployments/log?day=${today}&operator=op-e`, tokens.viewer);
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 3);
    assert.equal(res.body.filter((r) => r.sameOperatorCount === 2).length, 2);
    const shared = await t.request('GET', `/deployments/log?day=${today}&operator=op-d`, tokens.viewer);
    assert.deepEqual(shared.body[0].sharedWith, ['Wycliffe']);
  });

  it('validates the day', async () => {
    assert.equal((await t.request('GET', '/deployments/summary?day=yesterday', tokens.viewer)).status, 400);
    assert.equal((await t.request('GET', '/deployments/log', tokens.viewer)).status, 400);
  });
});

describe('operators', () => {
  it('lists operators active in the window', async () => {
    const res = await t.request('GET', '/operators?days=7', tokens.viewer);
    assert.equal(res.status, 200);
    assert.equal(res.body.days, 7);
    assert.deepEqual(res.body.operators.map((o) => o.name), ['Evaline Gakui', 'Dennis Simiyu', 'Wycliffe']);
  });

  it('tracks an operator\'s devices by day and by device', async () => {
    const res = await t.request('GET', '/operators/op-e?days=14', tokens.viewer);
    assert.equal(res.status, 200);
    assert.equal(res.body.operator.name, 'Evaline Gakui');
    assert.equal(res.body.days.length, 1);
    assert.deepEqual(
      { day: res.body.days[0].day, devices: res.body.days[0].devices, handovers: res.body.days[0].handovers, duplicates: res.body.days[0].duplicates },
      { day: today, devices: 2, handovers: 3, duplicates: 1 }
    );
    const dev1 = res.body.devices.find((d) => d.device === 'DEV-1');
    assert.equal(dev1.handovers, 2);
    assert.equal(dev1.repeated, true);
    assert.deepEqual(dev1.days.map((d) => d.day), [today]);
    assert.deepEqual(res.body.totals, { devices: 2, handovers: 3, uniqueDevices: 2, activeDays: 1, duplicates: 1, shared: 0 });
  });

  it('marks devices shared with another operator', async () => {
    const res = await t.request('GET', '/operators/op-d?days=14', tokens.viewer);
    const dev9 = res.body.devices.find((d) => d.device === 'DEV-9');
    assert.equal(dev9.shared, true);
    assert.deepEqual(dev9.days[0].sharedWith, ['Wycliffe']);
  });

  it('returns 404 for an unknown operator', async () => {
    assert.equal((await t.request('GET', '/operators/nobody', tokens.viewer)).status, 404);
  });
});

describe('devices', () => {
  before(() => {
    // Rescaling credits DEV-1's footage to a different operator than the one who deployed it.
    t.fake.deviceShifts['DEV-1'] = [
      { id: 's1', day: today, device: 'DEV-1', device_model: 'gk7605', device_kind: 'new_mono', operator: 'Lavin Muhavi',
        values: { recorded_hours: 6.4, approved_hours: 4.7, refused_hours: 1.7, waiting_hours: 0, yield: 0.735 } },
      { id: 's2', day: today, device: 'DEV-10', operator: 'Someone', values: { recorded_hours: 9 } }, // other serial matching the search
    ];
  });

  it('searches serials', async () => {
    const res = await t.request('GET', '/devices?q=DEV-', tokens.viewer);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.map((d) => d.device).sort(), ['DEV-1', 'DEV-2', 'DEV-9']);
    assert.deepEqual(await (await t.request('GET', '/devices?q=DE', tokens.viewer)).body, [], 'needs 3+ characters');
  });

  it('gives a device\'s whole history: deployments, footage and flags', async () => {
    const res = await t.request('GET', '/devices/dev-1', tokens.viewer);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.device, 'DEV-1');
    assert.equal(res.body.model, 'gk7605');
    assert.equal(res.body.totals.handovers, 2);
    assert.equal(res.body.totals.daysDeployed, 1);
    assert.equal(res.body.totals.shifts, 1, 'only exact-serial footage counts');
    assert.equal(res.body.totals.recordedHours, 6.4);
    assert.deepEqual(res.body.operators.map((o) => o.name), ['Evaline Gakui']);
    const day = res.body.timeline[0];
    assert.equal(day.day, today);
    assert.equal(day.deployments.length, 2);
    assert.deepEqual(day.flags, { repeated: true, sharedDeploy: false, operatorMismatch: true });
  });

  it('flags a device deployed by two operators', async () => {
    const res = await t.request('GET', '/devices/DEV-9', tokens.viewer);
    assert.equal(res.body.timeline[0].flags.sharedDeploy, true);
    assert.equal(res.body.totals.shifts, 0);
  });

  it('404s for an unknown device and rejects odd input', async () => {
    assert.equal((await t.request('GET', '/devices/NOPE-123', tokens.viewer)).status, 404);
    assert.equal((await t.request('GET', '/devices/a%20b', tokens.viewer)).status, 400);
  });
});

describe('cameras: empty deployments and overdue cameras', () => {
  it('counts a deployment as empty when its camera recorded 0.1 h or less that day', async () => {
    const res = await t.request('GET', '/cameras/empty?days=14', tokens.admin);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.processedThrough, today);
    const d = res.body.days.find((x) => x.day === today);
    // d1,d2 (DEV-1) have footage; d3 (DEV-2), d4 and d5 (DEV-9 at 0.05 h) are empty
    assert.deepEqual({ logged: d.logged, withFootage: d.withFootage, empty: d.empty, pending: d.pending }, { logged: 5, withFootage: 2, empty: 3, pending: false });
    const ev = res.body.operators.find((o) => o.name === 'Evaline Gakui');
    assert.deepEqual({ deployments: ev.deployments, empty: ev.empty }, { deployments: 3, empty: 1 });
    assert.equal(res.body.operators[0].empty >= res.body.operators[1].empty, true, 'most empty first');
  });

  it('lists one day\'s empty deployments', async () => {
    const res = await t.request('GET', `/cameras/empty/${today}`, tokens.viewer);
    assert.equal(res.body.pending, false);
    assert.deepEqual(res.body.rows.map((r) => r.device).sort(), ['DEV-2', 'DEV-9', 'DEV-9']);
    const future = await t.request('GET', '/cameras/empty/2999-01-01', tokens.viewer);
    assert.equal(future.body.pending, true, 'days not yet processed are pending, not empty');
  });

  it('lists cameras with no footage since their last handover', async () => {
    const res = await t.request('GET', '/cameras/out', tokens.viewer);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.cameras.map((c) => c.device).sort(), ['DEV-2', 'DEV-9']);
    const dev2 = res.body.cameras.find((c) => c.device === 'DEV-2');
    assert.equal(dev2.operator, 'Evaline Gakui');
    assert.equal(dev2.daysOut, 0);
  });

  it('summarises SD-card uploads by state, flagging old ones still uploading', async () => {
    const team = '01a1b640-dfee-7187-9065-443e5efa243a';
    t.fake.cards = [
      { day: today, team, state: 'uploaded', cards: 50, recorded_h: 300, approved_h: 200 },
      { day: today, team, state: 'uploading', cards: 2, recorded_h: 10, approved_h: 0 },
      { day: yesterday, team, state: 'uploading', cards: 3, recorded_h: 12, approved_h: 0 },
      { day: yesterday, team, state: 'incomplete', cards: 4, recorded_h: 8, approved_h: 5 },
      { day: yesterday, team, state: 'mismatch', cards: 1, recorded_h: 6, approved_h: 3 },
      { day: yesterday, team: 'other-team', state: 'incomplete', cards: 99 },
    ];
    const res = await t.request('GET', '/cameras/cards?days=30', tokens.viewer);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.totals, { uploaded: 50, uploading: 5, stuckUploading: 3, incomplete: 4, mismatch: 1, problemRecordedHours: 36 });
    assert.equal(res.body.days[0].day, today);
    assert.equal(res.body.days[1].ageDays, 1);
  });

  it('includes Rescaling\'s per-operator figures, operators only', async () => {
    const res = await t.request('GET', '/cameras/out', tokens.viewer);
    assert.deepEqual(res.body.operators.map((o) => o.name), ['Wycliffe', 'Evaline Gakui'], 'out of touch first');
    const w = res.body.operators[0];
    assert.equal(w.outNow, 5);
    assert.equal(w.notBack, 4);
    assert.equal(w.outOfTouch, true);
    assert.equal(w.daysSinceHeard, 5);
  });
});

describe('shifts', () => {
  it('returns the latest day with data by default', async () => {
    const res = await t.request('GET', '/shifts', tokens.viewer);
    assert.equal(res.status, 200);
    assert.equal(res.body.day, yesterday);
    assert.equal(res.body.operators.length, 1);
    assert.equal(res.body.operators[0].name, 'Evaline Gakui');
    assert.equal(res.body.operators[0].yield, 0.75);
  });

  it('validates the day', async () => {
    assert.equal((await t.request('GET', '/shifts?day=x', tokens.viewer)).status, 400);
  });

  it('adds up performance over a period and compares with the one before', async () => {
    const day = (n) => daysBack(40)[n + 1]; // n days before yesterday, the newest processed day
    const add = (n, op, cameras, approved, refused) => t.db.query(
      `INSERT INTO operator_shifts (day, operator_id, cameras, shifts, recorded_hours, approved_hours, refused_hours, waiting_hours)
       VALUES ($1, $2, $3, 1, $4, $5, $6, 1)`, [day(n), op, cameras, approved + refused + 1, approved, refused]);
    await t.db.query("INSERT INTO operators (id, name) VALUES ('perf-1', 'Perf One'), ('perf-m', 'Perf Boss') ON CONFLICT DO NOTHING");
    await t.db.query(`INSERT INTO operator_return_stats (operator_id, name, roles, reports_to)
      VALUES ('perf-1', 'Perf One', 'operator', 'Perf Boss'), ('perf-m', 'Perf Boss', 'manager,operator', 'Top Boss')`);
    try {
      await add(6, 'perf-1', 2, 8, 2);   // first day of the 7
      await add(7, 'perf-1', 4, 4, 4);   // last day of the 7 before
      await add(13, 'perf-1', 1, 1, 1);  // first day of the 7 before
      const res = await t.request('GET', '/shifts/performance?days=7', tokens.admin);
      assert.equal(res.status, 200);
      assert.equal(res.body.to, yesterday);
      assert.equal(res.body.from, day(6));
      assert.equal(res.body.comparable, true);
      const one = res.body.operators.find((o) => o.operatorId === 'perf-1');
      assert.equal(one.hoursPerCamera, 4);
      assert.equal(one.yield, 0.8, 'waiting hours are not counted as refused');
      assert.equal(one.previous.hoursPerCamera, 1);
      assert.equal(one.previous.yield, 0.5);
      assert.equal(one.manager, 'Perf Boss');
      assert.equal(res.body.operators.find((o) => o.operatorId === 'op-e').previous, null);
      assert.equal(res.body.totals.approvedHours, 23);
      assert.equal(res.body.totals.cameras, 7);

      // Team managers: one who also deploys counts in their own team.
      await add(0, 'perf-m', 8, 2, 0);
      const { managers } = (await t.request('GET', '/shifts/performance?days=7', tokens.admin)).body;
      assert.equal(managers.length, 2);
      const boss = managers.find((m) => m.name === 'Perf Boss');
      assert.equal(boss.operators, 2);
      assert.equal(boss.onTarget, 1);
      assert.equal(boss.hoursPerCamera, 1, 'total hours over total cameras, not an average of averages');
      assert.equal(boss.previous.hoursPerCamera, 1);
      assert.equal(managers.find((m) => m.name === null).operators, 1, 'no manager in Rescaling');

      // Daily: one day against the last day with data before it.
      const daily = (await t.request('GET', `/shifts/performance?view=day&date=${day(6)}`, tokens.admin)).body;
      assert.equal(daily.from, day(6));
      assert.equal(daily.to, day(6));
      assert.equal(daily.totals.approvedHours, 8);
      assert.equal(daily.previous.approvedHours, 4);
      assert.equal(daily.prevDate, day(7));
      assert.equal(daily.nextDate, yesterday);
      assert.deepEqual(daily.history.map((h) => h.date), [yesterday, day(6), day(7), day(13)]);
      assert.equal((await t.request('GET', '/shifts/performance', tokens.admin)).body.to, yesterday, 'newest day by default');
      assert.equal((await t.request('GET', '/shifts/performance?view=day&date=2000-01-01', tokens.admin)).body.to, day(13));

      // One operator, day by day.
      const oneOp = (await t.request('GET', '/shifts/performance/operators/perf-1', tokens.admin)).body;
      assert.deepEqual(oneOp.days.map((d) => [d.date, d.approvedHours, d.hoursPerCamera]), [[day(6), 8, 4], [day(7), 4, 1], [day(13), 1, 1]]);

      // The workers under an operator.
      t.fake.workers['perf-1'] = [
        { key: 'w-1', name: 'Wanda Low', values: { cameras: 1, shifts: 1, recorded_hours: 4, approved_hours: 1, refused_hours: 3, waiting_hours: 0, reviewed_hours: 4, yield: 0.25 } },
        { key: 'w-2', name: 'Will High', values: { cameras: 1, shifts: 2, recorded_hours: 8, approved_hours: 7, refused_hours: 1, waiting_hours: 0, reviewed_hours: 8, yield: 0.875 } },
        { key: null, name: null, values: { cameras: 0, shifts: 0, recorded_hours: 0, approved_hours: 0, refused_hours: 0, waiting_hours: 0, reviewed_hours: 0, yield: null } },
      ];
      const range = `from=${day(6)}&to=${day(6)}`;
      const hand = (worker_id, device_serial, deployed_by_name) => ({ worker_id, device_serial, deployed_by_name });
      t.fake.field[day(6)] = { rows: [hand('w-2', 'MONO2', 'Perf One'), hand('w-2', 'MONO9', 'Someone Else'), hand('w-1', 'MONO1', 'Someone Else')], truncated: false };
      const under = await t.request('GET', `/shifts/performance/operators/perf-1/workers?${range}`, tokens.admin);
      assert.deepEqual(under.body.workers.map((w) => [w.name, w.monos, w.recordedHours, w.approvedHours]), [['Will High', ['MONO2'], 8, 7], ['Wanda Low', ['MONO1'], 4, 1], ['Worker not recorded', [], 0, 0]]);
      const asked = t.fake.calls.filter((c) => c.params.by === 'worker').at(-1).params;
      assert.deepEqual([asked.operator, asked.first_day, asked.last_day], ['perf-1', day(6), day(6)]);
      const every = (await t.request('GET', `/shifts/performance/workers?${range}`, tokens.admin)).body.workers;
      assert.deepEqual(every.map((w) => [w.operator, w.manager, w.workerId]), [['Perf One', 'Perf Boss', 'w-2'], ['Perf One', 'Perf Boss', 'w-1'], ['Perf One', 'Perf Boss', null]]);
      for (const q of ['', 'from=x&to=y', `from=${day(1)}&to=${day(6)}`, 'from=2026-13-45&to=2026-13-46']) {
        assert.equal((await t.request('GET', `/shifts/performance/operators/perf-1/workers?${q}`, tokens.admin)).status, 400);
      }

      // Weekly: Monday to Sunday, with each operator's approved hours per day.
      const weekly = (await t.request('GET', `/shifts/performance?view=week&date=${day(7)}`, tokens.admin)).body;
      assert.equal(new Date(weekly.from).getUTCDay(), 1);
      assert.ok(weekly.from <= day(7) && weekly.to >= day(7));
      assert.equal(weekly.approvedByDay.find((x) => x.operatorId === 'perf-1' && x.day === day(7)).approvedHours, 4);
      assert.equal(weekly.approvedByDay.reduce((s, x) => s + x.approvedHours, 0), weekly.totals.approvedHours);
      assert.equal(weekly.history.find((h) => h.date === weekly.from).approvedHours, weekly.totals.approvedHours);
      const thisWeek = (await t.request('GET', '/shifts/performance?view=week', tokens.admin)).body;
      assert.equal(thisWeek.to, yesterday, 'a week in progress stops at the newest processed day');
      assert.equal(thisWeek.prevTo, day(7), 'and is compared with the same days');
      for (const q of ['view=month', 'view=day&date=x', 'view=day&date=2026-13-45']) {
        assert.equal((await t.request('GET', `/shifts/performance?${q}`, tokens.admin)).status, 400);
      }

      const longer = await t.request('GET', '/shifts/performance?days=14', tokens.admin);
      assert.equal(longer.body.comparable, false, 'history does not reach the 14 days before');
      assert.equal(longer.body.previous, null);
      for (const bad of ['5', 'x', '']) {
        assert.equal((await t.request('GET', `/shifts/performance?days=${bad}`, tokens.admin)).status, 400);
      }
      assert.equal((await t.request('GET', '/shifts/performance')).status, 401);
    } finally {
      await t.db.query("DELETE FROM operator_shifts WHERE operator_id IN ('perf-1', 'perf-m')");
      await t.db.query("DELETE FROM operators WHERE id IN ('perf-1', 'perf-m')");
      await t.db.query("DELETE FROM operator_return_stats WHERE operator_id IN ('perf-1', 'perf-m')");
    }
  });
});

describe('users (Admin)', () => {
  let newId;

  it('is Admin-only', async () => {
    assert.equal((await t.request('GET', '/users', tokens.viewer)).status, 403);
    assert.equal((await t.request('POST', '/users', tokens.viewer, {})).status, 403);
    assert.equal((await t.request('GET', '/users/logs', tokens.viewer)).status, 403);
  });

  it('lists accounts with last sign-in, never password hashes', async () => {
    const res = await t.request('GET', '/users', tokens.admin);
    assert.equal(res.status, 200);
    const admin = res.body.find((u) => u.email === 'admin@execo.com');
    assert.ok(admin.lastLoginAt, 'last sign-in recorded');
    assert.equal(JSON.stringify(res.body).includes('password'), false);
  });

  it('creates an @execo.com account that can then sign in', async () => {
    const res = await t.request('POST', '/users', tokens.admin, { name: 'Nia New', email: 'Nia@Execo.com', role: 'Viewer', password: 'welcome-123' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.email, 'nia@execo.com');
    assert.equal(res.body.active, true);
    newId = res.body.id;
    assert.ok(await t.login('nia@execo.com', 'welcome-123'));
  });

  it('refuses bad input: other domain, duplicate, short password, bad role', async () => {
    const base = { name: 'X', email: 'x@execo.com', role: 'Viewer', password: 'long-enough' };
    assert.equal((await t.request('POST', '/users', tokens.admin, { ...base, email: 'x@gmail.com' })).status, 400);
    assert.equal((await t.request('POST', '/users', tokens.admin, { ...base, email: 'nia@execo.com' })).status, 409);
    assert.equal((await t.request('POST', '/users', tokens.admin, { ...base, password: 'short' })).status, 400);
    assert.equal((await t.request('POST', '/users', tokens.admin, { ...base, role: 'Boss' })).status, 400);
  });

  it('resets a password, changes role, deactivates and reactivates', async () => {
    let res = await t.request('PATCH', `/users/${newId}`, tokens.admin, { password: 'another-pass-1', role: 'Admin' });
    assert.equal(res.status, 200);
    assert.equal(res.body.role, 'Admin');
    const tokenNia = await t.login('nia@execo.com', 'another-pass-1');
    assert.ok(tokenNia);

    res = await t.request('PATCH', `/users/${newId}`, tokens.admin, { active: false });
    assert.equal(res.body.active, false);
    assert.equal((await t.request('GET', '/auth/me', tokenNia)).status, 401, 'session ends at once');
    const login = await t.request('POST', '/auth/login', null, { email: 'nia@execo.com', password: 'another-pass-1' });
    assert.equal(login.status, 403);

    res = await t.request('PATCH', `/users/${newId}`, tokens.admin, { active: true, role: 'Viewer' });
    assert.equal(res.body.active, true);
  });

  it('protects the admin from locking themselves out', async () => {
    const { body: users } = await t.request('GET', '/users', tokens.admin);
    const me = users.find((u) => u.email === 'admin@execo.com');
    assert.equal((await t.request('PATCH', `/users/${me.id}`, tokens.admin, { active: false })).status, 400);
    assert.equal((await t.request('PATCH', `/users/${me.id}`, tokens.admin, { role: 'Viewer' })).status, 400);
    assert.equal((await t.request('PATCH', '/users/99999', tokens.admin, { name: 'x' })).status, 404);
  });

  it('logs sign-ins, failures and account changes, newest first', async () => {
    const res = await t.request('GET', '/users/logs', tokens.admin);
    assert.equal(res.status, 200);
    const actions = res.body.entries.map((e) => e.action);
    for (const a of ['login', 'login_failed', 'user_created', 'password_reset', 'user_deactivated', 'user_reactivated', 'user_updated', 'sync_manual']) {
      assert.ok(actions.includes(a), `missing ${a}`);
    }
    const created = res.body.entries.find((e) => e.action === 'user_created');
    assert.equal(created.userEmail, 'admin@execo.com');
    assert.match(created.detail, /nia@execo\.com/);
    const times = res.body.entries.map((e) => new Date(e.at).getTime());
    assert.deepEqual([...times].sort((a, b) => b - a), times);
  });

  it('filters the log by user and action', async () => {
    const res = await t.request('GET', `/users/logs?user=${newId}&action=login`, tokens.admin);
    assert.ok(res.body.entries.length >= 1);
    assert.ok(res.body.entries.every((e) => e.userId === newId && e.action === 'login'));
    assert.equal((await t.request('GET', '/users/logs?action=nope', tokens.admin)).status, 400);
  });
});

describe('logout', () => {
  it('revokes the token', async () => {
    assert.equal((await t.request('POST', '/auth/logout', tokens.viewer)).status, 204);
    const res = await t.request('GET', '/auth/me', tokens.viewer);
    assert.equal(res.status, 401);
    assert.equal(res.body.error, 'Token has been revoked');
  });
});

describe('clips: what one mono recorded on one day', () => {
  before(() => {
    const signed = (url) => ({ link: 'signed', url });
    t.fake.clips.s1 = {
      outcomes: [{ key: 'approved', label: 'Approved' }, { key: 'not_worn', label: 'Not worn' }],
      shifts: [{
        id: 's1',
        clips: [
          { id: 'c2', order: 2, seconds: 30, outcome: 'not_worn', reason: 'imu_propped_static', refusal: 'not_worn', captured_at: '2026-12-02T05:00:00Z',
            playback: { video: { video: { link: 'not_asked' } } }, stills: { first_frame: signed('https://x/still2.jpg') } },
          { id: 'c1', order: 1, seconds: 60, outcome: 'approved', captured_at: '2026-12-02T04:00:00Z',
            playback: { video: { video: signed('https://assets.rescaling.ai/v1/abc?Expires=4102444800&KeyName=media&Signature=x') } }, stills: {} },
        ],
        rejections: [{ outcome: 'not_worn', reason: 'imu_propped_static', refusal: 'not_worn', clips: 1, hours: 0.01 }],
      }],
    };
  });

  it('lists the clips in order with outcome, reason and video link', async () => {
    const res = await t.request('GET', `/devices/dev-1/clips?day=${today}`, tokens.admin);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.shifts.length, 1, 'only the exact serial on that day');
    const s = res.body.shifts[0];
    assert.equal(s.operator, 'Lavin Muhavi');
    assert.deepEqual(s.clips.map((c) => c.id), ['c1', 'c2']);
    assert.match(s.clips[0].video, /^https:\/\/assets\.rescaling\.ai\/v1\/abc/);
    assert.match(s.clips[0].stream, /^\/devices\/clip-stream\?u=.+&s=/);
    assert.equal(s.clips[1].video, null, 'unsigned links are left out');
    assert.equal(s.clips[1].still, 'https://x/still2.jpg');
    assert.equal(s.clips[1].reason, 'imu_propped_static');
    assert.equal(s.rejections[0].clips, 1);
    const call = t.fake.calls.filter((c) => c.apiPath === '/v1/catalog/clips').pop();
    assert.deepEqual(call.params, { shift: 's1', video: 'true' });
  });

  it('rejects a bad day and returns no shifts for a day without footage', async () => {
    assert.equal((await t.request('GET', '/devices/DEV-1/clips?day=yesterday', tokens.admin)).status, 400);
    const res = await t.request('GET', '/devices/DEV-1/clips?day=2001-01-01', tokens.admin);
    assert.deepEqual(res.body.shifts, []);
  });

  it('lists the monos an operator recorded on that day', async () => {
    const res = await t.request('GET', `/shifts/devices?day=${today}&operator=evaline%20gakui`, tokens.admin);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.devices.map((d) => [d.device, d.recordedHours]), [['DEV-1', 5]]);
    assert.equal((await t.request('GET', `/shifts/devices?day=${today}`, tokens.admin)).status, 400);
  });

  it('adds each device\'s footage hours to the day log', async () => {
    const res = await t.request('GET', `/deployments/log?day=${today}`, tokens.admin);
    const dev1 = res.body.find((r) => r.device === 'DEV-1');
    const dev2 = res.body.find((r) => r.device === 'DEV-2');
    assert.equal(dev1.recordedHours, 5);
    assert.equal(dev1.approvedHours, 2.5);
    assert.equal(dev2.recordedHours, null);
  });

  it('needs a login', async () => {
    assert.equal((await t.request('GET', `/devices/DEV-1/clips?day=${today}`)).status, 401);
  });

  it('gives each mono clip bar for a day as outcome runs', async () => {
    t.fake.clips.f1 = { shifts: [{ id: 'f1', clips: [
      { order: 1, seconds: 60, outcome: 'approved' }, { order: 2, seconds: 30.4, outcome: 'approved' },
      { order: 3, seconds: 20, outcome: 'not_worn' }, { order: 4, seconds: 10, outcome: 'approved' },
    ] }] };
    const res = await t.request('GET', `/devices/clipbars?day=${today}&serials=dev-1,DEV-2`, tokens.admin);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.bars['DEV-1'], { clips: 4, runs: [['approved', 90], ['not_worn', 20], ['approved', 10]] });
    assert.equal(res.body.bars['DEV-2'], undefined, 'no footage, no bar');
    assert.equal((await t.request('GET', `/devices/clipbars?day=${today}&serials=`, tokens.admin)).status, 400);
  });

  it('only converts clip links it signed itself', async () => {
    const res = await t.request('GET', `/devices/dev-1/clips?day=${today}`, tokens.admin);
    const stream = res.body.shifts[0].clips[0].stream;
    const u = new URL(stream, 'http://x').searchParams.get('u');
    assert.equal((await t.request('GET', `/devices/clip-stream?u=${encodeURIComponent(u)}&s=forged`)).status, 403);
    assert.equal((await t.request('GET', `/devices/clip-stream?u=${encodeURIComponent('https://evil.example/x.mp4')}&s=x`)).status, 400);
    // Signed link, but no ffmpeg here: a clear error instead of a hang.
    process.env.FFMPEG_PATH = 'definitely-not-ffmpeg-xyz';
    const conv = await t.request('GET', stream);
    delete process.env.FFMPEG_PATH;
    assert.equal(conv.status, 501, JSON.stringify(conv.body));
  });
});

describe('sheet push', () => {
  it('sends a day\'s stored handovers to the sheet web app, following its redirect', async () => {
    const http = require('http');
    const got = [];
    const srv = http.createServer((req, res) => {
      // Like Apps Script: the POST runs doPost, then redirects to the answer.
      if (req.method === 'POST') {
        let data = '';
        req.on('data', (c) => { data += c; });
        req.on('end', () => {
          got.push(JSON.parse(data));
          res.writeHead(302, { Location: '/result' });
          res.end();
        });
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, rows: got.at(-1).rows.length, rescalingTotal: 5 }));
      }
    });
    await new Promise((r) => srv.listen(0, r));
    process.env.SHEET_PUSH_URL = `http://127.0.0.1:${srv.address().port}/exec`;
    process.env.SHEET_PUSH_SECRET = 's3cret';
    try {
      const push = require('../src/jobs/pushToSheet');
      const [r] = await push.pushDays([today]);
      assert.equal(r.error, undefined, r.error);
      assert.equal(got[0].secret, 's3cret');
      assert.equal(got[0].day, today);
      assert.ok(got[0].rows.length >= 5);
      const one = got[0].rows.find((x) => x.id === 'd4');
      assert.deepEqual([one.operator, one.device, one.time], ['Dennis Simiyu', 'DEV-9', '12:13']);
      assert.match(one.handed_over_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
      // Unchanged since the last send: not sent again.
      const [again] = await push.pushDays([today]);
      assert.equal(again.skipped, 'unchanged');
      assert.equal(got.length, 1);
    } finally {
      delete process.env.SHEET_PUSH_URL;
      delete process.env.SHEET_PUSH_SECRET;
      srv.close();
    }
  });
});
