import { useEffect, useState } from 'react';
import { pxToMm } from '@shared/schemas/printFormat';
import { photoSlotCount, type TemplateLayout, type TemplatePermissions } from '@shared/schemas/template';
import { Alert, Button, Segmented, TextField, useToast } from '../../design-system/components';
import { api, ApiError } from '../../lib/api';
import { canvasSize, drawLayout, ensureFonts, loadLayoutImages, renderToPng, samplePhotos } from '../../rendering/renderTemplate';

/** Customer-eye preview using the shared renderer, plus a full-resolution test print export. */
export function PreviewModal({
  name,
  layout,
  permissions,
  assetUrls,
  onClose
}: {
  name: string;
  layout: TemplateLayout;
  permissions: TemplatePermissions;
  assetUrls: Record<string, string>;
  onClose: () => void;
}) {
  const toast = useToast();
  const [photos, setPhotos] = useState<'sample' | 'empty'>('sample');
  const [customerName, setCustomerName] = useState('Maria');
  const [message, setMessage] = useState('Island memories!');
  const [color, setColor] = useState<string | null>(permissions.colors === 'presets' ? (permissions.colorPresets[0] ?? null) : null);
  const [src, setSrc] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const values = { customerName, personalMessage: message, customerColor: color, eventName: 'Event name' };

  useEffect(() => {
    let alive = true;
    (async () => {
      await ensureFonts(layout);
      const images = await loadLayoutImages(layout, assetUrls);
      const maxSide = 1100;
      const full = canvasSize(layout, { scale: 1, includeBleed: false });
      const scale = Math.min(1, maxSide / Math.max(full.width, full.height));
      const s = canvasSize(layout, { scale, includeBleed: false });
      const c = document.createElement('canvas');
      c.width = s.width;
      c.height = s.height;
      drawLayout(c.getContext('2d')!, layout, {
        scale,
        includeBleed: false,
        images,
        photos: photos === 'sample' ? samplePhotos(8) : undefined,
        values,
        labelPlaceholders: true
      });
      if (alive) setSrc(c.toDataURL('image/png'));
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, assetUrls, photos, customerName, message, color]);

  const exportPrint = async () => {
    setExporting(true);
    try {
      const dataUrl = await renderToPng(layout, assetUrls, { scale: 1, includeBleed: true, photos: photos === 'sample' ? samplePhotos(8) : undefined, values, labelPlaceholders: true });
      const r = await api('templates:exportPng', { name, dataUrl });
      if (r.saved) toast('Test print saved');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setExporting(false);
    }
  };

  const mm = (px: number) => pxToMm(px, layout.dpi).toFixed(1);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal modal--wide" role="dialog" aria-modal="true" aria-label="Template preview">
        <div className="preview-modal">
          <div className="preview-modal__image">{src ? <img src={src} alt={`Preview of ${name}`} /> : <span className="spinner" />}</div>
          <div className="stack">
            <h2 className="modal__title">Preview</h2>
            <p className="page-sub">
              {layout.widthPx} × {layout.heightPx} px at {layout.dpi} dpi ({mm(layout.widthPx)} × {mm(layout.heightPx)} mm)
              {layout.bleedPx > 0 && `, plus ${mm(layout.bleedPx)} mm bleed`}. Needs {photoSlotCount(layout)} photo(s).
            </p>
            <Segmented label="Photos" value={photos} onChange={setPhotos} options={[{ value: 'sample', label: 'Sample photos' }, { value: 'empty', label: 'Empty slots' }]} />
            {permissions.customerName === 'editable' && <TextField label="Sample customer name" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />}
            {permissions.personalMessage === 'editable' && (
              <TextField label="Sample message" value={message} maxLength={permissions.personalMessageMaxLength} onChange={(e) => setMessage(e.target.value)} />
            )}
            {permissions.colors === 'presets' && (
              <div className="field">
                <span className="field__label">Customer color</span>
                <div className="presets">
                  {permissions.colorPresets.map((c) => (
                    <button key={c} type="button" className={`swatch${c === color ? ' is-on' : ''}`} style={{ background: c }} aria-label={c} onClick={() => setColor(c)} />
                  ))}
                </div>
              </div>
            )}
            <Alert tone="info">Sample photos are generated placeholders, not real photos. The exported test print uses the same drawing code as the editor.</Alert>
            <div className="row">
              <Button variant="primary" icon="print" loading={exporting} onClick={() => void exportPrint()}>
                Export full-resolution test print
              </Button>
              <Button onClick={onClose}>Close</Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
