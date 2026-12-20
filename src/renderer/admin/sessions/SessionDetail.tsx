import { useState } from 'react';
import type { SessionStatus, SessionSummary } from '@shared/schemas/session';
import { PHOTO_FILTER_LABEL } from '@shared/schemas/template';
import { formatManilaDateTime } from '@shared/util/time';
import { Badge, Button, Modal, Spinner, useToast, type Tone } from '../../design-system/components';
import { api, ApiError, useApi } from '../../lib/api';
import { useCan } from '../auth';

export const STATUS_LABEL: Record<SessionStatus, { text: string; tone: Tone }> = {
  completed: { text: 'Completed', tone: 'palm' },
  in_progress: { text: 'In progress', tone: 'sunset' },
  abandoned: { text: 'Abandoned', tone: 'neutral' },
  failed: { text: 'Failed', tone: 'danger' }
};

export function SessionStatusBadge({ status }: { status: SessionStatus }) {
  const s = STATUS_LABEL[status];
  return <Badge tone={s.tone}>{s.text}</Badge>;
}

export const whereLabel = (s: Pick<SessionSummary, 'mode' | 'eventName'>) => (s.mode === 'event' ? s.eventName ?? 'Event' : 'Tourist Mode');

/** Full view of one session: final print, original photos, choices, and staff actions. */
export function SessionDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const toast = useToast();
  const d = useApi('sessions:get', { id });
  const canDelete = useCan('sessions.delete');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  const savePrint = async () => {
    try {
      const r = await api('sessions:saveFinal', { id });
      if (r.saved) toast('Print file saved');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    }
  };
  const deletePhotos = async () => {
    setBusy(true);
    try {
      d.setData(await api('sessions:deletePhotos', { id }));
      toast('Photos deleted from this booth');
      setConfirm(false);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const s = d.data;
  return (
    <Modal
      title={s ? `Session ${s.shortCode}` : 'Session'}
      onClose={onClose}
      actions={
        confirm ? (
          <>
            <span className="field__hint" style={{ marginRight: 'auto' }}>
              Delete this session's photos from the booth? This cannot be undone. The record stays for your statistics.
            </span>
            <Button onClick={() => setConfirm(false)}>Keep photos</Button>
            <Button variant="danger" loading={busy} onClick={() => void deletePhotos()}>
              Delete photos
            </Button>
          </>
        ) : (
          <>
            {canDelete && s && !s.photosDeletedAt && s.status !== 'in_progress' && (
              <Button variant="ghost" icon="trash" onClick={() => setConfirm(true)} style={{ marginRight: 'auto' }}>
                Delete photos
              </Button>
            )}
            <Button onClick={onClose}>Close</Button>
            {s?.finalUrl && (
              <Button variant="primary" icon="download" onClick={() => void savePrint()}>
                Save print file
              </Button>
            )}
          </>
        )
      }
    >
      {!s ? (
        <Spinner />
      ) : (
        <div className="sdetail">
          <div className="sdetail__final">
            {s.finalUrl ? (
              <img src={s.finalUrl} alt={`Final print for session ${s.shortCode}`} />
            ) : (
              <div className="sdetail__none">{s.photosDeletedAt ? `Photos deleted ${formatManilaDateTime(s.photosDeletedAt)}` : 'No final print'}</div>
            )}
          </div>
          <div className="sdetail__info">
            <div className="row">
              <SessionStatusBadge status={s.status} />
              {s.isDemo && <Badge tone="sunset">Demo</Badge>}
            </div>
            <dl className="dkv">
              <dt>Where</dt>
              <dd>{whereLabel(s)}</dd>
              <dt>Design</dt>
              <dd>{s.templateName ? `${s.templateName} · v${s.templateVersion}` : '—'}</dd>
              <dt>Started</dt>
              <dd>{formatManilaDateTime(s.startedAt)}</dd>
              <dt>Finished</dt>
              <dd>{s.completedAt ? formatManilaDateTime(s.completedAt) : '—'}</dd>
              <dt>Photos</dt>
              <dd>
                {s.photoCount} · retakes used {s.retakesUsed}
              </dd>
              {s.customization && (
                <>
                  <dt>Filter</dt>
                  <dd>{PHOTO_FILTER_LABEL[s.customization.filter]}</dd>
                  {s.customization.customerName && (
                    <>
                      <dt>Name</dt>
                      <dd>{s.customization.customerName}</dd>
                    </>
                  )}
                  {s.customization.personalMessage && (
                    <>
                      <dt>Message</dt>
                      <dd>{s.customization.personalMessage}</dd>
                    </>
                  )}
                  {s.customization.color && (
                    <>
                      <dt>Color</dt>
                      <dd>
                        <span className="swatch-dot" style={{ background: s.customization.color }} /> {s.customization.color}
                      </dd>
                    </>
                  )}
                </>
              )}
              {s.finalSize && (
                <>
                  <dt>Print file</dt>
                  <dd>
                    {s.finalSize.width}×{s.finalSize.height} px PNG
                  </dd>
                </>
              )}
            </dl>
            {s.originals.length > 0 && (
              <>
                <h3 className="side-title">Original photos</h3>
                <div className="sdetail__originals">
                  {s.originals.map((o) => (
                    <figure key={o.captureIndex}>
                      <img src={o.url} alt={`Original photo ${o.captureIndex}`} />
                      <figcaption>
                        {o.captureIndex} · {o.width}×{o.height}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
