import { randomUUID } from 'node:crypto';
import {
  eventInputSchema,
  NEW_EVENT_BOOTH,
  type BoothEvent,
  type EventInput,
  type EventListFilter,
  type EventListItem,
  type EventStatus
} from '@shared/schemas/event';
import { EMPTY_EVENT_DETAILS } from '@shared/schemas/eventDesign';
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
      details: EMPTY_EVENT_DETAILS,
      booth: NEW_EVENT_BOOTH,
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
      details: src.details,
      booth: src.booth,
      branding: src.branding,
      sessionConfig: src.sessionConfig,
      qrDelivery: src.qrDelivery,
      retention: src.retention,
      schedule: src.schedule
    };
    return this.repos.db.transaction(() => {
      const created = this.create(copy, actor);
      this.copyChoices(id, created.id, actor);
      this.repos.audit.record({ actorUserId: actor.userId, action: 'events.duplicate', entityType: 'event', entityId: created.id, details: { from: id } });
      return created;
    });
  }

  /** Templates, products and printers of an event. Its own designs are copied, so changing the copy never changes the original. */
  private copyChoices(from: string, to: string, actor: Actor): void {
    const { templates, eventDesigns, products, printing } = this.repos;
    const at = new Date().toISOString();
    const copies = new Map<string, string>();
    for (const d of eventDesigns.list(from)) {
      const t = templates.getTemplate(d.template_id)!;
      if (templates.isDeleted(t.id) || !t.current_version_id) continue;
      const v = templates.getVersion(t.current_version_id)!;
      const [templateId, versionId] = [randomUUID(), randomUUID()];
      templates.insertTemplate({ id: templateId, name: t.name, description: t.description, collectionId: null, formatId: t.format_id, visibility: 'private', at });
      templates.insertVersion({ id: versionId, templateId, layoutJson: v.layout_json, permissionsJson: v.permissions_json, previewAssetId: v.preview_asset_id, note: 'Copied with its event', at, by: actor.userId });
      templates.setTemplateStatus(templateId, t.status, at);
      this.repos.outbox.enqueue('template', templateId, 'upsert');
      // A design changed by hand stays marked that way: its version is not the one the event setup made.
      const byHand = d.version_id !== t.current_version_id;
      eventDesigns.insert({ ...d, id: randomUUID(), event_id: to, template_id: templateId, version_id: byHand ? d.version_id : versionId }, at);
      copies.set(d.template_id, templateId);
    }
    templates.setEventTemplates(to, templates.eventTemplateIds(from).map((t) => copies.get(t) ?? t));
    products.setEventProducts(to, products.eventProductIds(from));
    printing.setRoutes(to, printing.routes(from).map((r) => ({ formatId: r.format_id, printerId: r.printer_id })));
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
