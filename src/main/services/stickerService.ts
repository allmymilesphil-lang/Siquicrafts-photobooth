import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { MAX_IMPORT_BYTES } from '@shared/schemas/assets';
import {
  MAX_STICKER_PACKS,
  MAX_STICKER_SIDE,
  MAX_STICKERS_PER_PACK,
  customStickerKey,
  stickerPackInputSchema,
  type KioskStickerPack,
  type StickerPack
} from '@shared/schemas/stickerPacks';
import { AppError } from '@shared/util/result';
import type { CustomStickerRow, StickerPackRow } from '../db/repositories/stickersRepo';
import { assetUrl, sniffImage, type AssetService } from './assetService';
import type { Actor, Repos } from './context';
import { zodFields } from './settingsService';

export interface StickerImportResult {
  pack: StickerPack;
  added: number;
  skipped: { file: string; reason: string }[];
}

/** Uploaded sticker packs. Only transparent-capable PNG files are accepted, so stickers have no white box. */
export class StickerService {
  constructor(private repos: Repos, private assets: AssetService) {}

  list(): StickerPack[] {
    const all = this.repos.stickers.stickers();
    return this.repos.stickers.packs().map((p) => toPack(p, all.filter((s) => s.pack_id === p.id)));
  }

  get(id: string): StickerPack {
    const p = this.repos.stickers.pack(id);
    if (!p) throw new AppError('NOT_FOUND', 'Sticker pack not found');
    return toPack(p, this.repos.stickers.stickers(id));
  }

  savePack(id: string | null, input: unknown, actor: Actor): StickerPack {
    const parsed = stickerPackInputSchema.safeParse(input);
    if (!parsed.success) throw new AppError('VALIDATION', 'Please check the pack name', zodFields(parsed.error.issues));
    const { name } = parsed.data;
    if (this.repos.stickers.nameTaken(name, id)) throw new AppError('VALIDATION', 'A pack with this name exists', { name: 'A pack with this name exists' });
    const at = new Date().toISOString();
    const pid = id ?? randomUUID();
    this.repos.db.transaction(() => {
      if (id) {
        if (!this.repos.stickers.pack(id)) throw new AppError('NOT_FOUND', 'Sticker pack not found');
        this.repos.stickers.renamePack(id, name, at);
      } else {
        if (this.repos.stickers.packCount() >= MAX_STICKER_PACKS) throw new AppError('VALIDATION', `At most ${MAX_STICKER_PACKS} sticker packs`);
        this.repos.stickers.insertPack({ id: pid, name, at });
      }
      this.repos.audit.record({ actorUserId: actor.userId, action: id ? 'stickers.rename_pack' : 'stickers.create_pack', entityType: 'sticker_pack', entityId: pid });
    });
    return this.get(pid);
  }

  setPackEnabled(id: string, enabled: boolean, actor: Actor): StickerPack {
    this.get(id);
    this.repos.db.transaction(() => {
      this.repos.stickers.setPackEnabled(id, enabled, new Date().toISOString());
      this.repos.audit.record({ actorUserId: actor.userId, action: 'stickers.set_pack_enabled', entityType: 'sticker_pack', entityId: id, details: { enabled } });
    });
    return this.get(id);
  }

  /** Removes the pack from the booth. Prints already made keep their stickers (they are part of the saved image). */
  deletePack(id: string, actor: Actor): void {
    this.get(id);
    this.repos.db.transaction(() => {
      this.repos.stickers.deletePack(id);
      this.repos.audit.record({ actorUserId: actor.userId, action: 'stickers.delete_pack', entityType: 'sticker_pack', entityId: id });
    });
  }

  importFiles(packId: string, files: string[], actor: Actor): StickerImportResult {
    this.get(packId);
    const skipped: StickerImportResult['skipped'] = [];
    let added = 0;
    for (const file of files) {
      const label = basename(file);
      try {
        if (this.repos.stickers.stickerCount(packId) >= MAX_STICKERS_PER_PACK) throw new AppError('VALIDATION', `A pack holds at most ${MAX_STICKERS_PER_PACK} stickers`);
        if (statSync(file).size > MAX_IMPORT_BYTES) throw new AppError('VALIDATION', 'Larger than 25 MB');
        const buf = readFileSync(file);
        const info = sniffImage(buf);
        if (!info || info.mime !== 'image/png') throw new AppError('VALIDATION', 'Not a PNG file (stickers need a transparent background)');
        if (info.width > MAX_STICKER_SIDE || info.height > MAX_STICKER_SIDE) throw new AppError('VALIDATION', `Larger than ${MAX_STICKER_SIDE} px`);
        if (info.width < 32 || info.height < 32) throw new AppError('VALIDATION', 'Too small (under 32 px)');
        const asset = this.assets.importBuffer(buf, label, 'sticker', actor);
        if (this.repos.stickers.hasAsset(packId, asset.id)) throw new AppError('VALIDATION', 'Already in this pack');
        const name = basename(label, extname(label)).replace(/[_-]+/g, ' ').replace(/[^\p{L}\p{N} .()'!]/gu, '').trim().slice(0, 40) || 'Sticker';
        this.repos.db.transaction(() => {
          this.repos.stickers.insertSticker({ id: randomUUID(), packId, assetId: asset.id, name, at: new Date().toISOString() });
          this.repos.audit.record({ actorUserId: actor.userId, action: 'stickers.add', entityType: 'sticker_pack', entityId: packId, details: { name } });
        });
        added++;
      } catch (e) {
        skipped.push({ file: label, reason: e instanceof AppError ? e.message : 'Could not be read' });
      }
    }
    return { pack: this.get(packId), added, skipped };
  }

  removeSticker(id: string, actor: Actor): StickerPack {
    const s = this.repos.stickers.sticker(id);
    if (!s) throw new AppError('NOT_FOUND', 'Sticker not found');
    this.repos.db.transaction(() => {
      this.repos.stickers.deleteSticker(id);
      this.repos.audit.record({ actorUserId: actor.userId, action: 'stickers.remove', entityType: 'sticker_pack', entityId: s.pack_id, details: { name: s.name } });
    });
    return this.get(s.pack_id);
  }

  /** Enabled packs with at least one sticker, for the customer screen. */
  kioskPacks(): KioskStickerPack[] {
    return this.list()
      .filter((p) => p.enabled && p.stickers.length > 0)
      .map((p) => ({ id: p.id, name: p.name, stickers: p.stickers.map((s) => ({ key: customStickerKey(s.id), name: s.name, url: s.url, width: s.width, height: s.height })) }));
  }
}

function toPack(p: StickerPackRow, rows: CustomStickerRow[]): StickerPack {
  return {
    id: p.id,
    name: p.name,
    enabled: !!Number(p.enabled),
    createdAt: p.created_at,
    stickers: rows.map((s) => ({ id: s.id, packId: s.pack_id, name: s.name, url: assetUrl(s.asset_id), width: Number(s.width ?? 0), height: Number(s.height ?? 0) }))
  };
}
