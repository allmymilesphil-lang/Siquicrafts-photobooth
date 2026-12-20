import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_PERMISSIONS } from '../../src/shared/schemas/template';
import { customizationSchema } from '../../src/shared/schemas/session';
import { checkCustomization } from '../../src/main/services/sessionService';
import { setupOwner, testContainer } from './helpers';

const actor = { userId: null };
const dir = mkdtempSync(join(tmpdir(), 'sqc-stickers-'));
function pngFile(name: string, w: number, h: number, seed = 0): string {
  const b = Buffer.alloc(48);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  b.writeUInt32BE(seed, 40);
  const p = join(dir, name);
  writeFileSync(p, b);
  return p;
}

describe('sticker packs', () => {
  it('creates packs, imports PNG stickers only, and offers enabled packs to the kiosk', () => {
    const c = testContainer();
    setupOwner(c);
    const pack = c.stickers.savePack(null, { name: 'Wedding' }, actor);
    expect(() => c.stickers.savePack(null, { name: 'wedding' }, actor)).toThrow(/exists/);
    const jpg = join(dir, 'photo.jpg');
    writeFileSync(jpg, Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 64, 0, 64, 0, 0, 0, 0, 0]));
    const r = c.stickers.importFiles(
      pack.id,
      [pngFile('just_married.png', 400, 300, 1), pngFile('rings.png', 300, 300, 2), pngFile('rings-copy.png', 300, 300, 2), jpg, pngFile('tiny.png', 10, 10, 3)],
      actor
    );
    expect(r.added).toBe(2);
    expect(r.skipped.map((s) => s.file)).toEqual(['rings-copy.png', 'photo.jpg', 'tiny.png']);
    expect(r.pack.stickers.map((s) => s.name)).toEqual(['just married', 'rings']);
    expect(r.pack.stickers[0]).toMatchObject({ width: 400, height: 300 });

    // Kiosk sees enabled packs with stickers, and only when stickers are on.
    const kp = c.kiosk.config().stickerPacks;
    expect(kp).toHaveLength(1);
    expect(kp[0]!.stickers[0]!.key).toBe(`custom:${r.pack.stickers[0]!.id}`);
    c.stickers.savePack(null, { name: 'Empty' }, actor);
    expect(c.kiosk.config().stickerPacks).toHaveLength(1);
    c.stickers.setPackEnabled(pack.id, false, actor);
    expect(c.kiosk.config().stickerPacks).toHaveLength(0);
    c.stickers.setPackEnabled(pack.id, true, actor);
    c.settings.update('kiosk', { ...c.settings.get('kiosk'), stickersEnabled: false }, actor);
    expect(c.kiosk.config().stickerPacks).toHaveLength(0);

    const after = c.stickers.removeSticker(r.pack.stickers[1]!.id, actor);
    expect(after.stickers).toHaveLength(1);
    c.stickers.deletePack(pack.id, actor);
    expect(c.stickers.list().map((p) => p.name)).toEqual(['Empty']);
  });

  it('only accepts uploaded stickers from enabled packs on a print', () => {
    const id = '0b5c1f3e-6b8a-4c55-9d7e-2f1a3b4c5d6e';
    const custom = customizationSchema.parse({ stickers: [{ id: `custom:${id}`, x: 100, y: 100, size: 120 }] });
    expect(() => checkCustomization(custom, DEFAULT_PERMISSIONS, { stickersEnabled: true, passportStamp: true }, new Set())).toThrow(/not available/);
    expect(checkCustomization(custom, DEFAULT_PERMISSIONS, { stickersEnabled: true, passportStamp: true }, new Set([id])).stickers).toHaveLength(1);
    expect(() => customizationSchema.parse({ stickers: [{ id: 'custom:../../etc', x: 1, y: 1, size: 50 }] })).toThrow();
  });
});
