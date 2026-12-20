import { describe, expect, it } from 'vitest';
import { DEFAULT_PERMISSIONS, layoutSchema, type TemplateLayout } from '../../src/shared/schemas/template';
import { customizationSchema } from '../../src/shared/schemas/session';
import { ownDesignSchema } from '../../src/shared/schemas/ownDesign';
import { applyOwnDesign, defaultOwnDesign, fitOwnText, newOwnText } from '../../src/shared/render/ownDesign';
import { checkCustomization } from '../../src/main/services/sessionService';

const geo = { rotation: 0, opacity: 1, visible: true, locked: false };
const photo = (n: number, y: number) => ({
  ...geo,
  id: `p${n}`,
  name: `Photo ${n}`,
  type: 'photo' as const,
  x: 40,
  y,
  w: 520,
  h: 360,
  captureIndex: n,
  mask: 'rect' as const,
  cornerRadius: 0,
  fit: 'cover' as const,
  placeholderColor: '#EEEEEE'
});
/** A 2x6 strip with three photos, a background picture and a footer text, like the real strip designs. */
const strip: TemplateLayout = layoutSchema.parse({
  schema: 'sqc-template@1',
  orientation: 'portrait',
  widthPx: 600,
  heightPx: 1800,
  dpi: 300,
  bleedPx: 0,
  safePx: 35,
  background: '#FFFFFF',
  layers: [
    { ...geo, id: 'bg', name: 'Art', type: 'image', role: 'background', assetId: '0b5c1f3e-6b8a-4c55-9d7e-2f1a3b4c5d6e', x: 0, y: 0, w: 600, h: 1800, fit: 'cover' },
    photo(1, 60),
    photo(2, 440),
    photo(3, 820),
    {
      ...geo,
      id: 't',
      name: 'Place',
      type: 'text',
      binding: 'static',
      text: 'Paliton',
      x: 40,
      y: 1300,
      w: 520,
      h: 120,
      fontFamily: 'Dancing Script Variable',
      fontSize: 80,
      fontWeight: 700,
      italic: false,
      color: '#000000',
      align: 'center',
      letterSpacing: 0,
      usesCustomerColor: false
    }
  ]
});

describe('Guests creating their own design', () => {
  it('keeps the photo slots and replaces all artwork', () => {
    const own = { ...defaultOwnDesign(strip), background: 'dots' as const, frame: '#1D3557', photoShape: 'oval' as const };
    const out = applyOwnDesign(strip, own);
    expect(layoutSchema.safeParse(out).success).toBe(true);
    const photos = out.layers.filter((l) => l.type === 'photo');
    expect(photos.map((p) => [p.x, p.y, p.w, p.h, p.type === 'photo' && p.captureIndex])).toEqual(strip.layers.filter((l) => l.type === 'photo').map((p) => [p.x, p.y, p.w, p.h, p.type === 'photo' && p.captureIndex]));
    expect(photos.every((p) => p.type === 'photo' && p.mask === 'circle')).toBe(true);
    expect(out.layers.some((l) => l.type === 'image')).toBe(false);
    expect(out.layers.filter((l) => l.type === 'shape')).toHaveLength(3);
    expect(out.layers.filter((l) => l.type === 'text').map((l) => l.type === 'text' && l.text)).toEqual(['Siquijor']);
    expect(out.background).toBe(own.color);
    expect(out.backgroundPattern).toEqual({ kind: 'dots', color: own.color2 });
    expect([out.widthPx, out.heightPx, out.dpi]).toEqual([600, 1800, 300]);
  });

  it('puts new text in free space, not on a photo', () => {
    const t = newOwnText(strip, []);
    // The biggest gap is under the last photo (y 1180 to 1800).
    expect(t.y).toBeGreaterThan(1180);
    expect(t.y).toBeLessThan(1800);
  });

  it('keeps text on the print and within sensible sizes', () => {
    const t = fitOwnText({ text: 'Hi', font: 'Bebas Neue', color: '#000000', x: -50, y: 5000, size: 9999, rotation: 200 }, strip);
    expect(t.x).toBe(0);
    expect(t.y).toBe(1800);
    expect(t.size).toBe(180);
    expect(t.rotation).toBe(-160);
  });

  it('only accepts built-in choices', () => {
    const ok = defaultOwnDesign(strip);
    expect(ownDesignSchema.safeParse(ok).success).toBe(true);
    expect(ownDesignSchema.safeParse({ ...ok, background: 'photo' }).success).toBe(false);
    expect(ownDesignSchema.safeParse({ ...ok, texts: [{ ...ok.texts[0], font: 'Comic Sans' }] }).success).toBe(false);
    expect(ownDesignSchema.safeParse({ ...ok, texts: Array(4).fill(ok.texts[0]) }).success).toBe(false);
  });

  it('the booth prints own designs only from a Session Pass, without name or color fields', () => {
    const custom = customizationSchema.parse({ customerName: 'Ana', color: '#123456', own: defaultOwnDesign(strip) });
    expect(() => checkCustomization(custom, DEFAULT_PERMISSIONS)).toThrow(/Session Pass/);
    const r = checkCustomization(custom, DEFAULT_PERMISSIONS, { stickersEnabled: true, passportStamp: true, ownDesigns: true });
    expect(r.own?.texts).toHaveLength(1);
    expect([r.customerName, r.color]).toEqual(['', null]);
    // Older passes without an own design still work.
    expect(customizationSchema.parse({}).own).toBeNull();
  });
});
