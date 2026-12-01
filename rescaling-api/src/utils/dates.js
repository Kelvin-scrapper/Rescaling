const TIMEZONE = () => process.env.TIMEZONE || 'Africa/Nairobi';

const isDay = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

// Today as 'YYYY-MM-DD' in the configured timezone (Rescaling days are local days).
function localToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE() }).format(new Date());
}

// The last n days, newest first, ending today.
function daysBack(n) {
  const start = new Date(`${localToday()}T00:00:00Z`);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(start);
    d.setUTCDate(d.getUTCDate() - i);
    return d.toISOString().slice(0, 10);
  });
}

module.exports = { isDay, localToday, daysBack };
