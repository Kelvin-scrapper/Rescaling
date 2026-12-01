// Minimal client for the Rescaling API (the same API app.rescaling.ai uses).
const config = require('./config');

let token = null;

async function login() {
  const res = await fetch(config.rescalingApi + '/v1/access/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      app: 'catalyst',
      username: config.rescalingUser.trim().toLowerCase(),
      password: config.rescalingPassword,
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Rescaling login failed: ${res.status} ${body?.error?.message || ''}`);
  token = (body.data || body).session_token;
  if (!token) throw new Error('Rescaling login returned no session token');
}

async function get(path, params = {}) {
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')
  ).toString();
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (!token) await login();
    const res = await fetch(`${config.rescalingApi}${path}${qs ? '?' + qs : ''}`, {
      headers: { authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(60_000),
    });
    if (res.status === 401 && attempt === 1) { token = null; continue; } // expired -> log in again
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Rescaling API ${res.status} on ${path}: ${body?.error?.message || ''}`);
    return body.data !== undefined ? body.data : body;
  }
}

module.exports = { get };
