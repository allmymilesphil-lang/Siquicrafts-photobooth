import type { Db } from '../sqlite';

export interface DesignRow {
  id: string;
  event_id: string;
  template_id: string;
  version_id: string;
  layout_id: string;
  theme_id: string | null;
  look_json: string | null;
  options_json: string;
  sort_order: number;
}

export class EventDesignsRepo {
  constructor(private db: Db) {}

  list(eventId: string): DesignRow[] {
    return this.db.all<DesignRow>('SELECT * FROM event_designs WHERE event_id = ? ORDER BY sort_order, created_at', [eventId]);
  }
  get(id: string): DesignRow | undefined {
    return this.db.get<DesignRow>('SELECT * FROM event_designs WHERE id = ?', [id]);
  }
  layoutOf(templateId: string): string | undefined {
    return this.db.get<{ layout_id: string }>('SELECT layout_id FROM event_designs WHERE template_id = ?', [templateId])?.layout_id;
  }
  /** Template ids that belong to event designs, with the event that owns each. */
  owners(): Map<string, string> {
    return new Map(this.db.all<{ template_id: string; event_id: string }>('SELECT template_id, event_id FROM event_designs').map((r) => [r.template_id, r.event_id]));
  }
  insert(d: Omit<DesignRow, 'sort_order'>, at: string): void {
    this.db.run(
      `INSERT INTO event_designs (id, event_id, template_id, version_id, layout_id, theme_id, look_json, options_json, sort_order, created_at, updated_at)
       VALUES (:id, :event_id, :template_id, :version_id, :layout_id, :theme_id, :look_json, :options_json,
         (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM event_designs WHERE event_id = :event_id), :at, :at)`,
      { ...pick(d), event_id: d.event_id, template_id: d.template_id, at }
    );
  }
  update(d: Pick<DesignRow, 'id' | 'version_id' | 'layout_id' | 'theme_id' | 'look_json' | 'options_json'>, at: string): void {
    this.db.run(
      `UPDATE event_designs SET version_id=:version_id, layout_id=:layout_id, theme_id=:theme_id, look_json=:look_json, options_json=:options_json, updated_at=:at WHERE id=:id`,
      { ...pick(d), at }
    );
  }
  delete(id: string): void {
    this.db.run('DELETE FROM event_designs WHERE id = ?', [id]);
  }
}

const pick = (d: Pick<DesignRow, 'id' | 'version_id' | 'layout_id' | 'theme_id' | 'look_json' | 'options_json'>) => ({
  id: d.id,
  version_id: d.version_id,
  layout_id: d.layout_id,
  theme_id: d.theme_id,
  look_json: d.look_json,
  options_json: d.options_json
});
