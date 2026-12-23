import { layoutIdOf, EVENT_LAYOUTS } from '@shared/eventLayouts';
import type { EventDashboard } from '@shared/schemas/eventDashboard';
import { layoutSchema } from '@shared/schemas/template';
import { AppError } from '@shared/util/result';
import type { Repos } from './context';
import type { ModeService } from './modeService';

/** Numbers of one event, always worked out from its own stored sessions and print jobs. */
export class EventDashboardService {
  constructor(private repos: Repos, private mode: ModeService) {}

  get(eventId: string): EventDashboard {
    const e = this.repos.events.get(eventId);
    if (!e) throw new AppError('NOT_FOUND', 'Event not found');
    const { byStatus, ...counts } = this.repos.stats.eventTotals(eventId);
    const layouts = new Map<string, { name: string; sessions: number; prints: number }>();
    for (const r of this.repos.stats.eventDesignUse(eventId)) {
      const name = this.layoutName(r.version_id) ?? r.template_name ?? 'Design no longer on this booth';
      const l = layouts.get(name) ?? { name, sessions: 0, prints: 0 };
      l.sessions += Number(r.sessions);
      l.prints += Number(r.prints);
      layouts.set(name, l);
    }
    return {
      event: { id: e.id, name: e.name, status: e.status, eventDate: e.eventDate, isLive: this.mode.get().activeEventId === e.id, printsIncluded: e.booth.prints === 'included' },
      sessions: { completed: byStatus.completed ?? 0, abandoned: (byStatus.abandoned ?? 0) + (byStatus.failed ?? 0), inProgress: byStatus.in_progress ?? 0 },
      prints: counts,
      layouts: [...layouts.values()].sort((a, b) => b.sessions - a.sessions || a.name.localeCompare(b.name))
    };
  }

  /** Read from the printed version itself, so it stays right after a design is changed or removed. */
  private layoutName(versionId: string | null): string | null {
    const v = versionId ? this.repos.templates.getVersion(versionId) : undefined;
    const layout = v && layoutSchema.safeParse(JSON.parse(v.layout_json));
    const id = layout?.success ? layoutIdOf(layout.data) : null;
    return EVENT_LAYOUTS.find((l) => l.id === id)?.name ?? null;
  }
}
