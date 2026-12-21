import { useState } from 'react';
import { PAYMENT_METHOD_LABEL, type SessionListFilter } from '@shared/schemas/session';
import { formatManilaDateTime } from '@shared/util/time';
import { Badge, Card, EmptyState, Segmented, SelectField, Spinner, TextField } from '../../design-system/components';
import { useApi } from '../../lib/api';
import { PageHeader } from '../AdminLayout';
import { SessionDetailModal, SessionStatusBadge, whereLabel } from './SessionDetail';

const PAGE = 50;

function EventFilter({ value, onChange }: { value: SessionListFilter['eventId']; onChange: (v: SessionListFilter['eventId']) => void }) {
  const events = useApi('events:list', { status: 'all', search: '' });
  return (
    <SelectField
      label="Where"
      value={value}
      onChange={(e) => onChange(e.target.value as SessionListFilter['eventId'])}
      options={[
        { value: 'all', label: 'All sessions' },
        { value: 'tourist', label: 'Tourist Mode' },
        ...(events.data ?? []).map((e) => ({ value: e.id, label: e.name }))
      ]}
    />
  );
}

export function SessionsPage() {
  const [status, setStatus] = useState<SessionListFilter['status']>('completed');
  const [eventId, setEventId] = useState<SessionListFilter['eventId']>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const list = useApi('sessions:list', { status, eventId, search, withPhotos: false, limit: PAGE, offset: page * PAGE });

  return (
    <>
      <PageHeader title="Sessions" subtitle="Every photo session on this booth, newest first. Times are Philippine time." />
      <div className="filters">
        <Segmented
          label="Status"
          value={status}
          onChange={(v) => (setStatus(v), setPage(0))}
          options={[
            { value: 'completed', label: 'Completed' },
            { value: 'abandoned', label: 'Abandoned' },
            { value: 'in_progress', label: 'In progress' },
            { value: 'all', label: 'All' }
          ]}
        />
        <EventFilter value={eventId} onChange={(v) => (setEventId(v), setPage(0))} />
        <TextField label="Session code" placeholder="e.g. K7M2QX" value={search} onChange={(e) => (setSearch(e.target.value), setPage(0))} maxLength={10} />
      </div>
      {!list.data ? (
        <Spinner />
      ) : list.data.total === 0 ? (
        <EmptyState icon="sessions" title="No sessions here yet">
          Sessions appear when customers take photos on the booth screen.
        </EmptyState>
      ) : (
        <Card>
          <table className="table sessions-table">
            <thead>
              <tr>
                <th>Print</th>
                <th>Code</th>
                <th>Started</th>
                <th>Where</th>
                <th>Design</th>
                <th>Photos</th>
                <th>Paid</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((s) => (
                <tr key={s.id} className="is-clickable" onClick={() => setOpen(s.id)}>
                  <td>
                    <span className="sthumb">{s.finalUrl ? <img src={s.finalUrl} alt="" /> : null}</span>
                  </td>
                  <td>
                    <button type="button" className="linklike mono" onClick={() => setOpen(s.id)}>
                      {s.shortCode}
                    </button>
                  </td>
                  <td>{formatManilaDateTime(s.startedAt)}</td>
                  <td>{whereLabel(s)}</td>
                  <td>{s.templateName ? `${s.templateName} · v${s.templateVersion}` : '—'}</td>
                  <td>{s.photoCount}</td>
                  <td>
                    {s.status !== 'completed' || s.isDemo ? (
                      '—'
                    ) : s.paymentMethod ? (
                      <Badge tone="palm">{PAYMENT_METHOD_LABEL[s.paymentMethod]}</Badge>
                    ) : (
                      <span className="field__hint">Not yet</span>
                    )}
                  </td>
                  <td>
                    <SessionStatusBadge status={s.status} />
                    {s.photosDeletedAt && s.status === 'completed' && <span className="field__hint"> photos deleted</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.data.total > PAGE && (
            <div className="row row--between" style={{ marginTop: 12 }}>
              <span className="field__hint">
                {page * PAGE + 1}–{Math.min((page + 1) * PAGE, list.data.total)} of {list.data.total}
              </span>
              <div className="row">
                <button type="button" className="btn btn--ghost btn--sm" disabled={page === 0} onClick={() => setPage(page - 1)}>
                  Previous
                </button>
                <button type="button" className="btn btn--ghost btn--sm" disabled={(page + 1) * PAGE >= list.data.total} onClick={() => setPage(page + 1)}>
                  Next
                </button>
              </div>
            </div>
          )}
        </Card>
      )}
      {open && <SessionDetailModal id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

export function GalleryPage() {
  const [eventId, setEventId] = useState<SessionListFilter['eventId']>('all');
  const [open, setOpen] = useState<string | null>(null);
  const list = useApi('sessions:list', { status: 'completed', eventId, search: '', withPhotos: true, limit: 200, offset: 0 });
  return (
    <>
      <PageHeader title="Photo Gallery" subtitle="Finished prints still stored on this booth. Private: only signed-in staff can see them." />
      <div className="filters">
        <EventFilter value={eventId} onChange={setEventId} />
      </div>
      {!list.data ? (
        <Spinner />
      ) : list.data.items.length === 0 ? (
        <EmptyState icon="gallery" title="No photos yet">
          Finished prints appear here after customers complete a session.
        </EmptyState>
      ) : (
        <div className="gallery">
          {list.data.items.map((s) => (
            <button key={s.id} type="button" className="gallery__item" onClick={() => setOpen(s.id)} aria-label={`Open session ${s.shortCode}`}>
              <span className="gallery__img">{s.finalUrl && <img src={s.finalUrl} alt="" loading="lazy" />}</span>
              <span className="gallery__meta">
                <strong className="mono">{s.shortCode}</strong>
                <span className="field__hint">
                  {formatManilaDateTime(s.completedAt)} · {whereLabel(s)}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
      {open && <SessionDetailModal id={open} onClose={() => setOpen(null)} />}
    </>
  );
}
