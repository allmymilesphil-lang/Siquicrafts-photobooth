import { randomUUID } from 'node:crypto';
import { formatPixels, printFormatInputSchema, type PrintFormat, type PrintFormatInput } from '@shared/schemas/printFormat';
import {
  collectionInputSchema,
  DEFAULT_PERMISSIONS,
  PARTIES,
  type Party,
  layoutSchema,
  permissionsSchema,
  photoSlotCount,
  TEMPLATE_FILE_SCHEMA_ID,
  templateFileSchema,
  templateMetaSchema,
  templateSaveSchema,
  type CollectionInput,
  type TemplateCollection,
  type TemplateDetail,
  type TemplateFile,
  type TemplateLayout,
  type TemplateListFilter,
  type TemplateStatus,
  type TemplateSummary
} from '@shared/schemas/template';
import { AppError } from '@shared/util/result';
import type { TemplateRow } from '../db/repositories/templatesRepo';
import { assetUrl, type AssetService } from './assetService';
import type { Actor, Repos } from './context';
import { zodFields } from './settingsService';

/** Formats confirmed by SiquiCrafts on 2026-12-20. Bleed and safe margins are starting values to confirm with a test print. */
export const CONFIRMED_FORMATS: PrintFormatInput[] = [
  {
    name: '2×6 in photo strip',
    kind: 'strip',
    widthMm: 50.8,
    heightMm: 152.4,
    dpi: 300,
    bleedMm: 0,
    safeMm: 3,
    notes: 'Confirmed size. Check bleed and safe margin with a test print on the chosen printer.'
  },
  {
    name: '4R photo (4×6 in)',
    kind: 'photo',
    widthMm: 101.6,
    heightMm: 152.4,
    dpi: 300,
    bleedMm: 0,
    safeMm: 3,
    notes: 'Confirmed size. Check bleed and safe margin with a test print on the chosen printer.'
  }
];

/** Pocket Memories sizes, from the owner's brief of 2026-12-23 (the same sizes the customer app sells). Added on
 *  2026-12-23 at her request; check them with a test print before selling. */
export const POCKET_FORMATS: PrintFormatInput[] = [
  {
    name: 'Pocket Memories mini strip (24×72 mm)',
    kind: 'strip',
    widthMm: 24,
    heightMm: 72,
    dpi: 300,
    bleedMm: 0,
    safeMm: 1.5,
    notes: 'Pocket Memories size. Prints 8 per sheet at real size (4 across, 2 down). Confirm with a test print and cut.'
  },
  {
    name: 'Pocket Memories card (48×72 mm)',
    kind: 'photo',
    widthMm: 48,
    heightMm: 72,
    dpi: 300,
    bleedMm: 0,
    safeMm: 2,
    notes: 'Album and mixtape card size. Prints 4 per sheet at real size (2 x 2). Confirm with a test print and cut.'
  }
];

/** Permanent Siquijor collections. Names and moods only; no artwork is included. */
export const SIQUIJOR_COLLECTIONS: CollectionInput[] = [
  { name: 'Paliton Beach', description: 'Coconut trees, golden sunsets, white sand and warm tropical colors.', accentColor: '#F7931E', sortOrder: 10 },
  { name: 'Salagdoong Beach', description: 'Turquoise ocean, limestone cliffs, coastal adventures and vibrant blues.', accentColor: '#027EA7', sortOrder: 20 },
  { name: 'Cambugahay Falls', description: 'Waterfalls, tropical forest, emerald green, aqua and botanical elements.', accentColor: '#3F7A00', sortOrder: 30 },
  { name: 'Mystic Siquijor', description: 'Mystical island atmosphere, moonlight, enchanted forests and magical tropical elements.', accentColor: '#5B3F8C', sortOrder: 40 }
];

const MAX_TEMPLATE_FILE_BYTES = 60 * 1024 * 1024;

export class TemplateService {
  constructor(private repos: Repos, private assets: AssetService) {}

  /** Idempotent first-run data. Runs once per database. */
  seed(): void {
    const t = this.repos.templates;
    const at = new Date().toISOString();
    if (!t.seedDone('print_formats_v1')) {
      this.repos.db.transaction(() => {
        for (const f of CONFIRMED_FORMATS) t.insertFormat(randomUUID(), f, true, at);
        t.markSeed('print_formats_v1');
      });
    }
    if (!t.seedDone('pocket_formats_v1')) {
      this.repos.db.transaction(() => {
        const have = t.listFormats();
        for (const f of POCKET_FORMATS) {
          if (!have.some((x) => Math.abs(x.widthMm - f.widthMm) < 0.5 && Math.abs(x.heightMm - f.heightMm) < 0.5)) t.insertFormat(randomUUID(), f, true, at);
        }
        t.markSeed('pocket_formats_v1');
      });
    }
    if (!t.seedDone('siquijor_collections_v1')) {
      this.repos.db.transaction(() => {
        for (const c of SIQUIJOR_COLLECTIONS) if (!t.collectionNameTaken(c.name)) t.insertCollection(randomUUID(), c, at);
        t.markSeed('siquijor_collections_v1');
      });
    }
  }

  /* ---------------- Print formats ---------------- */
  listFormats(): PrintFormat[] {
    return this.repos.templates.listFormats();
  }

  saveFormat(id: string | null, input: unknown, actor: Actor): PrintFormat {
    const parsed = printFormatInputSchema.safeParse(input);
    if (!parsed.success) throw new AppError('VALIDATION', 'Please check the print size', zodFields(parsed.error.issues));
    const at = new Date().toISOString();
    if (id) {
      const existing = this.repos.templates.getFormat(id);
      if (!existing) throw new AppError('NOT_FOUND', 'Print size not found');
      const sizeChanged =
        existing.widthMm !== parsed.data.widthMm || existing.heightMm !== parsed.data.heightMm || existing.dpi !== parsed.data.dpi ||
        existing.bleedMm !== parsed.data.bleedMm || existing.safeMm !== parsed.data.safeMm;
      const used = this.repos.templates.listFormats().find((f) => f.id === id)?.templateCount ?? 0;
      if (sizeChanged && used > 0) {
        throw new AppError('CONFLICT', 'Templates use this print size. Create a new size instead of changing its dimensions.');
      }
      this.repos.templates.updateFormat(id, parsed.data, at);
    } else {
      id = randomUUID();
      // New sizes start disabled: an administrator must approve them before customers can use them.
      this.repos.templates.insertFormat(id, parsed.data, false, at);
    }
    this.repos.audit.record({ actorUserId: actor.userId, action: 'formats.save', entityType: 'print_format', entityId: id });
    this.repos.outbox.enqueue('print_format', id, 'upsert');
    return this.repos.templates.getFormat(id)!;
  }

  setFormatEnabled(id: string, enabled: boolean, actor: Actor): PrintFormat {
    if (!this.repos.templates.getFormat(id)) throw new AppError('NOT_FOUND', 'Print size not found');
    this.repos.templates.setFormatEnabled(id, enabled, new Date().toISOString());
    this.repos.audit.record({ actorUserId: actor.userId, action: enabled ? 'formats.enable' : 'formats.disable', entityType: 'print_format', entityId: id });
    this.repos.outbox.enqueue('print_format', id, 'upsert');
    return this.repos.templates.getFormat(id)!;
  }

  /* ---------------- Collections ---------------- */
  listCollections(includeArchived = false): TemplateCollection[] {
    return this.repos.templates.listCollections(includeArchived);
  }

  saveCollection(id: string | null, input: unknown, actor: Actor): TemplateCollection {
    const parsed = collectionInputSchema.safeParse(input);
    if (!parsed.success) throw new AppError('VALIDATION', 'Please check the collection', zodFields(parsed.error.issues));
    if (this.repos.templates.collectionNameTaken(parsed.data.name, id ?? undefined)) {
      throw new AppError('CONFLICT', 'A collection with this name already exists', { name: 'Already used' });
    }
    const at = new Date().toISOString();
    if (id) {
      if (!this.repos.templates.getCollection(id)) throw new AppError('NOT_FOUND', 'Collection not found');
      this.repos.templates.updateCollection(id, parsed.data, at);
    } else {
      id = randomUUID();
      this.repos.templates.insertCollection(id, parsed.data, at);
    }
    this.repos.audit.record({ actorUserId: actor.userId, action: 'collections.save', entityType: 'collection', entityId: id });
    this.repos.outbox.enqueue('collection', id, 'upsert');
    return this.repos.templates.getCollection(id)!;
  }

  setCollectionStatus(id: string, status: 'active' | 'archived', actor: Actor): TemplateCollection {
    if (!this.repos.templates.getCollection(id)) throw new AppError('NOT_FOUND', 'Collection not found');
    this.repos.templates.setCollectionStatus(id, status, new Date().toISOString());
    this.repos.audit.record({ actorUserId: actor.userId, action: `collections.${status}`, entityType: 'collection', entityId: id });
    this.repos.outbox.enqueue('collection', id, 'upsert');
    return this.repos.templates.getCollection(id)!;
  }

  /* ---------------- Templates ---------------- */
  /** Deletes a collection. Its templates are kept and move to "No collection". */
  deleteCollection(id: string, actor: Actor): { id: string; movedTemplates: number } {
    const c = this.repos.templates.getCollection(id);
    if (!c) throw new AppError('NOT_FOUND', 'Collection not found');
    const moved = this.repos.templates.listTemplates({ collectionId: id, status: 'all', search: '' }).length;
    this.repos.db.transaction(() => {
      this.repos.templates.deleteCollection(id, new Date().toISOString());
      this.repos.audit.record({ actorUserId: actor.userId, action: 'collections.delete', entityType: 'collection', entityId: id, details: { name: c.name, movedTemplates: moved } });
      this.repos.outbox.enqueue('collection', id, 'delete');
    });
    return { id, movedTemplates: moved };
  }

  list(filter: TemplateListFilter): TemplateSummary[] {
    // Designs made in an event's setup belong to that event only, so they are listed there and not in the library.
    const owned = this.repos.eventDesigns.owners();
    return this.repos.templates.listTemplates(filter).filter((r) => !owned.has(r.id)).map((r) => this.toSummary(r));
  }

  get(id: string, versionId?: string): TemplateDetail {
    const row = this.repos.templates.getTemplate(id);
    if (!row || !row.current_version_id) throw new AppError('NOT_FOUND', 'Template not found');
    const v = this.repos.templates.getVersion(versionId ?? row.current_version_id);
    if (!v || v.template_id !== id) throw new AppError('NOT_FOUND', 'Template version not found');
    const layout = layoutSchema.parse(JSON.parse(v.layout_json));
    const assetUrls: Record<string, string> = {};
    for (const l of layout.layers) if (l.type === 'image') assetUrls[l.assetId] = assetUrl(l.assetId);
    return {
      ...this.toSummary(row),
      versionId: v.id,
      layout,
      permissions: permissionsSchema.parse(JSON.parse(v.permissions_json)),
      versions: this.repos.templates.listVersions(id).map((x) => ({ id: x.id, version: Number(x.version), note: x.note, createdAt: x.created_at })),
      assetUrls
    };
  }

  /** Checks that a layout matches its print format and only references stored images. */
  private validateLayout(layout: TemplateLayout, format: PrintFormat): void {
    const px = formatPixels(format);
    const [w, h] = layout.orientation === 'portrait' ? [px.widthPx, px.heightPx] : [px.heightPx, px.widthPx];
    if (layout.widthPx !== w || layout.heightPx !== h || layout.dpi !== format.dpi || layout.bleedPx !== px.bleedPx || layout.safePx !== px.safePx) {
      throw new AppError('VALIDATION', `The canvas does not match the print size "${format.name}". Re-apply the print size in the editor.`);
    }
    const ids = new Set<string>();
    for (const l of layout.layers) {
      if (ids.has(l.id)) throw new AppError('VALIDATION', 'Two layers share the same id');
      ids.add(l.id);
      if (l.type === 'image' && !this.assets.exists(l.assetId)) throw new AppError('VALIDATION', `The image for layer "${l.name}" is missing. Import it again.`);
    }
  }

  private storePreview(previewPng: string | null, templateName: string, actor: Actor): string | null {
    if (!previewPng) return null;
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(previewPng);
    if (!m) throw new AppError('VALIDATION', 'Preview image is not a PNG');
    return this.assets.importBuffer(Buffer.from(m[1]!, 'base64'), `${templateName}-preview.png`, 'template_preview', actor).id;
  }

  /** Creates a template (version 1) or saves a new immutable version of an existing one. */
  save(id: string | null, input: unknown, actor: Actor): TemplateDetail {
    const parsed = templateSaveSchema.safeParse(input);
    if (!parsed.success) throw new AppError('VALIDATION', 'Please check the template', zodFields(parsed.error.issues));
    const { meta, formatId, layout, permissions, note, previewPng } = parsed.data;
    const format = this.repos.templates.getFormat(formatId);
    if (!format) throw new AppError('VALIDATION', 'Choose a print size');
    if (meta.collectionId && !this.repos.templates.getCollection(meta.collectionId)) throw new AppError('VALIDATION', 'Collection not found');
    this.validateLayout(layout, format);

    const at = new Date().toISOString();
    let templateId = id;
    this.repos.db.transaction(() => {
      if (templateId) {
        const existing = this.repos.templates.getTemplate(templateId);
        if (!existing) throw new AppError('NOT_FOUND', 'Template not found');
        if (existing.status === 'archived') throw new AppError('CONFLICT', 'Restore this template before editing it');
        if (existing.status === 'enabled' && !format.enabled) throw new AppError('CONFLICT', 'Enabled templates must use an approved print size');
        this.repos.templates.updateTemplateMeta(templateId, { ...meta, formatId }, at);
      } else {
        templateId = randomUUID();
        this.repos.templates.insertTemplate({ id: templateId, ...meta, formatId, at });
      }
      this.repos.templates.insertVersion({
        id: randomUUID(),
        templateId,
        layoutJson: JSON.stringify(layout),
        permissionsJson: JSON.stringify(permissions),
        previewAssetId: this.storePreview(previewPng, meta.name, actor),
        note,
        at,
        by: actor.userId
      });
      this.repos.audit.record({ actorUserId: actor.userId, action: id ? 'templates.save' : 'templates.create', entityType: 'template', entityId: templateId });
      this.repos.outbox.enqueue('template', templateId, 'upsert');
    });
    return this.get(templateId!);
  }

  duplicate(id: string, actor: Actor): TemplateDetail {
    const src = this.get(id);
    const v = this.repos.templates.getVersion(src.versionId)!;
    let name = `${src.name} (copy)`;
    for (let n = 2; this.repos.templates.nameTaken(name) && n < 100; n++) name = `${src.name} (copy ${n})`;
    const newId = randomUUID();
    const at = new Date().toISOString();
    this.repos.db.transaction(() => {
      this.repos.templates.insertTemplate({
        id: newId,
        name: name.slice(0, 80),
        description: src.description,
        collectionId: src.collectionId,
        formatId: src.formatId,
        visibility: src.visibility,
        at
      });
      this.repos.templates.setTemplateParties(newId, src.parties, at);
      this.repos.templates.insertVersion({
        id: randomUUID(),
        templateId: newId,
        layoutJson: v.layout_json,
        permissionsJson: v.permissions_json,
        previewAssetId: v.preview_asset_id,
        note: `Copied from ${src.name} v${src.currentVersion}`,
        at,
        by: actor.userId
      });
      this.repos.audit.record({ actorUserId: actor.userId, action: 'templates.duplicate', entityType: 'template', entityId: newId, details: { from: id } });
      this.repos.outbox.enqueue('template', newId, 'upsert');
    });
    return this.get(newId);
  }

  /** Makes an older version current again by copying it into a new version (history is never rewritten). */
  restoreVersion(id: string, versionId: string, actor: Actor): TemplateDetail {
    const old = this.get(id, versionId);
    const v = this.repos.templates.getVersion(versionId)!;
    this.repos.templates.insertVersion({
      id: randomUUID(),
      templateId: id,
      layoutJson: v.layout_json,
      permissionsJson: v.permissions_json,
      previewAssetId: v.preview_asset_id,
      note: `Restored from version ${old.versions.find((x) => x.id === versionId)?.version}`,
      at: new Date().toISOString(),
      by: actor.userId
    });
    this.repos.audit.record({ actorUserId: actor.userId, action: 'templates.restore_version', entityType: 'template', entityId: id });
    this.repos.outbox.enqueue('template', id, 'upsert');
    return this.get(id);
  }

  setStatus(id: string, status: TemplateStatus, actor: Actor): TemplateSummary {
    const t = this.get(id);
    if (this.repos.templates.isDeleted(id)) throw new AppError('NOT_FOUND', 'Template not found');
    if (status === 'enabled') {
      if (!t.formatEnabled) throw new AppError('CONFLICT', `Approve the print size "${t.formatName}" before enabling this template`);
      if (t.photoSlots === 0) throw new AppError('CONFLICT', 'Add at least one photo placeholder before enabling this template');
    }
    this.repos.templates.setTemplateStatus(id, status, new Date().toISOString());
    this.repos.audit.record({ actorUserId: actor.userId, action: `templates.status.${status}`, entityType: 'template', entityId: id });
    this.repos.outbox.enqueue('template', id, 'upsert');
    return this.toSummary(this.repos.templates.getTemplate(id)!);
  }

  rename(id: string, name: unknown, actor: Actor): TemplateSummary {
    const parsed = templateMetaSchema.shape.name.safeParse(name);
    if (!parsed.success) throw new AppError('VALIDATION', 'Please check the name', { name: parsed.error.issues[0]?.message ?? 'Check the name' });
    const row = this.repos.templates.getTemplate(id);
    if (!row || this.repos.templates.isDeleted(id)) throw new AppError('NOT_FOUND', 'Template not found');
    if (this.repos.templates.nameTaken(parsed.data, id)) throw new AppError('CONFLICT', 'Another template already has this name', { name: 'Already used' });
    this.repos.templates.renameTemplate(id, parsed.data, new Date().toISOString());
    this.repos.audit.record({ actorUserId: actor.userId, action: 'templates.rename', entityType: 'template', entityId: id, details: { from: row.name, to: parsed.data } });
    this.repos.outbox.enqueue('template', id, 'upsert');
    return this.toSummary(this.repos.templates.getTemplate(id)!);
  }

  /** The groups a template is suggested to at the booth. */
  setParties(id: string, parties: Party[], actor: Actor): TemplateSummary {
    if (!this.repos.templates.getTemplate(id) || this.repos.templates.isDeleted(id)) throw new AppError('NOT_FOUND', 'Template not found');
    const list = PARTIES.filter((p) => parties.includes(p));
    this.repos.templates.setTemplateParties(id, list, new Date().toISOString());
    this.repos.audit.record({ actorUserId: actor.userId, action: 'templates.set_parties', entityType: 'template', entityId: id, details: { parties: list } });
    this.repos.outbox.enqueue('template', id, 'upsert');
    return this.toSummary(this.repos.templates.getTemplate(id)!);
  }

  /** Removes a template from the library, the kiosk, events and the customer app. Past sessions keep working. */
  delete(id: string, actor: Actor): { id: string } {
    const row = this.repos.templates.getTemplate(id);
    if (!row || this.repos.templates.isDeleted(id)) throw new AppError('NOT_FOUND', 'Template not found');
    this.repos.db.transaction(() => {
      this.repos.templates.softDeleteTemplate(id, new Date().toISOString());
      this.repos.audit.record({ actorUserId: actor.userId, action: 'templates.delete', entityType: 'template', entityId: id, details: { name: row.name } });
      this.repos.outbox.enqueue('template', id, 'delete');
    });
    return { id };
  }

  /* ---------------- Events ---------------- */
  /** Library templates assigned to an event (its own designs are listed by EventDesignService). */
  eventTemplateIds(eventId: string): string[] {
    if (!this.repos.events.get(eventId)) throw new AppError('NOT_FOUND', 'Event not found');
    const owned = this.repos.eventDesigns.owners();
    return this.repos.templates.eventTemplateIds(eventId).filter((t) => !owned.has(t));
  }

  setEventTemplates(eventId: string, templateIds: string[], actor: Actor): string[] {
    const ev = this.repos.events.get(eventId);
    if (!ev) throw new AppError('NOT_FOUND', 'Event not found');
    if (ev.status === 'archived') throw new AppError('CONFLICT', 'Restore this event before editing it');
    const owned = this.repos.eventDesigns.owners();
    const unique = [...new Set(templateIds)];
    if (unique.some((t) => owned.has(t))) throw new AppError('VALIDATION', 'Designs made for an event can only be used in that event');
    const own = this.repos.templates.eventTemplateIds(eventId).filter((t) => owned.has(t));
    for (const tid of unique) {
      const t = this.repos.templates.getTemplate(tid);
      if (!t) throw new AppError('VALIDATION', 'A selected template no longer exists');
      if (t.status === 'archived') throw new AppError('VALIDATION', `"${t.name}" is archived`);
    }
    this.repos.db.transaction(() => {
      this.repos.templates.setEventTemplates(eventId, [...own, ...unique]);
      this.repos.audit.record({ actorUserId: actor.userId, action: 'events.templates', entityType: 'event', entityId: eventId, details: { count: unique.length } });
      this.repos.outbox.enqueue('event', eventId, 'upsert');
    });
    return unique;
  }

  /**
   * Templates customers may choose right now. Only enabled templates on approved print sizes.
   * Event Mode: the event's assigned templates (private allowed), or, when the event allows it, public ones if none are assigned. Tourist Mode: public templates.
   */
  available(context: { mode: 'tourist' | 'event'; eventId: string | null }): TemplateSummary[] {
    const all = this.repos.templates.listTemplates({ collectionId: 'all', status: 'enabled', search: '' }).filter((r) => !!r.format_enabled);
    if (context.mode === 'event' && context.eventId) {
      const assigned = this.repos.templates.eventTemplateIds(context.eventId);
      // With nothing assigned, an event offers the public templates only when it is set to.
      if (assigned.length === 0) return !this.repos.events.get(context.eventId)?.booth.publicTemplates ? [] : all.filter((r) => r.visibility === 'public').map((r) => this.toSummary(r));
      return assigned.map((id) => all.find((r) => r.id === id)).filter((r): r is TemplateRow => !!r).map((r) => this.toSummary(r));
    }
    return all.filter((r) => r.visibility === 'public').map((r) => this.toSummary(r));
  }

  /* ---------------- Template files ---------------- */
  exportFile(id: string): { fileName: string; json: string } {
    const t = this.get(id);
    const format = this.repos.templates.getFormat(t.formatId)!;
    const assets: TemplateFile['assets'] = {};
    for (const l of t.layout.layers) {
      if (l.type === 'image' && !assets[l.assetId]) {
        const row = this.repos.assets.get(l.assetId);
        assets[l.assetId] = { name: row?.original_name ?? 'image.png', data: this.assets.readBytes(l.assetId).toString('base64') };
      }
    }
    const file: TemplateFile = {
      schema: TEMPLATE_FILE_SCHEMA_ID,
      exportedAt: new Date().toISOString(),
      template: {
        name: t.name,
        description: t.description,
        collectionName: t.collectionName,
        visibility: t.visibility,
        format: { name: format.name, widthMm: format.widthMm, heightMm: format.heightMm, dpi: format.dpi },
        layout: t.layout,
        permissions: t.permissions
      },
      assets
    };
    const previewId = this.repos.templates.getVersion(t.versionId)?.preview_asset_id;
    if (previewId && this.assets.exists(previewId)) file.preview = this.assets.readBytes(previewId).toString('base64');
    const safe = t.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'template';
    return { fileName: `${safe}.sqctemplate.json`, json: JSON.stringify(file) };
  }

  /**
   * Imports a .sqctemplate.json file as a new draft. Images are re-validated by signature.
   * If the print size is unknown, it is created disabled so an administrator must approve it.
   */
  importFile(json: string, actor: Actor): { template: TemplateDetail; createdFormat: boolean } {
    if (json.length > MAX_TEMPLATE_FILE_BYTES) throw new AppError('VALIDATION', 'Template file is too large');
    let raw: unknown;
    try {
      raw = JSON.parse(json);
    } catch {
      throw new AppError('VALIDATION', 'This is not a SiquiCrafts template file');
    }
    const parsed = templateFileSchema.safeParse(raw);
    if (!parsed.success) throw new AppError('VALIDATION', 'This template file is damaged or from an unsupported version');
    const { template: t, assets } = parsed.data;

    let format = this.repos.templates.findFormatBySize(t.format.widthMm, t.format.heightMm, t.format.dpi);
    let createdFormat = false;
    if (!format) {
      const px = { bleedMm: (t.layout.bleedPx / t.format.dpi) * 25.4, safeMm: (t.layout.safePx / t.format.dpi) * 25.4 };
      format = this.saveFormat(
        null,
        {
          name: `${t.format.name} (imported)`.slice(0, 60),
          kind: 'custom',
          widthMm: t.format.widthMm,
          heightMm: t.format.heightMm,
          dpi: t.format.dpi,
          bleedMm: Math.round(px.bleedMm * 100) / 100,
          safeMm: Math.round(px.safeMm * 100) / 100,
          notes: 'Created by a template import. Approve only if you can print this size.'
        },
        actor
      );
      createdFormat = true;
    }

    const idMap = new Map<string, string>();
    for (const [oldId, a] of Object.entries(assets)) {
      const kindByRole = t.layout.layers.find((l) => l.type === 'image' && l.assetId === oldId);
      const role = kindByRole && kindByRole.type === 'image' ? kindByRole.role : 'decoration';
      const stored = this.assets.importBuffer(Buffer.from(a.data, 'base64'), a.name, `template_${role}` as 'template_background', actor);
      idMap.set(oldId, stored.id);
    }
    const layout: TemplateLayout = {
      ...t.layout,
      layers: t.layout.layers.map((l) => {
        if (l.type !== 'image') return l;
        const mapped = idMap.get(l.assetId);
        if (!mapped) throw new AppError('VALIDATION', `The template file is missing the image for "${l.name}"`);
        return { ...l, assetId: mapped };
      })
    };
    const collection = t.collectionName ? this.repos.templates.collectionByName(t.collectionName) : undefined;
    let name = t.name;
    for (let n = 2; this.repos.templates.nameTaken(name) && n < 100; n++) name = `${t.name} (${n})`;
    const detail = this.save(
      null,
      {
        meta: { name: name.slice(0, 80), description: t.description, collectionId: collection?.id ?? null, visibility: t.visibility },
        formatId: format.id,
        layout,
        permissions: t.permissions ?? DEFAULT_PERMISSIONS,
        note: 'Imported from file',
        previewPng: parsed.data.preview && /^[A-Za-z0-9+/=]+$/.test(parsed.data.preview) ? `data:image/png;base64,${parsed.data.preview}` : null
      },
      actor
    );
    return { template: detail, createdFormat };
  }

  private toSummary(r: TemplateRow): TemplateSummary {
    const layout = r.layout_json ? (JSON.parse(r.layout_json) as TemplateLayout) : null;
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      collectionId: r.collection_id,
      collectionName: r.collection_name,
      formatId: r.format_id,
      formatName: r.format_name,
      formatEnabled: !!r.format_enabled,
      orientation: layout?.orientation ?? 'portrait',
      visibility: r.visibility,
      status: r.status,
      currentVersion: Number(r.current_version ?? 0),
      photoSlots: layout ? photoSlotCount(layout) : 0,
      previewUrl: r.preview_asset_id ? assetUrl(r.preview_asset_id) : null,
      updatedAt: r.updated_at,
      eventCount: Number(r.event_count),
      parties: JSON.parse(r.parties_json) as Party[]
    };
  }
}
