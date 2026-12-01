// Wraps localStorage access for the JWT access token. Guarded against
// environments where localStorage throws (private browsing, blocked site
// data): a storage failure just behaves as if the user isn't signed in.
const STORAGE_KEY = 'rescaling_token';

export function getToken(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, token);
  } catch {
    // The token will simply not persist across reloads.
  }
}

export function clearToken(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to clean up if storage isn't available.
  }
}

// When the stored token was issued and expires (ms since epoch); only used to
// decide when to renew it. The server is what actually checks it.
export function getTokenTimes(): { issuedAt: number; expiresAt: number } | null {
  const token = getToken();
  if (!token) return null;
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (typeof payload.iat !== 'number' || typeof payload.exp !== 'number') return null;
    return { issuedAt: payload.iat * 1000, expiresAt: payload.exp * 1000 };
  } catch {
    return null;
  }
}
