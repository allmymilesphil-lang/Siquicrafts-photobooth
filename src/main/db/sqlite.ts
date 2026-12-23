import { DatabaseSync } from 'node:sqlite';

/**
 * Thin wrapper around Node's built-in SQLite (node:sqlite, bundled with Electron's Node runtime).
 * Using the built-in driver avoids native module compilation on booth computers.
 * Everything else talks to the database through `Db`, so the driver can be swapped
 * (e.g. better-sqlite3) without touching repositories.
 */
export type SqlValue = string | number | null | bigint | Uint8Array;
export type Row = Record<string, SqlValue>;

export class Db {
  readonly raw: DatabaseSync;

  constructor(filename: string) {
    this.raw = new DatabaseSync(filename);
    this.raw.exec('PRAGMA foreign_keys = ON;');
    if (filename !== ':memory:') {
      this.raw.exec('PRAGMA journal_mode = WAL;');
      // FULL: a saved photo or sale survives a power cut (NORMAL may roll back the last commits). fullfsync makes macOS
      // flush the drive's own cache too; other systems ignore it.
      this.raw.exec('PRAGMA synchronous = FULL;');
      this.raw.exec('PRAGMA fullfsync = ON;');
    }
    this.raw.exec('PRAGMA busy_timeout = 5000;');
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  run(sql: string, params: Record<string, SqlValue> | SqlValue[] = []): { changes: number } {
    const stmt = this.raw.prepare(sql);
    const r = Array.isArray(params) ? stmt.run(...params) : stmt.run(params);
    return { changes: Number(r.changes) };
  }

  get<T = Row>(sql: string, params: Record<string, SqlValue> | SqlValue[] = []): T | undefined {
    const stmt = this.raw.prepare(sql);
    return (Array.isArray(params) ? stmt.get(...params) : stmt.get(params)) as T | undefined;
  }

  all<T = Row>(sql: string, params: Record<string, SqlValue> | SqlValue[] = []): T[] {
    const stmt = this.raw.prepare(sql);
    return (Array.isArray(params) ? stmt.all(...params) : stmt.all(params)) as T[];
  }

  private inTransaction = false;

  /** Runs fn inside a transaction; rolls back on any thrown error. Called inside another one, it joins it. */
  transaction<T>(fn: () => T): T {
    if (this.inTransaction) return fn();
    this.raw.exec('BEGIN IMMEDIATE');
    this.inTransaction = true;
    try {
      const result = fn();
      this.raw.exec('COMMIT');
      return result;
    } catch (err) {
      this.raw.exec('ROLLBACK');
      throw err;
    } finally {
      this.inTransaction = false;
    }
  }

  close(): void {
    this.raw.close();
  }
}
