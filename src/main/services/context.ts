import type { Db } from '../db/sqlite';
import { AssetsRepo } from '../db/repositories/assetsRepo';
import { AuditRepo } from '../db/repositories/auditRepo';
import { EventsRepo } from '../db/repositories/eventsRepo';
import { OperatingStateRepo } from '../db/repositories/operatingStateRepo';
import { OutboxRepo } from '../db/repositories/outboxRepo';
import { SettingsRepo } from '../db/repositories/settingsRepo';
import { StatsRepo } from '../db/repositories/statsRepo';
import { TemplatesRepo } from '../db/repositories/templatesRepo';
import { SessionsRepo } from '../db/repositories/sessionsRepo';
import { ProductsRepo } from '../db/repositories/productsRepo';
import { PrintingRepo } from '../db/repositories/printingRepo';
import { DeliveryRepo } from '../db/repositories/deliveryRepo';
import { StickersRepo } from '../db/repositories/stickersRepo';
import { EventThemesRepo } from '../db/repositories/eventThemesRepo';
import { EventDesignsRepo } from '../db/repositories/eventDesignsRepo';
import { BoothStateRepo } from '../db/repositories/boothStateRepo';
import { SecretsRepo, UsersRepo } from '../db/repositories/usersRepo';

/** Repositories bundled for services. Created once per database connection. */
export function createRepos(db: Db) {
  return {
    db,
    settings: new SettingsRepo(db),
    audit: new AuditRepo(db),
    events: new EventsRepo(db),
    operating: new OperatingStateRepo(db),
    outbox: new OutboxRepo(db),
    stats: new StatsRepo(db),
    users: new UsersRepo(db),
    secrets: new SecretsRepo(db),
    assets: new AssetsRepo(db),
    templates: new TemplatesRepo(db),
    sessions: new SessionsRepo(db),
    products: new ProductsRepo(db),
    printing: new PrintingRepo(db),
    delivery: new DeliveryRepo(db),
    stickers: new StickersRepo(db),
    eventThemes: new EventThemesRepo(db),
    eventDesigns: new EventDesignsRepo(db),
    boothState: new BoothStateRepo(db)
  };
}
export type Repos = ReturnType<typeof createRepos>;

/** Who is performing an action; used for audit logs. */
export interface Actor {
  userId: string | null;
}
