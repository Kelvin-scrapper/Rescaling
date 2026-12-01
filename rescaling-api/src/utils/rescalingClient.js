// Minimal client for the Rescaling API (the same API app.rescaling.ai uses).
// Logs in with RESCALING_USERNAME / RESCALING_PASSWORD and logs in again when
// the session token expires.
const BASE_URL = () => process.env.RESCALING_API_URL || 'https://api.rescaling.ai';

let token = null;

async function login() {
  const username = process.env.RESCALING_USERNAME;
  const password = process.env.RESCALING_PASSWORD;
  if (!username || !password) throw new Error('RESCALING_USERNAME / RESCALING_PASSWORD are not set');
  const res = await fetch(`${BASE_URL()}/v1/access/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ app: 'catalyst', username: username.trim().toLowerCase(), password }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Rescaling login failed: ${res.status} ${body?.error?.message || ''}`.trim());
  token = (body.data || body).session_token;
  if (!token) throw new Error('Rescaling login returned no session token');
}

async function get(path, params = {}) {
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')
  ).toString();
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (!token) await login();
    const res = await fetch(`${BASE_URL()}${path}${qs ? `?${qs}` : ''}`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(60_000),
    });
    if (res.status === 401 && attempt === 1) {
      token = null; // expired: log in again once
      continue;
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Rescaling API ${res.status} on ${path}: ${body?.error?.message || ''}`.trim());
    return body.data !== undefined ? body.data : body;
  }
}

module.exports = { get };
