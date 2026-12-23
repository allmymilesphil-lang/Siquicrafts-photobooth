import { describe, expect, it } from 'vitest';
import { EVENT_LAYOUTS, layoutIdOf } from '../../src/shared/eventLayouts';
import { DEFAULT_DESIGN_OPTIONS } from '../../src/shared/schemas/eventDesign';
import { composeDesign, formatForLayout } from '../../src/renderer/admin/events/composeDesign';
import { eventInput, setupOwner, testContainer } from './helpers';

const actor = { userId: null };
const png = (w: number, h: number) => {
  const b = Buffer.alloc(40);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b.toString('base64');
};
const jpeg = () => {
  const b = Buffer.alloc(64);
  b.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80]);
  return b.toString('base64');
};
const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
const LANDSCAPE = 'event-landscape-hero-2';
const PORTRAIT = 'event-portrait-hero-2';

async function setup() {
  const c = testContainer();
  setupOwner(c);
  const state = { fail: null as string | null };
  c.printing.attach(
    {
      list: async () => [{ name: 'Canon_SELPHY_CP1500', displayName: 'Canon SELPHY CP1500', description: '', isDefault: true, status: '' }],
      print: async () => {
        if (state.fail) throw new Error(state.fail);
      }
    },
    () => {}
  );
  const [printer] = await c.printing.addPrinter('Canon_SELPHY_CP1500', actor);
  const formats = c.templates.listFormats();
  c.printing.setRoutes('tourist', [{ formatId: formatForLayout(formats, LANDSCAPE)!.id, printerId: printer!.id }], actor);
  const save = (eventId: string, designId: string | null, layoutId: string) => {
    const layout = composeDesign(formatForLayout(formats, layoutId)!, layoutId, null, DEFAULT_DESIGN_OPTIONS, c.events.get(eventId), null);
    return c.eventDesigns.save(eventId, designId, { layoutId, themeId: null, look: null, options: DEFAULT_DESIGN_OPTIONS, layout, previewPng: `data:image/png;base64,${png(1, 1)}` }, actor);
  };
  const event = (name: string) => {
    const e = c.events.create(eventInput(c, { name }), actor);
    const design = save(e.id, null, LANDSCAPE);
    c.events.setStatus(e.id, 'active', actor);
    return { id: e.id, design };
  };
  const session = (e: { id: string; design: { templateId: string } }, finish = true, [w, h] = [1800, 1200]) => {
    c.mode.set({ mode: 'event', eventId: e.id }, actor);
    const s = c.sessions.start(e.design.templateId);
    if (finish) {
      for (const i of [1, 2, 3]) c.sessions.savePhoto(s.sessionId, i, jpeg());
      c.sessions.complete(s.sessionId, { customerName: '', personalMessage: '', color: null, filter: 'original', showDate: true } as never, png(w, h));
    }
    return s.sessionId;
  };
  return { c, state, save, event, session };
}

describe('event dashboard', () => {
  it('recognizes every layout by its photo spots', () => {
    const c = testContainer();
    setupOwner(c);
    const event = c.events.create(eventInput(c), actor);
    for (const { id } of EVENT_LAYOUTS) {
      const f = formatForLayout(c.templates.listFormats(), id)!;
      expect(layoutIdOf(composeDesign(f, id, null, DEFAULT_DESIGN_OPTIONS, event, null))).toBe(id);
    }
    expect(layoutIdOf({ widthPx: 1800, heightPx: 1200, layers: [] })).toBeNull();
  });

  it('counts sessions and prints of one event only', async () => {
    const { c, state, event, session } = await setup();
    const a = event('Event A');
    const b = event('Event B');
    const a1 = session(a);
    const a2 = session(a);
    session(a, false);
    const b1 = session(b);
    c.printing.printSession(a1, 'session', actor, 2);
    await flush();
    c.printing.printSession(a1, 'reprint', actor, 3);
    c.printing.printSession(b1, 'session', actor, 5);
    c.printing.printDesignTest(a.design.id, png(1800, 1200), actor);
    await flush();
    state.fail = 'Out of paper';
    const failed = c.printing.printSession(a1, 'reprint', actor, 1);
    await flush();

    const da = c.eventDashboard.get(a.id);
    expect(da.sessions).toEqual({ completed: 2, abandoned: 0, inProgress: 1 });
    expect(da.prints).toEqual({ copies: 5, sheets: 5, waiting: 0, failed: 1, notPrinted: 1 });
    expect(da.layouts).toEqual([{ name: 'Hero + Two', sessions: 2, prints: 5 }]);
    expect(da.event.isLive).toBe(false);
    const db = c.eventDashboard.get(b.id);
    expect([db.sessions.completed, db.prints.copies, db.prints.failed, db.event.isLive]).toEqual([1, 5, 0, true]);

    const jobs = (status: 'all' | 'waiting' | 'failed', limit = 50, offset = 0) => c.printing.jobsForEvent({ id: a.id, status, limit, offset });
    expect(jobs('all').total).toBe(3);
    expect(jobs('all').items.every((j) => j.sessionId === a1)).toBe(true);
    expect(jobs('all', 2, 2).items).toHaveLength(1);
    expect(jobs('failed').items.map((j) => j.id)).toEqual([failed.id]);
    expect(jobs('waiting').items).toEqual([]);
    expect(c.sessions.list({ status: 'completed', eventId: a.id, search: '', withPhotos: true, limit: 50, offset: 0 }).items.map((s) => s.id).sort()).toEqual([a1, a2].sort());

    state.fail = null;
    c.printing.retry(failed.id, actor);
    await flush();
    expect(c.eventDashboard.get(a.id).prints).toMatchObject({ copies: 6, failed: 0 });
    expect(() => c.eventDashboard.get('nope')).toThrow(/not found/);
  });

  it('keeps the layout that was really used after a design is changed', async () => {
    const { c, save, event, session } = await setup();
    const a = event('Event A');
    session(a);
    save(a.id, a.design.id, PORTRAIT);
    session(a, true, [1200, 1800]);
    expect(c.eventDashboard.get(a.id).layouts.map((l) => [l.name, l.sessions])).toEqual([['Hero + 2 portrait', 1], ['Hero + Two', 1]]);
  });
});
