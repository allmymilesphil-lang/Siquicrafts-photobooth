import type { Db } from '../sqlite';

export interface StickerPackRow {
  id: string;
  name: string;
  enabled: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface CustomStickerRow {
  id: string;
  pack_id: string;
  asset_id: string;
  name: string;
  sort_order: number;
  created_at: string;
  width: number | null;
  height: number | null;
}

export class StickersRepo {
  constructor(private db: Db) {}

  packs(): StickerPackRow[] {
    return this.db.all<StickerPackRow>('SELECT * FROM sticker_packs ORDER BY sort_order, name');
  }
  pack(id: string): StickerPackRow | undefined {
    return this.db.get<StickerPackRow>('SELECT * FROM sticker_packs WHERE id = ?', [id]);
  }
  packCount(): number {
    return Number(this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM sticker_packs')?.n ?? 0);
  }
  nameTaken(name: string, exceptId: string | null): boolean {
    return !!this.db.get('SELECT 1 FROM sticker_packs WHERE name = ? COLLATE NOCASE AND id != ?', [name, exceptId ?? '']);
  }
  insertPack(r: { id: string; name: string; at: string }) {
    const order = Number(this.db.get<{ n: number }>('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM sticker_packs')?.n ?? 1);
    this.db.run('INSERT INTO sticker_packs (id, name, enabled, sort_order, created_at, updated_at) VALUES (?, ?, 1, ?, ?, ?)', [r.id, r.name, order, r.at, r.at]);
  }
  renamePack(id: string, name: string, at: string) {
    this.db.run('UPDATE sticker_packs SET name = ?, updated_at = ? WHERE id = ?', [name, at, id]);
  }
  setPackEnabled(id: string, enabled: boolean, at: string) {
    this.db.run('UPDATE sticker_packs SET enabled = ?, updated_at = ? WHERE id = ?', [enabled ? 1 : 0, at, id]);
  }
  deletePack(id: string) {
    this.db.run('DELETE FROM custom_stickers WHERE pack_id = ?', [id]);
    this.db.run('DELETE FROM sticker_packs WHERE id = ?', [id]);
  }

  stickers(packId?: string): CustomStickerRow[] {
    const sql = `SELECT s.*, a.width, a.height FROM custom_stickers s JOIN assets a ON a.id = s.asset_id
      ${packId ? 'WHERE s.pack_id = ?' : ''} ORDER BY s.sort_order, s.created_at`;
    return this.db.all<CustomStickerRow>(sql, packId ? [packId] : []);
  }
  sticker(id: string): CustomStickerRow | undefined {
    return this.db.get<CustomStickerRow>('SELECT s.*, a.width, a.height FROM custom_stickers s JOIN assets a ON a.id = s.asset_id WHERE s.id = ?', [id]);
  }
  stickerCount(packId: string): number {
    return Number(this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM custom_stickers WHERE pack_id = ?', [packId])?.n ?? 0);
  }
  hasAsset(packId: string, assetId: string): boolean {
    return !!this.db.get('SELECT 1 FROM custom_stickers WHERE pack_id = ? AND asset_id = ?', [packId, assetId]);
  }
  insertSticker(r: { id: string; packId: string; assetId: string; name: string; at: string }) {
    const order = Number(this.db.get<{ n: number }>('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM custom_stickers WHERE pack_id = ?', [r.packId])?.n ?? 1);
    this.db.run('INSERT INTO custom_stickers (id, pack_id, asset_id, name, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)', [r.id, r.packId, r.assetId, r.name, order, r.at]);
  }
  deleteSticker(id: string) {
    this.db.run('DELETE FROM custom_stickers WHERE id = ?', [id]);
  }
  /** Ids of stickers in enabled packs: the only uploaded stickers a customer may place. */
  enabledStickerIds(): Set<string> {
    return new Set(
      this.db.all<{ id: string }>('SELECT s.id FROM custom_stickers s JOIN sticker_packs p ON p.id = s.pack_id WHERE p.enabled = 1').map((r) => r.id)
    );
  }
}
