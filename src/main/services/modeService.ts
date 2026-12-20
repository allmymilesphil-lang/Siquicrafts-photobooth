import type { OperatingState, SetModeInput } from '@shared/schemas/booth';
import { AppError } from '@shared/util/result';
import type { Actor, Repos } from './context';

/** Switches the booth between Tourist Mode and Event Mode. */
export class ModeService {
  constructor(private repos: Repos) {}

  get(): OperatingState {
    const s = this.repos.operating.get();
    const ev = s.activeEventId ? this.repos.events.get(s.activeEventId) : undefined;
    return { mode: s.mode, activeEventId: s.activeEventId, activeEventName: ev?.name ?? null, changedAt: s.changedAt };
  }

  set(input: SetModeInput, actor: Actor): OperatingState {
    const at = new Date().toISOString();
    if (input.mode === 'tourist') {
      this.repos.operating.set('tourist', null, actor.userId, at);
    } else {
      const ev = this.repos.events.get(input.eventId);
      if (!ev) throw new AppError('NOT_FOUND', 'Event not found');
      if (ev.status !== 'active') throw new AppError('CONFLICT', 'Activate this event before using it on the booth');
      this.repos.operating.set('event', ev.id, actor.userId, at);
    }
    this.repos.audit.record({
      actorUserId: actor.userId,
      action: 'mode.set',
      details: input.mode === 'event' ? { mode: 'event', eventId: input.eventId } : { mode: 'tourist' }
    });
    return this.get();
  }
}
