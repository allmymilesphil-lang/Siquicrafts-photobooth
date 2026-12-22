import type { Db } from '../sqlite';

export interface CategoryRow {
  id: string;
  name: string;
  event_count: number;
  theme_count: number;
}
export interface ThemeRow {
  id: string;
  name: string;
  category_id: string;
  enabled: number;
  cover_asset_id: string | null;
  style_json: string;
  updated_at: string;
}
export interface ThemeArtRow {
  theme_id: string;
  layout_group: string;
  layout_id: string;
  role: string;
  asset_id: string;
  placement_json: string | null;
  width?: number | null;
  height?: number | null;
}

export class EventThemesRepo {
  constructor(private db: Db) {}

  categories(): CategoryRow[] {
    return this.db.all<CategoryRow>(
      `SELECT c.id, c.name, (SELECT COUNT(*) FROM events e WHERE e.event_type = c.id) AS event_count,
         (SELECT COUNT(*) FROM event_themes t WHERE t.category_id = c.id) AS theme_count
       FROM event_categories c ORDER BY c.sort_order, c.name`
    );
  }
  categoryExists(id: string): boolean {
    return !!this.db.get('SELECT 1 FROM event_categories WHERE id = ?', [id]);
  }
  categoryNameTaken(name: string, exceptId: string | null): boolean {
    return !!this.db.get('SELECT 1 FROM event_categories WHERE name = ? COLLATE NOCASE AND id != ?', [name, exceptId ?? '']);
  }
  insertCategory(id: string, name: string, at: string): void {
    // New categories go after the others, before "Other Celebrations" (1000).
    this.db.run(
      `INSERT INTO event_categories (id, name, sort_order, created_at, updated_at)
       VALUES (?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM event_categories WHERE sort_order < 999), ?, ?)`,
      [id, name, at, at]
    );
  }
  renameCategory(id: string, name: string, at: string): void {
    this.db.run('UPDATE event_categories SET name = ?, updated_at = ? WHERE id = ?', [name, at, id]);
  }
  /** Moves the category's events and themes, then removes it. */
  deleteCategory(id: string, moveTo: string, at: string): void {
    this.db.run("UPDATE events SET event_type = ?, updated_at = ?, sync_state = 'pending' WHERE event_type = ?", [moveTo, at, id]);
    this.db.run('UPDATE event_themes SET category_id = ?, updated_at = ? WHERE category_id = ?', [moveTo, at, id]);
    this.db.run('DELETE FROM event_categories WHERE id = ?', [id]);
  }

  themes(): ThemeRow[] {
    return this.db.all<ThemeRow>('SELECT * FROM event_themes ORDER BY name COLLATE NOCASE');
  }
  theme(id: string): ThemeRow | undefined {
    return this.db.get<ThemeRow>('SELECT * FROM event_themes WHERE id = ?', [id]);
  }
  themeNameTaken(name: string, exceptId: string | null): boolean {
    return !!this.db.get('SELECT 1 FROM event_themes WHERE name = ? COLLATE NOCASE AND id != ?', [name, exceptId ?? '']);
  }
  art(themeId?: string): ThemeArtRow[] {
    return this.db.all<ThemeArtRow>(`SELECT t.*, a.width, a.height FROM event_theme_art t JOIN assets a ON a.id = t.asset_id
       ${themeId ? 'WHERE t.theme_id = ?' : ''} ORDER BY t.layout_group, t.layout_id, t.role`, themeId ? [themeId] : []);
  }
  saveTheme(t: Omit<ThemeRow, 'updated_at'>, art: Omit<ThemeArtRow, 'theme_id'>[], at: string): void {
    this.db.run(
      `INSERT INTO event_themes (id, name, category_id, enabled, cover_asset_id, style_json, created_at, updated_at)
       VALUES (:id, :name, :category_id, :enabled, :cover_asset_id, :style_json, :at, :at)
       ON CONFLICT (id) DO UPDATE SET name = :name, category_id = :category_id, enabled = :enabled,
         cover_asset_id = :cover_asset_id, style_json = :style_json, updated_at = :at`,
      { ...t, at }
    );
    this.db.run('DELETE FROM event_theme_art WHERE theme_id = ?', [t.id]);
    for (const a of art) {
      this.db.run('INSERT INTO event_theme_art (theme_id, layout_group, layout_id, role, asset_id, placement_json) VALUES (?, ?, ?, ?, ?, ?)', [t.id, a.layout_group, a.layout_id, a.role, a.asset_id, a.placement_json]);
    }
  }
  deleteTheme(id: string): void {
    this.db.run('DELETE FROM event_theme_art WHERE theme_id = ?', [id]);
    this.db.run('DELETE FROM event_themes WHERE id = ?', [id]);
  }
}
