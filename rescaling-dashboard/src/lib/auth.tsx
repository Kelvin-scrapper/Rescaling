import { createContext, useContext, useEffect, useState, type ReactNode  } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { apiFetch, ApiError, setUnauthorizedHandler } from './api';
import { clearToken, getToken, getTokenTimes, setToken } from './token';
import type { User } from '../types';

interface LoginResponse {
  user: User;
  token: string;
}

interface AuthContextType {
  user: User | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  isLoading: boolean;
  // True only while the initial "am I already signed in?" check is pending.
  isInitializing: boolean;
  // Set when a session ended on its own; shown on the login page.
  sessionNotice: string | null;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Where to go after signing in: the page they were trying to reach, else the overview.
export function getPostLoginPath(state: unknown): string {
  const from = (state as { from?: unknown } | null)?.from;
  if (typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') && !from.startsWith('/login')) {
    return from;
  }
  return '/';
}

// A wrong email and a wrong password get the same message: the API doesn't
// reveal which accounts exist.
function describeLoginError(err: unknown): string {
  if (!(err instanceof ApiError)) return 'Something went wrong while signing in. Please try again.';
  if (err.status === 0) return err.message;
  if (err.status === 400) return 'Please enter your email and password.';
  if (err.status === 401) return 'Incorrect email or password.';
  if (err.status === 403) return err.message;
  if (err.status === 429) {
    const minutes = Math.max(1, Math.ceil((err.retryAfterSeconds ?? 15 * 60) / 60));
    return `Too many failed sign-in attempts. Try again in about ${minutes} minute${minutes === 1 ? '' : 's'}.`;
  }
  if (err.status >= 500) return 'The server ran into a problem. Please try again in a moment.';
  return err.message;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isInitializing, setIsInitializing] = useState(true);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    setUnauthorizedHandler((reason) => {
      setUser(null);
      setSessionNotice(
        reason === 'This account is no longer active'
          ? 'Your account has been deactivated. Contact your administrator.'
          : 'Your session has expired. Please sign in again.'
      );
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  // Restore the session on first load by asking who the stored token belongs to.
  useEffect(() => {
    if (!getToken()) {
      setIsInitializing(false);
      return;
    }
    apiFetch<User>('/auth/me')
      .then(setUser)
      .catch(() => setUser(null))
      .finally(() => setIsInitializing(false));
  }, []);

  // Renew the token half-way to expiry while the dashboard is open.
  useEffect(() => {
    if (!user) return;
    const renew = () => {
      const times = getTokenTimes();
      if (!times) return;
      if (Date.now() < times.issuedAt + (times.expiresAt - times.issuedAt) / 2) return;
      apiFetch<LoginResponse>('/auth/refresh', { method: 'POST' })
        .then(({ token }) => setToken(token))
        .catch(() => {});
    };
    renew();
    const timer = setInterval(renew, 5 * 60 * 1000);
    return () => clearInterval(timer);
  }, [user]);

  const login = async (email: string, password: string) => {
    setIsLoading(true);
    try {
      const { user: signedIn, token } = await apiFetch<LoginResponse>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setToken(token);
      setUser(signedIn);
      setSessionNotice(null);
      navigate(getPostLoginPath(location.state), { replace: true });
    } catch (err) {
      throw new Error(describeLoginError(err));
    } finally {
      setIsLoading(false);
    }
  };

  const logout = async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } catch {
      // Signing out locally is what matters.
    }
    clearToken();
    setUser(null);
    navigate('/login', { replace: true });
  };

  return (
    <AuthContext.Provider value={{ user, login, logout, isLoading, isInitializing, sessionNotice }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
