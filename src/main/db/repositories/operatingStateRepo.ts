import type { OperatingMode } from '@shared/schemas/booth';
import type { Db } from '../sqlite';

export class OperatingStateRepo {
  constructor(private db: Db) {}

  get(): { mode: OperatingMode; activeEventId: string | null; changedAt: string | null } {
    const r = this.db.get<{ mode: OperatingMode; active_event_id: string | null; changed_at: string | null }>(
      'SELECT mode, active_event_id, changed_at FROM operating_state WHERE singleton = 1'
    );
    return { mode: r?.mode ?? 'tourist', activeEventId: r?.active_event_id ?? null, changedAt: r?.changed_at ?? null };
  }

  set(mode: OperatingMode, activeEventId: string | null, by: string | null, at: string): void {
    this.db.run('UPDATE operating_state SET mode = ?, active_event_id = ?, changed_at = ?, changed_by = ? WHERE singleton = 1', [
      mode,
      activeEventId,
      at,
      by
    ]);
  }
}
