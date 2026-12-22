import { randomUUID } from 'node:crypto';
import {
  eventInputSchema,
  type BoothEvent,
  type EventInput,
  type EventListFilter,
  type EventListItem,
  type EventStatus
} from '@shared/schemas/event';
import { manilaDate } from '@shared/util/time';
import { AppError } from '@shared/util/result';
import type { Actor, Repos } from './context';
import type { SettingsService } from './settingsService';
import { zodFields } from './settingsService';

/**
 * Event lifecycle: draft -> active -> archived (and back).
 * Only 'active' events can be put live on the booth. Deactivating or archiving the live event
 * returns the booth to Tourist Mode so customers never see a closed event.
 */
export class EventService {
  constructor(private repos: Repos, private settings: SettingsService) {}

  /** A new event pre-filled from Tourist Mode and delivery/retention defaults. Not saved. */
  defaults(): BoothEvent {
    const tourist = this.settings.get('touristMode');
    const now = new Date().toISOString();
    return {
      id: '',
      name: '',
      eventType: 'wedding',
      eventDate: manilaDate(),
      location: '',
      organizerName: '',
      organizerContact: '',
      notes: '',
      status: 'draft',
      branding: {
        primaryColor: tourist.primaryColor,
        accentColor: tourist.accentColor,
        welcomeTitle: 'Welcome to our celebration',
        welcomeMessage: '',
        welcomeArtworkAssetId: null,
        logoAssetId: null
      },
      sessionConfig: { ...tourist.sessionConfig },
      qrDelivery: this.settings.get('delivery'),
      retention: this.settings.get('retention'),
      schedule: [],
      createdAt: now,
      updatedAt: now,
      archivedAt: null
    };
  }

  list(filter: EventListFilter): EventListItem[] {
    return this.repos.events.list(filter, this.repos.operating.get().activeEventId);
  }

  get(id: string): BoothEvent {
    const e = this.repos.events.get(id);
    if (!e) throw new AppError('NOT_FOUND', 'Event not found');
    return e;
  }

  private validate(input: unknown): EventInput {
    const parsed = eventInputSchema.safeParse(input);
    if (!parsed.success) throw new AppError('VALIDATION', 'Please check the highlighted fields', zodFields(parsed.error.issues));
    const v = parsed.data;
    if (!this.repos.eventThemes.categoryExists(v.eventType)) throw new AppError('VALIDATION', 'Choose a category', { eventType: 'Choose a category' });
    if (!v.sessionConfig.retakesAllowed && v.sessionConfig.maxRetakes > 0) v.sessionConfig.maxRetakes = 0;
    for (const id of [v.branding.welcomeArtworkAssetId, v.branding.logoAssetId]) {
      if (id && !this.repos.assets.get(id)) throw new AppError('VALIDATION', 'An attached image no longer exists');
    }
    return v;
  }

  create(input: unknown, actor: Actor): BoothEvent {
    const v = this.validate(input);
    const id = randomUUID();
    this.repos.db.transaction(() => {
      this.repos.events.insert(id, v, 'draft', new Date().toISOString());
      this.repos.audit.record({ actorUserId: actor.userId, action: 'events.create', entityType: 'event', entityId: id });
      this.repos.outbox.enqueue('event', id, 'upsert');
    });
    return this.get(id);
  }

  update(id: string, input: unknown, actor: Actor): BoothEvent {
    const existing = this.get(id);
    if (existing.status === 'archived') throw new AppError('CONFLICT', 'Restore this event before editing it');
    const v = this.validate(input);
    this.repos.db.transaction(() => {
      this.repos.events.update(id, v, new Date().toISOString());
      this.repos.audit.record({ actorUserId: actor.userId, action: 'events.update', entityType: 'event', entityId: id });
      this.repos.outbox.enqueue('event', id, 'upsert');
    });
    return this.get(id);
  }

  duplicate(id: string, actor: Actor): BoothEvent {
    const src = this.get(id);
    let name = `${src.name} (copy)`;
    for (let n = 2; this.repos.events.nameExists(name) && n < 100; n++) name = `${src.name} (copy ${n})`;
    const copy: EventInput = {
      name: name.slice(0, 120),
      eventType: src.eventType,
      eventDate: src.eventDate,
      location: src.location,
      organizerName: src.organizerName,
      organizerContact: src.organizerContact,
      notes: src.notes,
      branding: src.branding,
      sessionConfig: src.sessionConfig,
      qrDelivery: src.qrDelivery,
      retention: src.retention,
      schedule: src.schedule
    };
    const created = this.create(copy, actor);
    this.repos.audit.record({ actorUserId: actor.userId, action: 'events.duplicate', entityType: 'event', entityId: created.id, details: { from: id } });
    return created;
  }

  setStatus(id: string, status: EventStatus, actor: Actor): BoothEvent {
    const existing = this.get(id);
    if (existing.status === status) return existing;
    this.repos.db.transaction(() => {
      const op = this.repos.operating.get();
      if (status !== 'active' && op.activeEventId === id) {
        this.repos.operating.set('tourist', null, actor.userId, new Date().toISOString());
        this.repos.audit.record({ actorUserId: actor.userId, action: 'mode.auto_tourist', entityType: 'event', entityId: id });
      }
      this.repos.events.setStatus(id, status, new Date().toISOString());
      this.repos.audit.record({ actorUserId: actor.userId, action: `events.status.${status}`, entityType: 'event', entityId: id });
      this.repos.outbox.enqueue('event', id, 'upsert');
    });
    return this.get(id);
  }
}
