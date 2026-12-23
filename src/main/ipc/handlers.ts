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
  /** Several images at once (sticker packs). Empty when cancelled. */
  pickImageFiles: () => Promise<string[]>;
  pickFolder: (title: string) => Promise<string | null>;
  onBattery: () => boolean;
  /** Closes the booth and opens it again. */
  restart: () => void;
  pickTemplateFile: () => Promise<string | null>;
  saveFile: (defaultName: string, filters: Array<{ name: string; extensions: string[] }>, data: Buffer | string) => Promise<boolean>;
  openPath: (p: string) => void;
  notifyStateChanged: () => void;
  appInfo: () => { appVersion: string; build: string; installed: boolean; dataDirectory: string; platform: string; electron: string };
  displays: () => DisplayInfo[];
  cameraAccess: () => DevicesInfo['cameraAccess'];
  requestCameraAccess: () => Promise<boolean>;
  directTouch: () => DevicesInfo['directTouch'];
  openTouchPermission: () => void;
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
      directTouch: shell.directTouch(),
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
    'events:dashboard': (i: In<'events:dashboard'>) => c.eventDashboard.get(i.id),
    'events:get': (i: In<'events:get'>) => c.events.get(i.id),
    'events:defaults': () => c.events.defaults(),
    'events:create': (i: In<'events:create'>) => changed(c.events.create(i, actor())),
    'events:update': (i: In<'events:update'>) => changed(c.events.update(i.id, i.input, actor())),
    'events:duplicate': (i: In<'events:duplicate'>) => changed(c.events.duplicate(i.id, actor())),
    'events:setStatus': (i: In<'events:setStatus'>) => changed(c.events.setStatus(i.id, i.status, actor())),

    'formats:list': () => c.templates.listFormats(),
    'formats:save': (i: In<'formats:save'>) => changed(c.templates.saveFormat(i.id, i.input, actor())),
    'formats:setEnabled': (i: In<'formats:setEnabled'>) => changed(c.templates.setFormatEnabled(i.id, i.enabled, actor())),
    'eventCategories:list': () => c.eventThemes.categories(),
    'eventCategories:save': (i: In<'eventCategories:save'>) => changed(c.eventThemes.saveCategory(i.id, i.input, actor())),
    'eventCategories:delete': (i: In<'eventCategories:delete'>) => changed(c.eventThemes.deleteCategory(i.id, actor())),
    'eventThemes:list': () => c.eventThemes.list(),
    'eventThemes:get': (i: In<'eventThemes:get'>) => c.eventThemes.get(i.id),
    'eventThemes:save': (i: In<'eventThemes:save'>) => changed(c.eventThemes.save(i.id, i.input, actor())),
    'eventThemes:delete': (i: In<'eventThemes:delete'>) => (c.eventThemes.delete(i.id, actor()), changed({ ok: true as const })),
    'eventDesigns:list': (i: In<'eventDesigns:list'>) => c.eventDesigns.list(i.eventId),
    'eventDesigns:get': (i: In<'eventDesigns:get'>) => c.eventDesigns.get(i.id),
    'eventDesigns:save': (i: In<'eventDesigns:save'>) => changed(c.eventDesigns.save(i.eventId, i.id, i.input, actor())),
    'eventDesigns:delete': (i: In<'eventDesigns:delete'>) => changed(c.eventDesigns.delete(i.id, actor())),
    'eventThemes:importArt': async (i: In<'eventThemes:importArt'>) => {
      const file = await shell.pickImageFile();
      return file ? c.eventThemes.importArt(file, i.role, i.group, actor()) : null;
    },

    'collections:list': (i: In<'collections:list'>) => c.templates.listCollections(i.includeArchived),
    'collections:save': (i: In<'collections:save'>) => changed(c.templates.saveCollection(i.id, i.input, actor())),
    'collections:delete': (i: In<'collections:delete'>) => changed(c.templates.deleteCollection(i.id, actor())),
    'collections:setStatus': (i: In<'collections:setStatus'>) => changed(c.templates.setCollectionStatus(i.id, i.status, actor())),
    'templates:list': (i: In<'templates:list'>) => c.templates.list(i),
    'templates:get': (i: In<'templates:get'>) => c.templates.get(i.id, i.versionId),
    'templates:save': (i: In<'templates:save'>) => changed(c.templates.save(i.id, i.input, actor())),
    'templates:duplicate': (i: In<'templates:duplicate'>) => changed(c.templates.duplicate(i.id, actor())),
    'templates:restoreVersion': (i: In<'templates:restoreVersion'>) => changed(c.templates.restoreVersion(i.id, i.versionId, actor())),
    'templates:setParties': (i: In<'templates:setParties'>) => changed(c.templates.setParties(i.id, i.parties, actor())),
    'templates:rename': (i: In<'templates:rename'>) => changed(c.templates.rename(i.id, i.name, actor())),
    'templates:delete': (i: In<'templates:delete'>) => changed(c.templates.delete(i.id, actor())),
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

    'ready:check': () => c.ready.check({ displays: shell.displays(), onBattery: shell.onBattery() }),
    'ready:setPaper': (i: In<'ready:setPaper'>) => changed(c.ready.setPaper(i.printerId, i.sheets, actor())),
    'backup:status': () => c.backup.status(),
    'backup:chooseFolder': async () => {
      const folder = await shell.pickFolder('Choose the backup drive or folder');
      return folder ? changed(c.backup.chooseFolder(folder, actor())) : null;
    },
    'backup:setOptions': (i: In<'backup:setOptions'>) => changed(c.backup.setOptions(i, actor())),
    'backup:run': () => c.backup.run(actor()),
    'backup:inspect': async () => {
      const folder = await shell.pickFolder('Choose the drive or folder with the backup');
      return folder ? c.backup.inspect(folder) : null;
    },
    'backup:restore': async (i: In<'backup:restore'>) => {
      await c.backup.prepareRestore(i.token, actor());
      shell.restart();
      return { ok: true as const };
    },

    'devices:info': () => devicesInfo(),
    'devices:requestCameraAccess': async () => {
      await shell.requestCameraAccess();
      return devicesInfo();
    },
    'devices:openTouchPermission': () => (shell.openTouchPermission(), { ok: true as const }),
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
    'sessions:markPaid': async (i: In<'sessions:markPaid'>) => {
      await c.credits.markPaid(i.id, i.method, actor());
      return changed(c.sessions.get(i.id));
    },
    'sessions:creditBalance': (i: In<'sessions:creditBalance'>) => c.credits.balance(i.id, i.payCode),
    'sessions:payWithCredits': async (i: In<'sessions:payWithCredits'>) => {
      await c.credits.pay(i.id, actor(), i.payCode);
      return changed(c.sessions.get(i.id));
    },

    'stickers:list': () => c.stickers.list(),
    'stickers:savePack': (i: In<'stickers:savePack'>) => changed(c.stickers.savePack(i.id, i.input, actor())),
    'stickers:setPackEnabled': (i: In<'stickers:setPackEnabled'>) => changed(c.stickers.setPackEnabled(i.id, i.enabled, actor())),
    'stickers:deletePack': (i: In<'stickers:deletePack'>) => (c.stickers.deletePack(i.id, actor()), changed({ ok: true as const })),
    'stickers:importFiles': async (i: In<'stickers:importFiles'>) => {
      c.stickers.get(i.id);
      const files = await shell.pickImageFiles();
      return files.length ? changed(c.stickers.importFiles(i.id, files, actor())) : null;
    },
    'stickers:remove': (i: In<'stickers:remove'>) => changed(c.stickers.removeSticker(i.id, actor())),
    'customerApp:status': () => c.customerApp.status(),
    'customerApp:setInApp': (i: In<'customerApp:setInApp'>) => changed(c.customerApp.setInApp(i.kind, i.id, i.inApp, actor())),
    'customerApp:publish': async () => changed(await c.customerApp.publish(actor())),
    'customerApp:setOwnDesigns': (i: In<'customerApp:setOwnDesigns'>) => changed(c.customerApp.setOwnDesigns(i.on, actor())),
    'kiosk:claimPass': (i: In<'kiosk:claimPass'>) => c.customerApp.claim(i),
    'products:list': (i: In<'products:list'>) => c.products.list(i.includeArchived),
    'products:save': (i: In<'products:save'>) => changed(c.products.save(i.id, i.input, actor())),
    'products:setStatus': (i: In<'products:setStatus'>) => changed(c.products.setStatus(i.id, i.status, actor())),
    'events:getProducts': (i: In<'events:getProducts'>) => c.products.eventProductIds(i.id),
    'events:setProducts': (i: In<'events:setProducts'>) => changed(c.products.setEventProducts(i.id, i.productIds, actor())),

    'printers:system': () => c.printing.systemPrinters(),
    'printers:list': () => c.printing.listPrinters(),
    'printers:add': async (i: In<'printers:add'>) => changed(await c.printing.addPrinter(i.systemName, actor())),
    'printers:update': async (i: In<'printers:update'>) => changed(await c.printing.updatePrinter(i.id, i, actor())),
    'printers:remove': async (i: In<'printers:remove'>) => changed(await c.printing.removePrinter(i.id, actor())),
    'printers:saveProfile': async (i: In<'printers:saveProfile'>) => changed(await c.printing.saveProfile(i, actor())),
    'printers:deleteProfile': async (i: In<'printers:deleteProfile'>) => changed(await c.printing.deleteProfile(i.id, actor())),
    'printers:confirmProfile': async (i: In<'printers:confirmProfile'>) => changed(await c.printing.confirmProfile(i.id, i.confirmed, actor())),
    'printers:testPrint': (i: In<'printers:testPrint'>) => changed(c.printing.printTest(i.id, actor())),
    'printers:routes': (i: In<'printers:routes'>) => c.printing.routes(i.scope),
    'printers:setRoutes': (i: In<'printers:setRoutes'>) => changed(c.printing.setRoutes(i.scope, i.routes, actor())),
    'print:jobs': () => c.printing.jobs(),
    'print:eventJobs': (i: In<'print:eventJobs'>) => c.printing.jobsForEvent(i),
    'print:designPreview': (i: In<'print:designPreview'>) => c.printing.previewDesign(i.designId, i.png),
    'print:designTest': (i: In<'print:designTest'>) => changed(c.printing.printDesignTest(i.designId, i.png, actor())),
    'print:session': (i: In<'print:session'>) => changed(c.printing.printSession(i.sessionId, i.reprint ? 'reprint' : 'session', actor(), i.copies)),
    'print:retry': (i: In<'print:retry'>) => changed(c.printing.retry(i.id, actor())),
    'print:cancel': (i: In<'print:cancel'>) => changed(c.printing.cancel(i.id, actor())),
    'print:sessionJobs': (i: In<'print:sessionJobs'>) => c.printing.jobsForSession(i.id),
    'printOrders:list': () => c.printOrders.list(),
    'printOrders:print': async (i: In<'printOrders:print'>) => changed(await c.printOrders.print(i.id, actor())),
    'printOrders:setStatus': (i: In<'printOrders:setStatus'>) => c.printOrders.setStatus(i.id, i.status, actor()),

    'kiosk:config': () => c.kiosk.config(),
    'kiosk:products': () => {
      const k = c.kiosk.config();
      return c.products.available({ mode: k.mode, eventId: k.eventId }).map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        kind: p.kind,
        priceCentavos: p.priceCentavos,
        copies: p.copies,
        formatId: p.formatId,
        formatName: p.formatName
      }));
    },
    'kiosk:templates': (i: In<'kiosk:templates'>) => {
      const k = c.kiosk.config();
      const product = i.productId ? c.products.available({ mode: k.mode, eventId: k.eventId }).find((p) => p.id === i.productId) : undefined;
      if (i.productId && !product) throw new AppError('VALIDATION', 'This product is not available right now');
      return c.templates
        .available({ mode: k.mode, eventId: k.eventId })
        .filter((t) => !product || t.formatId === product.formatId)
        .map((t) => ({ t, full: c.templates.get(t.id) }))
        .map(({ t, full }) => ({
        layout: full.layout,
        assetUrls: full.assetUrls,
        id: t.id,
        name: c.eventDesigns.guestName(t.id) ?? t.name,
        formatId: t.formatId,
        formatName: t.formatName,
        previewUrl: t.previewUrl,
        photoSlots: t.photoSlots,
        parties: t.parties
      }));
    },
    'kiosk:startSession': (i: In<'kiosk:startSession'>) => changed(c.sessions.start(i.templateId, i.productId, c.customerApp.checkClaimed(i.passTokenHash))),
    'kiosk:savePhoto': (i: In<'kiosk:savePhoto'>) => c.sessions.savePhoto(i.sessionId, i.captureIndex, i.data),
    'kiosk:saveProgress': (i: In<'kiosk:saveProgress'>) => (c.sessions.saveProgress(i.sessionId, i.customization), { ok: true as const }),
    'kiosk:interrupted': () => c.sessions.interrupted(),
    'kiosk:resumeSession': (i: In<'kiosk:resumeSession'>) => {
      if (c.sessions.interrupted()?.paid && !(i.pin && c.auth.verifyKioskPin(i.pin, 'kiosk.resume_paid'))) throw new AppError('FORBIDDEN', 'Incorrect PIN');
      return c.sessions.resume(i.sessionId);
    },
    'kiosk:payCredits': async (i: In<'kiosk:payCredits'>) => {
      await c.credits.payAtBooth(i.sessionId, i.quantity, i.payCode);
      return changed({ ok: true as const });
    },
    'kiosk:payStaff': (i: In<'kiosk:payStaff'>) => {
      const ok = c.auth.verifyKioskPin(i.pin, 'kiosk.staff_paid');
      if (ok) c.credits.staffPaid(i.sessionId, i.quantity, i.method);
      return changed({ ok });
    },
    'kiosk:changeDesign': (i: In<'kiosk:changeDesign'>) => c.sessions.changeDesign(i.sessionId, i.templateId),
    'kiosk:printPlan': (i: In<'kiosk:printPlan'>) => c.printing.plan(i.sessionId),
    'kiosk:printState': (i: In<'kiosk:printState'>) => ({ state: c.printing.guestState(i.sessionId) }),
    'cloud:status': () => c.delivery.status(),
    'cloud:connect': async (i: In<'cloud:connect'>) => changed(await c.delivery.connect(i, actor())),
    'cloud:disconnect': () => changed(c.delivery.disconnect(actor())),
    'cloud:refresh': async () => {
      await c.delivery.refreshUsage();
      void c.delivery.kick();
      return c.delivery.status();
    },
    'delivery:list': () => c.delivery.recent(),
    'delivery:session': (i: In<'delivery:session'>) => c.delivery.forSession(i.id),
    'delivery:retry': (i: In<'delivery:retry'>) => changed(c.delivery.retry(i.id, actor())),
    'kiosk:completeSession': (i: In<'kiosk:completeSession'>) => {
      const r = c.sessions.complete(i.sessionId, i.customization, i.finalPng, i.quantity);
      let delivery = null;
      try {
        delivery = c.delivery.createForSession(i.sessionId, i.shareJpeg, i.clipGif);
      } catch {
        // A bad share copy must not lose the finished session; staff can still print it.
      }
      let printing = false;
      if (c.sessions.get(i.sessionId).config.autoPrint) {
        try {
          c.printing.printSession(i.sessionId, 'session', { userId: null });
          printing = true;
        } catch {
          // No printer chosen or file missing: staff will see the session in Sessions and can print it there.
        }
      }
      return changed({ ...r, printing, delivery });
    },
    'kiosk:abandonSession': (i: In<'kiosk:abandonSession'>) => (c.sessions.abandon(i.sessionId), changed({ ok: true as const })),
    'kiosk:reportCamera': (i: In<'kiosk:reportCamera'>) => (c.devices.reportCamera(i, 'kiosk'), { ok: true as const }),
    'kiosk:exit': (i: In<'kiosk:exit'>) => {
      const ok = c.auth.verifyKioskPin(i.pin);
      if (ok) shell.closeKiosk();
      return { ok };
    },
    'kiosk:exitWithAccount': (i: In<'kiosk:exitWithAccount'>) => {
      c.auth.kioskExitWithAccount(i.username, i.password);
      shell.closeKiosk();
      return changed({ ok: true as const });
    }
  };
  return h;
}
