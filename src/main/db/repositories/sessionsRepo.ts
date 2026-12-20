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
  /** Set when the session came from a customer app Session Pass. */
  pass_token_hash?: string | null;
  /** Joined columns */
  event_name?: string | null;
  template_name?: string | null;
  template_version?: number | null;
  final_file_id?: string | null;
  product_name?: string | null;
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
  p.name AS product_name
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
    at: string;
  }): void {
    this.db.run(
      `INSERT INTO sessions (id, short_code, booth_id, mode, event_id, location_name, status, session_config_json, started_at,
         template_id, template_version_id, photo_count, product_id, price_centavos, pass_token_hash)
       VALUES (?, ?, ?, ?, ?, ?, 'in_progress', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [r.id, r.shortCode, r.boothId, r.mode, r.eventId, r.locationName, r.configJson, r.at, r.templateId, r.templateVersionId, r.photoCount, r.productId, r.priceCentavos, r.passTokenHash ?? null]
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

  complete(id: string, customizationJson: string, at: string): void {
    this.db.run("UPDATE sessions SET status = 'completed', completed_at = ?, customization_json = ? WHERE id = ?", [at, customizationJson, id]);
  }

  incrementRetakes(id: string): void {
    this.db.run('UPDATE sessions SET retakes_used = retakes_used + 1 WHERE id = ?', [id]);
  }

  markPhotosDeleted(id: string, at: string): void {
    this.db.run('UPDATE sessions SET photos_deleted_at = ? WHERE id = ?', [at, id]);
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

  /** Sessions left in progress (app closed or crashed mid-session) since before the cutoff. */
  staleInProgress(cutoff: string): string[] {
    return this.db.all<{ id: string }>("SELECT id FROM sessions WHERE status = 'in_progress' AND started_at < ?", [cutoff]).map((r) => r.id);
  }
}
