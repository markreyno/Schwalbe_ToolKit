import { FormEvent, useState } from 'react';
import supersign from '../assets/schwalbe-supersign.png';
import { ApiError, api } from '../api';

export function LoginPage({ onSignedIn }: { onSignedIn: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ email, password }) });
      onSignedIn();
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : 'Sign-in could not be completed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login-screen">
      <form className="login-card" onSubmit={event => { void submit(event); }}>
        <img src={supersign} alt="" />
        <p className="eyebrow">SCHWALBE TOOLKIT</p>
        <h1>Sign in</h1>
        <p>Employees and administrators use this page. Your account decides which tools you see.</p>
        {error && <p className="login-error" role="alert">{error}</p>}
        <label>Email<input value={email} onChange={event => setEmail(event.target.value)} autoComplete="username" required /></label>
        <label>Password<input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" required /></label>
        <button type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </main>
  );
}
