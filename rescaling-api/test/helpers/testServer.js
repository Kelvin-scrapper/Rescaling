// Boots the real Express app against an in-memory Postgres (PGlite) and a
// fake Rescaling API, so the tests need no database server and no network.
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcrypt');
const { PGlite } = require('@electric-sql/pglite');

const ROOT = path.join(__dirname, '../..');
const PASSWORD = 'password123';

function stubModule(relPath, exports) {
  const file = require.resolve(path.join(ROOT, relPath));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}

// What the fake Rescaling API returns. Tests replace `fake.deployments[day]`
// / `fake.shifts[day]` to simulate what Rescaling has.
const fake = { deployments: {}, shifts: {}, deviceShifts: {}, footage: [], people: [], workers: {}, clips: {}, field: {}, calls: [] };
const fakeRescaling = {
  async get(apiPath, params) {
    fake.calls.push({ apiPath, params });
    if (apiPath === '/v1/metrics/deployments') {
      return fake.deployments[params.day] || { total: 0, truncated: false, operators: [], deployments: [] };
    }
    if (apiPath === '/v1/catalog/shifts/breakdown') {
      if (params.by === 'worker') return { rows: fake.workers[params.operator] || [] };
      return { rows: fake.shifts[params.day] || [] };
    }
    if (apiPath === '/v1/catalog/shifts') {
      // Device footage lookups search by serial (q); the footage sync asks for a date range.
      if (params.q) return { shifts: fake.deviceShifts[params.q] || [], next_cursor: null };
      return { shifts: fake.footage, next_cursor: null };
    }
    if (apiPath === '/v1/metrics/people') {
      return { people: fake.people };
    }
    if (apiPath === '/v1/catalog/clips') {
      return fake.clips[params.shift] || { outcomes: [], shifts: [] };
    }
    if (apiPath === '/v1/field/deployments') {
      return fake.field[params.from] || { rows: [], truncated: false, next_cursor: null };
    }
    if (apiPath === '/v1/metrics/overview') {
      return { cards: fake.cards || [] };
    }
    throw new Error(`unexpected path ${apiPath}`);
  },
};

async function startTestServer() {
  // Same column parsing as src/db.js: DATE as 'YYYY-MM-DD', NUMERIC as number.
  const db = new PGlite({ parsers: { 1082: (v) => v, 1700: (v) => (v === null ? null : Number(v)) } });
  const pool = {
    query: async (text, params = []) => {
      const result = await db.query(text, params);
      return { rows: result.rows, rowCount: result.affectedRows };
    },
    end: async () => {},
  };
  stubModule('src/db.js', pool);
  stubModule('src/utils/rescalingClient.js', fakeRescaling);

  const initSql = fs.readFileSync(path.join(ROOT, 'db/init.sql'), 'utf8');
  await db.exec(initSql);
  await db.exec(initSql); // re-runs on every container start, so it must be idempotent

  const hash = await bcrypt.hash(PASSWORD, 4);
  await db.query(
    `INSERT INTO users (name, email, password_hash, role) VALUES
     ('Ada Admin', 'admin@execo.com', $1, 'Admin'),
     ('Vic Viewer', 'viewer@execo.com', $1, 'Viewer'),
     ('Olly Outsider', 'olly@gmail.com', $1, 'Admin')`,
    [hash]
  );

  process.env.JWT_SECRET = 'test-secret';
  process.env.DEPLOYMENT_DAYS = '2';
  process.env.SHIFT_DAYS = '2';
  const app = require(path.join(ROOT, 'src/index.js'));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  async function request(method, urlPath, token, body) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + urlPath, {
      method,
      headers,
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: res.status, body: json };
  }

  async function login(email, password = PASSWORD) {
    const res = await request('POST', '/auth/login', null, { email, password });
    return res.body.token;
  }

  async function stop() {
    await new Promise((resolve) => server.close(resolve));
    await db.close();
  }

  return { request, login, stop, db, fake };
}

module.exports = { startTestServer, PASSWORD };
