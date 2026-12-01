const pg = require('pg');

// DATE columns as plain 'YYYY-MM-DD' strings (no timezone shifting), NUMERIC as numbers.
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
});

module.exports = pool;
