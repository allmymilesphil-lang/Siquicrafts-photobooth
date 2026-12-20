import { createHash } from 'node:crypto';
import {
  passDesignSchema,
  type AppCatalog,
  type CatalogTemplate,
  type CustomerAppStatus,
  type KioskPass
} from '@shared/schemas/customerApp';
import { AppError } from '@shared/util/result';
import { CloudError } from '../cloud/cloudClient';
import type { AssetService } from './assetService';
import type { Actor, Repos } from './context';
import type { DeliveryService } from './deliveryService';
import type { KioskService } from './kioskService';
import type { SettingsService } from './settingsService';
import type { StickerService } from './stickerService';
import type { TemplateService } from './templateService';
import { customStickerKey } from '@shared/schemas/stickerPacks';

const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
/** A claimed pass may start a session for this long (guest walks from the scanner to the camera). */
const CLAIM_MS = 30 * 60_000;

/**
 * Customer app (Phase 5). Publishes the designs and sticker packs SiquiCrafts marks "also in the app" (Tourist Mode
 * designs only), and loads a guest's Session Pass design at the booth. Photos are never published.
 */
export class CustomerAppService {
  private claimed = new Map<string, number>();

  constructor(
    private repos: Repos,
    private settings: SettingsService,
    private templates: TemplateService,
    private stickers: StickerService,
    private assets: AssetService,
    private kiosk: KioskService,
    private delivery: DeliveryService,
    private now: () => Date = () => new Date()
  ) {}

  /* ---------------- Admin ---------------- */

  private state() {
    return this.repos.db.get<{ published_at: string | null; catalog_hash: string | null; last_error: string | null; changed_at: string | null; own_designs: number }>(
      'SELECT * FROM app_publish_state WHERE id = 1'
    )!;
  }

  private markChanged() {
    this.repos.db.run('UPDATE app_publish_state SET changed_at = ? WHERE id = 1', [this.now().toISOString()]);
  }

  /** Public, enabled designs on approved sizes (the ones Tourist Mode offers) can go to the app. */
  private eligible() {
    return new Set(this.templates.available({ mode: 'tourist', eventId: null }).map((t) => t.id));
  }

  status(): CustomerAppStatus {
    const st = this.state();
    const ok = this.eligible();
    const inApp = new Set(this.repos.db.all<{ id: string }>('SELECT id FROM templates WHERE in_app = 1').map((r) => r.id));
    const packIn = new Set(this.repos.db.all<{ id: string }>('SELECT id FROM sticker_packs WHERE in_app = 1').map((r) => r.id));
    const all = this.templates.list({ collectionId: 'all', status: 'current', search: '' }).filter((t) => t.status !== 'archived');
    const cloud = this.settings.get('cloud');
    return {
      connected: !!this.delivery.access(),
      appUrl: cloud.appPageUrl || null,
      publishedAt: st.published_at,
      lastError: st.last_error,
      changedSincePublish: !st.published_at || (!!st.changed_at && st.changed_at > st.published_at),
      ownDesigns: !!st.own_designs,
      templates: all.map((t) => ({
        id: t.id,
        name: t.name,
        formatName: t.formatName,
        previewUrl: t.previewUrl,
        inApp: inApp.has(t.id),
        eligible: ok.has(t.id),
        reason: ok.has(t.id)
          ? null
          : t.status !== 'enabled'
            ? 'Turn this design on first'
            : t.visibility !== 'public'
              ? 'Event-only design'
              : !t.formatEnabled
                ? 'Print size not approved'
                : 'Not available'
      })),
      stickerPacks: this.stickers.list().map((p) => ({ id: p.id, name: p.name, count: p.stickers.length, enabled: p.enabled, inApp: packIn.has(p.id) }))
    };
  }

  /** Lets guests create their own design from scratch in the app (takes effect after the next publish). */
  setOwnDesigns(on: boolean, actor: Actor): CustomerAppStatus {
    this.repos.db.run('UPDATE app_publish_state SET own_designs = ? WHERE id = 1', [on ? 1 : 0]);
    this.markChanged();
    this.repos.audit.record({ actorUserId: actor.userId, action: 'customer_app.own_designs', entityType: 'customer_app', entityId: 'catalog', details: { on } });
    return this.status();
  }

  setInApp(kind: 'template' | 'stickerPack', id: string, inApp: boolean, actor: Actor): CustomerAppStatus {
    if (kind === 'template') {
      this.templates.get(id);
      if (inApp && !this.eligible().has(id)) throw new AppError('VALIDATION', 'Only designs that are on for Tourist Mode can go to the app');
      this.repos.db.run('UPDATE templates SET in_app = ? WHERE id = ?', [inApp ? 1 : 0, id]);
    } else {
      this.stickers.get(id);
      this.repos.db.run('UPDATE sticker_packs SET in_app = ? WHERE id = ?', [inApp ? 1 : 0, id]);
    }
    this.markChanged();
    this.repos.audit.record({ actorUserId: actor.userId, action: 'customer_app.set_in_app', entityType: kind, entityId: id, details: { inApp } });
    return this.status();
  }

  /** Builds the catalog the app shows. Image addresses are filled in by `publish`. */
  private buildCatalog(): { catalog: AppCatalog; assets: Map<string, { assetId: string; sha: string }> } {
    const kiosk = this.settings.get('kiosk');
    const booth = this.settings.get('booth');
    const business = this.settings.get('business');
    const tourist = this.settings.get('touristMode');
    const ok = this.eligible();
    const ids = this.repos.db.all<{ id: string }>('SELECT id FROM templates WHERE in_app = 1 ORDER BY name').map((r) => r.id).filter((id) => ok.has(id));
    const assets = new Map<string, { assetId: string; sha: string }>();
    const need = (assetId: string) => {
      const row = this.repos.assets.get(assetId);
      if (!row) throw new AppError('CONFLICT', 'An image used by a design is missing on this booth');
      assets.set(assetId, { assetId, sha: row.sha256 });
    };
    const templates: CatalogTemplate[] = ids.map((id) => {
      const t = this.templates.get(id);
      const perms = t.permissions;
      for (const l of t.layout.layers) if (l.type === 'image') need(l.assetId);
      const previewId = this.repos.templates.getVersion(t.versionId)?.preview_asset_id ?? null;
      if (previewId) need(previewId);
      return {
        id: t.id,
        name: t.name,
        formatName: t.formatName,
        photoSlots: t.photoSlots,
        layout: t.layout,
        permissions: {
          customerName: perms.customerName,
          personalMessage: perms.personalMessage,
          personalMessageMaxLength: perms.personalMessageMaxLength,
          date: perms.date,
          colors: perms.colors,
          colorPresets: perms.colorPresets
        },
        assetUrls: {},
        previewUrl: previewId
      };
    });
    const packIn = new Set(this.repos.db.all<{ id: string }>('SELECT id FROM sticker_packs WHERE in_app = 1').map((r) => r.id));
    const packs = kiosk.stickersEnabled
      ? this.stickers
          .list()
          .filter((p) => p.enabled && packIn.has(p.id) && p.stickers.length > 0)
          .map((p) => ({
            id: p.id,
            name: p.name,
            stickers: p.stickers.map((s) => {
              const row = this.repos.db.get<{ asset_id: string }>('SELECT asset_id FROM custom_stickers WHERE id = ?', [s.id])!;
              need(row.asset_id);
              return { key: customStickerKey(s.id), name: s.name, url: row.asset_id, width: s.width, height: s.height };
            })
          }))
      : [];
    return {
      assets,
      catalog: {
        version: 1,
        boothName: booth.boothName,
        businessName: business.businessName,
        publishedAt: '',
        templates,
        stickersEnabled: kiosk.stickersEnabled,
        stickerPacks: packs,
        stamp: { enabled: kiosk.passportStamp, place: kiosk.stampPlace },
        filters: kiosk.photoFilters,
        defaultFilter: kiosk.defaultPhotoFilter,
        primaryColor: tourist.primaryColor,
        accentColor: tourist.accentColor,
        ownDesigns: !!this.state().own_designs
      }
    };
  }

  /** Uploads new images (once each, by content hash) and replaces the app's catalog. */
  async publish(actor: Actor): Promise<CustomerAppStatus> {
    const access = this.delivery.access();
    if (!access) throw new AppError('CONFLICT', 'Connect the booth to the cloud first (QR and Photo Delivery)');
    const { catalog, assets } = this.buildCatalog();
    if (catalog.templates.length === 0) throw new AppError('VALIDATION', 'Choose at least one design for the app');
    const { target, key } = access;
    const client = this.delivery.cloud;
    const urls = new Map<string, string>();
    for (const r of this.repos.db.all<{ sha256: string; url: string }>('SELECT sha256, url FROM app_published_assets')) urls.set(r.sha256, r.url);
    try {
      const shas = [...new Set([...assets.values()].map((a) => a.sha))];
      const check = await client.missingAssets(target, key, shas);
      for (const [sha, url] of Object.entries(check.urls ?? {})) urls.set(sha, url);
      for (const sha of check.missing) {
        const a = [...assets.values()].find((x) => x.sha === sha)!;
        const row = this.repos.assets.get(a.assetId)!;
        const r = await client.uploadAsset(target, key, { sha256: sha, mime: row.mime_type as 'image/png' | 'image/jpeg', data: this.assets.readBytes(a.assetId).toString('base64') });
        urls.set(sha, r.url);
      }
      const at = this.now().toISOString();
      this.repos.db.transaction(() => {
        for (const sha of shas) {
          const url = urls.get(sha);
          if (url) this.repos.db.run('INSERT OR REPLACE INTO app_published_assets (sha256, url, uploaded_at) VALUES (?, ?, ?)', [sha, url, at]);
        }
      });
      const urlFor = (assetId: string) => {
        const u = urls.get(assets.get(assetId)!.sha);
        if (!u) throw new AppError('CONFLICT', 'An image could not be uploaded. Please try again.');
        return u;
      };
      for (const t of catalog.templates) {
        for (const l of t.layout.layers) if (l.type === 'image') t.assetUrls[l.assetId] = urlFor(l.assetId);
        if (t.previewUrl) t.previewUrl = urlFor(t.previewUrl);
      }
      for (const p of catalog.stickerPacks) for (const s of p.stickers) s.url = urlFor(s.url);
      catalog.publishedAt = at;
      await client.publishCatalog(target, key, catalog);
      this.repos.db.run('UPDATE app_publish_state SET published_at = ?, catalog_hash = ?, last_error = NULL WHERE id = 1', [at, sha256(JSON.stringify(catalog))]);
      this.repos.audit.record({ actorUserId: actor.userId, action: 'customer_app.publish', entityType: 'customer_app', entityId: 'catalog', details: { templates: catalog.templates.length, packs: catalog.stickerPacks.length } });
    } catch (e) {
      const msg = e instanceof CloudError || e instanceof AppError ? e.message : String(e);
      this.repos.db.run('UPDATE app_publish_state SET last_error = ? WHERE id = 1', [msg]);
      throw e instanceof AppError ? e : new AppError('CONFLICT', msg);
    }
    return this.status();
  }

  /* ---------------- Booth ---------------- */

  /** A guest scanned (or typed) their Session Pass: fetch the design and check it still fits this booth. */
  async claim(input: { token: string } | { code: string }): Promise<KioskPass> {
    const access = this.delivery.access();
    if (!access) throw new AppError('CONFLICT', 'Session Passes need the booth to be connected to the internet');
    let r;
    try {
      r = await this.delivery.cloud.claimPass(access.target, access.key, input);
    } catch (e) {
      if (e instanceof CloudError) {
        if (e.code === 'not_found') throw new AppError('NOT_FOUND', 'We could not find this pass. Check the code, or design here at the booth.');
        if (e.code === 'expired') throw new AppError('CONFLICT', 'This pass has expired. You can design here at the booth.');
        if (e.code === 'used') throw new AppError('CONFLICT', 'This pass was already used for a photo session.');
        throw new AppError('CONFLICT', e.retryable ? 'The booth could not reach the internet. You can design here at the booth.' : e.message);
      }
      throw e;
    }
    const parsed = passDesignSchema.safeParse(r.design);
    if (!parsed.success || !/^[0-9a-f]{64}$/.test(r.tokenHash)) throw new AppError('CONFLICT', 'This pass could not be read. You can design here at the booth.');
    const cfg = this.kiosk.config();
    const ok = this.templates.available({ mode: cfg.mode, eventId: cfg.eventId }).some((t) => t.id === parsed.data.templateId);
    if (!ok) throw new AppError('CONFLICT', 'The design on this pass is not available right now. Please choose another design here.');
    if (parsed.data.own && !this.state().own_designs) throw new AppError('CONFLICT', 'Designs made from scratch are turned off at this booth. Please choose a design here.');
    const now = this.now().getTime();
    for (const [h, t] of this.claimed) if (t < now) this.claimed.delete(h);
    this.claimed.set(r.tokenHash, now + CLAIM_MS);
    return { tokenHash: r.tokenHash, design: parsed.data };
  }

  /** Only passes claimed on this booth in the last 30 minutes can be attached to a session. */
  checkClaimed(tokenHash: string | null): string | null {
    if (!tokenHash) return null;
    const until = this.claimed.get(tokenHash);
    if (!until || until < this.now().getTime()) throw new AppError('VALIDATION', 'Please scan the Session Pass again');
    return tokenHash;
  }
}
