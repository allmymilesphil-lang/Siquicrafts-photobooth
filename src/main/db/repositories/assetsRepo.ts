import type { AssetKind } from '@shared/schemas/assets';
import type { Db } from '../sqlite';

export interface AssetRow {
  id: string;
  kind: AssetKind;
  original_name: string;
  mime_type: string;
  bytes: number;
  width: number | null;
  height: number | null;
  sha256: string;
  storage_path: string;
  created_at: string;
}

export class AssetsRepo {
  constructor(private db: Db) {}
  get(id: string): AssetRow | undefined {
    return this.db.get<AssetRow>('SELECT * FROM assets WHERE id = ?', [id]);
  }
  bySha(sha: string, kind: AssetKind): AssetRow | undefined {
    return this.db.get<AssetRow>('SELECT * FROM assets WHERE sha256 = ? AND kind = ?', [sha, kind]);
  }
  insert(a: AssetRow): void {
    this.db.run(
      `INSERT INTO assets (id, kind, original_name, mime_type, bytes, width, height, sha256, storage_path, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [a.id, a.kind, a.original_name, a.mime_type, a.bytes, a.width, a.height, a.sha256, a.storage_path, a.created_at]
    );
  }
}
