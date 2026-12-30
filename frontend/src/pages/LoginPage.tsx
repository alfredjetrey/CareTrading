import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { ErrorMessage } from '../components/ErrorMessage';

export default function LoginPage() {
  const { login, status } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  if (status === 'authenticated') return <Navigate to="/" replace />;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(username.trim(), password);
      const from = (location.state as { from?: string } | null)?.from;
      // Only allow internal relative redirects (prevents open-redirect abuse).
      navigate(from && from.startsWith('/') && !from.startsWith('//') ? from : '/', { replace: true });
    } catch (err) {
      setError(err);
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="auth-card card">
      <h1>Sign in</h1>
      <p className="muted">Secure access to your CareTrading account.</p>
      <form onSubmit={onSubmit} noValidate>
        <label>
          Username
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required maxLength={32} autoFocus />
        </label>
        <label>
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required maxLength={128} />
        </label>
        <ErrorMessage error={error} />
        <button className="btn btn--primary" disabled={busy || !username || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="muted small">
        New here? <Link to="/register">Create an account</Link>
      </p>
      <details className="demo-hint">
        <summary>Demo accounts</summary>
        <p className="small">
          <code>admin.demo</code>, <code>trader.demo</code> and <code>auditor.demo</code> - the password is the
          <code> DEMO_USER_PASSWORD</code> value in your local <code>.env</code>.
        </p>
      </details>
    </section>
  );
}
