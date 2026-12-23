import { randomUUID } from 'node:crypto';
import { EVENT_LAYOUT_GROUPS, EVENT_LAYOUTS } from '@shared/eventLayouts';
import { eventDesignInputSchema, type EventDesign } from '@shared/schemas/eventDesign';
import { DEFAULT_PERMISSIONS, photoSlotCount, type TemplateLayout } from '@shared/schemas/template';
import { AppError } from '@shared/util/result';
import type { DesignRow } from '../db/repositories/eventDesignsRepo';
import { assetUrl } from './assetService';
import type { Actor, Repos } from './context';
import { zodFields } from './settingsService';
import type { TemplateService } from './templateService';

/**
 * Print designs of one event: a photo layout + a theme + the event's details. Each is kept as a private template that
 * only this event can use, so the booth screen, printing and reprints work exactly as for any other template.
 */
export class EventDesignService {
  constructor(private repos: Repos, private templates: TemplateService) {}

  list(eventId: string): EventDesign[] {
    if (!this.repos.events.get(eventId)) throw new AppError('NOT_FOUND', 'Event not found');
    return this.repos.eventDesigns.list(eventId).map((d) => this.toDesign(d));
  }

  get(id: string): EventDesign {
    return this.toDesign(this.row(id));
  }

  /** Guests are already at the event, so its designs show only their layout's name. */
  guestName(templateId: string): string | null {
    const layoutId = this.repos.eventDesigns.layoutOf(templateId);
    return EVENT_LAYOUTS.find((l) => l.id === layoutId)?.name ?? null;
  }

  save(eventId: string, id: string | null, input: unknown, actor: Actor): EventDesign {
    const event = this.editableEvent(eventId);
    const existing = id ? this.row(id) : null;
    if (existing && existing.event_id !== eventId) throw new AppError('NOT_FOUND', 'Design not found');
    const parsed = eventDesignInputSchema.safeParse(input);
    if (!parsed.success) throw new AppError('VALIDATION', 'Please check the design', zodFields(parsed.error.issues));
    const v = parsed.data;
    const shape = EVENT_LAYOUTS.find((l) => l.id === v.layoutId)!;
    const group = EVENT_LAYOUT_GROUPS[shape.group];
    const format = this.repos.templates.findFormatBySize(group.sizeMm[0], group.sizeMm[1], v.layout.dpi);
    if (!format) throw new AppError('VALIDATION', `Add the ${group.label} print size in Template Library first`);
    if (photoSlotCount(v.layout) !== shape.photos.length) throw new AppError('VALIDATION', 'The design does not have the photo spots of its layout');
    if (v.themeId && !this.repos.eventThemes.theme(v.themeId)) throw new AppError('VALIDATION', 'This theme no longer exists. Choose another one.');

    const name = `${event.name.slice(0, 50)} · ${shape.name}`;
    const at = new Date().toISOString();
    const designId = id ?? randomUUID();
    this.repos.db.transaction(() => {
      const t = this.templates.save(
        existing?.template_id ?? null,
        {
          meta: { name, description: `Event design${v.look ? ` with the theme ${v.look.name}` : ''}`, collectionId: null, visibility: 'private' },
          formatId: format.id,
          layout: v.layout,
          permissions: DEFAULT_PERMISSIONS,
          note: 'Made in the event setup',
          previewPng: v.previewPng
        },
        actor
      );
      if (t.status !== 'enabled') this.templates.setStatus(t.id, 'enabled', actor);
      const fields = {
        id: designId,
        version_id: t.versionId,
        layout_id: v.layoutId,
        theme_id: v.themeId,
        look_json: v.look ? JSON.stringify(v.look) : null,
        options_json: JSON.stringify(v.options)
      };
      if (existing) this.repos.eventDesigns.update(fields, at);
      else {
        this.repos.eventDesigns.insert({ ...fields, event_id: eventId, template_id: t.id }, at);
        this.repos.templates.setEventTemplates(eventId, [...this.repos.templates.eventTemplateIds(eventId), t.id]);
      }
      this.repos.audit.record({ actorUserId: actor.userId, action: id ? 'event_designs.update' : 'event_designs.create', entityType: 'event', entityId: eventId, details: { design: designId, layout: v.layoutId } });
    });
    return this.get(designId);
  }

  /** Past sessions that used the design can still be shown and reprinted. */
  delete(id: string, actor: Actor): EventDesign[] {
    const d = this.row(id);
    this.editableEvent(d.event_id);
    this.repos.db.transaction(() => {
      this.repos.eventDesigns.delete(id);
      if (!this.repos.templates.isDeleted(d.template_id)) this.templates.delete(d.template_id, actor);
      this.repos.audit.record({ actorUserId: actor.userId, action: 'event_designs.delete', entityType: 'event', entityId: d.event_id, details: { design: id } });
    });
    return this.list(d.event_id);
  }

  private row(id: string): DesignRow {
    const d = this.repos.eventDesigns.get(id);
    if (!d) throw new AppError('NOT_FOUND', 'Design not found');
    return d;
  }

  private editableEvent(eventId: string) {
    const event = this.repos.events.get(eventId);
    if (!event) throw new AppError('NOT_FOUND', 'Event not found');
    if (event.status === 'archived') throw new AppError('CONFLICT', 'Restore this event before editing it');
    return event;
  }

  private toDesign(d: DesignRow): EventDesign {
    const t = this.repos.templates.getTemplate(d.template_id)!;
    const look = d.look_json ? (JSON.parse(d.look_json) as EventDesign['look']) : null;
    const layout = JSON.parse(t.layout_json!) as TemplateLayout;
    const ids = [...(look?.art.map((a) => a.assetId) ?? []), ...layout.layers.flatMap((l) => (l.type === 'image' ? [l.assetId] : []))];
    return {
      id: d.id,
      eventId: d.event_id,
      templateId: d.template_id,
      templateName: t.name,
      formatName: t.format_name,
      photoSlots: photoSlotCount(layout),
      previewUrl: t.preview_asset_id ? assetUrl(t.preview_asset_id) : null,
      layoutId: d.layout_id,
      themeId: d.theme_id,
      look,
      options: JSON.parse(d.options_json),
      assetUrls: Object.fromEntries(ids.map((a) => [a, assetUrl(a)])),
      editedByHand: t.current_version_id !== d.version_id
    };
  }
}
