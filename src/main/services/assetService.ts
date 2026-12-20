import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { MAX_IMPORT_BYTES, type AssetKind, type StoredAsset } from '@shared/schemas/assets';
import { AppError } from '@shared/util/result';
import type { AssetRow } from '../db/repositories/assetsRepo';
import type { Actor, Repos } from './context';

export const ASSET_PROTOCOL = 'sqc-asset';
export const assetUrl = (id: string) => `${ASSET_PROTOCOL}://asset/${id}`;

/** Identifies PNG/JPEG by file signature (never by extension alone) and reads pixel dimensions. */
export function sniffImage(buf: Buffer): { mime: 'image/png' | 'image/jpeg'; width: number; height: number } | null {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a) {
    return { mime: 'image/png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1]!;
      const len = buf.readUInt16BE(i + 2);
      // SOF0..SOF15 except DHT(C4), JPG(C8), DAC(CC)
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { mime: 'image/jpeg', height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
    return { mime: 'image/jpeg', width: 0, height: 0 };
  }
  return null;
}

/**
 * Stores imported images inside the app's data folder, content-addressed by SHA-256.
 * Originals are copied, never modified. The renderer only ever sees asset ids and sqc-asset:// URLs.
 */
export class AssetService {
  constructor(private repos: Repos, private assetsDir: string) {
    mkdirSync(assetsDir, { recursive: true });
  }

  importFile(filePath: string, kind: AssetKind, actor: Actor): StoredAsset {
    const size = statSync(filePath).size;
    if (size > MAX_IMPORT_BYTES) throw new AppError('VALIDATION', 'Image is larger than 25 MB');
    return this.importBuffer(readFileSync(filePath), basename(filePath), kind, actor);
  }

  /** Stores image bytes (from a file, a template package, or a rendered preview). */
  importBuffer(buf: Buffer, originalName: string, kind: AssetKind, actor: Actor): StoredAsset {
    if (buf.length > MAX_IMPORT_BYTES) throw new AppError('VALIDATION', 'Image is larger than 25 MB');
    const info = sniffImage(buf);
    if (!info) throw new AppError('VALIDATION', 'Only PNG and JPEG images can be imported');
    if (info.width > 12000 || info.height > 12000) throw new AppError('VALIDATION', 'Image dimensions are too large');
    const sha = createHash('sha256').update(buf).digest('hex');
    const existing = this.repos.assets.bySha(sha, kind);
    if (existing) return this.toStored(existing);

    const id = randomUUID();
    const ext = info.mime === 'image/png' ? '.png' : '.jpg';
    const rel = `${sha.slice(0, 2)}/${sha}${ext}`;
    mkdirSync(join(this.assetsDir, sha.slice(0, 2)), { recursive: true });
    writeFileSync(join(this.assetsDir, rel), buf);
    const cleanExt = extname(originalName).toLowerCase();
    const row: AssetRow = {
      id,
      kind,
      original_name: basename(originalName, extname(originalName)).replace(/[^\p{L}\p{N} ._()-]/gu, '').slice(0, 120) + cleanExt,
      mime_type: info.mime,
      bytes: buf.length,
      width: info.width || null,
      height: info.height || null,
      sha256: sha,
      storage_path: rel,
      created_at: new Date().toISOString()
    };
    this.repos.assets.insert(row);
    this.repos.outbox.enqueue('asset', id, 'upload');
    if (kind !== 'template_preview') {
      this.repos.audit.record({ actorUserId: actor.userId, action: 'assets.import', entityType: 'asset', entityId: id });
    }
    return this.toStored(row);
  }

  /** Raw bytes of a stored asset (used when exporting template files). */
  readBytes(id: string): Buffer {
    const found = this.resolvePath(id);
    if (!found) throw new AppError('NOT_FOUND', 'Image not found');
    return readFileSync(found.path);
  }

  exists(id: string): boolean {
    return !!this.repos.assets.get(id);
  }

  get(id: string): StoredAsset {
    const row = this.repos.assets.get(id);
    if (!row) throw new AppError('NOT_FOUND', 'Image not found');
    return this.toStored(row);
  }

  /** Resolves an asset id to an absolute file path, or null. Used by the sqc-asset:// protocol handler. */
  resolvePath(id: string): { path: string; mime: string } | null {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const row = this.repos.assets.get(id);
    return row ? { path: join(this.assetsDir, row.storage_path), mime: row.mime_type } : null;
  }

  private toStored(r: AssetRow): StoredAsset {
    return {
      id: r.id,
      kind: r.kind,
      originalName: r.original_name,
      mimeType: r.mime_type,
      bytes: Number(r.bytes),
      width: r.width === null ? null : Number(r.width),
      height: r.height === null ? null : Number(r.height),
      sha256: r.sha256,
      url: assetUrl(r.id),
      createdAt: r.created_at
    };
  }
}
