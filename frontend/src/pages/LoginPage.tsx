import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router';
import { authApi } from '../api/endpoints';
import { useAuth } from '../auth/AuthContext';
import { ErrorMessage } from '../components/ErrorMessage';

/** Fixed messages for ?sso_error=. The URL value is never displayed itself. */
const SSO_ERRORS: Record<string, string> = {
  failed: 'Company sign-in did not complete. Please try again.',
  no_role: 'Your company account has not been given access to CareTrading. Ask your administrator.',
  disabled: 'Your CareTrading account is disabled. Ask your administrator.',
  mfa_required: 'Company sign-in needs multi-factor authentication. Turn it on and try again.',
};

export default function LoginPage() {
  const { login, status } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const sso = useQuery({ queryKey: ['sso-config'], queryFn: authApi.ssoConfig, staleTime: Infinity, retry: false });
  const ssoError = SSO_ERRORS[params.get('sso_error') ?? ''];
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
      {ssoError && (
        <div className="alert alert--error" role="alert">
          {ssoError}
        </div>
      )}
      {sso.data?.enabled && (
        <>
          {/* A full-page navigation, not fetch: the server redirects to the identity provider. */}
          <a className="btn btn--sso" href="/api/auth/sso/login">
            {sso.data.label}
          </a>
          <p className="divider">or use a CareTrading password</p>
        </>
      )}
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
