import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { authApi } from '../api/endpoints';
import { ErrorMessage } from '../components/ErrorMessage';

/** Client-side checks mirror the server policy for fast feedback; the server is authoritative. */
function passwordProblem(pwd: string, username: string): string | null {
  if (pwd.length < 12) return 'Use at least 12 characters (a passphrase works well).';
  if (username && pwd.toLowerCase().includes(username.toLowerCase())) return 'Password must not contain your username.';
  return null;
}

export default function RegisterPage() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ username: '', displayName: '', password: '', confirm: '', website: '' });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  const problem = form.password ? passwordProblem(form.password, form.username) : null;
  const mismatch = form.confirm && form.confirm !== form.password;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (problem || mismatch) return;
    setBusy(true);
    setError(null);
    try {
      await authApi.register({ username: form.username.trim(), displayName: form.displayName.trim(), password: form.password, website: form.website || undefined });
      navigate('/login', { replace: true, state: { registered: true } });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="auth-card card">
      <h1>Create account</h1>
      <p className="muted">New accounts are created with the <strong>trader</strong> role and $100,000 of demo cash.</p>
      <form onSubmit={onSubmit} noValidate>
        <label>
          Username
          <input value={form.username} onChange={set('username')} autoComplete="username" pattern="[a-zA-Z0-9._-]{3,32}" maxLength={32} required />
          <span className="hint">3-32 characters: letters, digits, dot, dash, underscore.</span>
        </label>
        <label>
          Display name
          <input value={form.displayName} onChange={set('displayName')} autoComplete="nickname" maxLength={64} required />
        </label>
        <label>
          Password
          <input type="password" value={form.password} onChange={set('password')} autoComplete="new-password" maxLength={128} required aria-invalid={!!problem} />
          {problem && <span className="hint hint--error">{problem}</span>}
        </label>
        <label>
          Confirm password
          <input type="password" value={form.confirm} onChange={set('confirm')} autoComplete="new-password" maxLength={128} required aria-invalid={!!mismatch} />
          {mismatch && <span className="hint hint--error">Passwords do not match.</span>}
        </label>
        {/* Honeypot: invisible to humans and screen readers; bots tend to fill every field. */}
        <div className="hp" aria-hidden="true">
          <label>
            Website
            <input tabIndex={-1} autoComplete="off" value={form.website} onChange={set('website')} />
          </label>
        </div>
        <ErrorMessage error={error} />
        <button className="btn btn--primary" disabled={busy || !!problem || !!mismatch || !form.username || !form.displayName || !form.confirm}>
          {busy ? 'Creating…' : 'Create account'}
        </button>
      </form>
      <p className="muted small">
        Already registered? <Link to="/login">Sign in</Link>
      </p>
    </section>
  );
}
