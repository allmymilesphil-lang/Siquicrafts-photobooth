import { useEffect, useState } from 'react';
import type { EventDesign } from '@shared/schemas/eventDesign';
import type { SheetPreview } from '@shared/schemas/printing';
import { Alert, Button, Modal, Spinner, useToast } from '../../design-system/components';
import { api, ApiError } from '../../lib/api';
import { useCan } from '../auth';
import { designPicture } from './designs';

const PX_PER_MM = 96 / 25.4;
const MAX_W = 330;
const MAX_H = 440;
const FIT_TEXT = { exact: 'printed at exact size', scale: 'made slightly smaller to fit', crop: 'edges trimmed to fill the paper' };

/** One sheet as it will come out of the printer this event uses, with a real test print. */
export function PrintPreviewModal({ design, name, onClose }: { design: EventDesign; name: string; onClose: () => void }) {
  const toast = useToast();
  const canPrint = useCan('booth.launch');
  const [sheet, setSheet] = useState<SheetPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let alive = true;
    designPicture(design, false)
      .then((png) => api('print:designPreview', { designId: design.id, png }))
      .then((s) => alive && setSheet(s))
      .catch((e) => alive && setError(e instanceof ApiError ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [design]);

  const test = async () => {
    setSending(true);
    try {
      await api('print:designTest', { designId: design.id, png: await designPicture(design, true) });
      toast('Test print sent. Follow it in Print Manager.');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    }
    setSending(false);
  };

  const w = (sheet?.paperWidthMm ?? 1) * PX_PER_MM;
  const h = (sheet?.paperHeightMm ?? 1) * PX_PER_MM;
  const k = Math.min(MAX_W / w, MAX_H / h);
  return (
    <Modal
      title={`Print preview · ${name}`}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Close</Button>
          {canPrint && (
            <Button variant="primary" icon="print" loading={sending} disabled={!sheet} onClick={() => void test()}>
              Test print
            </Button>
          )}
        </>
      }
    >
      {error ? (
        <Alert tone="warn">{error}</Alert>
      ) : !sheet ? (
        <Spinner />
      ) : (
        <div className="sheet-preview">
          <div className="sheet-preview__paper" style={{ width: w * k, height: h * k }}>
            <iframe title="Sheet preview" sandbox="" srcDoc={sheet.html} style={{ width: w, height: h, transform: `scale(${k})` }} />
          </div>
          <div className="stack">
            <p>
              <strong>{sheet.printerName}</strong>
              <br />
              {sheet.paperWidthMm} × {sheet.paperHeightMm} mm paper{sheet.borderless ? ', borderless' : ''}
              <br />
              {sheet.perSheet === 1 ? '1 print per sheet' : `${sheet.perSheet} prints per sheet`}, {FIT_TEXT[sheet.fit]}
              <br />
              Cut guides {sheet.cutGuides ? 'on' : 'off'}
            </p>
            {!sheet.connected && <Alert tone="warn">This printer is not found on this computer right now.</Alert>}
            {!sheet.confirmed && <Alert tone="warn">This paper setup is not confirmed yet. Make a test print, check it, then press "It printed right" in Print Manager.</Alert>}
            <p className="field__hint">Sample photos. The test print uses one real sheet.</p>
          </div>
        </div>
      )}
    </Modal>
  );
}
