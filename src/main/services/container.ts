import { join } from 'node:path';
import type { ConnectivityStatus } from '@shared/schemas/booth';
import { runMigrations } from '../db/migrations';
import { Db } from '../db/sqlite';
import { AssetService } from './assetService';
import { AuthService } from './authService';
import { createRepos } from './context';
import { EventService } from './eventService';
import { KioskService } from './kioskService';
import { ModeService } from './modeService';
import { OverviewService } from './overviewService';
import { SettingsService } from './settingsService';
import { TemplateService } from './templateService';
import { SessionService } from './sessionService';
import { DeviceService } from './deviceService';
import { randomUUID } from 'node:crypto';

export interface ContainerOptions {
  databaseFile: string;
  dataDir: string;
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
  const kiosk = new KioskService(repos, settings);
  const devices = new DeviceService(settings);
  const sessions = new SessionService(repos, settings, templates, kiosk, boothId, join(opts.dataDir, 'sessions'));
  return {
    db,
    boothId,
    migrations,
    repos,
    settings,
    mode,
    auth: new AuthService(repos, settings),
    events: new EventService(repos, settings),
    overview: new OverviewService(repos, mode, { isKioskOpen: opts.isKioskOpen, connectivity: opts.connectivity, devices }),
    kiosk,
    devices,
    sessions,
    assets,
    templates
  };
}
export type Container = ReturnType<typeof createContainer>;
