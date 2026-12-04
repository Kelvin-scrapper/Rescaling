// Thin fetch wrapper for rescaling-api. Attaches the stored JWT as a Bearer
// token and unwraps `{ error }` JSON bodies into an ApiError.
import { getToken, clearToken } from './token';

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '';

export class ApiError extends Error {
  // 0 means no response at all (offline, DNS failure, server down).
  status: number;
  retryAfterSeconds?: number;
  constructor(message: string, status: number, retryAfterSeconds?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

// Called when a request that carried a token comes back 401 (expired or
// revoked), so the app can end the session.
let unauthorizedHandler: ((reason?: string) => void) | null = null;
export function setUnauthorizedHandler(handler: ((reason?: string) => void) | null) {
  unauthorizedHandler = handler;
}

// A 401 from these is an expected outcome, not a session that just ended.
const SESSION_EXEMPT_PATHS = ['/auth/login', '/auth/logout'];

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, { ...options, headers });
  } catch {
    throw new ApiError('Unable to reach the server. Check your connection and try again.', 0);
  }

  if (!res.ok) {
    let message = `Request failed with status ${res.status}`;
    let retryAfterSeconds: number | undefined;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
      else if (body?.message) message = body.message;
      if (typeof body?.retryAfterSeconds === 'number') retryAfterSeconds = body.retryAfterSeconds;
    } catch {
      // Not JSON: keep the status-based message.
    }
    if (res.status === 401 && token && !SESSION_EXEMPT_PATHS.includes(path)) {
      clearToken();
      unauthorizedHandler?.(message);
    }
    throw new ApiError(message, res.status, retryAfterSeconds);
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}
