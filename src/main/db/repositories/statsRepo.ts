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

  /** Sessions and prints of one event, without demo sessions. Test prints belong to no session, so they never count. */
  eventTotals(eventId: string) {
    const byStatus = Object.fromEntries(
      this.db
        .all<{ status: string; n: number }>('SELECT status, COUNT(*) AS n FROM sessions WHERE event_id = ? AND is_demo = 0 GROUP BY status', [eventId])
        .map((r) => [r.status, Number(r.n)])
    ) as Record<string, number | undefined>;
    const p = this.db.get<{ copies: number; sheets: number; waiting: number; failed: number }>(
      `SELECT COALESCE(SUM(CASE WHEN j.status = 'completed' THEN j.copies END), 0) AS copies,
         COALESCE(SUM(CASE WHEN j.status = 'completed' THEN j.sheets END), 0) AS sheets,
         COALESCE(SUM(j.status IN ('pending', 'processing')), 0) AS waiting,
         COALESCE(SUM(j.status = 'failed'), 0) AS failed
       FROM print_jobs j JOIN sessions s ON s.id = j.session_id WHERE s.event_id = ? AND s.is_demo = 0`,
      [eventId]
    )!;
    const notPrinted = this.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM sessions s WHERE s.event_id = ? AND s.is_demo = 0 AND s.status = 'completed' AND s.photos_deleted_at IS NULL
         AND s.id NOT IN (SELECT session_id FROM print_jobs WHERE session_id IS NOT NULL AND status <> 'cancelled')`,
      [eventId]
    )!;
    return { byStatus, copies: Number(p.copies), sheets: Number(p.sheets), waiting: Number(p.waiting), failed: Number(p.failed), notPrinted: Number(notPrinted.n) };
  }

  /** Completed sessions and sent prints of one event, per design version. */
  eventDesignUse(eventId: string) {
    return this.db.all<{ version_id: string | null; template_name: string | null; sessions: number; prints: number }>(
      `SELECT s.template_version_id AS version_id, t.name AS template_name, COUNT(*) AS sessions,
         COALESCE(SUM(p.copies), 0) AS prints
       FROM sessions s LEFT JOIN templates t ON t.id = s.template_id
       LEFT JOIN (SELECT session_id, SUM(copies) AS copies FROM print_jobs WHERE status = 'completed' AND session_id IS NOT NULL GROUP BY session_id) p ON p.session_id = s.id
       WHERE s.event_id = ? AND s.is_demo = 0 AND s.status = 'completed' GROUP BY s.template_version_id, t.name`,
      [eventId]
    );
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
