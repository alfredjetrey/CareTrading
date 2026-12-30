import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { authApi } from '../api/endpoints';
import { session } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ErrorMessage } from '../components/ErrorMessage';
import { fmtDate } from '../components/format';

export default function ProfilePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await authApi.changePassword(current, next);
      // All sessions are revoked server-side; sign in again with the new password.
      session.set(null);
      navigate('/login', { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  if (!user) return null;
  return (
    <>
      <h1>Profile &amp; security</h1>
      <div className="grid-2">
        <section className="card">
          <h2>Account</h2>
          <dl className="summary">
            <dt>Username</dt>
            <dd>
              <code>{user.username}</code>
            </dd>
            <dt>Display name</dt>
            <dd>{user.displayName}</dd>
            <dt>Role</dt>
            <dd>
              <span className={`role role--${user.role}`}>{user.role}</span>
            </dd>
            <dt>Member since</dt>
            <dd>{fmtDate(user.createdAt)}</dd>
          </dl>
        </section>
        {user.identityProvider === 'oidc' ? (
          <section className="card">
            <h2>Sign-in</h2>
            <p>You sign in with your company account. Your password, multi-factor settings and role are managed there.</p>
          </section>
        ) : (
        <form className="card form" onSubmit={onSubmit}>
          <h2>Change password</h2>
          <label>
            Current password
            <input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required maxLength={128} />
          </label>
          <label>
            New password
            <input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required minLength={12} maxLength={128} />
            <span className="hint">At least 12 characters. You will be signed out of all devices.</span>
          </label>
          <ErrorMessage error={error} />
          <button className="btn btn--primary" disabled={busy || !current || next.length < 12}>
            {busy ? 'Updating…' : 'Update password'}
          </button>
        </form>
        )}
      </div>
    </>
  );
}
