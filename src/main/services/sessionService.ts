import { createHash, randomInt, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  customizationSchema,
  MAX_SESSION_IMAGE_BYTES,
  type Customization,
  type InterruptedSession,
  type ResumedSession,
  type PaymentMethod,
  type SessionDetail,
  type SessionListFilter,
  type SessionSummary,
  type StartedSession
} from '@shared/schemas/session';
import { sessionConfigSchema, type SessionConfig } from '@shared/schemas/sessionConfig';
import type { Layer, PhotoLayer, TemplatePermissions } from '@shared/schemas/template';
import { AppError } from '@shared/util/result';
import { MAX_STICKERS, STAMP_ID } from '@shared/stickers';
import { CUSTOM_STICKER_PREFIX } from '@shared/schemas/stickerPacks';
import type { SessionFileRow, SessionRow } from '../db/repositories/sessionsRepo';
import { ASSET_PROTOCOL, sniffImage } from './assetService';
import type { Actor, Repos } from './context';
import type { KioskService } from './kioskService';
import { writeDurable } from './durableFile';
import type { ProductService } from './productService';
import type { SettingsService } from './settingsService';
import type { TemplateService } from './templateService';

export const sessionFileUrl = (id: string) => `${ASSET_PROTOCOL}://session/${id}`;

/** Unambiguous characters (no 0/O, 1/I/L) so staff can read codes aloud. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const DAY_MS = 86_400_000;
/** How long the booth offers to continue an interrupted session. */
const RESUME_MS = 30 * 60_000;
/** Unfinished sessions nobody touched for this long are ended and their photos deleted. */
const STALE_MS = 60 * 60_000;

/**
 * Photo sessions: started by the kiosk once a template is chosen, filled with original photos,
 * completed with the final print rendered by the shared template renderer.
 * Photos are private files in the booth's data folder. Abandoned sessions keep no photos.
 */
export class SessionService {
  constructor(
    private repos: Repos,
    private settings: SettingsService,
    private templates: TemplateService,
    private kiosk: KioskService,
    private products: ProductService,
    private boothId: string,
    private sessionsDir: string
  ) {
    mkdirSync(sessionsDir, { recursive: true });
  }
  /** Filters are a booth-wide choice (Settings → Kiosk), so every design offers the same looks. */
  private boothPermissions<P extends { filters: string[]; defaultFilter: string }>(p: P): P {
    const k = this.settings.get('kiosk');
    const filters = k.photoFilters;
    return { ...p, filters, defaultFilter: filters.includes(k.defaultPhotoFilter) ? k.defaultPhotoFilter : filters[0]! };
  }


  /* ---------------- Kiosk ---------------- */

  /** `passTokenHash`: set when the guest scanned a Session Pass (already checked by the customer app service). */
  start(templateId: string, productId: string | null = null, passTokenHash: string | null = null): StartedSession {
    const cfg = this.kiosk.config();
    const allowed = this.templates.available({ mode: cfg.mode, eventId: cfg.eventId });
    if (!allowed.some((t) => t.id === templateId)) throw new AppError('VALIDATION', 'This design is not available right now');
    const t = this.templates.get(templateId);
    const products = this.products.available({ mode: cfg.mode, eventId: cfg.eventId });
    const product = productId ? products.find((p) => p.id === productId) : undefined;
    if (productId && !product) throw new AppError('VALIDATION', 'This product is not available right now');
    if (!productId && products.length > 0) throw new AppError('VALIDATION', 'Choose a product first');
    if (product && product.formatId !== t.formatId) throw new AppError('VALIDATION', 'This design does not fit the chosen product');
    const captureOrder = photoSpots(t.layout.layers);
    if (captureOrder.length === 0) throw new AppError('VALIDATION', 'This design has no photo slots');

    // The camera takes at least one photo per spot; extra photos let the guest pick their favourites.
    const booth = cfg.mode === 'event' && cfg.eventId ? this.repos.events.get(cfg.eventId)?.booth : undefined;
    const wanted = booth?.photoCount === 'layout' ? Math.min(8, captureOrder.length + booth.extraShots) : cfg.sessionConfig.shotsToTake;
    const config: SessionConfig = { ...cfg.sessionConfig, photosPerSession: captureOrder.length, shotsToTake: Math.max(captureOrder.length, wanted) };
    const id = randomUUID();
    let shortCode = '';
    do shortCode = Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    while (this.repos.sessions.shortCodeTaken(shortCode));
    const at = new Date().toISOString();
    this.repos.db.transaction(() => {
      this.repos.sessions.insert({
        id,
        shortCode,
        boothId: this.boothId,
        mode: cfg.mode,
        eventId: cfg.mode === 'event' ? cfg.eventId : null,
        locationName: this.settings.get('booth').locationName,
        configJson: JSON.stringify(config),
        templateId: t.id,
        templateVersionId: t.versionId,
        photoCount: config.shotsToTake,
        productId: product?.id ?? null,
        priceCentavos: product?.priceCentavos ?? null,
        passTokenHash,
        payFirst: this.settings.get('kiosk').payFirst && (product?.priceCentavos ?? 0) > 0,
        at
      });
      this.repos.audit.record({ actorUserId: null, action: 'sessions.start', entityType: 'session', entityId: id, details: { template: t.id } });
    });
    return this.started(this.repos.sessions.get(id)!);
  }

  /** What the booth screen needs to run a session: used when it starts and when it is resumed. */
  private started(s: SessionRow): StartedSession {
    const t = this.templates.get(s.template_id!, s.template_version_id!);
    const config = sessionConfigSchema.parse(JSON.parse(s.session_config_json));
    const product = s.product_id ? this.repos.products.get(s.product_id) : undefined;
    return {
      sessionId: s.id,
      shortCode: s.short_code,
      config,
      template: {
        id: t.id,
        versionId: t.versionId,
        name: t.name,
        layout: t.layout,
        permissions: this.boothPermissions(t.permissions),
        assetUrls: t.assetUrls,
        captureOrder: this.captureOrder(s)
      },
      eventName: s.event_name ?? null,
      product: product ? { id: product.id, name: product.name, priceCentavos: Number(s.price_centavos ?? 0) / Number(s.quantity ?? 1), copies: Number(product.copies) } : null,
      quantity: Number(s.quantity ?? 1),
      payFirst: !!Number(s.pay_first),
      paid: !!s.paid_at,
      autoPrint: config.autoPrint
    };
  }

  /* ---------------- Interrupted sessions ---------------- */

  /** Saves what the guest has chosen so far. The final check happens in complete(). */
  saveProgress(sessionId: string, customization: Customization): void {
    this.inProgress(sessionId);
    this.repos.sessions.saveProgress(sessionId, JSON.stringify(customization), new Date().toISOString());
  }

  /** An unfinished session that was cut short, with photos or already paid. Null when there is none. */
  interrupted(now = new Date()): InterruptedSession | null {
    const cfg = this.kiosk.config();
    const s = this.repos.sessions.interrupted(cfg.mode, cfg.eventId, new Date(now.getTime() - RESUME_MS).toISOString());
    const photosTaken = s ? this.originals(s.id).length : 0;
    const paid = !!s && !!Number(s.pay_first) && !!s.paid_at;
    if (!s || (photosTaken === 0 && !paid)) return null;
    return { sessionId: s.id, photosTaken, photosTotal: this.shotCount(s), paid };
  }

  resume(sessionId: string, now = new Date()): ResumedSession {
    if (this.interrupted(now)?.sessionId !== sessionId) throw new AppError('NOT_FOUND', 'These photos are no longer available');
    const s = this.inProgress(sessionId);
    const saved = s.progress_json ? customizationSchema.safeParse(JSON.parse(s.progress_json)) : null;
    this.repos.sessions.touch(sessionId, now.toISOString());
    this.repos.audit.record({ actorUserId: null, action: 'sessions.resume', entityType: 'session', entityId: sessionId });
    return {
      session: this.started(s),
      startedAt: s.started_at,
      photos: this.originals(sessionId).map((f) => ({ number: Number(f.capture_index), url: sessionFileUrl(f.id) })),
      customization: saved?.success ? saved.data : null,
      retakesUsed: Number(s.retakes_used)
    };
  }

  /** Original photos whose file is really on disk. */
  private originals(sessionId: string): SessionFileRow[] {
    return this.repos.sessions.files(sessionId).filter((f) => f.kind === 'original' && existsSync(join(this.sessionsDir, f.storage_path)));
  }

  /** Stores (or, for a retake, replaces) one original photo. `captureIndex` = photo number, 1 = first photo taken. */
  savePhoto(sessionId: string, captureIndex: number, data: string): { retakesUsed: number } {
    const s = this.inProgress(sessionId);
    this.checkPaid(s);
    const config = sessionConfigSchema.parse(JSON.parse(s.session_config_json));
    if (captureIndex > this.shotCount(s)) throw new AppError('VALIDATION', 'This session has no photo with that number');
    const buf = decode(data);
    const info = sniffImage(buf);
    if (!info || info.mime !== 'image/jpeg') throw new AppError('VALIDATION', 'Photos must be JPEG images');

    const existing = this.repos.sessions.fileAt(sessionId, 'original', captureIndex);
    // A retake is a second photo for a slot that was already taken.
    if (existing) {
      if (!config.retakesAllowed || s.retakes_used >= config.maxRetakes) throw new AppError('VALIDATION', 'No retakes left for this session');
    }
    this.repos.db.transaction(() => {
      if (existing) {
        this.repos.sessions.deleteFile(existing.id);
        this.repos.sessions.incrementRetakes(sessionId);
      }
      this.writeFile(s, 'original', captureIndex, buf, info);
      this.repos.sessions.touch(sessionId, new Date().toISOString());
    });
    // The old photo goes only once the new one is safely saved.
    if (existing) rmSync(join(this.sessionsDir, existing.storage_path), { force: true });
    return { retakesUsed: s.retakes_used + (existing ? 1 : 0) };
  }

  /**
   * The guest liked another design after the photos: same photos, new design. It must be on offer now, the same print
   * size when a product was chosen (the price stays), and have no more photo spots than photos were taken.
   */
  changeDesign(sessionId: string, templateId: string): StartedSession {
    const s = this.inProgress(sessionId);
    const cfg = this.kiosk.config();
    if (!this.templates.available({ mode: cfg.mode, eventId: cfg.eventId }).some((t) => t.id === templateId)) throw new AppError('VALIDATION', 'This design is not available right now');
    const t = this.templates.get(templateId);
    const product = s.product_id ? this.repos.products.get(s.product_id) : undefined;
    if (product && product.format_id !== t.formatId) throw new AppError('VALIDATION', 'This design does not fit the chosen product');
    const spots = photoSpots(t.layout.layers);
    if (spots.length === 0 || spots.length > this.shotCount(s)) throw new AppError('VALIDATION', 'This design needs more photos than you took');
    // The number of photos taken stays, whatever the new design needs.
    const config: SessionConfig = { ...sessionConfigSchema.parse(JSON.parse(s.session_config_json)), photosPerSession: spots.length, shotsToTake: this.shotCount(s) };
    this.repos.db.transaction(() => {
      this.repos.sessions.changeDesign(sessionId, { templateId: t.id, templateVersionId: t.versionId, configJson: JSON.stringify(config) });
      this.repos.sessions.touch(sessionId, new Date().toISOString());
      this.repos.audit.record({ actorUserId: null, action: 'sessions.change_design', entityType: 'session', entityId: sessionId, details: { template: t.id } });
    });
    return this.started(this.repos.sessions.get(sessionId)!);
  }

  complete(sessionId: string, rawCustomization: unknown, finalPng: string, quantity = 1): { shortCode: string } {
    const s = this.inProgress(sessionId);
    this.checkPaid(s);
    // Sets paid for up front can't change at the end.
    if (Number(s.pay_first)) quantity = Number(s.quantity);
    if (quantity > 1 && !s.product_id) throw new AppError('VALIDATION', 'More prints are only for products with a price');
    const order = this.captureOrder(s);
    const shots = this.shotCount(s);
    const have = new Set(this.repos.sessions.files(sessionId).filter((f) => f.kind === 'original').map((f) => Number(f.capture_index)));
    if (!Array.from({ length: shots }, (_, i) => i + 1).every((i) => have.has(i))) throw new AppError('VALIDATION', 'Some photos are missing');

    const t = this.templates.get(s.template_id!, s.template_version_id!);
    const kiosk = this.settings.get('kiosk');
    const event = s.event_id ? this.repos.events.get(s.event_id) : undefined;
    const customization = checkCustomization(
      customizationSchema.parse(rawCustomization),
      this.boothPermissions(t.permissions),
      { ...kiosk, passportStamp: kiosk.passportStamp && (event?.booth.passportStamp ?? true), ownDesigns: !!s.pass_token_hash },
      this.repos.stickers.enabledStickerIds()
    );
    const arr = customization.arrangement;
    if (arr && (arr.length !== order.length || arr.some((n) => n > shots) || new Set(arr).size !== arr.length)) {
      throw new AppError('VALIDATION', 'Each photo spot needs a different photo from this session');
    }
    const buf = decode(finalPng);
    const info = sniffImage(buf);
    if (!info || info.mime !== 'image/png') throw new AppError('VALIDATION', 'The final print must be a PNG image');
    const wantW = t.layout.widthPx + 2 * t.layout.bleedPx;
    const wantH = t.layout.heightPx + 2 * t.layout.bleedPx;
    if (info.width !== wantW || info.height !== wantH) {
      throw new AppError('VALIDATION', `The final print must be ${wantW}×${wantH} px`);
    }
    const at = new Date().toISOString();
    this.repos.db.transaction(() => {
      const old = this.repos.sessions.fileAt(sessionId, 'final', 0);
      if (old) this.removeFile(old);
      this.writeFile(s, 'final', 0, buf, info);
      if (quantity !== Number(s.quantity)) this.repos.sessions.setQuantity(sessionId, quantity);
      this.repos.sessions.complete(sessionId, JSON.stringify(customization), at);
      this.repos.audit.record({ actorUserId: null, action: 'sessions.complete', entityType: 'session', entityId: sessionId });
      this.repos.outbox.enqueue('session', sessionId, 'upsert');
    });
    for (const fn of this.saleListeners) fn(sessionId);
    return { shortCode: s.short_code };
  }

  /** How many sets the guest pays for. */
  chooseQuantity(sessionId: string, quantity: number): SessionRow {
    const s = this.inProgress(sessionId);
    if (!Number(s.pay_first)) throw new AppError('CONFLICT', 'This session is not paid up front');
    if (!s.paid_at && Number(s.quantity) !== quantity) this.repos.sessions.setQuantity(sessionId, quantity);
    this.repos.sessions.touch(sessionId, new Date().toISOString());
    return this.repos.sessions.get(sessionId)!;
  }

  private checkPaid(s: SessionRow): void {
    if (Number(s.pay_first) && !s.paid_at) throw new AppError('CONFLICT', 'This session is not paid yet');
  }

  /**
   * The customer walked away or cancelled: keep the record for statistics, delete the photos. Credits already taken go
   * back to the guest; staff give back cash and GCash themselves.
   */
  abandon(sessionId: string): void {
    const s = this.repos.sessions.get(sessionId);
    if (!s || s.status !== 'in_progress') return;
    this.repos.db.transaction(() => {
      this.repos.sessions.setStatus(sessionId, 'abandoned', null);
      if (s.credits_centavos != null || Number(s.credits_tried)) this.repos.sessions.setRefundDue(sessionId, true);
      this.deletePhotosInternal(s);
      this.repos.audit.record({ actorUserId: null, action: 'sessions.abandon', entityType: 'session', entityId: sessionId });
    });
    for (const fn of this.saleListeners) fn(sessionId);
  }

  /* ---------------- Admin ---------------- */

  list(f: SessionListFilter): { items: SessionSummary[]; total: number } {
    const { rows, total } = this.repos.sessions.list(f);
    return { items: rows.map((r) => this.toSummary(r)), total };
  }

  get(id: string): SessionDetail {
    const r = this.repos.sessions.get(id);
    if (!r) throw new AppError('NOT_FOUND', 'Session not found');
    const files = r.photos_deleted_at ? [] : this.repos.sessions.files(id);
    const final = files.find((f) => f.kind === 'final');
    const parsedCustom = r.customization_json ? customizationSchema.safeParse(JSON.parse(r.customization_json)) : null;
    return {
      ...this.toSummary(r),
      customization: parsedCustom?.success ? parsedCustom.data : null,
      config: sessionConfigSchema.parse(JSON.parse(r.session_config_json)),
      retakesUsed: Number(r.retakes_used),
      originals: files
        .filter((f) => f.kind === 'original')
        .map((f) => ({ captureIndex: Number(f.capture_index), url: sessionFileUrl(f.id), width: nullableNum(f.width), height: nullableNum(f.height) })),
      finalSize: final && final.width && final.height ? { width: Number(final.width), height: Number(final.height) } : null
    };
  }

  /** Bytes of a session's final print, for "Save print file". */
  finalFile(id: string): { fileName: string; path: string } {
    const r = this.repos.sessions.get(id);
    if (!r) throw new AppError('NOT_FOUND', 'Session not found');
    const f = r.photos_deleted_at ? undefined : this.repos.sessions.fileAt(id, 'final', 0);
    if (!f) throw new AppError('NOT_FOUND', 'This session has no saved print');
    return { fileName: `SiquiCrafts-${r.short_code}.png`, path: join(this.sessionsDir, f.storage_path) };
  }

  deletePhotos(id: string, actor: Actor): void {
    const r = this.repos.sessions.get(id);
    if (!r) throw new AppError('NOT_FOUND', 'Session not found');
    if (r.status === 'in_progress') throw new AppError('CONFLICT', 'This session is still in progress');
    this.repos.db.transaction(() => {
      this.deletePhotosInternal(r);
      this.repos.audit.record({ actorUserId: actor.userId, action: 'sessions.delete_photos', entityType: 'session', entityId: id });
    });
  }

  /**
   * Applies the local retention setting and cleans up sessions left in progress by a crash.
   * Runs at startup and periodically. Returns how many sessions were cleaned.
   */
  purge(now = new Date()): { expired: number; stale: number } {
    const { localRetentionDays } = this.settings.get('retention');
    let expired = 0;
    if (localRetentionDays > 0) {
      const cutoff = new Date(now.getTime() - localRetentionDays * DAY_MS).toISOString();
      for (const id of this.repos.sessions.expiredCompleted(cutoff)) {
        const r = this.repos.sessions.get(id)!;
        this.repos.db.transaction(() => {
          this.deletePhotosInternal(r);
          this.repos.audit.record({ actorUserId: null, action: 'sessions.retention_delete', entityType: 'session', entityId: id });
        });
        expired++;
      }
    }
    const staleCutoff = new Date(now.getTime() - STALE_MS).toISOString();
    const staleIds = this.repos.sessions.staleInProgress(staleCutoff);
    for (const id of staleIds) this.abandon(id);
    return { expired, stale: staleIds.length };
  }

  /** Resolves a session file id for the sqc-asset://session/<id> protocol. */
  resolveFile(id: string): { path: string; mime: string } | null {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const f = this.repos.sessions.file(id);
    return f ? { path: join(this.sessionsDir, f.storage_path), mime: f.mime_type } : null;
  }

  /* ---------------- internals ---------------- */

  private inProgress(id: string): SessionRow {
    const s = this.repos.sessions.get(id);
    if (!s) throw new AppError('NOT_FOUND', 'Session not found');
    if (s.status !== 'in_progress') throw new AppError('CONFLICT', 'This session has already ended');
    return s;
  }

  /** Photos the camera takes in this session (at least one per photo spot). */
  private shotCount(s: SessionRow): number {
    const order = this.captureOrder(s);
    const raw = JSON.parse(s.session_config_json) as { shotsToTake?: unknown };
    const n = typeof raw.shotsToTake === 'number' ? raw.shotsToTake : order.length;
    return Math.max(order.length, Math.min(8, n));
  }

  private captureOrder(s: SessionRow): number[] {
    const t = this.templates.get(s.template_id!, s.template_version_id!);
    return photoSpots(t.layout.layers);
  }

  private writeFile(s: SessionRow, kind: 'original' | 'final', captureIndex: number, buf: Buffer, info: { mime: string; width: number; height: number }) {
    const month = s.started_at.slice(0, 7);
    const dir = join(month, s.id);
    mkdirSync(join(this.sessionsDir, dir), { recursive: true });
    const id = randomUUID();
    const name = kind === 'final' ? `final-${id.slice(0, 8)}.png` : `photo-${captureIndex}-${id.slice(0, 8)}.jpg`;
    const rel = join(dir, name);
    writeDurable(join(this.sessionsDir, rel), buf);
    const row: SessionFileRow = {
      id,
      session_id: s.id,
      kind,
      capture_index: captureIndex,
      mime_type: info.mime,
      bytes: buf.length,
      width: info.width || null,
      height: info.height || null,
      sha256: createHash('sha256').update(buf).digest('hex'),
      storage_path: rel,
      created_at: new Date().toISOString()
    };
    this.repos.sessions.insertFile(row);
  }

  private removeFile(f: SessionFileRow) {
    this.repos.sessions.deleteFile(f.id);
    rmSync(join(this.sessionsDir, f.storage_path), { force: true });
  }

  private deletePhotosInternal(r: SessionRow) {
    for (const f of this.repos.sessions.files(r.id)) this.removeFile(f);
    rmSync(join(this.sessionsDir, r.started_at.slice(0, 7), r.id), { recursive: true, force: true });
    this.repos.sessions.markPhotosDeleted(r.id, new Date().toISOString());
    for (const fn of this.photoListeners) fn(r.id);
  }

  /** Staff mark a finished session paid, or take the mark off. A pay-first session is paid while it is in progress. The change is sent to SiquiCrafts Studio. */
  markPaid(id: string, method: PaymentMethod | null, actor: Actor, credits?: { centavos: number }): void {
    const s = this.repos.sessions.get(id);
    if (!s) throw new AppError('NOT_FOUND', 'Session not found');
    if (s.status !== 'completed' && !(s.status === 'in_progress' && Number(s.pay_first))) throw new AppError('CONFLICT', 'Only finished sessions can be marked paid');
    if (Number(s.is_demo)) throw new AppError('CONFLICT', 'Demo sessions are not sales');
    const wasCredits = s.credits_centavos != null && !!s.paid_at;
    if (!credits && !wasCredits && method && s.payment_method === method) return;
    if (!method && !s.paid_at) return;
    this.repos.db.transaction(() => {
      this.repos.sessions.setPaid(id, method ? { at: new Date().toISOString(), method, by: actor.userId, creditsCentavos: credits?.centavos ?? null } : null);
      this.repos.audit.record({ actorUserId: actor.userId, action: credits ? 'sessions.paid.credits' : method ? `sessions.paid.${method}` : 'sessions.unpaid', entityType: 'session', entityId: id });
    });
    for (const fn of this.saleListeners) fn(id);
  }

  private saleListeners: Array<(sessionId: string) => void> = [];
  /** Called when a session's sales record changes (finished, or marked paid), so it can be sent to the cloud. */
  onSaleChanged(fn: (sessionId: string) => void) {
    this.saleListeners.push(fn);
  }

  private photoListeners: Array<(sessionId: string) => void> = [];
  /** Called whenever a session's photos are deleted on this booth (used to remove online copies too). */
  onPhotosDeleted(fn: (sessionId: string) => void) {
    this.photoListeners.push(fn);
  }

  private toSummary(r: SessionRow): SessionSummary {
    return {
      id: r.id,
      shortCode: r.short_code,
      status: r.status,
      mode: r.mode,
      eventId: r.event_id,
      eventName: r.event_name ?? null,
      templateName: r.template_name ?? null,
      templateVersion: r.template_version === null || r.template_version === undefined ? null : Number(r.template_version),
      photoCount: Number(r.photo_count),
      startedAt: r.started_at,
      completedAt: r.completed_at,
      finalUrl: r.final_file_id && !r.photos_deleted_at ? sessionFileUrl(r.final_file_id) : null,
      photosDeletedAt: r.photos_deleted_at,
      isDemo: !!Number(r.is_demo),
      productName: r.product_name ? `${r.product_name}${Number(r.quantity ?? 1) > 1 ? ` × ${r.quantity}` : ''}` : null,
      priceCentavos: r.price_centavos === null || r.price_centavos === undefined ? null : Number(r.price_centavos),
      printStatus: (r as SessionRow & { print_status?: string }).print_status ?? 'none',
      paidAt: r.paid_at ?? null,
      paymentMethod: r.credits_centavos != null && r.paid_at ? 'credits' : r.payment_method ?? null,
      hasPass: !!r.pass_token_hash,
      saleSync:
        r.status !== 'completed' || Number(r.is_demo) ? 'none' : Number(r.sale_version ?? 0) > Number(r.sale_synced_version ?? 0) ? 'waiting' : 'sent'
    };
  }
}

function decode(data: string): Buffer {
  const buf = Buffer.from(data, 'base64');
  if (buf.length === 0) throw new AppError('VALIDATION', 'Image data is empty');
  if (buf.length > MAX_SESSION_IMAGE_BYTES) throw new AppError('VALIDATION', 'Image is too large');
  return buf;
}

const nullableNum = (v: number | null) => (v === null ? null : Number(v));

/** The design's photo spots (capture indexes), in the order the photos are taken. */
const photoSpots = (layers: Layer[]): number[] =>
  [...new Set(layers.filter((l): l is PhotoLayer => l.type === 'photo').map((l) => l.captureIndex))].sort((a, b) => a - b);

/** Removes control characters and squeezes whitespace in customer text. */
function cleanText(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Enforces the template's customer permissions; the kiosk UI follows them too, this is the safety net. */
export function checkCustomization(
  c: Customization,
  p: TemplatePermissions,
  booth: { stickersEnabled: boolean; passportStamp: boolean; ownDesigns?: boolean } = { stickersEnabled: true, passportStamp: true },
  /** Uploaded stickers a guest may place (ids without the custom: prefix). */
  customIds: Set<string> = new Set()
): Customization {
  if (c.own && !booth.ownDesigns) throw new AppError('VALIDATION', 'Own designs come only from a Session Pass');
  const own = c.own ? { ...c.own, texts: c.own.texts.map((t) => ({ ...t, text: cleanText(t.text) })).filter((t) => t.text) } : null;
  if (own) {
    // An own design replaces the design's artwork, so its name, message, date and color fields are not printed.
    c = { ...c, customerName: '', personalMessage: '', color: null };
  }
  const name = cleanText(c.customerName);
  const message = cleanText(c.personalMessage);
  if (p.customerName === 'hidden' && name) throw new AppError('VALIDATION', 'This design does not take a name');
  if (name.length > 40) throw new AppError('VALIDATION', 'Name is too long');
  if (p.personalMessage === 'hidden' && message) throw new AppError('VALIDATION', 'This design does not take a message');
  if (message.length > p.personalMessageMaxLength) throw new AppError('VALIDATION', 'Message is too long');
  const showDate = p.date === 'always' ? true : p.date === 'hidden' ? false : c.showDate;
  let color: string | null = null;
  if (c.color) {
    if (p.colors !== 'presets' || !p.colorPresets.some((x) => x.toLowerCase() === c.color!.toLowerCase())) {
      throw new AppError('VALIDATION', 'That color is not available for this design');
    }
    color = c.color;
  }
  if (!p.filters.includes(c.filter)) throw new AppError('VALIDATION', 'That filter is not available for this design');
  const stamps = c.stickers.filter((s) => s.id === STAMP_ID).length;
  if (stamps > 1) throw new AppError('VALIDATION', 'Only one passport stamp per print');
  if (c.stickers.length - stamps > MAX_STICKERS) throw new AppError('VALIDATION', `At most ${MAX_STICKERS} stickers`);
  if (stamps && !booth.passportStamp) throw new AppError('VALIDATION', 'The passport stamp is turned off');
  if (c.stickers.length - stamps > 0 && !booth.stickersEnabled) throw new AppError('VALIDATION', 'Stickers are turned off');
  for (const s of c.stickers) {
    if (s.id.startsWith(CUSTOM_STICKER_PREFIX) && !customIds.has(s.id.slice(CUSTOM_STICKER_PREFIX.length))) {
      throw new AppError('VALIDATION', 'That sticker is not available');
    }
  }
  if (new Set(c.crops.map((x) => x.photo)).size !== c.crops.length) throw new AppError('VALIDATION', 'Each photo can be moved only once');
  const photoChoices = { arrangement: c.arrangement, party: c.party, crops: c.crops, brightness: c.brightness };
  if (own) return { customerName: '', personalMessage: '', showDate: false, color: null, filter: c.filter, stickers: c.stickers, own, ...photoChoices };
  return { customerName: name, personalMessage: message, showDate, color, filter: c.filter, stickers: c.stickers, own: null, ...photoChoices };
}
