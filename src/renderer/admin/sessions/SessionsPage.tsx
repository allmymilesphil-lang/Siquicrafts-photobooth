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

export function Pager({ page, total, size, onPage }: { page: number; total: number; size: number; onPage: (p: number) => void }) {
  if (total <= size) return null;
  return (
    <div className="row row--between" style={{ marginTop: 12 }}>
      <span className="field__hint">
        {page * size + 1}–{Math.min((page + 1) * size, total)} of {total}
      </span>
      <div className="row">
        <button type="button" className="btn btn--ghost btn--sm" disabled={page === 0} onClick={() => onPage(page - 1)}>
          Previous
        </button>
        <button type="button" className="btn btn--ghost btn--sm" disabled={(page + 1) * size >= total} onClick={() => onPage(page + 1)}>
          Next
        </button>
      </div>
    </div>
  );
}

export function SessionsPage() {
  return (
    <>
      <PageHeader title="Sessions" subtitle="Every photo session on this booth, newest first. Times are Philippine time." />
      <SessionHistory />
    </>
  );
}

/** Session list with filters. With `event`, only the sessions of that event. */
export function SessionHistory({ event, hidePaid = false }: { event?: string; hidePaid?: boolean }) {
  const [status, setStatus] = useState<SessionListFilter['status']>('completed');
  const [where, setWhere] = useState<SessionListFilter['eventId']>('all');
  const eventId = event ?? where;
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const list = useApi('sessions:list', { status, eventId, search, withPhotos: false, limit: PAGE, offset: page * PAGE });

  return (
    <>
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
        {!event && <EventFilter value={eventId} onChange={(v) => (setWhere(v), setPage(0))} />}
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
                {!event && <th>Where</th>}
                <th>Design</th>
                <th>Photos</th>
                {!hidePaid && <th>Paid</th>}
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
                  {!event && <td>{whereLabel(s)}</td>}
                  <td>{s.templateName ? `${s.templateName} · v${s.templateVersion}` : '—'}</td>
                  <td>{s.photoCount}</td>
                  {!hidePaid && (
                    <td>
                      {s.status !== 'completed' || s.isDemo ? (
                        '—'
                      ) : s.paymentMethod ? (
                        <Badge tone="palm">{PAYMENT_METHOD_LABEL[s.paymentMethod]}</Badge>
                      ) : (
                        <span className="field__hint">Not yet</span>
                      )}
                    </td>
                  )}
                  <td>
                    <SessionStatusBadge status={s.status} />
                    {s.photosDeletedAt && s.status === 'completed' && <span className="field__hint"> photos deleted</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager page={page} total={list.data.total} size={PAGE} onPage={setPage} />
        </Card>
      )}
      {open && <SessionDetailModal id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

export function GalleryPage() {
  return (
    <>
      <PageHeader title="Photo Gallery" subtitle="Finished prints still stored on this booth. Private: only signed-in staff can see them." />
      <Gallery />
    </>
  );
}

const GALLERY_PAGE = 200;

/** Finished prints. With `event`, only the prints of that event. */
export function Gallery({ event }: { event?: string }) {
  const [where, setWhere] = useState<SessionListFilter['eventId']>('all');
  const eventId = event ?? where;
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const list = useApi('sessions:list', { status: 'completed', eventId, search: '', withPhotos: true, limit: GALLERY_PAGE, offset: page * GALLERY_PAGE });
  return (
    <>
      {!event && (
        <div className="filters">
          <EventFilter value={eventId} onChange={(v) => (setWhere(v), setPage(0))} />
        </div>
      )}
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
                  {formatManilaDateTime(s.completedAt)}
                  {!event && ` · ${whereLabel(s)}`}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
      {list.data && <Pager page={page} total={list.data.total} size={GALLERY_PAGE} onPage={setPage} />}
      {open && <SessionDetailModal id={open} onClose={() => setOpen(null)} />}
    </>
  );
}
