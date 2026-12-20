import type { Db } from '../sqlite';

export interface DeliveryRow {
  session_id: string; token: string; token_hash: string; share_path: string | null; share_bytes: number | null;
  expires_at: string; status: string; attempts: number; next_attempt_at: string | null; last_error: string | null;
  uploaded_at: string | null; created_at: string; updated_at: string; short_code: string; pass_token_hash: string | null;
}
export interface CloudLinkRow {
  cloud_booth_id: string; booth_name: string; key_cipher: string; connected_by: string | null; connected_at: string;
  used_bytes: number | null; cap_bytes: number | null; usage_checked_at: string | null; last_contact_at: string | null; last_error: string | null;
}

export class DeliveryRepo {
  constructor(private db: Db) {}

  private SELECT = 'SELECT d.*, s.short_code, s.pass_token_hash FROM deliveries d JOIN sessions s ON s.id = d.session_id';

  get(sessionId: string): DeliveryRow | undefined {
    return this.db.get<DeliveryRow>(`${this.SELECT} WHERE d.session_id = ?`, [sessionId]);
  }
  recent(limit: number): DeliveryRow[] {
    return this.db.all<DeliveryRow>(`${this.SELECT} ORDER BY d.created_at DESC LIMIT ?`, [limit]);
  }
  insert(r: { sessionId: string; token: string; tokenHash: string; sharePath: string; shareBytes: number; expiresAt: string; at: string }) {
    this.db.run(
      `INSERT INTO deliveries (session_id, token, token_hash, share_path, share_bytes, expires_at, status, next_attempt_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'waiting', ?, ?, ?)`,
      [r.sessionId, r.token, r.tokenHash, r.sharePath, r.shareBytes, r.expiresAt, r.at, r.at, r.at]
    );
  }
  /** Next item due for the worker: an upload or a removal. */
  nextDue(now: string): DeliveryRow | undefined {
    return this.db.get<DeliveryRow>(
      `${this.SELECT} WHERE d.status IN ('waiting','failed','revoke') AND (d.next_attempt_at IS NULL OR d.next_attempt_at <= ?)
       ORDER BY CASE d.status WHEN 'revoke' THEN 0 ELSE 1 END, d.created_at LIMIT 1`,
      [now]
    );
  }
  setStatus(sessionId: string, status: string, f: { error?: string | null; nextAttemptAt?: string | null; uploadedAt?: string; incAttempt?: boolean; at: string }) {
    this.db.run(
      `UPDATE deliveries SET status = ?, last_error = ?, next_attempt_at = ?, updated_at = ?
         ${f.uploadedAt ? ', uploaded_at = ?' : ''}${f.incAttempt ? ', attempts = attempts + 1' : ''} WHERE session_id = ?`,
      [status, f.error ?? null, f.nextAttemptAt ?? null, f.at, ...(f.uploadedAt ? [f.uploadedAt] : []), sessionId]
    );
  }
  resetForRetry(sessionId: string, at: string) {
    this.db.run("UPDATE deliveries SET status = 'waiting', attempts = 0, next_attempt_at = ?, last_error = NULL, updated_at = ? WHERE session_id = ?", [at, at, sessionId]);
  }
  clearShare(sessionId: string) {
    this.db.run('UPDATE deliveries SET share_path = NULL WHERE session_id = ?', [sessionId]);
  }
  counts(): { waiting: number; uploaded: number; failed: number } {
    const rows = this.db.all<{ status: string; n: number }>("SELECT status, COUNT(*) AS n FROM deliveries WHERE status IN ('waiting','uploaded','failed') GROUP BY status");
    const get = (s: string) => Number(rows.find((r) => r.status === s)?.n ?? 0);
    return { waiting: get('waiting'), uploaded: get('uploaded'), failed: get('failed') };
  }
  /** Links past their expiry that were never uploaded: nothing to upload any more. */
  expireOld(now: string) {
    this.db.run("UPDATE deliveries SET status = 'expired', share_path = NULL, updated_at = ? WHERE status IN ('waiting','failed') AND expires_at < ?", [now, now]);
    this.db.run("UPDATE deliveries SET status = 'expired', updated_at = ? WHERE status = 'uploaded' AND expires_at < ?", [now, now]);
  }

  link(): CloudLinkRow | undefined {
    return this.db.get<CloudLinkRow>('SELECT * FROM cloud_link WHERE id = 1');
  }
  saveLink(r: { cloudBoothId: string; boothName: string; keyCipher: string; connectedBy: string | null; at: string }) {
    this.db.run('DELETE FROM cloud_link');
    this.db.run(
      'INSERT INTO cloud_link (id, cloud_booth_id, booth_name, key_cipher, connected_by, connected_at) VALUES (1, ?, ?, ?, ?, ?)',
      [r.cloudBoothId, r.boothName, r.keyCipher, r.connectedBy, r.at]
    );
  }
  deleteLink() {
    this.db.run('DELETE FROM cloud_link');
  }
  noteContact(at: string, error: string | null, usage?: { used: number; cap: number }) {
    if (usage) {
      this.db.run('UPDATE cloud_link SET last_contact_at = ?, last_error = ?, used_bytes = ?, cap_bytes = ?, usage_checked_at = ? WHERE id = 1', [at, error, usage.used, usage.cap, at]);
    } else if (error) {
      this.db.run('UPDATE cloud_link SET last_error = ? WHERE id = 1', [error]);
    } else {
      this.db.run('UPDATE cloud_link SET last_contact_at = ?, last_error = NULL WHERE id = 1', [at]);
    }
  }
}
