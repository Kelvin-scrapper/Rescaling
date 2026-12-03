// Minimal client for the Rescaling API (the same API app.rescaling.ai uses).
// Logs in with RESCALING_USERNAME / RESCALING_PASSWORD and logs in again when
// the session token expires. Network failures are retried once and reported
// with their cause (DNS, timeout, refused...) instead of a bare "fetch failed".
const BASE_URL = () => process.env.RESCALING_API_URL || 'https://api.rescaling.ai';

let token = null;

const REASONS = {
  ENOTFOUND: "can't resolve the address (DNS): check the server's internet / DNS settings",
  EAI_AGAIN: 'DNS lookup timed out: check the server\'s internet / DNS settings',
  ECONNREFUSED: 'connection refused',
  ECONNRESET: 'connection was reset (proxy or firewall?)',
  ETIMEDOUT: 'connection timed out (firewall or no internet?)',
  UND_ERR_CONNECT_TIMEOUT: 'connection timed out (firewall or no internet?)',
  CERT_HAS_EXPIRED: 'TLS certificate problem (proxy intercepting HTTPS?)',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'TLS certificate not trusted (proxy intercepting HTTPS?)',
  SELF_SIGNED_CERT_IN_CHAIN: 'TLS certificate not trusted (proxy intercepting HTTPS?)',
};

function describe(err) {
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return 'request timed out';
  const cause = err?.cause;
  const code = cause?.code || cause?.cause?.code || err?.code;
  if (code && REASONS[code]) return `${REASONS[code]} [${code}]`;
  if (code) return `${cause?.message || err.message} [${code}]`;
  return cause?.message || err?.message || String(err);
}

async function request(url, options, timeoutMs) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      if (attempt >= 2) {
        throw new Error(`Can't reach Rescaling (${new URL(url).host}): ${describe(err)}`);
      }
      await new Promise((r) => setTimeout(r, 2000)); // brief network blip: try once more
    }
  }
}

async function login() {
  const username = process.env.RESCALING_USERNAME;
  const password = process.env.RESCALING_PASSWORD;
  if (!username || !password) throw new Error('RESCALING_USERNAME / RESCALING_PASSWORD are not set');
  const res = await request(`${BASE_URL()}/v1/access/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ app: 'catalyst', username: username.trim().toLowerCase(), password }),
  }, 30_000);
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
    const res = await request(`${BASE_URL()}${path}${qs ? `?${qs}` : ''}`, {
      headers: { authorization: `Bearer ${token}` },
    }, 60_000);
    if (res.status === 401 && attempt === 1) {
      token = null; // expired: log in again once
      continue;
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Rescaling API ${res.status} on ${path}: ${body?.error?.message || ''}`.trim());
    return body.data !== undefined ? body.data : body;
  }
}

module.exports = { get, describe };
