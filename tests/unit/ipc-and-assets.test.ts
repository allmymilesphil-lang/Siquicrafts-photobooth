import { describe, expect, it } from 'vitest';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dispatch } from '../../src/main/ipc/router';
import { createHandlers } from '../../src/main/ipc/handlers';
import { sniffImage } from '../../src/main/services/assetService';
import { eventInput, setupOwner, testContainer } from './helpers';

// 1x1 transparent PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

function harness() {
  const c = testContainer();
  let kioskClosed = false;
  let picked: string | null = null;
  const saved: Array<{ name: string; data: Buffer | string }> = [];
  const handlers = createHandlers(c, {
    launchKiosk: () => true,
    closeKiosk: () => (kioskClosed = true),
    pickImageFile: async () => picked,
    pickImageFiles: async () => (picked ? [picked] : []),
    pickFolder: async () => null,
    onBattery: () => false,
    restart: () => {},
    pickTemplateFile: async () => picked,
    saveFile: async (name, _f, data) => {
      saved.push({ name, data });
      return true;
    },
    openPath: () => {},
    notifyStateChanged: () => {},
    appInfo: () => ({ appVersion: 'test', build: 'test', installed: false, dataDirectory: '/tmp', platform: 'test', electron: 'test' }),
    displays: () => [{ id: 1, label: 'Built-in', width: 1470, height: 956, scaleFactor: 2, internal: true, primary: true, touch: 'unknown' as const }],
    cameraAccess: () => 'not-required' as const,
    directTouch: () => ({ supported: false, status: 'off' as const }),
    openTouchPermission: () => {},
    requestCameraAccess: async () => true
  });
  return {
    c,
    call: (ch: string, input: unknown, role: 'admin' | 'kiosk' | 'unknown' = 'admin') => dispatch(ch, input, role, c.auth, handlers),
    kioskClosed: () => kioskClosed,
    pick: (p: string | null) => (picked = p),
    saved
  };
}

describe('IPC router security', () => {
  it('rejects unknown channels and wrong windows', async () => {
    const h = harness();
    expect(await h.call('fs:readFile', {})).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await h.call('kiosk:config', undefined, 'admin')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await h.call('overview:get', undefined, 'kiosk')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await h.call('auth:login', { username: 'a', password: 'b' }, 'kiosk')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    // Customer photos: only signed-in staff in the admin window can list them; only the kiosk runs sessions.
    expect(await h.call('sessions:list', {}, 'kiosk')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await h.call('kiosk:startSession', { templateId: '00000000-0000-4000-8000-000000000000' }, 'admin')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await h.call('kiosk:templates', undefined, 'kiosk')).toEqual({ ok: true, data: [] });
  });

  it('requires sign-in and validates input', async () => {
    const h = harness();
    expect(await h.call('overview:get', undefined)).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
    setupOwner(h.c);
    expect((await h.call('overview:get', undefined)).ok).toBe(true);
    const bad = await h.call('events:create', { name: 'x' });
    expect(bad).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    const good = await h.call('events:create', eventInput(h.c));
    expect(good.ok).toBe(true);
  });

  it('lets a manager run events but not change settings', async () => {
    const h = harness();
    setupOwner(h.c);
    h.c.auth.createUser({ displayName: 'M', username: 'mgr', password: 'manager-pass-1', role: 'manager' });
    h.c.auth.logout();
    h.c.auth.login('mgr', 'manager-pass-1');
    expect((await h.call('events:create', eventInput(h.c))).ok).toBe(true);
    expect(await h.call('settings:update', { section: 'kiosk', value: {} })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('exits the kiosk only with the right PIN', async () => {
    const h = harness();
    setupOwner(h.c);
    expect(await h.call('kiosk:exit', { pin: '1111' }, 'kiosk')).toEqual({ ok: true, data: { ok: false } });
    expect(h.kioskClosed()).toBe(false);
    expect(await h.call('kiosk:exit', { pin: '2468' }, 'kiosk')).toEqual({ ok: true, data: { ok: true } });
    expect(h.kioskClosed()).toBe(true);
  });
});

describe('artwork import', () => {
  it('detects real image types by signature', () => {
    expect(sniffImage(PNG)).toEqual({ mime: 'image/png', width: 1, height: 1 });
    expect(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
  });

  it('imports PNG once (deduplicated) and rejects disguised files', async () => {
    const h = harness();
    setupOwner(h.c);
    const dir = mkdtempSync(join(tmpdir(), 'sqc-art-'));
    writeFileSync(join(dir, 'welcome.png'), PNG);
    writeFileSync(join(dir, 'fake.png'), '<html>not an image</html>');
    h.pick(join(dir, 'welcome.png'));
    const a = await h.call('assets:importImage', { kind: 'event_welcome_artwork' });
    const b = await h.call('assets:importImage', { kind: 'event_welcome_artwork' });
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) expect((a.data as { id: string }).id).toBe((b.data as { id: string }).id);
    h.pick(join(dir, 'fake.png'));
    expect(await h.call('assets:importImage', { kind: 'event_logo' })).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    h.pick(null);
    expect(await h.call('assets:importImage', { kind: 'event_logo' })).toEqual({ ok: true, data: null });
  });
});
