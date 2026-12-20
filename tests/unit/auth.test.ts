import { describe, expect, it } from 'vitest';
import { hashSecret, verifySecret } from '../../src/main/auth/passwords';
import { can } from '../../src/shared/schemas/auth';
import { setupOwner, testContainer } from './helpers';

describe('passwords', () => {
  it('hashes with a random salt and verifies', () => {
    const a = hashSecret('island-sunset-2026');
    expect(a).not.toBe(hashSecret('island-sunset-2026'));
    expect(verifySecret('island-sunset-2026', a)).toBe(true);
    expect(verifySecret('wrong', a)).toBe(false);
  });
});

describe('admin authentication', () => {
  it('requires setup, then signs in the owner', () => {
    const c = testContainer();
    expect(c.auth.state()).toEqual({ setupComplete: false, user: null });
    const s = setupOwner(c);
    expect(s.user?.role).toBe('owner');
    expect(c.settings.get('booth').boothName).toBe('Demo Booth');
    expect(() => setupOwner(c)).toThrow(/already/);
    c.auth.logout();
    expect(c.auth.state().user).toBeNull();
    expect(() => c.auth.login('owner', 'nope')).toThrow(/incorrect/);
    expect(c.auth.login('OWNER', 'correct-horse-battery').user?.username).toBe('owner');
  });

  it('locks the account after repeated failures', () => {
    const c = testContainer();
    setupOwner(c);
    c.auth.logout();
    for (let i = 0; i < 5; i++) expect(() => c.auth.login('owner', 'bad')).toThrow();
    expect(() => c.auth.login('owner', 'correct-horse-battery')).toThrow(/Too many attempts/);
  });

  it('checks the kiosk exit PIN', () => {
    const c = testContainer();
    setupOwner(c);
    expect(c.auth.verifyKioskPin('0000')).toBe(false);
    expect(c.auth.verifyKioskPin('2468')).toBe(true);
  });

  it('lets only an owner leave the kiosk with their account when the PIN is forgotten', () => {
    const c = testContainer();
    setupOwner(c);
    c.auth.createUser({ displayName: 'Manager', username: 'mgr', password: 'manager-pass-1', role: 'manager' });
    c.auth.logout();
    expect(() => c.auth.kioskExitWithAccount('owner', 'wrong')).toThrow(/incorrect/);
    expect(() => c.auth.kioskExitWithAccount('mgr', 'manager-pass-1')).toThrow(/Only an owner/);
    expect(c.auth.state().user).toBeNull();
    c.auth.kioskExitWithAccount('owner', 'correct-horse-battery');
    expect(c.auth.state().user?.role).toBe('owner');
  });

  it('enforces role permissions', () => {
    expect(can('owner', 'settings.manage')).toBe(true);
    expect(can('manager', 'settings.manage')).toBe(false);
    expect(can('manager', 'events.manage')).toBe(true);
    expect(can('operator', 'events.manage')).toBe(false);
    expect(can('operator', 'booth.launch')).toBe(true);
    expect(can(null, 'booth.view')).toBe(false);
  });

  it('protects the last owner from being deactivated', () => {
    const c = testContainer();
    setupOwner(c);
    const m = c.auth.createUser({ displayName: 'Manager', username: 'mgr', password: 'manager-pass-1', role: 'manager' });
    expect(c.auth.listUsers()).toHaveLength(2);
    expect(() => c.auth.setUserActive(c.auth.currentUser()!.id, false)).toThrow(/own account/);
    expect(c.auth.setUserActive(m.id, false).active).toBe(false);
  });
});
