import { useCallback, useEffect, useState } from 'react';
import type { AuthState } from '@shared/schemas/auth';
import { api, ApiError } from '../lib/api';
import { Spinner } from '../design-system/components';
import { AuthContext } from './auth';
import { AdminLayout } from './AdminLayout';
import { LoginScreen, SetupScreen } from './AuthScreens';

/** Decides between first-run setup, sign-in and the dashboard. */
export function AdminGate() {
  const [state, setState] = useState<AuthState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setState(await api('auth:state'));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    }
  }, []);
  useEffect(() => void refresh(), [refresh]);

  if (error) {
    return (
      <div className="auth-shell">
        <div className="auth-card">
          <p className="field__error">{error}</p>
        </div>
      </div>
    );
  }
  if (!state) {
    return (
      <div className="auth-shell">
        <Spinner />
      </div>
    );
  }
  if (!state.setupComplete) return <SetupScreen onDone={setState} />;
  if (!state.user) return <LoginScreen onDone={setState} />;

  return (
    <AuthContext.Provider value={{ user: state.user, signOut: async () => setState(await api('auth:logout')) }}>
      <AdminLayout />
    </AuthContext.Provider>
  );
}
