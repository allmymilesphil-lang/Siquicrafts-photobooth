import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { EventListItem, EventStatus } from '@shared/schemas/event';
import { formatCalendarDate } from '@shared/util/time';
import { Alert, Badge, Button, Card, EmptyState, Modal, Segmented, Spinner, useToast } from '../../design-system/components';
import { Icon } from '../../design-system/Icon';
import { api, ApiError, useApi } from '../../lib/api';
import { useCan } from '../auth';
import { PageHeader } from '../AdminLayout';

type Filter = EventStatus | 'all';

export function StatusBadge({ status, live }: { status: EventStatus; live?: boolean }) {
  if (live) return <Badge tone="coral" dot>Live on booth</Badge>;
  if (status === 'active') return <Badge tone="palm">Active</Badge>;
  if (status === 'archived') return <Badge>Archived</Badge>;
  return <Badge tone="sunset">Draft</Badge>;
}

export function EventsPage() {
  const nav = useNavigate();
  const toast = useToast();
  const canManage = useCan('events.manage');
  const [status, setStatus] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const categories = useApi('eventCategories:list');
  const list = useApi('events:list', { status, search });
  const [confirm, setConfirm] = useState<{ ev: EventListItem; to: EventStatus } | null>(null);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast(ok);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    }
  };

  const setEventStatus = (ev: EventListItem, to: EventStatus) =>
    act(() => api('events:setStatus', { id: ev.id, status: to }), to === 'active' ? 'Event activated' : to === 'archived' ? 'Event archived' : 'Event set to draft');

  const requestStatus = (ev: EventListItem, to: EventStatus) => {
    if (ev.isLive || to === 'archived') setConfirm({ ev, to });
    else void setEventStatus(ev, to);
  };

  return (
    <>
      <PageHeader
        title="Events"
        subtitle="Weddings, birthdays, festivals and private bookings. Each event has its own branding and session rules."
        actions={
          canManage && (
            <Button variant="primary" icon="plus" onClick={() => nav('/events/new')}>
              New event
            </Button>
          )
        }
      />

      <div className="toolbar">
        <Segmented<Filter>
          label="Filter by status"
          value={status}
          onChange={setStatus}
          options={[
            { value: 'all', label: 'All' },
            { value: 'active', label: 'Active' },
            { value: 'draft', label: 'Drafts' },
            { value: 'archived', label: 'Archived' }
          ]}
        />
        <label className="search">
          <Icon name="search" size={18} />
          <input className="input" placeholder="Search name, location or organizer" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search events" />
        </label>
      </div>

      <Card bodyClassName="card__body--flush">
        {list.error ? (
          <Alert tone="error">{list.error.message}</Alert>
        ) : !list.data ? (
          <div className="pad"><Spinner /></div>
        ) : list.data.length === 0 ? (
          <EmptyState
            icon="events"
            title={search || status !== 'all' ? 'No events match' : 'No events yet'}
            action={
              canManage && !search && status === 'all' ? (
                <Button variant="primary" icon="plus" onClick={() => nav('/events/new')}>
                  Create your first event
                </Button>
              ) : undefined
            }
          >
            {search || status !== 'all' ? 'Try another filter or search.' : 'Events let you brand the booth for a client and set their own session rules.'}
          </EmptyState>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Event</th>
                <th>Date</th>
                <th>Status</th>
                <th>Sessions</th>
                <th className="t-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((ev) => (
                <tr key={ev.id}>
                  <td>
                    <Link to={`/events/${ev.id}`} className="event-name">
                      {ev.name}
                    </Link>
                    <div className="field__hint">
                      {categories.data?.find((c) => c.id === ev.eventType)?.name}
                      {ev.location && ` · ${ev.location}`}
                      {ev.organizerName && ` · ${ev.organizerName}`}
                    </div>
                  </td>
                  <td className="nowrap">{formatCalendarDate(ev.eventDate)}</td>
                  <td>
                    <StatusBadge status={ev.status} live={ev.isLive} />
                  </td>
                  <td>{ev.sessionCount}</td>
                  <td className="t-right">
                    <div className="row row--end">
                      <Link className="btn btn--ghost btn--sm" to={`/events/${ev.id}/dashboard`} aria-label={`Dashboard of ${ev.name}`}>
                        <Icon name="overview" size={16} /> Dashboard
                      </Link>
                    {canManage && (
                      <>
                        {ev.status === 'draft' && (
                          <Button size="sm" variant="secondary" icon="check" onClick={() => requestStatus(ev, 'active')}>
                            Activate
                          </Button>
                        )}
                        {ev.status === 'active' && (
                          <Button size="sm" variant="ghost" onClick={() => requestStatus(ev, 'draft')}>
                            Deactivate
                          </Button>
                        )}
                        {ev.status === 'archived' ? (
                          <Button size="sm" variant="secondary" icon="restore" onClick={() => requestStatus(ev, 'draft')}>
                            Restore
                          </Button>
                        ) : (
                          <Button size="sm" variant="ghost" icon="archive" onClick={() => requestStatus(ev, 'archived')} aria-label={`Archive ${ev.name}`}>
                            Archive
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          icon="copy"
                          aria-label={`Duplicate ${ev.name}`}
                          onClick={() =>
                            void act(async () => {
                              const copy = await api('events:duplicate', { id: ev.id });
                              nav(`/events/${copy.id}`);
                            }, 'Event duplicated as a draft')
                          }
                        >
                          Duplicate
                        </Button>
                      </>
                    )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {confirm && (
        <Modal
          title={confirm.to === 'archived' ? 'Archive this event?' : 'Take this event off the booth?'}
          onClose={() => setConfirm(null)}
          actions={
            <>
              <Button onClick={() => setConfirm(null)}>Cancel</Button>
              <Button
                variant="primary"
                onClick={() => {
                  void setEventStatus(confirm.ev, confirm.to);
                  setConfirm(null);
                }}
              >
                {confirm.to === 'archived' ? 'Archive event' : 'Deactivate event'}
              </Button>
            </>
          }
        >
          <p className="page-sub">
            {confirm.ev.isLive && 'This event is live on the booth right now. The booth will switch back to Tourist Mode. '}
            {confirm.to === 'archived'
              ? 'Archived events are hidden from active lists and cannot be edited until restored. Photos and sessions are kept.'
              : 'You can activate it again at any time.'}
          </p>
        </Modal>
      )}
    </>
  );
}
