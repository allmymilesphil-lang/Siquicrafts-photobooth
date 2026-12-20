import type { Db } from '../sqlite';

export class SettingsRepo {
  constructor(private db: Db) {}

  getRaw(section: string): unknown | undefined {
    const row = this.db.get<{ value_json: string }>('SELECT value_json FROM app_settings WHERE section = ?', [section]);
    if (!row) return undefined;
    try {
      return JSON.parse(row.value_json);
    } catch {
      return undefined;
    }
  }

  put(section: string, value: unknown, by: string | null, at: string): void {
    this.db.run(
      `INSERT INTO app_settings (section, value_json, updated_at, updated_by) VALUES (?, ?, ?, ?)
       ON CONFLICT(section) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      [section, JSON.stringify(value), at, by]
    );
  }
}
