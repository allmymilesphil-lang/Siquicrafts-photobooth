import { describe, expect, it } from 'vitest';
import { MIGRATIONS, runMigrations } from '../../src/main/db/migrations';
import { Db } from '../../src/main/db/sqlite';
import { OutboxRepo } from '../../src/main/db/repositories/outboxRepo';

describe('database migrations', () => {
  it('applies all migrations once and is idempotent', () => {
    const db = new Db(':memory:');
    const first = runMigrations(db);
    expect(first.applied).toEqual(MIGRATIONS.map((m) => m.version));
    const second = runMigrations(db);
    expect(second.applied).toEqual([]);
    expect(second.current).toBe(first.current);
  });

  it('starts in Tourist Mode and forbids Event Mode without an event', () => {
    const db = new Db(':memory:');
    runMigrations(db);
    expect(db.get<{ mode: string }>('SELECT mode FROM operating_state')?.mode).toBe('tourist');
    expect(() => db.run("UPDATE operating_state SET mode='event', active_event_id=NULL")).toThrow();
  });

  it('keeps one open outbox item per entity (duplicate prevention)', () => {
    const db = new Db(':memory:');
    runMigrations(db);
    const outbox = new OutboxRepo(db);
    outbox.enqueue('event', 'e1', 'upsert');
    outbox.enqueue('event', 'e1', 'upsert');
    outbox.enqueue('asset', 'a1', 'upload');
    expect(outbox.countOpen()).toBe(2);
    expect(outbox.countOpen('upload')).toBe(1);
  });
});
