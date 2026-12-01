const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const config = require('./config');

const pool = new Pool({ connectionString: config.databaseUrl });

// Return DATE columns as plain 'YYYY-MM-DD' strings (no timezone shifting).
require('pg').types.setTypeParser(1082, (v) => v);
// NUMERIC -> JS number
require('pg').types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));

async function migrate() {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(sql);
}

module.exports = { pool, migrate };
