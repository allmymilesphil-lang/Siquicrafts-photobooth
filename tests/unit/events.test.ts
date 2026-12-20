import { describe, expect, it } from 'vitest';
import { eventInput, setupOwner, testContainer } from './helpers';

const actor = { userId: null };

describe('event management', () => {
  it('creates, edits, lists and searches events', () => {
    const c = testContainer();
    const e = c.events.create(eventInput(c), actor);
    expect(e.status).toBe('draft');
    expect(e.sessionConfig.photosPerSession).toBe(4);
    const updated = c.events.update(e.id, { ...eventInput(c), location: 'Coco Grove, San Juan' }, actor);
    expect(updated.location).toBe('Coco Grove, San Juan');
    expect(c.events.list({ status: 'all', search: 'coco' })).toHaveLength(1);
    expect(c.events.list({ status: 'all', search: '100%' })).toHaveLength(0);
    expect(c.events.list({ status: 'active', search: '' })).toHaveLength(0);
  });

  it('rejects invalid input with field messages', () => {
    const c = testContainer();
    try {
      c.events.create({ ...eventInput(c), name: '', eventDate: 'tomorrow' }, actor);
      expect.fail('should throw');
    } catch (e) {
      const err = e as { code: string; fields: Record<string, string> };
      expect(err.code).toBe('VALIDATION');
      expect(err.fields.name).toBeTruthy();
      expect(err.fields.eventDate).toBeTruthy();
    }
  });

  it('duplicates with a unique name as a draft', () => {
    const c = testContainer();
    const e = c.events.create(eventInput(c), actor);
    c.events.setStatus(e.id, 'active', actor);
    const d1 = c.events.duplicate(e.id, actor);
    const d2 = c.events.duplicate(e.id, actor);
    expect(d1.name).toBe(`${e.name} (copy)`);
    expect(d2.name).toBe(`${e.name} (copy 2)`);
    expect(d1.status).toBe('draft');
    expect(d1.branding).toEqual(e.branding);
  });

  it('blocks editing archived events until restored', () => {
    const c = testContainer();
    const e = c.events.create(eventInput(c), actor);
    c.events.setStatus(e.id, 'archived', actor);
    expect(c.events.get(e.id).archivedAt).not.toBeNull();
    expect(() => c.events.update(e.id, eventInput(c), actor)).toThrow(/Restore/);
    c.events.setStatus(e.id, 'draft', actor);
    expect(c.events.get(e.id).archivedAt).toBeNull();
  });
});

describe('operating modes', () => {
  it('switches between Tourist and Event Mode with guards', () => {
    const c = testContainer();
    setupOwner(c);
    const e = c.events.create(eventInput(c), actor);
    expect(() => c.mode.set({ mode: 'event', eventId: e.id }, actor)).toThrow(/Activate/);
    c.events.setStatus(e.id, 'active', actor);
    const s = c.mode.set({ mode: 'event', eventId: e.id }, actor);
    expect(s).toMatchObject({ mode: 'event', activeEventId: e.id, activeEventName: e.name });
    expect(c.events.list({ status: 'all', search: '' })[0]?.isLive).toBe(true);
    expect(c.kiosk.config()).toMatchObject({ mode: 'event', eventName: e.name, welcomeTitle: e.branding.welcomeTitle });
    expect(c.mode.set({ mode: 'tourist' }, actor).mode).toBe('tourist');
    expect(c.kiosk.config().mode).toBe('tourist');
  });

  it('returns to Tourist Mode when the live event is deactivated', () => {
    const c = testContainer();
    const e = c.events.create(eventInput(c), actor);
    c.events.setStatus(e.id, 'active', actor);
    c.mode.set({ mode: 'event', eventId: e.id }, actor);
    c.events.setStatus(e.id, 'draft', actor);
    expect(c.mode.get()).toMatchObject({ mode: 'tourist', activeEventId: null });
  });
});
