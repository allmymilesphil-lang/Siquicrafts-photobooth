import { randomUUID } from 'node:crypto';
import type { Db } from '../sqlite';

/** Records that an entity changed and must reach the cloud. Idempotent while an item is still open. */
export class OutboxRepo {
  constructor(private db: Db) {}

  enqueue(entityType: string, entityId: string, operation: 'upsert' | 'delete' | 'upload'): void {
    const now = new Date().toISOString();
    this.db.run(
      `INSERT INTO sync_outbox (id, entity_type, entity_id, operation, status, created_at, updated_at, next_attempt_at)
       VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)
       ON CONFLICT (entity_type, entity_id, operation) WHERE status IN ('pending','in_flight')
       DO UPDATE SET updated_at = excluded.updated_at`,
      [randomUUID(), entityType, entityId, operation, now, now, now]
    );
  }

  countOpen(kind?: 'upload'): number {
    const row = kind
      ? this.db.get<{ n: number }>(
          "SELECT COUNT(*) AS n FROM sync_outbox WHERE status IN ('pending','in_flight','failed') AND operation = 'upload'"
        )
      : this.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sync_outbox WHERE status IN ('pending','in_flight','failed')");
    return Number(row?.n ?? 0);
  }
}
