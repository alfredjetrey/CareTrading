/** Route guard: requires a session and (optionally) one of the given roles. */
import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useAuth } from './AuthContext';
import type { Role } from '../api/types';
import { Spinner } from '../components/Spinner';

export function RequireAuth({ roles, children }: { roles?: Role[]; children: ReactNode }) {
  const { status, hasRole } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <Spinner label="Restoring session" />;
  if (status === 'anonymous') return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (roles && !hasRole(...roles)) {
    return (
      <section className="card" role="alert">
        <h1>Access denied</h1>
        <p>Your role does not permit access to this page.</p>
      </section>
    );
  }
  return <>{children}</>;
}
