import { useState, type FormEvent } from 'react';
import type { AuthState } from '@shared/schemas/auth';
import { api, ApiError } from '../lib/api';
import { Alert, Button, TextField } from '../design-system/components';
import { Logo, WaveAccent } from '../design-system/Logo';

function useSubmit(onDone: (s: AuthState) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const run = async (fn: () => Promise<AuthState>) => {
    setBusy(true);
    setError(null);
    setFields({});
    try {
      onDone(await fn());
    } catch (e) {
      if (e instanceof ApiError) {
        setError(e.message);
        setFields(e.fields);
      } else setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, fields, run };
}

export function SetupScreen({ onDone }: { onDone: (s: AuthState) => void }) {
  const [f, setF] = useState({ displayName: '', username: '', password: '', confirm: '', kioskExitPin: '', boothName: 'SiquiCrafts Photo Booth' });
  const { busy, error, fields, run } = useSubmit(onDone);
  const mismatch = f.confirm.length > 0 && f.password !== f.confirm;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (mismatch) return;
    const { confirm: _c, ...input } = f;
    void run(() => api('auth:setup', input));
  };

  return (
    <div className="auth-shell">
      <form className="auth-card auth-card--wide" onSubmit={submit} noValidate>
        <div className="auth-card__brand">
          <Logo size={120} />
          <div>
            <h1 className="auth-title">Welcome to SiquiCrafts Photo Booth</h1>
            <p className="auth-sub">Create the owner account for this booth. This stays on this computer and works offline.</p>
          </div>
        </div>
        <WaveAccent className="auth-wave" />
        {error && <Alert tone="error">{error}</Alert>}
        <div className="form-grid">
          <TextField label="Your name" value={f.displayName} onChange={set('displayName')} error={fields.displayName} autoFocus />
          <TextField label="Username" value={f.username} onChange={set('username')} error={fields.username} autoComplete="username" hint="Lowercase letters, numbers, dots or dashes" />
          <TextField label="Password" type="password" value={f.password} onChange={set('password')} error={fields.password} autoComplete="new-password" hint="At least 10 characters" />
          <TextField label="Confirm password" type="password" value={f.confirm} onChange={set('confirm')} error={mismatch ? 'Passwords do not match' : undefined} autoComplete="new-password" />
          <TextField label="Booth name" value={f.boothName} onChange={set('boothName')} error={fields.boothName} />
          <TextField
            label="Kiosk exit PIN"
            inputMode="numeric"
            type="password"
            value={f.kioskExitPin}
            onChange={(e) => setF({ ...f, kioskExitPin: e.target.value.replace(/\D/g, '').slice(0, 8) })}
            error={fields.kioskExitPin}
            hint="4 to 8 digits. Staff use it to leave the customer screen."
          />
        </div>
        <Button type="submit" variant="primary" size="lg" block loading={busy} disabled={mismatch}>
          Create owner account
        </Button>
      </form>
    </div>
  );
}

export function LoginScreen({ onDone }: { onDone: (s: AuthState) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, run } = useSubmit(onDone);
  return (
    <div className="auth-shell">
      <form
        className="auth-card"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => api('auth:login', { username, password }));
        }}
      >
        <div className="auth-card__center">
          <Logo size={150} />
          <h1 className="auth-title">Admin sign in</h1>
          <p className="auth-sub">Staff only. Customers use the photo booth screen.</p>
        </div>
        {error && <Alert tone="error">{error}</Alert>}
        <TextField label="Username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus />
        <TextField label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        <Button type="submit" variant="primary" size="lg" block loading={busy}>
          Sign in
        </Button>
      </form>
    </div>
  );
}
