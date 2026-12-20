import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContainer } from '../../src/main/services/container';
import type { EventInput } from '../../src/shared/schemas/event';

export function testContainer(opts: { kioskOpen?: boolean; secretBox?: Parameters<typeof createContainer>[0]['secretBox']; fetch?: Parameters<typeof createContainer>[0]['fetch'] } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'sqc-test-'));
  return createContainer({
    databaseFile: ':memory:',
    dataDir,
    isKioskOpen: () => !!opts.kioskOpen,
    connectivity: () => ({ online: false, checkedAt: new Date().toISOString(), method: 'test' }),
    secretBox: opts.secretBox,
    fetch: opts.fetch
  });
}

export function setupOwner(c: ReturnType<typeof testContainer>) {
  return c.auth.setup({
    displayName: 'Demo Owner',
    username: 'owner',
    password: 'correct-horse-battery',
    kioskExitPin: '2468',
    boothName: 'Demo Booth'
  });
}

export function eventInput(c: ReturnType<typeof testContainer>, overrides: Partial<EventInput> = {}): EventInput {
  const d = c.events.defaults();
  const { id: _i, status: _s, createdAt: _c, updatedAt: _u, archivedAt: _a, ...input } = d;
  return { ...input, name: 'Demo Wedding — Santos & Reyes', eventDate: '2027-02-14', ...overrides };
}
