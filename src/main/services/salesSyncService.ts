import { CloudError, type SaleRecord } from '../cloud/cloudClient';
import type { SessionRow } from '../db/repositories/sessionsRepo';
import type { Repos } from './context';
import type { DeliveryService } from './deliveryService';

const BATCH = 50;

/**
 * Sends booth sales to the SiquiCrafts cloud so SiquiCrafts Studio can show them. One small record per completed
 * session (product, price, paid or not, event): no photos and no personal details. Works through the same booth
 * connection as QR delivery; while offline, records wait and are sent later.
 */
export class SalesSyncService {
  private current: Promise<void> | null = null;
  private next: Promise<void> | null = null;

  /** Called for a session the guest paid with credits in the SiquiCrafts app (amount in centavos). */
  onCreditPaid: ((sessionId: string, centavos: number) => void) | null = null;

  constructor(
    private repos: Repos,
    private delivery: DeliveryService,
    private now: () => Date = () => new Date()
  ) {}

  waiting(): number {
    return this.repos.sessions.salesWaiting();
  }

  /** One worker at a time; safe to call often. */
  kick(): Promise<void> {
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
    await this.upload();
    await this.pullCreditPayments();
    await this.giveCreditsBack();
  }

  /** Sessions that ended without a print, or were paid another way after all: the guest gets their credits back. */
  private async giveCreditsBack(): Promise<void> {
    const access = this.delivery.access();
    if (!access) return;
    for (const id of this.repos.sessions.refundsDue(20)) {
      try {
        // Safe to repeat, and does nothing when no credits were taken.
        await this.delivery.cloud.refundCredits(access.target, access.key, id);
      } catch {
        return; // Offline or cloud busy: try again on the next round.
      }
      this.repos.db.transaction(() => {
        this.repos.sessions.setRefundDue(id, false);
        this.repos.sessions.setCreditsTried(id, false);
        if (this.repos.sessions.get(id)?.credits_centavos != null) this.repos.sessions.setPaid(id, null);
        this.repos.audit.record({ actorUserId: null, action: 'sessions.credits_refunded', entityType: 'session', entityId: id });
      });
    }
  }

  /** Guests can pay their own session with credits in the app; mark those sessions paid here too (no staff tap). */
  private async pullCreditPayments(): Promise<void> {
    const access = this.delivery.access();
    if (!access || !this.onCreditPaid) return;
    const since = new Date(this.now().getTime() - 14 * 86_400_000).toISOString();
    const ids = this.repos.sessions.unpaidPassSessions(since, 100).map((r) => r.id);
    if (!ids.length) return;
    try {
      const { paid } = await this.delivery.cloud.creditsPaid(access.target, access.key, ids);
      for (const p of paid) if (ids.includes(p.sessionId) && p.centavos > 0) this.onCreditPaid(p.sessionId, p.centavos);
    } catch {
      // Offline or cloud busy: try again on the next round.
    }
  }

  private async upload(): Promise<void> {
    for (let round = 0; round < 20; round++) {
      const access = this.delivery.access();
      if (!access) return;
      const rows = this.repos.sessions.salesDue(this.now().toISOString(), BATCH);
      if (rows.length === 0) return;
      try {
        await this.delivery.cloud.uploadSales(access.target, access.key, rows.map(toRecord));
        for (const r of rows) this.repos.sessions.saleSynced(r.id, Number(r.sale_version ?? 0));
      } catch (e) {
        const err = e instanceof CloudError ? e : new CloudError('error', e instanceof Error ? e.message : String(e));
        const attempts = Math.max(...rows.map((r) => Number(r.sale_attempts ?? 0))) + 1;
        const minutes = Math.min(60, 2 ** Math.min(attempts, 6));
        this.repos.sessions.saleFailed(
          rows.map((r) => r.id),
          err.message,
          new Date(this.now().getTime() + minutes * 60_000).toISOString()
        );
        return;
      }
    }
  }
}

export function toRecord(r: SessionRow): SaleRecord {
  return {
    sessionId: r.id,
    shortCode: r.short_code,
    mode: r.mode,
    eventName: r.mode === 'event' ? r.event_name ?? null : null,
    locationName: r.location_name || null,
    productName: r.product_name ?? null,
    copies: r.product_copies == null ? null : Number(r.product_copies) * Number(r.quantity ?? 1),
    priceCentavos: r.price_centavos == null ? null : Number(r.price_centavos),
    startedAt: r.started_at,
    completedAt: r.completed_at,
    paidAt: r.paid_at ?? null,
    paymentMethod: r.credits_centavos != null && r.paid_at ? 'credits' : r.payment_method ?? null,
    passTokenHash: r.pass_token_hash ?? null
  };
}
