import { sheetGrid, type SheetSpec } from '@shared/schemas/printing';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * Builds the HTML page for one printed sheet: the paper size, how many prints per sheet, and how each print
 * is fitted (exact size, scaled to fit, or cropped to fill). Designs on their side are turned to match the paper. Pure function so it can be unit tested.
 */
export function sheetHtml(spec: SheetSpec, imageDataUrl: string | null): string {
  const W = spec.paperWidthMm;
  const H = spec.paperHeightMm;
  // 1 or 2 prints side by side, or a grid of small pieces (4 = 2 x 2, 8 = 4 across and 2 down).
  const g = sheetGrid(spec.perSheet);
  const slotW = W / g.cols;
  const slotH = H / g.rows;
  const dx = spec.offsetXMm ?? 0;
  const dy = spec.offsetYMm ?? 0;
  const k = (spec.scalePct ?? 100) / 100;
  const adjust = dx || dy || k !== 1 ? `transform: translate(${dx}mm, ${dy}mm) scale(${k}); transform-origin: center;` : '';
  const imgStyle =
    spec.fit === 'exact'
      ? `width:${spec.itemWidthMm}mm;height:${spec.itemHeightMm}mm;`
      : spec.fit === 'crop'
        ? 'width:100%;height:100%;object-fit:cover;'
        : 'width:100%;height:100%;object-fit:contain;';
  // A design on its side is laid out in a box with the sides swapped, then turned a quarter turn into its place.
  const turned = spec.fit === 'exact' ? `width:${spec.itemHeightMm}mm;height:${spec.itemWidthMm}mm;` : `width:${slotH}mm;height:${slotW}mm;object-fit:${spec.fit === 'crop' ? 'cover' : 'contain'};`;
  const exactSlack = spec.fit === 'exact' && (slotW - spec.itemWidthMm > 1 || slotH - spec.itemHeightMm > 1);
  // Around each print when paper is left over, otherwise along the shared edge of neighbouring prints.
  const cutBox = spec.cutGuides && exactSlack ? `<i class="cut" style="left:50%;top:50%;width:${spec.itemWidthMm}mm;height:${spec.itemHeightMm}mm;transform:translate(-50%,-50%)"></i>` : '';
  const cutLines = !spec.cutGuides || exactSlack ? '' : [
    ...Array.from({ length: g.cols - 1 }, (_, i) => `<i class="cut cut--v" style="left:${slotW * (i + 1)}mm"></i>`),
    ...Array.from({ length: g.rows - 1 }, (_, i) => `<i class="cut cut--h" style="top:${slotH * (i + 1)}mm"></i>`)
  ].join('');
  const slot = (i: number) => {
    if (spec.test || !imageDataUrl) {
      const boxW = spec.fit === 'exact' ? `${spec.itemWidthMm}mm` : '100%';
      const boxH = spec.fit === 'exact' ? `${spec.itemHeightMm}mm` : '100%';
      return `<div class="slot"><div class="test" style="width:${boxW};height:${boxH}">
        <b>SiquiCrafts test print</b><span>Paper ${W}×${H} mm</span><span>Print ${spec.itemWidthMm.toFixed(1)}×${spec.itemHeightMm.toFixed(1)} mm · ${esc(spec.fit)}</span><span>${i + 1} of ${spec.perSheet}</span>
        <i class="c tl"></i><i class="c tr"></i><i class="c bl"></i><i class="c br"></i></div>${cutBox}</div>`;
    }
    return `<div class="slot"><img${spec.rotate ? ' class="turned"' : ''} src="${imageDataUrl}" style="${spec.rotate ? turned : imgStyle}" alt="">${cutBox}</div>`;
  };
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<style>
@page { size: ${W}mm ${H}mm; margin: 0; }
html, body { margin: 0; padding: 0; width: ${W}mm; height: ${H}mm; overflow: hidden; background: #fff; }
.sheet { position: relative; display: flex; flex-wrap: wrap; align-content: flex-start; width: ${W}mm; height: ${H}mm; ${adjust} }
.slot { width: ${slotW}mm; height: ${slotH}mm; display: flex; align-items: center; justify-content: center; overflow: hidden; position: relative; }
img { display: block; }${spec.rotate ? '\n.turned { position: absolute; left: 50%; top: 50%; max-width: none; transform: translate(-50%, -50%) rotate(90deg); }' : ''}
.test { position: relative; box-sizing: border-box; border: 0.3mm dashed #00265C; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1.5mm; font: 2.6mm sans-serif; color: #00265C; text-align: center; }
.test b { font-size: 3.2mm; }
${spec.perSheet > 2 ? '.test { font-size: 1.5mm; gap: 0.8mm; padding: 1mm; } .test b { font-size: 1.9mm; } .c { width: 2.5mm; height: 2.5mm; }' : ''}
.c { position: absolute; width: 5mm; height: 5mm; border: 0 solid #EC3F7C; }
.tl { top: 0; left: 0; border-top-width: 0.6mm; border-left-width: 0.6mm; }
.tr { top: 0; right: 0; border-top-width: 0.6mm; border-right-width: 0.6mm; }
.bl { bottom: 0; left: 0; border-bottom-width: 0.6mm; border-left-width: 0.6mm; }
.br { bottom: 0; right: 0; border-bottom-width: 0.6mm; border-right-width: 0.6mm; }
${spec.cutGuides ? '.cut { position: absolute; box-sizing: border-box; border: 0.2mm dashed #8a8a8a; } .cut--v { top: 0; bottom: 0; border-width: 0 0 0 0.2mm; } .cut--h { left: 0; right: 0; border-width: 0.2mm 0 0; }' : ''}
</style></head><body><div class="sheet">${Array.from({ length: spec.perSheet }, (_, i) => slot(i)).join('')}${cutLines}</div></body></html>`;
}
