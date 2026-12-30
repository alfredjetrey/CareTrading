/**
 * Authentication state for React.
 * - Restores the session silently on load via the refresh cookie.
 * - Proactively refreshes 60s before the access token expires.
 * - Exposes `hasRole` for UI-level RBAC (the API enforces RBAC regardless:
 *   hiding a button is UX, not security).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { refreshSession, session } from '../api/client';
import { authApi } from '../api/endpoints';
import type { Role, Session, User } from '../api/types';

type Status = 'loading' | 'authenticated' | 'anonymous';

interface AuthValue {
  user: User | null;
  status: Status;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  hasRole: (...roles: Role[]) => boolean;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [expiresIn, setExpiresIn] = useState<number | null>(null);

  // Keep React state in sync with the framework-agnostic session store.
  useEffect(
    () =>
      session.subscribe((s: Session | null) => {
        setUser(s?.user ?? null);
        setStatus(s ? 'authenticated' : 'anonymous');
        setExpiresIn(s?.expiresIn ?? null);
      }),
    [],
  );

  // Silent session restore on first load.
  useEffect(() => {
    void refreshSession();
  }, []);

  // Proactive token refresh before expiry.
  useEffect(() => {
    if (!expiresIn) return;
    const t = window.setTimeout(() => void refreshSession(), Math.max(10, expiresIn - 60) * 1000);
    return () => window.clearTimeout(t);
  }, [expiresIn]);

  const login = useCallback(async (username: string, password: string) => {
    await authApi.login(username, password);
  }, []);
  const logout = useCallback(() => authApi.logout(), []);
  const hasRole = useCallback((...roles: Role[]) => !!user && roles.includes(user.role), [user]);

  const value = useMemo(() => ({ user, status, login, logout, hasRole }), [user, status, login, logout, hasRole]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
