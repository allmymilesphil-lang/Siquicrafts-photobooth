import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { manilaDate, manilaDayRange } from '../../src/shared/util/time';
import { formatPeso } from '../../src/shared/util/money';
import { DEFAULT_SETTINGS } from '../../src/shared/schemas/settings';
import { testContainer } from './helpers';

describe('settings', () => {
  it('returns defaults and validates updates', () => {
    const c = testContainer();
    expect(c.settings.getAll()).toEqual(DEFAULT_SETTINGS);
    c.settings.update('kiosk', { ...DEFAULT_SETTINGS.kiosk, inactivityTimeoutSeconds: 90 }, { userId: null });
    expect(c.settings.get('kiosk').inactivityTimeoutSeconds).toBe(90);
    expect(() => c.settings.update('kiosk', { ...DEFAULT_SETTINGS.kiosk, inactivityTimeoutSeconds: 2 }, { userId: null })).toThrow();
    expect(() =>
      c.settings.update('touristMode', { ...DEFAULT_SETTINGS.touristMode, primaryColor: 'teal' }, { userId: null })
    ).toThrow();
  });
});

describe('Manila time and pesos', () => {
  it('uses UTC+8 day boundaries', () => {
    expect(manilaDate('2026-12-20T15:59:59Z')).toBe('2026-12-20');
    expect(manilaDate('2026-12-20T16:00:00Z')).toBe('2026-12-21');
    expect(manilaDayRange('2026-12-21')).toEqual({ start: '2026-12-20T16:00:00.000Z', end: '2026-12-21T16:00:00.000Z' });
  });
  it('formats pesos from centavos', () => {
    expect(formatPeso(15000)).toBe('₱150.00');
  });
});

describe('overview', () => {
  it('reports only real data', () => {
    const c = testContainer({ kioskOpen: true });
    let o = c.overview.get();
    expect(o.today.completedSessions).toBe(0);
    expect(o.kioskOpen).toBe(true);
    expect(o.camera.state).toBe('not_configured');
    expect(o.printer.state).toBe('not_configured');

    const now = new Date().toISOString();
    c.db.run(
      `INSERT INTO sessions (id, short_code, booth_id, mode, status, session_config_json, started_at, completed_at, is_demo)
       VALUES (?, 'TEST01', ?, 'tourist', 'completed', '{}', ?, ?, 1)`,
      [randomUUID(), c.boothId, now, now]
    );
    c.db.run(`INSERT INTO print_jobs (id, status, created_at, updated_at) VALUES (?, 'failed', ?, ?)`, [randomUUID(), now, now]);
    o = c.overview.get();
    expect(o.today.completedSessions).toBe(1);
    expect(o.today.printJobs).toMatchObject({ total: 1, failed: 1 });
    expect(o.recentSessions[0]?.shortCode).toBe('TEST01');
  });
});
