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
  handed_over_at: `${today}T09:${String(minute).padStart(2, '0')}:00Z`, time: `12:${minute}`, business_name: null,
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
