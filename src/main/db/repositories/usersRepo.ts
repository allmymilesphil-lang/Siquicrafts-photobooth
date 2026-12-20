import type { AdminRole, AdminUser } from '@shared/schemas/auth';
import type { Db } from '../sqlite';

export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  role: AdminRole;
  active: number;
  failed_attempts: number;
  locked_until: string | null;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

export function toAdminUser(r: UserRow): AdminUser {
  return {
    id: r.id,
    username: r.username,
    displayName: r.display_name,
    role: r.role,
    active: !!r.active,
    createdAt: r.created_at,
    lastLoginAt: r.last_login_at
  };
}

export class UsersRepo {
  constructor(private db: Db) {}

  count(): number {
    return Number(this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM admin_users')?.n ?? 0);
  }
  byUsername(username: string): UserRow | undefined {
    return this.db.get<UserRow>('SELECT * FROM admin_users WHERE username = ?', [username]);
  }
  byId(id: string): UserRow | undefined {
    return this.db.get<UserRow>('SELECT * FROM admin_users WHERE id = ?', [id]);
  }
  list(): UserRow[] {
    return this.db.all<UserRow>('SELECT * FROM admin_users ORDER BY created_at');
  }
  insert(u: { id: string; username: string; displayName: string; passwordHash: string; role: AdminRole; at: string }): void {
    this.db.run(
      `INSERT INTO admin_users (id, username, display_name, password_hash, role, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
      [u.id, u.username, u.displayName, u.passwordHash, u.role, u.at, u.at]
    );
  }
  recordLoginSuccess(id: string, at: string): void {
    this.db.run('UPDATE admin_users SET failed_attempts = 0, locked_until = NULL, last_login_at = ? WHERE id = ?', [at, id]);
  }
  recordLoginFailure(id: string, failedAttempts: number, lockedUntil: string | null): void {
    this.db.run('UPDATE admin_users SET failed_attempts = ?, locked_until = ? WHERE id = ?', [failedAttempts, lockedUntil, id]);
  }
  setPassword(id: string, hash: string, at: string): void {
    this.db.run('UPDATE admin_users SET password_hash = ?, updated_at = ? WHERE id = ?', [hash, at, id]);
  }
  setActive(id: string, active: boolean, at: string): void {
    this.db.run('UPDATE admin_users SET active = ?, updated_at = ? WHERE id = ?', [active ? 1 : 0, at, id]);
  }
  countActiveOwners(): number {
    return Number(this.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM admin_users WHERE role='owner' AND active=1")?.n ?? 0);
  }
}

export class SecretsRepo {
  constructor(private db: Db) {}
  get(name: string): string | undefined {
    return this.db.get<{ value_hash: string }>('SELECT value_hash FROM secrets WHERE name = ?', [name])?.value_hash;
  }
  put(name: string, hash: string, at: string): void {
    this.db.run(
      `INSERT INTO secrets (name, value_hash, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET value_hash = excluded.value_hash, updated_at = excluded.updated_at`,
      [name, hash, at]
    );
  }
}
