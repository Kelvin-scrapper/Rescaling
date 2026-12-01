// Creates dashboard accounts. Safe to run on every start:
//
// - SEED_ADMIN_EMAIL + SEED_ADMIN_PASSWORD set: creates that Admin, or resets
//   its password and reactivates it (also the way back in if you're locked out).
// - Otherwise, on an empty users table outside production: creates dev
//   accounts admin@execo.com / viewer@execo.com (password123).
// Every account must be at an allowed domain (ALLOWED_EMAIL_DOMAINS, default execo.com).
// - In production with no SEED_ADMIN_*: does nothing (manage users in the DB).
//
// Run with `npm run db:seed`.
require('dotenv').config();
const pool = require('../src/db');
const User = require('../src/models/User');

async function main() {
  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;

  if (email && password) {
    if (password.length < User.MIN_PASSWORD_LENGTH) {
      throw new Error(`SEED_ADMIN_PASSWORD must be at least ${User.MIN_PASSWORD_LENGTH} characters`);
    }
    const name = process.env.SEED_ADMIN_NAME || 'Admin';
    const existing = await User.findByEmail(email);
    if (existing) {
      await User.update(existing.id, { password, role: 'Admin', active: true });
      console.log(`Admin ${email}: password reset and account active.`);
    } else {
      await User.create({ name, email, password, role: 'Admin' });
      console.log(`Admin ${email}: created.`);
    }
    return;
  }

  if (process.env.NODE_ENV === 'production') {
    console.log('No SEED_ADMIN_EMAIL/SEED_ADMIN_PASSWORD set; no accounts created.');
    return;
  }

  if ((await User.count()) === 0) {
    await User.create({ name: 'Dev Admin', email: 'admin@execo.com', password: 'password123', role: 'Admin' });
    await User.create({ name: 'Dev Viewer', email: 'viewer@execo.com', password: 'password123', role: 'Viewer' });
    console.log('Dev accounts created: admin@execo.com / viewer@execo.com (password123).');
  }
}

main()
  .catch((err) => {
    console.error('Seeding failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
