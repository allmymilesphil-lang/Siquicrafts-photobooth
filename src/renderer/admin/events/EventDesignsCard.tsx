import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { EVENT_LAYOUTS } from '@shared/eventLayouts';
import type { EventDesign } from '@shared/schemas/eventDesign';
import { Alert, Badge, Button, Card, Modal, Spinner, useToast } from '../../design-system/components';
import { Icon } from '../../design-system/Icon';
import { PrintPreviewModal } from './PrintPreviewModal';
import { api, ApiError, useApi } from '../../lib/api';

/** The print designs of one event. Guests choose from these at the booth. */
export function EventDesignsCard({ eventId, readOnly, dirty, publicTemplates }: { eventId: string; readOnly: boolean; dirty: boolean; publicTemplates: boolean }) {
  const nav = useNavigate();
  const toast = useToast();
  const designs = useApi('eventDesigns:list', { eventId });
  const [previewing, setPreviewing] = useState<EventDesign | null>(null);
  const [removing, setRemoving] = useState<EventDesign | null>(null);
  const layoutName = (d: EventDesign) => EVENT_LAYOUTS.find((l) => l.id === d.layoutId)?.name ?? d.templateName;

  const remove = async (d: EventDesign) => {
    try {
      designs.setData(await api('eventDesigns:delete', { id: d.id }));
      toast('Design removed');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    }
    setRemoving(null);
  };

  return (
    <Card
      title="Print designs"
      subtitle="What guests of this event choose from. Each design is a print size, a photo layout and a theme, with this event's details on it."
      actions={
        !readOnly && (
          <Button size="sm" variant="primary" icon="plus" disabled={dirty} onClick={() => nav(`/events/${eventId}/designs/new`)}>
            Add design
          </Button>
        )
      }
    >
      {!readOnly && dirty && <Alert tone="info">Save your changes before adding or editing a design.</Alert>}
      {!designs.data ? (
        <Spinner />
      ) : designs.data.length === 0 ? (
        <p className="page-sub">No designs yet. {publicTemplates ? 'Until you add one, or choose a library template below, guests see your public templates.' : 'Add one, or choose a library template below, before you use this event on the booth.'}</p>
      ) : (
        <div className="design-grid">
          {designs.data.map((d) => (
            <div key={d.id} className="design-card">
              <div className="design-card__thumb">{d.previewUrl ? <img src={d.previewUrl} alt="" /> : <Icon name="image" size={28} />}</div>
              <div className="design-card__text">
                <strong>{layoutName(d)}</strong>
                <span className="field__hint">
                  {d.formatName} · {d.photoSlots} photo{d.photoSlots === 1 ? '' : 's'}
                </span>
                <span className="field__hint">{d.look ? `Theme: ${d.look.name}` : 'No theme'}</span>
                {d.editedByHand && <Badge tone="sunset">Changed in Template Editor</Badge>}
                <Button size="sm" icon="print" aria-label={`Print preview of ${layoutName(d)}`} onClick={() => setPreviewing(d)}>
                  Print preview
                </Button>
                {!readOnly && (
                  <div className="row">
                    <Button size="sm" icon="edit" disabled={dirty} aria-label={`Edit ${layoutName(d)}`} onClick={() => nav(`/events/${eventId}/designs/${d.id}`)}>
                      Edit
                    </Button>
                    <Button size="sm" variant="ghost" aria-label={`Remove ${layoutName(d)}`} onClick={() => setRemoving(d)}>
                      Remove
                    </Button>
                  </div>
                )}
                {!readOnly && d.editedByHand && <span className="field__hint">Event changes no longer update this design. <Link to={`/template-editor/${d.templateId}`}>Open in Template Editor</Link></span>}
              </div>
            </div>
          ))}
        </div>
      )}
      {previewing && <PrintPreviewModal design={previewing} name={layoutName(previewing)} onClose={() => setPreviewing(null)} />}
      {removing && (
        <Modal
          title={`Remove "${layoutName(removing)}"?`}
          onClose={() => setRemoving(null)}
          actions={
            <>
              <Button onClick={() => setRemoving(null)}>Cancel</Button>
              <Button variant="danger" onClick={() => void remove(removing)}>
                Remove design
              </Button>
            </>
          }
        >
          <p>Guests can no longer choose it at this event. Photos already taken with it can still be reprinted.</p>
        </Modal>
      )}
    </Card>
  );
}
