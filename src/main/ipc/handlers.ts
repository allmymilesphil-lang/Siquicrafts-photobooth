import type { Handlers } from './router';
import type { Container } from '../services/container';
import { AppError } from '@shared/util/result';
import { readFileSync } from 'node:fs';
import type { DevicesInfo, DisplayInfo } from '@shared/schemas/session';
import { chooseKioskDisplay } from '../services/deviceService';

export interface ShellDeps {
  launchKiosk: () => boolean;
  closeKiosk: () => void;
  pickImageFile: () => Promise<string | null>;
  pickTemplateFile: () => Promise<string | null>;
  saveFile: (defaultName: string, filters: Array<{ name: string; extensions: string[] }>, data: Buffer | string) => Promise<boolean>;
  openPath: (p: string) => void;
  notifyStateChanged: () => void;
  appInfo: () => { appVersion: string; dataDirectory: string; platform: string; electron: string };
  displays: () => DisplayInfo[];
  cameraAccess: () => DevicesInfo['cameraAccess'];
  requestCameraAccess: () => Promise<boolean>;
}

/** Maps every IPC channel to a service call. Business rules live in services, not here. */
export function createHandlers(c: Container, shell: ShellDeps): Handlers {
  const actor = () => ({ userId: c.auth.currentUser()?.id ?? null });
  const changed = <T>(v: T): T => {
    shell.notifyStateChanged();
    return v;
  };
  type In<K extends keyof Handlers> = Parameters<Handlers[K]>[0];

  const devicesInfo = (): DevicesInfo => {
    const displays = shell.displays();
    return {
      platform: shell.appInfo().platform,
      cameraAccess: shell.cameraAccess(),
      camera: c.devices.cameraStatus(),
      displays,
      kioskTarget: chooseKioskDisplay(displays, c.settings.get('hardware').kioskDisplay)
    };
  };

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

    'formats:list': () => c.templates.listFormats(),
    'formats:save': (i: In<'formats:save'>) => changed(c.templates.saveFormat(i.id, i.input, actor())),
    'formats:setEnabled': (i: In<'formats:setEnabled'>) => changed(c.templates.setFormatEnabled(i.id, i.enabled, actor())),
    'collections:list': (i: In<'collections:list'>) => c.templates.listCollections(i.includeArchived),
    'collections:save': (i: In<'collections:save'>) => changed(c.templates.saveCollection(i.id, i.input, actor())),
    'collections:setStatus': (i: In<'collections:setStatus'>) => changed(c.templates.setCollectionStatus(i.id, i.status, actor())),
    'templates:list': (i: In<'templates:list'>) => c.templates.list(i),
    'templates:get': (i: In<'templates:get'>) => c.templates.get(i.id, i.versionId),
    'templates:save': (i: In<'templates:save'>) => changed(c.templates.save(i.id, i.input, actor())),
    'templates:duplicate': (i: In<'templates:duplicate'>) => changed(c.templates.duplicate(i.id, actor())),
    'templates:restoreVersion': (i: In<'templates:restoreVersion'>) => changed(c.templates.restoreVersion(i.id, i.versionId, actor())),
    'templates:setStatus': (i: In<'templates:setStatus'>) => changed(c.templates.setStatus(i.id, i.status, actor())),
    'templates:available': () => {
      const m = c.mode.get();
      return c.templates.available({ mode: m.mode, eventId: m.activeEventId });
    },
    'templates:exportFile': async (i: In<'templates:exportFile'>) => {
      const f = c.templates.exportFile(i.id);
      return { saved: await shell.saveFile(f.fileName, [{ name: 'SiquiCrafts template', extensions: ['json'] }], f.json) };
    },
    'templates:importFile': async () => {
      const path = await shell.pickTemplateFile();
      if (!path) return null;
      const { readFileSync, statSync } = await import('node:fs');
      if (statSync(path).size > 60 * 1024 * 1024) throw new AppError('VALIDATION', 'Template file is too large');
      return changed(c.templates.importFile(readFileSync(path, 'utf8'), actor()));
    },
    'templates:exportPng': async (i: In<'templates:exportPng'>) => {
      const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(i.dataUrl);
      if (!m) throw new AppError('VALIDATION', 'Rendered image is not a PNG');
      const safe = i.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim().replace(/\s+/g, '-') || 'template';
      return { saved: await shell.saveFile(`${safe}-print.png`, [{ name: 'PNG image', extensions: ['png'] }], Buffer.from(m[1]!, 'base64')) };
    },
    'events:getTemplates': (i: In<'events:getTemplates'>) => c.templates.eventTemplateIds(i.id),
    'events:setTemplates': (i: In<'events:setTemplates'>) => changed(c.templates.setEventTemplates(i.id, i.templateIds, actor())),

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

    'devices:info': () => devicesInfo(),
    'devices:requestCameraAccess': async () => {
      await shell.requestCameraAccess();
      return devicesInfo();
    },
    'devices:save': (i: In<'devices:save'>) => changed(c.settings.update('hardware', i, actor())),
    'devices:reportCamera': (i: In<'devices:reportCamera'>) => (c.devices.reportCamera(i, 'admin'), { ok: true as const }),

    'sessions:list': (i: In<'sessions:list'>) => c.sessions.list(i),
    'sessions:get': (i: In<'sessions:get'>) => c.sessions.get(i.id),
    'sessions:saveFinal': async (i: In<'sessions:saveFinal'>) => {
      const f = c.sessions.finalFile(i.id);
      return { saved: await shell.saveFile(f.fileName, [{ name: 'PNG image', extensions: ['png'] }], readFileSync(f.path)) };
    },
    'sessions:deletePhotos': (i: In<'sessions:deletePhotos'>) => {
      c.sessions.deletePhotos(i.id, actor());
      return changed(c.sessions.get(i.id));
    },

    'kiosk:config': () => c.kiosk.config(),
    'kiosk:templates': () => {
      const k = c.kiosk.config();
      return c.templates.available({ mode: k.mode, eventId: k.eventId }).map((t) => ({
        id: t.id,
        name: t.name,
        formatName: t.formatName,
        previewUrl: t.previewUrl,
        photoSlots: t.photoSlots
      }));
    },
    'kiosk:startSession': (i: In<'kiosk:startSession'>) => changed(c.sessions.start(i.templateId)),
    'kiosk:savePhoto': (i: In<'kiosk:savePhoto'>) => c.sessions.savePhoto(i.sessionId, i.captureIndex, i.data),
    'kiosk:completeSession': (i: In<'kiosk:completeSession'>) => changed(c.sessions.complete(i.sessionId, i.customization, i.finalPng)),
    'kiosk:abandonSession': (i: In<'kiosk:abandonSession'>) => (c.sessions.abandon(i.sessionId), changed({ ok: true as const })),
    'kiosk:reportCamera': (i: In<'kiosk:reportCamera'>) => (c.devices.reportCamera(i, 'kiosk'), { ok: true as const }),
    'kiosk:exit': (i: In<'kiosk:exit'>) => {
      const ok = c.auth.verifyKioskPin(i.pin);
      if (ok) shell.closeKiosk();
      return { ok };
    }
  };
  return h;
}
