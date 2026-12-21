import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  MAX_CLIP_GIF_BYTES,
  MAX_LINK_DAYS,
  MAX_SHARE_JPEG_BYTES,
  type CloudStatus,
  type DeliveryInfo,
  type DeliveryStatus,
  type KioskDelivery
} from '@shared/schemas/delivery';
import { AppError } from '@shared/util/result';
import type { DeliveryRow } from '../db/repositories/deliveryRepo';
import { CloudClient, CloudError, type CloudTarget, type FetchFn } from '../cloud/cloudClient';
import type { Actor, Repos } from './context';
import type { SettingsService } from './settingsService';

/** Encrypts the booth key with the operating system (Electron safeStorage on the Mac). */
export interface SecretBox {
  available(): boolean;
  encrypt(plain: string): string;
  decrypt(cipher: string): string;
}

const DAY_MS = 86_400_000;
/** The moving clip sits next to the share copy in the session folder. */
export const CLIP_FILE = 'clip.gif';
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * QR photo delivery. When a session finishes, a random token is created and shown as a QR code at once; a small JPEG
 * copy of the print is uploaded in the background (and retried while offline). Only the token's hash goes to the
 * cloud. Deleting a session's photos on the booth also removes its online copy.
 */
export class DeliveryService {
  private client: CloudClient;
  private current: Promise<void> | null = null;
  private next: Promise<void> | null = null;
  private onChange: () => void = () => {};

  constructor(
    private repos: Repos,
    private settings: SettingsService,
    private sessionsDir: string,
    private box: SecretBox,
    fetchFn: FetchFn,
    private now: () => Date = () => new Date()
  ) {
    this.client = new CloudClient(fetchFn);
  }

  attach(onChange: () => void) {
    this.onChange = onChange;
  }

  /* ---------------- Connection ---------------- */

  private target(): CloudTarget {
    const c = this.settings.get('cloud');
    return { projectUrl: c.projectUrl, publishableKey: c.publishableKey };
  }

  status(): CloudStatus {
    const link = this.repos.delivery.link();
    const settings = this.settings.get('cloud');
    return {
      connected: !!link,
      boothName: link?.booth_name ?? null,
      connectedAt: link?.connected_at ?? null,
      ready: !!link && !!settings.downloadPageUrl,
      settings,
      usage:
        link?.used_bytes != null && link.cap_bytes != null && link.usage_checked_at
          ? { usedBytes: Number(link.used_bytes), capBytes: Number(link.cap_bytes), checkedAt: link.usage_checked_at }
          : null,
      lastError: link?.last_error ?? null,
      lastContactAt: link?.last_contact_at ?? null,
      counts: this.repos.delivery.counts(),
      secureStorage: this.box.available()
    };
  }

  async connect(input: { boothName: string; email: string; password: string }, actor: Actor): Promise<CloudStatus> {
    const t = this.target();
    if (!t.projectUrl || !t.publishableKey) throw new AppError('VALIDATION', 'Enter the cloud project address and key first');
    if (!this.box.available()) throw new AppError('CONFLICT', 'This computer cannot store the booth key securely, so it cannot connect');
    const key = randomBytes(32).toString('base64url');
    try {
      const token = await this.client.signIn(t, input.email, input.password);
      const r = await this.client.register(t, token, input.boothName, sha256(key));
      const at = this.now().toISOString();
      this.repos.db.transaction(() => {
        this.repos.delivery.saveLink({ cloudBoothId: r.boothId, boothName: r.name, keyCipher: this.box.encrypt(key), connectedBy: actor.userId, at });
        this.repos.delivery.noteContact(at, null);
        this.repos.audit.record({ actorUserId: actor.userId, action: 'cloud.connect', entityType: 'cloud', entityId: r.boothId });
      });
    } catch (e) {
      if (e instanceof CloudError) throw new AppError(e.status === 401 || e.status === 403 || e.code === 'sign_in_failed' ? 'FORBIDDEN' : 'CONFLICT', e.message);
      throw e;
    }
    void this.refreshUsage();
    void this.kick();
    return this.status();
  }

  disconnect(actor: Actor): CloudStatus {
    this.repos.db.transaction(() => {
      this.repos.delivery.deleteLink();
      this.repos.audit.record({ actorUserId: actor.userId, action: 'cloud.disconnect', entityType: 'cloud', entityId: 'booth' });
    });
    return this.status();
  }

  /** Cloud address and this booth's key, for other cloud features (customer app). Null when not connected. */
  access(): { target: CloudTarget; key: string } | null {
    const key = this.key();
    return key ? { target: this.target(), key } : null;
  }

  get cloud(): CloudClient {
    return this.client;
  }

  private key(): string | null {
    const link = this.repos.delivery.link();
    if (!link) return null;
    try {
      return this.box.decrypt(link.key_cipher);
    } catch {
      this.repos.delivery.noteContact(this.now().toISOString(), 'The booth key could not be read. Connect the booth again.');
      return null;
    }
  }

  async refreshUsage(): Promise<void> {
    const key = this.key();
    if (!key) return;
    try {
      const u = await this.client.usage(this.target(), key);
      this.repos.delivery.noteContact(this.now().toISOString(), null, { used: u.usedBytes, cap: u.capBytes });
    } catch (e) {
      this.repos.delivery.noteContact(this.now().toISOString(), e instanceof Error ? e.message : String(e));
    }
    this.onChange();
  }

  /* ---------------- Sessions ---------------- */

  /** Effective link lifetime for a session: the shorter of link expiry and cloud retention, at most 90 days. */
  private configFor(eventId: string | null): { enabled: boolean; days: number } {
    const ev = eventId ? this.repos.events.get(eventId) : undefined;
    const qr = ev?.qrDelivery ?? this.settings.get('delivery');
    const ret = ev?.retention ?? this.settings.get('retention');
    return { enabled: qr.enabled && qr.includeFinalArtwork, days: Math.min(qr.linkExpiryDays, ret.cloudRetentionDays, MAX_LINK_DAYS) };
  }

  private urlFor(token: string): string {
    const page = this.settings.get('cloud').downloadPageUrl;
    return `${page}#t=${token}`;
  }

  /** Called right after a session is completed. Returns what the thank-you screen shows, or null for no QR. */
  createForSession(sessionId: string, shareJpegBase64: string | null, clipGifBase64: string | null = null): KioskDelivery | null {
    const s = this.repos.sessions.get(sessionId);
    if (!s || s.status !== 'completed' || !shareJpegBase64) return null;
    if (!this.status().ready) return null;
    const cfg = this.configFor(s.event_id);
    if (!cfg.enabled) return null;
    const existing = this.repos.delivery.get(sessionId);
    if (existing) return { url: this.urlFor(existing.token), expiresAt: existing.expires_at };

    const buf = Buffer.from(shareJpegBase64, 'base64');
    if (buf.length < 100 || buf.length > MAX_SHARE_JPEG_BYTES || buf[0] !== 0xff || buf[1] !== 0xd8) {
      throw new AppError('VALIDATION', 'The share copy must be a JPEG up to 3 MB');
    }
    const rel = join(s.started_at.slice(0, 7), s.id, 'share.jpg');
    mkdirSync(join(this.sessionsDir, s.started_at.slice(0, 7), s.id), { recursive: true });
    writeFileSync(join(this.sessionsDir, rel), buf);
    // The moving clip is optional: a bad or oversized one is skipped, the photo is still delivered.
    if (clipGifBase64) {
      const gif = Buffer.from(clipGifBase64, 'base64');
      const ok = gif.length > 100 && gif.length <= MAX_CLIP_GIF_BYTES && gif.subarray(0, 4).toString('latin1') === 'GIF8';
      if (ok) writeFileSync(join(this.sessionsDir, dirname(rel), CLIP_FILE), gif);
    }
    const token = randomBytes(18).toString('base64url');
    const now = this.now();
    const expiresAt = new Date(now.getTime() + cfg.days * DAY_MS).toISOString();
    this.repos.delivery.insert({ sessionId, token, tokenHash: sha256(token), sharePath: rel, shareBytes: buf.length, expiresAt, at: now.toISOString() });
    void this.kick();
    return { url: this.urlFor(token), expiresAt };
  }

  /** Photos were deleted on the booth (staff, retention or abandon): remove the online copy too. */
  photosDeleted(sessionId: string): void {
    const d = this.repos.delivery.get(sessionId);
    if (!d) return;
    const at = this.now().toISOString();
    this.repos.delivery.clearShare(sessionId);
    if (d.status === 'revoked' || d.status === 'expired') return;
    this.repos.delivery.setStatus(sessionId, d.uploaded_at || d.status !== 'waiting' ? 'revoke' : 'revoked', { at, nextAttemptAt: at });
    void this.kick();
  }

  forSession(sessionId: string): DeliveryInfo | null {
    const d = this.repos.delivery.get(sessionId);
    return d ? this.toInfo(d) : null;
  }

  recent(limit = 50): DeliveryInfo[] {
    return this.repos.delivery.recent(limit).map((d) => this.toInfo(d));
  }

  retry(sessionId: string, actor: Actor): DeliveryInfo {
    const d = this.repos.delivery.get(sessionId);
    if (!d) throw new AppError('NOT_FOUND', 'This session has no download link');
    if (d.status !== 'failed' && d.status !== 'waiting') throw new AppError('CONFLICT', 'Only waiting or failed uploads can be retried');
    if (!d.share_path) throw new AppError('CONFLICT', 'The photo for this link is no longer on the booth');
    this.repos.delivery.resetForRetry(sessionId, this.now().toISOString());
    this.repos.audit.record({ actorUserId: actor.userId, action: 'delivery.retry', entityType: 'session', entityId: sessionId });
    void this.kick();
    return this.forSession(sessionId)!;
  }

  private toInfo(d: DeliveryRow): DeliveryInfo {
    return {
      sessionId: d.session_id,
      shortCode: d.short_code,
      status: d.status as DeliveryStatus,
      url: this.urlFor(d.token),
      expiresAt: d.expires_at,
      uploadedAt: d.uploaded_at,
      lastError: d.last_error,
      attempts: Number(d.attempts),
      createdAt: d.created_at
    };
  }

  /* ---------------- Upload queue ---------------- */

  /** Works through due uploads and removals one at a time. Safe to call often. */
  kick(): Promise<void> {
    // One worker at a time; a call during a run waits for it and then runs again, so nothing new is missed.
    if (this.current) return (this.next ??= this.current.then(() => {
      this.next = null;
      return this.kick();
    }));
    this.current = this.run().finally(() => {
      this.current = null;
    });
    return this.current;
  }

  private async run(): Promise<void> {
    {
      this.repos.delivery.expireOld(this.now().toISOString());
      for (let i = 0; i < 200; i++) {
        const key = this.key();
        if (!key) break;
        const d = this.repos.delivery.nextDue(this.now().toISOString());
        if (!d) break;
        const ok = await this.process(d, key);
        this.onChange();
        if (!ok) break; // offline or the cloud is unhappy: wait for the next round
      }
    }
  }

  private backoff(attempts: number): string {
    const minutes = Math.min(60, 2 ** Math.min(attempts, 6));
    return new Date(this.now().getTime() + minutes * 60_000).toISOString();
  }

  private async process(d: DeliveryRow, key: string): Promise<boolean> {
    const at = () => this.now().toISOString();
    const t = this.target();
    if (d.status === 'revoke') {
      try {
        await this.client.revoke(t, key, d.session_id);
        this.repos.delivery.setStatus(d.session_id, 'revoked', { at: at() });
        this.repos.delivery.noteContact(at(), null);
        return true;
      } catch (e) {
        return this.failed(d, e, 'revoke');
      }
    }
    if (!d.share_path) {
      this.repos.delivery.setStatus(d.session_id, 'revoked', { at: at(), error: 'Photo no longer on the booth' });
      return true;
    }
    let jpeg: string;
    try {
      jpeg = readFileSync(join(this.sessionsDir, d.share_path)).toString('base64');
    } catch {
      this.repos.delivery.setStatus(d.session_id, 'failed', { at: at(), error: 'The photo file is missing on the booth' });
      return true;
    }
    const clipPath = join(this.sessionsDir, dirname(d.share_path), CLIP_FILE);
    let gif: string | null = null;
    try {
      if (existsSync(clipPath)) gif = readFileSync(clipPath).toString('base64');
    } catch {
      gif = null; // the clip is a bonus; the photo still goes up
    }
    try {
      const u = await this.client.upload(t, key, { sessionId: d.session_id, shortCode: d.short_code, tokenHash: d.token_hash, expiresAt: d.expires_at, jpeg, gif, passTokenHash: d.pass_token_hash });
      const now = at();
      this.repos.delivery.setStatus(d.session_id, 'uploaded', { at: now, uploadedAt: now, incAttempt: true });
      this.repos.delivery.noteContact(now, null, { used: u.usedBytes, cap: u.capBytes });
      return true;
    } catch (e) {
      return this.failed(d, e, 'failed');
    }
  }

  /** Records a failure. Returns true when the queue can move on to the next item. */
  private failed(d: DeliveryRow, e: unknown, status: 'failed' | 'revoke'): boolean {
    const now = this.now().toISOString();
    const err = e instanceof CloudError ? e : new CloudError('error', e instanceof Error ? e.message : String(e));
    if (err.code === 'expired' || err.code === 'deleted') {
      this.repos.delivery.setStatus(d.session_id, err.code === 'expired' ? 'expired' : 'revoked', { at: now, error: err.message });
      return true;
    }
    if (err.code === 'booth_not_connected') {
      this.repos.delivery.noteContact(now, 'The cloud no longer accepts this booth. Connect it again in Photo Delivery.');
      this.repos.delivery.setStatus(d.session_id, status, { at: now, error: err.message, nextAttemptAt: this.backoff(6), incAttempt: true });
      return false;
    }
    const later = err.code === 'storage_full' ? this.backoff(6) : this.backoff(Number(d.attempts) + 1);
    this.repos.delivery.setStatus(d.session_id, status, { at: now, error: err.message, nextAttemptAt: later, incAttempt: true });
    if (err.retryable || err.code === 'storage_full') {
      this.repos.delivery.noteContact(now, err.message);
      return false;
    }
    return true;
  }
}
