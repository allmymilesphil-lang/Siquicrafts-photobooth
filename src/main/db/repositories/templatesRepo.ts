import { formatPixels, type PrintFormat, type PrintFormatInput } from '@shared/schemas/printFormat';
import type {
  CollectionInput,
  TemplateCollection,
  TemplateListFilter,
  TemplateStatus,
  TemplateVisibility
} from '@shared/schemas/template';
import type { Db } from '../sqlite';

interface FormatRow {
  id: string;
  name: string;
  kind: PrintFormat['kind'];
  width_mm: number;
  height_mm: number;
  dpi: number;
  bleed_mm: number;
  safe_mm: number;
  notes: string;
  enabled: number;
  created_at: string;
  updated_at: string;
  template_count?: number;
}

function toFormat(r: FormatRow): PrintFormat {
  const base = {
    name: r.name,
    kind: r.kind,
    widthMm: Number(r.width_mm),
    heightMm: Number(r.height_mm),
    dpi: Number(r.dpi),
    bleedMm: Number(r.bleed_mm),
    safeMm: Number(r.safe_mm),
    notes: r.notes
  };
  return {
    id: r.id,
    ...base,
    ...formatPixels(base),
    enabled: !!r.enabled,
    templateCount: Number(r.template_count ?? 0),
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

export interface TemplateRow {
  id: string;
  name: string;
  description: string;
  collection_id: string | null;
  collection_name: string | null;
  format_id: string;
  format_name: string;
  format_enabled: number;
  visibility: TemplateVisibility;
  status: TemplateStatus;
  current_version_id: string | null;
  current_version: number | null;
  layout_json: string | null;
  preview_asset_id: string | null;
  updated_at: string;
  event_count: number;
  parties_json: string;
}

export interface VersionRow {
  id: string;
  template_id: string;
  version: number;
  layout_json: string;
  permissions_json: string;
  preview_asset_id: string | null;
  note: string;
  created_at: string;
}

const TEMPLATE_SELECT = `
  SELECT t.id, t.name, t.description, t.collection_id, c.name AS collection_name, t.format_id,
         f.name AS format_name, f.enabled AS format_enabled, t.visibility, t.status, t.current_version_id,
         v.version AS current_version, v.layout_json, v.preview_asset_id, t.updated_at, t.parties_json,
         (SELECT COUNT(*) FROM event_templates et WHERE et.template_id = t.id) AS event_count
  FROM templates t
  JOIN print_formats f ON f.id = t.format_id
  LEFT JOIN template_collections c ON c.id = t.collection_id
  LEFT JOIN template_versions v ON v.id = t.current_version_id`;

export class TemplatesRepo {
  constructor(private db: Db) {}

  /* ---- seed bookkeeping ---- */
  seedDone(name: string): boolean {
    return !!this.db.get('SELECT 1 FROM seed_runs WHERE name = ?', [name]);
  }
  markSeed(name: string): void {
    this.db.run('INSERT OR IGNORE INTO seed_runs (name, applied_at) VALUES (?, ?)', [name, new Date().toISOString()]);
  }

  /* ---- print formats ---- */
  listFormats(): PrintFormat[] {
    return this.db
      .all<FormatRow>(
        `SELECT f.*, (SELECT COUNT(*) FROM templates t WHERE t.format_id = f.id AND t.status != 'archived' AND t.deleted_at IS NULL) AS template_count
         FROM print_formats f ORDER BY f.enabled DESC, f.name`
      )
      .map(toFormat);
  }
  getFormat(id: string): PrintFormat | undefined {
    const r = this.db.get<FormatRow>('SELECT * FROM print_formats WHERE id = ?', [id]);
    return r ? toFormat(r) : undefined;
  }
  insertFormat(id: string, f: PrintFormatInput, enabled: boolean, at: string): void {
    this.db.run(
      `INSERT INTO print_formats (id, name, kind, width_mm, height_mm, dpi, bleed_mm, safe_mm, notes, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, f.name, f.kind, f.widthMm, f.heightMm, f.dpi, f.bleedMm, f.safeMm, f.notes, enabled ? 1 : 0, at, at]
    );
  }
  updateFormat(id: string, f: PrintFormatInput, at: string): void {
    this.db.run(
      `UPDATE print_formats SET name=?, kind=?, width_mm=?, height_mm=?, dpi=?, bleed_mm=?, safe_mm=?, notes=?, updated_at=?, sync_state='pending' WHERE id=?`,
      [f.name, f.kind, f.widthMm, f.heightMm, f.dpi, f.bleedMm, f.safeMm, f.notes, at, id]
    );
  }
  setFormatEnabled(id: string, enabled: boolean, at: string): void {
    this.db.run(`UPDATE print_formats SET enabled=?, updated_at=?, sync_state='pending' WHERE id=?`, [enabled ? 1 : 0, at, id]);
  }
  findFormatBySize(widthMm: number, heightMm: number, dpi: number): PrintFormat | undefined {
    const r = this.db.get<FormatRow>(
      `SELECT * FROM print_formats WHERE ABS(width_mm - ?) < 0.05 AND ABS(height_mm - ?) < 0.05 AND dpi = ? ORDER BY enabled DESC LIMIT 1`,
      [widthMm, heightMm, dpi]
    );
    return r ? toFormat(r) : undefined;
  }

  /* ---- collections ---- */
  listCollections(includeArchived: boolean): TemplateCollection[] {
    return this.db
      .all<{
        id: string;
        name: string;
        description: string;
        accent_color: string;
        sort_order: number;
        status: 'active' | 'archived';
        created_at: string;
        updated_at: string;
        template_count: number;
      }>(
        `SELECT c.*, (SELECT COUNT(*) FROM templates t WHERE t.collection_id = c.id AND t.status != 'archived' AND t.deleted_at IS NULL) AS template_count
         FROM template_collections c ${includeArchived ? '' : "WHERE c.status = 'active'"} ORDER BY c.status, c.sort_order, c.name`
      )
      .map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        accentColor: r.accent_color,
        sortOrder: Number(r.sort_order),
        status: r.status,
        templateCount: Number(r.template_count),
        createdAt: r.created_at,
        updatedAt: r.updated_at
      }));
  }
  getCollection(id: string): TemplateCollection | undefined {
    return this.listCollections(true).find((c) => c.id === id);
  }
  collectionByName(name: string): TemplateCollection | undefined {
    return this.listCollections(true).find((c) => c.name.toLowerCase() === name.toLowerCase());
  }
  insertCollection(id: string, c: CollectionInput, at: string): void {
    this.db.run(
      `INSERT INTO template_collections (id, name, description, accent_color, sort_order, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
      [id, c.name, c.description, c.accentColor, c.sortOrder, at, at]
    );
  }
  updateCollection(id: string, c: CollectionInput, at: string): void {
    this.db.run(
      `UPDATE template_collections SET name=?, description=?, accent_color=?, sort_order=?, updated_at=?, sync_state='pending' WHERE id=?`,
      [c.name, c.description, c.accentColor, c.sortOrder, at, id]
    );
  }
  setCollectionStatus(id: string, status: 'active' | 'archived', at: string): void {
    this.db.run(`UPDATE template_collections SET status=?, updated_at=?, sync_state='pending' WHERE id=?`, [status, at, id]);
  }
  /** Deletes a collection; its templates move to "No collection". */
  deleteCollection(id: string, at: string): void {
    this.db.run(`UPDATE templates SET collection_id = NULL, updated_at = ?, sync_state = 'pending' WHERE collection_id = ?`, [at, id]);
    this.db.run('DELETE FROM template_collections WHERE id = ?', [id]);
  }
  collectionNameTaken(name: string, exceptId?: string): boolean {
    return !!this.db.get('SELECT 1 FROM template_collections WHERE name = ? COLLATE NOCASE AND id != ?', [name, exceptId ?? '']);
  }

  /* ---- templates ---- */
  listTemplates(f: TemplateListFilter): TemplateRow[] {
    const where: string[] = ['t.deleted_at IS NULL'];
    const p: Record<string, string> = {};
    if (f.collectionId === 'none') where.push('t.collection_id IS NULL');
    else if (f.collectionId !== 'all') {
      where.push('t.collection_id = :cid');
      p.cid = f.collectionId;
    }
    if (f.status === 'current') where.push("t.status != 'archived'");
    else if (f.status !== 'all') {
      where.push('t.status = :status');
      p.status = f.status;
    }
    if (f.search) {
      where.push("t.name LIKE :q ESCAPE '\\'");
      p.q = `%${f.search.replace(/[\\%_]/g, (ch) => '\\' + ch)}%`;
    }
    return this.db.all<TemplateRow>(
      `${TEMPLATE_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.sort_order, t.name`,
      p
    );
  }
  getTemplate(id: string): TemplateRow | undefined {
    return this.db.get<TemplateRow>(`${TEMPLATE_SELECT} WHERE t.id = ?`, [id]);
  }
  nameTaken(name: string, exceptId?: string): boolean {
    return !!this.db.get('SELECT 1 FROM templates WHERE name = ? COLLATE NOCASE AND id != ? AND deleted_at IS NULL', [name, exceptId ?? '']);
  }
  isDeleted(id: string): boolean {
    return !!this.db.get('SELECT 1 FROM templates WHERE id = ? AND deleted_at IS NOT NULL', [id]);
  }
  renameTemplate(id: string, name: string, at: string): void {
    this.db.run(`UPDATE templates SET name = ?, updated_at = ?, sync_state = 'pending' WHERE id = ?`, [name, at, id]);
  }
  setTemplateParties(id: string, parties: string[], at: string): void {
    this.db.run(`UPDATE templates SET parties_json = ?, updated_at = ?, sync_state = 'pending' WHERE id = ?`, [JSON.stringify(parties), at, id]);
  }
  /** Hides a template everywhere. The row and its versions stay so past sessions can still be shown and reprinted. */
  softDeleteTemplate(id: string, at: string): void {
    this.db.run(
      `UPDATE templates SET deleted_at = ?, status = 'archived', archived_at = COALESCE(archived_at, ?), in_app = 0, updated_at = ?, sync_state = 'pending' WHERE id = ?`,
      [at, at, at, id]
    );
    this.db.run('DELETE FROM event_templates WHERE template_id = ?', [id]);
  }
  insertTemplate(t: {
    id: string;
    name: string;
    description: string;
    collectionId: string | null;
    formatId: string;
    visibility: TemplateVisibility;
    at: string;
  }): void {
    this.db.run(
      `INSERT INTO templates (id, name, description, collection_id, format_id, visibility, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
      [t.id, t.name, t.description, t.collectionId, t.formatId, t.visibility, t.at, t.at]
    );
  }
  updateTemplateMeta(id: string, m: { name: string; description: string; collectionId: string | null; visibility: TemplateVisibility; formatId: string }, at: string) {
    this.db.run(
      `UPDATE templates SET name=?, description=?, collection_id=?, visibility=?, format_id=?, updated_at=?, sync_state='pending' WHERE id=?`,
      [m.name, m.description, m.collectionId, m.visibility, m.formatId, at, id]
    );
  }
  setTemplateStatus(id: string, status: TemplateStatus, at: string): void {
    this.db.run(
      `UPDATE templates SET status=?, updated_at=?, archived_at = CASE WHEN ?='archived' THEN ? ELSE NULL END, sync_state='pending' WHERE id=?`,
      [status, at, status, at, id]
    );
  }
  insertVersion(v: { id: string; templateId: string; layoutJson: string; permissionsJson: string; previewAssetId: string | null; note: string; at: string; by: string | null }): number {
    const next = Number(this.db.get<{ n: number }>('SELECT COALESCE(MAX(version), 0) + 1 AS n FROM template_versions WHERE template_id = ?', [v.templateId])?.n ?? 1);
    this.db.run(
      `INSERT INTO template_versions (id, template_id, version, layout_json, permissions_json, preview_asset_id, note, created_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [v.id, v.templateId, next, v.layoutJson, v.permissionsJson, v.previewAssetId, v.note, v.at, v.by]
    );
    this.db.run(`UPDATE templates SET current_version_id = ?, updated_at = ?, sync_state='pending' WHERE id = ?`, [v.id, v.at, v.templateId]);
    return next;
  }
  getVersion(id: string): VersionRow | undefined {
    return this.db.get<VersionRow>('SELECT * FROM template_versions WHERE id = ?', [id]);
  }
  listVersions(templateId: string): VersionRow[] {
    return this.db.all<VersionRow>('SELECT * FROM template_versions WHERE template_id = ? ORDER BY version DESC', [templateId]);
  }

  /* ---- events ---- */
  eventTemplateIds(eventId: string): string[] {
    return this.db
      .all<{ template_id: string }>('SELECT template_id FROM event_templates WHERE event_id = ? ORDER BY sort_order', [eventId])
      .map((r) => r.template_id);
  }
  setEventTemplates(eventId: string, templateIds: string[]): void {
    this.db.run('DELETE FROM event_templates WHERE event_id = ?', [eventId]);
    templateIds.forEach((tid, i) => this.db.run('INSERT INTO event_templates (event_id, template_id, sort_order) VALUES (?, ?, ?)', [eventId, tid, i]));
  }
}
