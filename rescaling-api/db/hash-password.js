// Prints a bcrypt hash for a password, for setting one directly in the
// database: UPDATE users SET password_hash = '<hash>' WHERE email = '...';
// Usage: npm run db:hash -- "the password"
const bcrypt = require('bcrypt');

const password = process.argv[2];
if (!password) {
  console.error('Usage: npm run db:hash -- "<password>"');
  process.exit(1);
}

console.log(bcrypt.hashSync(password, 10));
