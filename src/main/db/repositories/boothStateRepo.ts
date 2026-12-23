import type { Db } from '../sqlite';

/** Small facts about this booth that are not settings, stored as JSON by key. */
export class BoothStateRepo {
  constructor(private db: Db) {}

  get<T>(key: string): T | null {
    const r = this.db.get<{ value_json: string }>('SELECT value_json FROM booth_state WHERE key = ?', [key]);
    return r ? (JSON.parse(r.value_json) as T) : null;
  }

  set(key: string, value: unknown): void {
    this.db.run(
      'INSERT INTO booth_state (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
      [key, JSON.stringify(value), new Date().toISOString()]
    );
  }

  remove(key: string): void {
    this.db.run('DELETE FROM booth_state WHERE key = ?', [key]);
  }
}
