import type { SessionListFilter, SessionStatus } from '@shared/schemas/session';
import type { Db, SqlValue } from '../sqlite';

export interface SessionRow {
  id: string;
  short_code: string;
  booth_id: string;
  mode: 'tourist' | 'event';
  event_id: string | null;
  location_name: string;
  status: SessionStatus;
  session_config_json: string;
  started_at: string;
  completed_at: string | null;
  is_demo: number;
  template_id: string | null;
  template_version_id: string | null;
  photo_count: number;
  customization_json: string | null;
  retakes_used: number;
  photos_deleted_at: string | null;
  product_id: string | null;
  price_centavos: number | null;
  quantity: number;
  /** Set when the session came from a customer app Session Pass. */
  pass_token_hash?: string | null;
  /** Booth sales (migration 010). */
  paid_at?: string | null;
  payment_method?: 'cash' | 'gcash' | 'other' | null;
  credits_centavos?: number | null;
  paid_by?: string | null;
  /** Pay before the camera (migration 020). */
  pay_first: number;
  credits_tried: number;
  refund_due: number;
  sale_version?: number;
  sale_synced_version?: number;
  sale_attempts?: number;
  sale_error?: string | null;
  /** What the guest has chosen so far, saved while they decide (migration 018). */
  progress_json?: string | null;
  last_activity_at?: string | null;
  /** Joined columns */
  event_name?: string | null;
  template_name?: string | null;
  template_version?: number | null;
  final_file_id?: string | null;
  product_name?: string | null;
  product_copies?: number | null;
}

export interface SessionFileRow {
  id: string;
  session_id: string;
  kind: 'original' | 'final';
  capture_index: number;
  mime_type: string;
  bytes: number;
  width: number | null;
  height: number | null;
  sha256: string;
  storage_path: string;
  created_at: string;
}

const SELECT = `SELECT s.*, e.name AS event_name, t.name AS template_name, v.version AS template_version,
  (SELECT f.id FROM session_files f WHERE f.session_id = s.id AND f.kind = 'final') AS final_file_id,
  p.name AS product_name, p.copies AS product_copies
  FROM sessions s
  LEFT JOIN products p ON p.id = s.product_id
  LEFT JOIN events e ON e.id = s.event_id
  LEFT JOIN templates t ON t.id = s.template_id
  LEFT JOIN template_versions v ON v.id = s.template_version_id`;

export class SessionsRepo {
  constructor(private db: Db) {}

  insert(r: {
    id: string;
    shortCode: string;
    boothId: string;
    mode: 'tourist' | 'event';
    eventId: string | null;
    locationName: string;
    configJson: string;
    templateId: string;
    templateVersionId: string;
    photoCount: number;
    productId: string | null;
    priceCentavos: number | null;
    passTokenHash?: string | null;
    payFirst?: boolean;
    at: string;
  }): void {
    this.db.run(
      `INSERT INTO sessions (id, short_code, booth_id, mode, event_id, location_name, status, session_config_json, started_at,
         template_id, template_version_id, photo_count, product_id, price_centavos, pass_token_hash, last_activity_at, pay_first)
       VALUES (?, ?, ?, ?, ?, ?, 'in_progress', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [r.id, r.shortCode, r.boothId, r.mode, r.eventId, r.locationName, r.configJson, r.at, r.templateId, r.templateVersionId, r.photoCount, r.productId, r.priceCentavos, r.passTokenHash ?? null, r.at, r.payFirst ? 1 : 0]
    );
  }

  shortCodeTaken(code: string): boolean {
    return !!this.db.get('SELECT 1 FROM sessions WHERE short_code = ?', [code]);
  }

  get(id: string): SessionRow | undefined {
    return this.db.get<SessionRow>(`${SELECT} WHERE s.id = ?`, [id]);
  }

  list(f: SessionListFilter): { rows: SessionRow[]; total: number } {
    const where: string[] = [];
    const params: SqlValue[] = [];
    if (f.status !== 'all') {
      where.push('s.status = ?');
      params.push(f.status);
    }
    if (f.eventId === 'tourist') where.push("s.mode = 'tourist'");
    else if (f.eventId !== 'all') {
      where.push('s.event_id = ?');
      params.push(f.eventId);
    }
    if (f.search) {
      where.push('s.short_code LIKE ?');
      params.push(`%${f.search.toUpperCase().replace(/[%_]/g, '')}%`);
    }
    if (f.withPhotos) where.push("s.photos_deleted_at IS NULL AND EXISTS (SELECT 1 FROM session_files f WHERE f.session_id = s.id AND f.kind = 'final')");
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = Number(this.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM sessions s ${w}`, params)?.n ?? 0);
    const rows = this.db.all<SessionRow>(`${SELECT} ${w} ORDER BY s.started_at DESC LIMIT ? OFFSET ?`, [...params, f.limit, f.offset]);
    return { rows, total };
  }

  setStatus(id: string, status: SessionStatus, completedAt: string | null): void {
    this.db.run('UPDATE sessions SET status = ?, completed_at = ? WHERE id = ?', [status, completedAt, id]);
  }

  /** Another design for a session in progress. */
  changeDesign(id: string, r: { templateId: string; templateVersionId: string; configJson: string }): void {
    this.db.run('UPDATE sessions SET template_id = ?, template_version_id = ?, session_config_json = ? WHERE id = ?', [r.templateId, r.templateVersionId, r.configJson, id]);
  }

  setQuantity(id: string, quantity: number): void {
    this.db.run('UPDATE sessions SET price_centavos = price_centavos / quantity * ?, quantity = ? WHERE id = ?', [quantity, quantity, id]);
  }

  setCreditsTried(id: string, tried: boolean): void {
    this.db.run('UPDATE sessions SET credits_tried = ? WHERE id = ?', [tried ? 1 : 0, id]);
  }

  setRefundDue(id: string, due: boolean): void {
    this.db.run('UPDATE sessions SET refund_due = ? WHERE id = ?', [due ? 1 : 0, id]);
  }

  /** Sessions whose credits, if any were taken, must go back to the guest. */
  refundsDue(limit: number): string[] {
    return this.db.all<{ id: string }>('SELECT id FROM sessions WHERE refund_due = 1 ORDER BY started_at LIMIT ?', [limit]).map((r) => r.id);
  }

  complete(id: string, customizationJson: string, at: string): void {
    this.db.run(
      `UPDATE sessions SET status = 'completed', completed_at = ?, customization_json = ?, progress_json = NULL,
         sale_version = sale_version + CASE WHEN is_demo = 0 THEN 1 ELSE 0 END, sale_next_attempt_at = NULL, sale_attempts = 0
       WHERE id = ?`,
      [at, customizationJson, id]
    );
  }

  /* ---------- Booth sales ---------- */

  setPaid(id: string, paid: { at: string; method: 'cash' | 'gcash' | 'other'; by: string | null; creditsCentavos?: number | null } | null): void {
    this.db.run(
      `UPDATE sessions SET paid_at = ?, payment_method = ?, paid_by = ?, credits_centavos = ?,
         sale_version = sale_version + CASE WHEN is_demo = 0 THEN 1 ELSE 0 END, sale_next_attempt_at = NULL, sale_attempts = 0
       WHERE id = ?`,
      [paid?.at ?? null, paid?.method ?? null, paid?.by ?? null, paid?.creditsCentavos ?? null, id]
    );
  }

  /** Completed, non-demo sessions whose latest sales record has not reached the cloud yet. */
  salesDue(now: string, limit: number): SessionRow[] {
    return this.db.all<SessionRow>(
      `${SELECT} WHERE s.status = 'completed' AND s.is_demo = 0 AND s.sale_version > s.sale_synced_version
         AND (s.sale_next_attempt_at IS NULL OR s.sale_next_attempt_at <= ?)
       ORDER BY s.completed_at LIMIT ?`,
      [now, limit]
    );
  }

  /** Marks the sent version as synced (a newer change made meanwhile stays due). */
  saleSynced(id: string, version: number): void {
    this.db.run(
      'UPDATE sessions SET sale_synced_version = MAX(sale_synced_version, ?), sale_error = NULL, sale_attempts = 0, sale_next_attempt_at = NULL WHERE id = ?',
      [version, id]
    );
  }

  saleFailed(ids: string[], error: string, nextAttemptAt: string): void {
    for (const id of ids) {
      this.db.run('UPDATE sessions SET sale_error = ?, sale_attempts = sale_attempts + 1, sale_next_attempt_at = ? WHERE id = ?', [error, nextAttemptAt, id]);
    }
  }

  /** Finished sessions with a Session Pass, not marked paid yet: the guest may have paid them in the app. */
  unpaidPassSessions(since: string, limit: number): { id: string }[] {
    return this.db.all<{ id: string }>(
      `SELECT id FROM sessions WHERE status = 'completed' AND is_demo = 0 AND pass_token_hash IS NOT NULL AND paid_at IS NULL
         AND completed_at >= ? ORDER BY completed_at DESC LIMIT ?`,
      [since, limit]
    );
  }

  salesWaiting(): number {
    return Number(
      this.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE status = 'completed' AND is_demo = 0 AND sale_version > sale_synced_version")?.n ?? 0
    );
  }

  incrementRetakes(id: string): void {
    this.db.run('UPDATE sessions SET retakes_used = retakes_used + 1 WHERE id = ?', [id]);
  }

  markPhotosDeleted(id: string, at: string): void {
    this.db.run('UPDATE sessions SET photos_deleted_at = ?, progress_json = NULL WHERE id = ?', [at, id]);
  }

  /* ---- files ---- */
  files(sessionId: string): SessionFileRow[] {
    return this.db.all<SessionFileRow>('SELECT * FROM session_files WHERE session_id = ? ORDER BY kind, capture_index', [sessionId]);
  }

  file(id: string): SessionFileRow | undefined {
    return this.db.get<SessionFileRow>('SELECT * FROM session_files WHERE id = ?', [id]);
  }

  fileAt(sessionId: string, kind: 'original' | 'final', captureIndex: number): SessionFileRow | undefined {
    return this.db.get<SessionFileRow>('SELECT * FROM session_files WHERE session_id = ? AND kind = ? AND capture_index = ?', [
      sessionId,
      kind,
      captureIndex
    ]);
  }

  insertFile(f: SessionFileRow): void {
    this.db.run(
      `INSERT INTO session_files (id, session_id, kind, capture_index, mime_type, bytes, width, height, sha256, storage_path, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [f.id, f.session_id, f.kind, f.capture_index, f.mime_type, f.bytes, f.width, f.height, f.sha256, f.storage_path, f.created_at]
    );
  }

  deleteFile(id: string): void {
    this.db.run('DELETE FROM session_files WHERE id = ?', [id]);
  }

  deleteFiles(sessionId: string): void {
    this.db.run('DELETE FROM session_files WHERE session_id = ?', [sessionId]);
  }

  /** Completed sessions older than the cutoff whose photos are still on disk. */
  expiredCompleted(cutoff: string): string[] {
    return this.db
      .all<{ id: string }>("SELECT id FROM sessions WHERE status = 'completed' AND completed_at < ? AND photos_deleted_at IS NULL", [cutoff])
      .map((r) => r.id);
  }

  saveProgress(id: string, json: string, at: string): void {
    this.db.run('UPDATE sessions SET progress_json = ?, last_activity_at = ? WHERE id = ?', [json, at, id]);
  }

  touch(id: string, at: string): void {
    this.db.run('UPDATE sessions SET last_activity_at = ? WHERE id = ?', [at, id]);
  }

  /** The latest unfinished session with at least one photo, active since the cutoff, for the mode the booth is in. */
  interrupted(mode: 'tourist' | 'event', eventId: string | null, since: string): SessionRow | undefined {
    return this.db.get<SessionRow>(
      `${SELECT} WHERE s.status = 'in_progress' AND s.mode = ? AND s.event_id IS ? AND s.last_activity_at >= ?
         AND ((s.pay_first = 1 AND s.paid_at IS NOT NULL) OR EXISTS (SELECT 1 FROM session_files f WHERE f.session_id = s.id AND f.kind = 'original'))
       ORDER BY (s.pay_first = 1 AND s.paid_at IS NOT NULL) DESC, s.last_activity_at DESC LIMIT 1`,
      [mode, eventId, since]
    );
  }

  /** Unfinished sessions nobody has touched since the cutoff. */
  staleInProgress(cutoff: string): string[] {
    return this.db.all<{ id: string }>("SELECT id FROM sessions WHERE status = 'in_progress' AND COALESCE(last_activity_at, started_at) < ?", [cutoff]).map((r) => r.id);
  }
}
