import { createContext, useContext } from 'react';
import { can, type AdminUser, type Permission } from '@shared/schemas/auth';

export interface AuthCtx {
  user: AdminUser;
  signOut: () => Promise<void>;
}
export const AuthContext = createContext<AuthCtx | null>(null);

export function useAuth(): AuthCtx {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside AuthContext');
  return ctx;
}

export function useCan(permission: Permission): boolean {
  return can(useAuth().user.role, permission);
}
