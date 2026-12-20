import type { Handlers } from './router';
import type { Container } from '../services/container';

export interface ShellDeps {
  launchKiosk: () => boolean;
  closeKiosk: () => void;
  pickImageFile: () => Promise<string | null>;
  openPath: (p: string) => void;
  notifyStateChanged: () => void;
  appInfo: () => { appVersion: string; dataDirectory: string; platform: string; electron: string };
}

/** Maps every IPC channel to a service call. Business rules live in services, not here. */
export function createHandlers(c: Container, shell: ShellDeps): Handlers {
  const actor = () => ({ userId: c.auth.currentUser()?.id ?? null });
  const changed = <T>(v: T): T => {
    shell.notifyStateChanged();
    return v;
  };
  type In<K extends keyof Handlers> = Parameters<Handlers[K]>[0];

  const h: Handlers = {
    'auth:state': () => c.auth.state(),
    'auth:setup': (i: In<'auth:setup'>) => c.auth.setup(i),
    'auth:login': (i: In<'auth:login'>) => c.auth.login(i.username, i.password),
    'auth:logout': () => c.auth.logout(),
    'auth:changePassword': (i: In<'auth:changePassword'>) => (c.auth.changePassword(i.currentPassword, i.newPassword), { ok: true as const }),
    'auth:changeKioskPin': (i: In<'auth:changeKioskPin'>) => (c.auth.changeKioskPin(i.currentPassword, i.newPin), { ok: true as const }),
    'users:list': () => c.auth.listUsers(),
    'users:create': (i: In<'users:create'>) => c.auth.createUser(i),
    'users:setActive': (i: In<'users:setActive'>) => c.auth.setUserActive(i.id, i.active),

    'overview:get': () => c.overview.get(),
    'mode:get': () => c.mode.get(),
    'mode:set': (i: In<'mode:set'>) => changed(c.mode.set(i, actor())),

    'events:list': (i: In<'events:list'>) => c.events.list(i),
    'events:get': (i: In<'events:get'>) => c.events.get(i.id),
    'events:defaults': () => c.events.defaults(),
    'events:create': (i: In<'events:create'>) => changed(c.events.create(i, actor())),
    'events:update': (i: In<'events:update'>) => changed(c.events.update(i.id, i.input, actor())),
    'events:duplicate': (i: In<'events:duplicate'>) => changed(c.events.duplicate(i.id, actor())),
    'events:setStatus': (i: In<'events:setStatus'>) => changed(c.events.setStatus(i.id, i.status, actor())),

    'settings:getAll': () => c.settings.getAll(),
    'settings:update': (i: In<'settings:update'>) => {
      c.settings.update(i.section, i.value, actor());
      return changed(c.settings.getAll());
    },

    'assets:importImage': async (i: In<'assets:importImage'>) => {
      const file = await shell.pickImageFile();
      return file ? c.assets.importFile(file, i.kind, actor()) : null;
    },
    'assets:get': (i: In<'assets:get'>) => c.assets.get(i.id),

    'booth:launch': () => ({ kioskOpen: shell.launchKiosk() }),
    'system:info': () => ({ ...shell.appInfo(), schemaVersion: c.migrations.current, boothId: c.boothId }),
    'system:openDataFolder': () => (shell.openPath(shell.appInfo().dataDirectory), { ok: true as const }),

    'kiosk:config': () => c.kiosk.config(),
    'kiosk:exit': (i: In<'kiosk:exit'>) => {
      const ok = c.auth.verifyKioskPin(i.pin);
      if (ok) shell.closeKiosk();
      return { ok };
    }
  };
  return h;
}
