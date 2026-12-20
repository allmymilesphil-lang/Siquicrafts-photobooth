import type { Db } from '../sqlite';

/** Read-only queries for the Overview. Everything is computed from stored rows; nothing is estimated. */
export class StatsRepo {
  constructor(private db: Db) {}

  completedSessionsBetween(start: string, end: string): number {
    return Number(
      this.db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM sessions WHERE status = 'completed' AND completed_at >= ? AND completed_at < ?",
        [start, end]
      )?.n ?? 0
    );
  }

  printJobsBetween(start: string, end: string): { total: number; completed: number; failed: number; pending: number } {
    const rows = this.db.all<{ status: string; n: number }>(
      'SELECT status, COUNT(*) AS n FROM print_jobs WHERE created_at >= ? AND created_at < ? GROUP BY status',
      [start, end]
    );
    const by = Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
    const total = rows.reduce((a, r) => a + Number(r.n), 0);
    return {
      total,
      completed: by.completed ?? 0,
      failed: by.failed ?? 0,
      pending: (by.pending ?? 0) + (by.processing ?? 0)
    };
  }

  recentSessions(limit: number) {
    return this.db
      .all<{
        id: string;
        short_code: string;
        status: string;
        mode: 'tourist' | 'event';
        event_name: string | null;
        started_at: string;
        completed_at: string | null;
      }>(
        `SELECT s.id, s.short_code, s.status, s.mode, e.name AS event_name, s.started_at, s.completed_at
         FROM sessions s LEFT JOIN events e ON e.id = s.event_id ORDER BY s.started_at DESC LIMIT ?`,
        [limit]
      )
      .map((r) => ({
        id: r.id,
        shortCode: r.short_code,
        status: r.status,
        mode: r.mode,
        eventName: r.event_name,
        startedAt: r.started_at,
        completedAt: r.completed_at
      }));
  }
}
