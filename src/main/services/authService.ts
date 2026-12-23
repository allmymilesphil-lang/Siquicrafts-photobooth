import { randomUUID } from 'node:crypto';
import {
  can,
  type AdminUser,
  type AuthState,
  type FirstRunSetupInput,
  type Permission
} from '@shared/schemas/auth';
import { AppError } from '@shared/util/result';
import { hashSecret, verifySecret } from '../auth/passwords';
import { toAdminUser } from '../db/repositories/usersRepo';
import type { Repos } from './context';
import type { SettingsService } from './settingsService';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 5;
const KIOSK_PIN = 'kiosk_exit_pin';

/**
 * Local administrator authentication. The signed-in user lives only in main-process memory;
 * the renderer never receives a token it could leak. Signing out or restarting the app ends the session.
 */
export class AuthService {
  private current: AdminUser | null = null;
  private kioskPinFailures = 0;
  private kioskPinLockedUntil = 0;

  constructor(private repos: Repos, private settings: SettingsService) {}

  state(): AuthState {
    return { setupComplete: this.repos.users.count() > 0, user: this.current };
  }

  currentUser(): AdminUser | null {
    return this.current;
  }

  require(permission: Permission): AdminUser {
    if (!this.current) throw new AppError('UNAUTHENTICATED', 'Please sign in again');
    if (!can(this.current.role, permission)) throw new AppError('FORBIDDEN', 'Your account cannot do this');
    return this.current;
  }

  setup(input: FirstRunSetupInput): AuthState {
    if (this.repos.users.count() > 0) throw new AppError('CONFLICT', 'Setup has already been completed');
    const id = randomUUID();
    const at = new Date().toISOString();
    this.repos.db.transaction(() => {
      this.repos.users.insert({
        id,
        username: input.username,
        displayName: input.displayName,
        passwordHash: hashSecret(input.password),
        role: 'owner',
        at
      });
      this.repos.secrets.put(KIOSK_PIN, hashSecret(input.kioskExitPin), at);
      this.repos.audit.record({ actorUserId: id, action: 'setup.complete' });
    });
    const booth = this.settings.get('booth');
    this.settings.update('booth', { ...booth, boothName: input.boothName }, { userId: id });
    this.repos.users.recordLoginSuccess(id, at);
    this.current = toAdminUser(this.repos.users.byId(id)!);
    return this.state();
  }

  login(username: string, password: string): AuthState {
    const row = this.repos.users.byUsername(username);
    const generic = new AppError('UNAUTHENTICATED', 'Username or password is incorrect');
    if (!row || !row.active) {
      // Spend similar time as a real check so usernames cannot be probed by timing.
      verifySecret(password, hashSecret('timing-equalizer'));
      throw generic;
    }
    const now = Date.now();
    if (row.locked_until && new Date(row.locked_until).getTime() > now) {
      throw new AppError('FORBIDDEN', `Too many attempts. Try again in a few minutes.`);
    }
    if (!verifySecret(password, row.password_hash)) {
      const attempts = row.failed_attempts + 1;
      const lock = attempts >= MAX_FAILED_ATTEMPTS ? new Date(now + LOCKOUT_MINUTES * 60_000).toISOString() : null;
      this.repos.users.recordLoginFailure(row.id, lock ? 0 : attempts, lock);
      this.repos.audit.record({ actorUserId: row.id, action: 'auth.login_failed' });
      throw generic;
    }
    const at = new Date().toISOString();
    this.repos.users.recordLoginSuccess(row.id, at);
    this.repos.audit.record({ actorUserId: row.id, action: 'auth.login' });
    this.current = toAdminUser({ ...row, last_login_at: at });
    return this.state();
  }

  logout(): AuthState {
    if (this.current) this.repos.audit.record({ actorUserId: this.current.id, action: 'auth.logout' });
    this.current = null;
    return this.state();
  }

  changePassword(currentPassword: string, newPassword: string): void {
    const user = this.require('booth.view');
    const row = this.repos.users.byId(user.id)!;
    if (!verifySecret(currentPassword, row.password_hash)) {
      throw new AppError('VALIDATION', 'Current password is incorrect', { currentPassword: 'Incorrect password' });
    }
    this.repos.users.setPassword(user.id, hashSecret(newPassword), new Date().toISOString());
    this.repos.audit.record({ actorUserId: user.id, action: 'auth.password_changed' });
  }

  changeKioskPin(currentPassword: string, newPin: string): void {
    const user = this.require('settings.manage');
    const row = this.repos.users.byId(user.id)!;
    if (!verifySecret(currentPassword, row.password_hash)) {
      throw new AppError('VALIDATION', 'Current password is incorrect', { currentPassword: 'Incorrect password' });
    }
    this.repos.secrets.put(KIOSK_PIN, hashSecret(newPin), new Date().toISOString());
    this.repos.audit.record({ actorUserId: user.id, action: 'kiosk.pin_changed' });
  }

  /**
   * "Forgot PIN?" on the booth screen. Signs in with the normal login checks (lockout, audit), and only accounts that
   * may change settings (owner, manager) can leave the kiosk this way. They then land in the admin already signed in.
   */
  kioskExitWithAccount(username: string, password: string): void {
    const previous = this.current;
    this.login(username, password);
    if (!this.current || !can(this.current.role, 'settings.manage')) {
      this.current = previous;
      throw new AppError('FORBIDDEN', 'Only an owner account can leave the booth screen this way');
    }
    this.repos.audit.record({ actorUserId: this.current.id, action: 'kiosk.exit_with_account' });
  }

  /** Checks the kiosk exit PIN with a short lockout after repeated failures. */
  verifyKioskPin(pin: string, action = 'kiosk.exit'): boolean {
    const now = Date.now();
    if (now < this.kioskPinLockedUntil) return false;
    const stored = this.repos.secrets.get(KIOSK_PIN);
    const ok = !!stored && verifySecret(pin, stored);
    if (ok) {
      this.kioskPinFailures = 0;
      this.repos.audit.record({ actorUserId: null, action });
    } else {
      this.kioskPinFailures += 1;
      if (this.kioskPinFailures >= MAX_FAILED_ATTEMPTS) {
        this.kioskPinLockedUntil = now + 60_000;
        this.kioskPinFailures = 0;
      }
      this.repos.audit.record({ actorUserId: null, action: `${action}_failed` });
    }
    return ok;
  }

  listUsers(): AdminUser[] {
    this.require('users.manage');
    return this.repos.users.list().map(toAdminUser);
  }

  createUser(input: { displayName: string; username: string; password: string; role: AdminUser['role'] }): AdminUser {
    const actor = this.require('users.manage');
    if (this.repos.users.byUsername(input.username)) {
      throw new AppError('CONFLICT', 'That username is already taken', { username: 'Already taken' });
    }
    const id = randomUUID();
    this.repos.users.insert({
      id,
      username: input.username,
      displayName: input.displayName,
      passwordHash: hashSecret(input.password),
      role: input.role,
      at: new Date().toISOString()
    });
    this.repos.audit.record({ actorUserId: actor.id, action: 'users.create', entityType: 'admin_user', entityId: id });
    return toAdminUser(this.repos.users.byId(id)!);
  }

  setUserActive(id: string, active: boolean): AdminUser {
    const actor = this.require('users.manage');
    const row = this.repos.users.byId(id);
    if (!row) throw new AppError('NOT_FOUND', 'User not found');
    if (!active && row.id === actor.id) throw new AppError('CONFLICT', 'You cannot deactivate your own account');
    if (!active && row.role === 'owner' && this.repos.users.countActiveOwners() <= 1) {
      throw new AppError('CONFLICT', 'At least one active owner account is required');
    }
    this.repos.users.setActive(id, active, new Date().toISOString());
    this.repos.audit.record({ actorUserId: actor.id, action: active ? 'users.activate' : 'users.deactivate', entityId: id });
    return toAdminUser(this.repos.users.byId(id)!);
  }
}
