import type { CreditInfo, PaymentMethod } from '@shared/schemas/session';
import { AppError } from '@shared/util/result';
import { CloudError } from '../cloud/cloudClient';
import type { Actor, Repos } from './context';
import type { DeliveryService } from './deliveryService';
import type { SessionService } from './sessionService';

/**
 * Paying a booth session with SiquiCrafts credits. Only for a guest who scanned their Session Pass (the pass is linked
 * to their account). Staff confirm it in the admin Sessions page; the cloud keeps the balance and charges a session
 * only once. Changing the payment afterwards gives the credits back first.
 */
export class BoothCreditsService {
  constructor(
    private repos: Repos,
    private delivery: DeliveryService,
    private sessions: SessionService
  ) {}

  private session(id: string) {
    const s = this.repos.sessions.get(id);
    if (!s) throw new AppError('NOT_FOUND', 'Session not found');
    return s;
  }

  async balance(sessionId: string): Promise<CreditInfo> {
    const s = this.session(sessionId);
    const price = s.price_centavos == null ? null : Number(s.price_centavos) / 100;
    const base = { name: null, balance: null, price };
    if (!s.pass_token_hash) return { ...base, state: 'no_pass', message: 'The guest did not scan a Session Pass, so there is no account to take credits from.' };
    const a = this.delivery.access();
    if (!a) return { ...base, state: 'not_connected', message: 'Connect this booth to the SiquiCrafts cloud first (QR and Photo Delivery).' };
    try {
      const r = await this.delivery.cloud.creditBalance(a.target, a.key, s.pass_token_hash);
      return { state: 'ok', message: null, name: r.name, balance: Number(r.balance), price };
    } catch (e) {
      const err = e instanceof CloudError ? e : null;
      if (err?.code === 'no_account') return { ...base, state: 'no_account', message: err.message };
      if (err?.code === 'offline') return { ...base, state: 'offline', message: err.message };
      return { ...base, state: 'error', message: e instanceof Error ? e.message : String(e) };
    }
  }

  async pay(sessionId: string, actor: Actor): Promise<void> {
    const s = this.session(sessionId);
    if (s.status !== 'completed') throw new AppError('CONFLICT', 'Only finished sessions can be paid');
    if (Number(s.is_demo)) throw new AppError('CONFLICT', 'Demo sessions are not sales');
    if (!s.pass_token_hash) throw new AppError('NOT_AVAILABLE', 'The guest did not scan a Session Pass, so there is no account to take credits from.');
    const cents = Number(s.price_centavos ?? 0);
    if (!(cents > 0)) throw new AppError('NOT_AVAILABLE', 'This session has no price, so there is nothing to take from credits.');
    if (s.credits_centavos != null && s.paid_at) return;
    const a = this.delivery.access();
    if (!a) throw new AppError('NOT_AVAILABLE', 'Connect this booth to the SiquiCrafts cloud first (QR and Photo Delivery).');
    try {
      await this.delivery.cloud.spendCredits(a.target, a.key, { passTokenHash: s.pass_token_hash, sessionId, shortCode: s.short_code, amountCentavos: cents });
    } catch (e) {
      throw new AppError('NOT_AVAILABLE', e instanceof Error ? e.message : 'Could not use credits right now.');
    }
    this.sessions.markPaid(sessionId, 'other', actor, { centavos: cents });
  }

  /** Cash, GCash, other or not paid. A session paid with credits gets its credits back first. */
  async markPaid(sessionId: string, method: PaymentMethod | null, actor: Actor): Promise<void> {
    const s = this.session(sessionId);
    if (s.credits_centavos != null && s.paid_at) {
      const a = this.delivery.access();
      if (!a) throw new AppError('NOT_AVAILABLE', 'This session was paid with credits. Connect the booth to the cloud to give them back first.');
      try {
        await this.delivery.cloud.refundCredits(a.target, a.key, sessionId);
      } catch (e) {
        throw new AppError('NOT_AVAILABLE', e instanceof Error ? e.message : 'Could not give the credits back right now.');
      }
      this.repos.audit.record({ actorUserId: actor.userId, action: 'sessions.credits_refunded', entityType: 'session', entityId: sessionId });
    }
    this.sessions.markPaid(sessionId, method, actor);
  }
}
