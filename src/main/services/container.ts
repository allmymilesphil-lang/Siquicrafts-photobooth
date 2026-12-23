import { join } from 'node:path';
import type { ConnectivityStatus } from '@shared/schemas/booth';
import { runMigrations } from '../db/migrations';
import { Db } from '../db/sqlite';
import { AssetService } from './assetService';
import { AuthService } from './authService';
import { createRepos } from './context';
import { EventDesignService } from './eventDesignService';
import { EventThemeService } from './eventThemeService';
import { EventService } from './eventService';
import { KioskService } from './kioskService';
import { ModeService } from './modeService';
import { OverviewService } from './overviewService';
import { EventDashboardService } from './eventDashboardService';
import { SettingsService } from './settingsService';
import { TemplateService } from './templateService';
import { SessionService } from './sessionService';
import { DeviceService } from './deviceService';
import { ProductService } from './productService';
import { StickerService } from './stickerService';
import { CustomerAppService } from './customerAppService';
import { PrintService } from './printService';
import { randomUUID } from 'node:crypto';
import { DeliveryService, type SecretBox } from './deliveryService';
import { SalesSyncService } from './salesSyncService';
import { PrintOrderService } from './printOrderService';
import { BackupService } from './backupService';
import { ReadyService } from './readyService';
import { BoothCreditsService } from './boothCreditsService';
import type { FetchFn } from '../cloud/cloudClient';

export interface ContainerOptions {
  databaseFile: string;
  dataDir: string;
  /** Operating-system encryption for the cloud booth key. */
  secretBox?: SecretBox;
  /** HTTP for cloud calls; defaults to the global fetch. */
  fetch?: FetchFn;
  isKioskOpen: () => boolean;
  connectivity: () => ConnectivityStatus;
}

/** Wires the database, repositories and services. The same container runs in Electron and in tests. */
export function createContainer(opts: ContainerOptions) {
  const db = new Db(opts.databaseFile);
  const migrations = runMigrations(db);
  const repos = createRepos(db);
  if (!db.get('SELECT id FROM booth_identity')) {
    db.run('INSERT INTO booth_identity (id, created_at) VALUES (?, ?)', [randomUUID(), new Date().toISOString()]);
  }
  const boothId = db.get<{ id: string }>('SELECT id FROM booth_identity')!.id;
  const settings = new SettingsService(repos);
  const mode = new ModeService(repos);
  const assets = new AssetService(repos, join(opts.dataDir, 'assets'));
  const templates = new TemplateService(repos, assets);
  templates.seed();
  const stickers = new StickerService(repos, assets);
  const kiosk = new KioskService(repos, settings, () => stickers.kioskPacks());
  const devices = new DeviceService(settings);
  const products = new ProductService(repos);
  const sessions = new SessionService(repos, settings, templates, kiosk, products, boothId, join(opts.dataDir, 'sessions'));
  const printing = new PrintService(repos, sessions, join(opts.dataDir, 'test-prints'));
  const delivery = new DeliveryService(
    repos,
    settings,
    join(opts.dataDir, 'sessions'),
    opts.secretBox ?? { available: () => false, encrypt: () => '', decrypt: () => '' },
    opts.fetch ?? ((url, init) => fetch(url, init))
  );
  sessions.onPhotosDeleted((id) => delivery.photosDeleted(id));
  const sales = new SalesSyncService(repos, delivery);
  sessions.onSaleChanged(() => void sales.kick());
  // A guest who paid their session with credits in the app: show it as Paid · Credits at the booth (system, no staff user).
  sales.onCreditPaid = (sessionId, centavos) => {
    try {
      sessions.markPaid(sessionId, 'other', { userId: null }, { centavos });
    } catch {
      // Session changed meanwhile (e.g. photos deleted): leave it.
    }
  };
  const printOrders = new PrintOrderService(repos, delivery, printing, join(opts.dataDir, 'print-orders'));
  const credits = new BoothCreditsService(repos, delivery, sessions);
  const customerApp = new CustomerAppService(repos, settings, templates, stickers, assets, kiosk, delivery);
  const backup = new BackupService(repos, settings, boothId, opts.dataDir);
  const ready = new ReadyService(repos, kiosk, templates, products, printing, backup, opts.connectivity, opts.dataDir);
  return {
    db,
    boothId,
    migrations,
    repos,
    settings,
    mode,
    auth: new AuthService(repos, settings),
    events: new EventService(repos, settings),
    eventThemes: new EventThemeService(repos, assets),
    eventDesigns: new EventDesignService(repos, templates),
    eventDashboard: new EventDashboardService(repos, mode),
    overview: new OverviewService(repos, mode, { isKioskOpen: opts.isKioskOpen, connectivity: opts.connectivity, devices, printing, delivery }),
    kiosk,
    devices,
    sessions,
    products,
    printing,
    delivery,
    sales,
    printOrders,
    credits,
    assets,
    templates,
    stickers,
    customerApp,
    backup,
    ready
  };
}
export type Container = ReturnType<typeof createContainer>;
