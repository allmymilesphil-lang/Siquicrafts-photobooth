import { createHash } from 'node:crypto';
import { parsePayCode } from '@shared/schemas/customerApp';
import type { CreditInfo, PaymentMethod } from '@shared/schemas/session';
import { AppError } from '@shared/util/result';
import { CloudError, type CreditAccountRef } from '../cloud/cloudClient';
import type { Actor, Repos } from './context';
import type { DeliveryService } from './deliveryService';
import type { SessionService } from './sessionService';

/**
 * Paying a booth session with SiquiCrafts credits: from the account behind the guest's Session Pass, or with the
 * personal pay QR the guest shows from the app (Profile > Pay at the booth; works 5 minutes, pays one session). Staff confirm it in the admin Sessions page; the cloud keeps the balance and charges a session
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

  /** The guest's account: their pay code if staff scanned one, else their Session Pass. Codes go to the cloud hashed. */
  private who(s: { pass_token_hash?: string | null }, payCode?: string): CreditAccountRef | null {
    if (payCode !== undefined) {
      const c = parsePayCode(payCode);
      if (!c) throw new AppError('VALIDATION', 'That is not a SiquiCrafts pay code. It has 8 letters and numbers.');
      return { payCodeHash: createHash('sha256').update(c).digest('hex') };
    }
    return s.pass_token_hash ? { passTokenHash: s.pass_token_hash } : null;
  }

  async balance(sessionId: string, payCode?: string): Promise<CreditInfo> {
    const s = this.session(sessionId);
    const price = s.price_centavos == null ? null : Number(s.price_centavos) / 100;
    const base = { name: null, balance: null, price };
    const who = this.who(s, payCode);
    if (!who) return { ...base, state: 'no_pass', message: 'The guest did not scan a Session Pass, so there is no account to take credits from.' };
    const a = this.delivery.access();
    if (!a) return { ...base, state: 'not_connected', message: 'Connect this booth to the SiquiCrafts cloud first (QR and Photo Delivery).' };
    try {
      const r = await this.delivery.cloud.creditBalance(a.target, a.key, who);
      return { state: 'ok', message: null, name: r.name, balance: Number(r.balance), price };
    } catch (e) {
      const err = e instanceof CloudError ? e : null;
      if (err?.code === 'no_account' || err?.code === 'code_used' || err?.code === 'code_expired') return { ...base, state: 'no_account', message: err.message };
      if (err?.code === 'offline') return { ...base, state: 'offline', message: err.message };
      return { ...base, state: 'error', message: e instanceof Error ? e.message : String(e) };
    }
  }

  async pay(sessionId: string, actor: Actor, payCode?: string): Promise<void> {
    const s = this.session(sessionId);
    if (s.status !== 'completed') throw new AppError('CONFLICT', 'Only finished sessions can be paid');
    if (Number(s.is_demo)) throw new AppError('CONFLICT', 'Demo sessions are not sales');
    const who = this.who(s, payCode);
    if (!who) throw new AppError('NOT_AVAILABLE', 'The guest did not scan a Session Pass. Scan their pay QR from the app instead.');
    const cents = Number(s.price_centavos ?? 0);
    if (!(cents > 0)) throw new AppError('NOT_AVAILABLE', 'This session has no price, so there is nothing to take from credits.');
    if (s.credits_centavos != null && s.paid_at) return;
    const a = this.delivery.access();
    if (!a) throw new AppError('NOT_AVAILABLE', 'Connect this booth to the SiquiCrafts cloud first (QR and Photo Delivery).');
    try {
      await this.delivery.cloud.spendCredits(a.target, a.key, { ...who, sessionId, shortCode: s.short_code, amountCentavos: cents });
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
