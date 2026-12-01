// Only people with an email at an allowed domain may have an account or sign in.
// ALLOWED_EMAIL_DOMAINS: comma-separated, default "execo.com". Exact match:
// "name@execo.com" is allowed, "name@mail.execo.com" or "name@execo.com.evil.io" are not.
function allowedDomains() {
  return (process.env.ALLOWED_EMAIL_DOMAINS || 'execo.com')
    .split(',')
    .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);
}

function isAllowedEmail(email) {
  if (typeof email !== 'string') return false;
  const at = email.trim().lastIndexOf('@');
  if (at < 1) return false;
  return allowedDomains().includes(email.trim().slice(at + 1).toLowerCase());
}

function domainMessage() {
  const list = allowedDomains().map((d) => `@${d}`).join(' or ');
  return `Only ${list} accounts can use this dashboard.`;
}

module.exports = { allowedDomains, isAllowedEmail, domainMessage };
