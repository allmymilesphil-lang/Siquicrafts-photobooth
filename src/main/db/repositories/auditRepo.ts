import type { Db } from '../sqlite';

export class AuditRepo {
  constructor(private db: Db) {}

  record(entry: { actorUserId: string | null; action: string; entityType?: string; entityId?: string; details?: unknown }): void {
    this.db.run(
      'INSERT INTO audit_log (at, actor_user_id, action, entity_type, entity_id, details_json) VALUES (?, ?, ?, ?, ?, ?)',
      [
        new Date().toISOString(),
        entry.actorUserId,
        entry.action,
        entry.entityType ?? null,
        entry.entityId ?? null,
        entry.details === undefined ? null : JSON.stringify(entry.details)
      ]
    );
  }

  recent(limit = 50): Array<{ at: string; action: string; entity_type: string | null; entity_id: string | null }> {
    return this.db.all('SELECT at, action, entity_type, entity_id FROM audit_log ORDER BY id DESC LIMIT ?', [limit]);
  }
}
