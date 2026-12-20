import { Link } from 'react-router-dom';
import type { HardwareState } from '@shared/schemas/booth';
import { formatCalendarDate, formatManilaDateTime } from '@shared/util/time';
import { Alert, Badge, Card, EmptyState, Spinner, Stat, type Tone } from '../../design-system/components';
import { Icon, type IconName } from '../../design-system/Icon';
import { useApi } from '../../lib/api';
import { PageHeader } from '../AdminLayout';

const HW: Record<HardwareState, { tone: Tone; label: string }> = {
  connected: { tone: 'palm', label: 'Connected' },
  disconnected: { tone: 'danger', label: 'Disconnected' },
  not_configured: { tone: 'neutral', label: 'Not set up' },
  simulated: { tone: 'ocean', label: 'Simulated' }
};

function StatusRow({ icon, tint, title, detail, badge }: { icon: IconName; tint: string; title: string; detail: string; badge: React.ReactNode }) {
  return (
    <div className="status-row">
      <span className="status-row__icon" style={{ background: `var(--sqc-${tint}-soft)`, color: `var(--sqc-${tint}-ink)` }}>
        <Icon name={icon} size={18} />
      </span>
      <div className="status-row__text">
        <div className="status-row__title">{title}</div>
        <div className="status-row__detail">{detail}</div>
      </div>
      {badge}
    </div>
  );
}

export function OverviewPage() {
  const { data, error } = useApi('overview:get', undefined, { pollMs: 15_000 });
  const cloud = useApi('cloud:status', undefined, { pollMs: 15_000 });
  if (error) return <Alert tone="error">{error.message}</Alert>;
  if (!data) return <Spinner />;
  const p = data.today.printJobs;

  return (
    <>
      <PageHeader title="Overview" subtitle={`Today in Siquijor · ${formatCalendarDate(data.today.date)}`} />

      <div className="hero-mode card">
        <div className="hero-mode__text">
          <span className="eyebrow">Current operating mode</span>
          <h2 className="hero-mode__title">{data.operating.mode === 'event' ? data.operating.activeEventName : 'Tourist Mode'}</h2>
          <p className="page-sub">
            {data.operating.mode === 'event'
              ? 'Event Mode: the booth shows this event’s branding and session settings.'
              : 'Everyday island souvenir sessions with the permanent Siquijor collections.'}
          </p>
        </div>
        <div className="hero-mode__side">
          <Badge tone={data.kioskOpen ? 'palm' : 'neutral'} dot>
            {data.kioskOpen ? 'Booth screen open' : 'Booth screen closed'}
          </Badge>
          <Link to="/launch" className="btn btn--primary">
            <Icon name="launch" size={18} /> {data.kioskOpen ? 'Manage booth' : 'Go to launch'}
          </Link>
        </div>
      </div>

      <div className="grid-4">
        <Stat label="Sessions today" value={data.today.completedSessions} meta="Completed photo sessions" />
        <Stat label="Print jobs today" value={p.total} meta={p.total ? `${p.completed} done · ${p.pending} waiting · ${p.failed} failed` : 'No prints yet'} />
        <Stat label="Pending uploads" value={data.pendingUploads} meta="Photos waiting to upload for QR download" />
        <Stat label="Upcoming events" value={data.upcomingEvents.length} meta="Not archived, from today" />
      </div>

      <div className="grid-2">
        <Card title="Booth health" subtitle="Checked live on this computer">
          <StatusRow
            icon="camera"
            tint="ocean"
            title="Camera"
            detail={data.camera.detail}
            badge={<Badge tone={HW[data.camera.state].tone}>{HW[data.camera.state].label}</Badge>}
          />
          <StatusRow
            icon="printer"
            tint="sunset"
            title="Printer"
            detail={data.printer.detail}
            badge={<Badge tone={HW[data.printer.state].tone}>{HW[data.printer.state].label}</Badge>}
          />
          <StatusRow
            icon="wifi"
            tint="teal"
            title="Internet"
            detail={`Last checked ${formatManilaDateTime(data.internet.checkedAt)} (${data.internet.method})`}
            badge={
              <Badge tone={data.internet.online ? 'palm' : 'sunset'} dot>
                {data.internet.online ? 'Online' : 'Offline'}
              </Badge>
            }
          />
          <StatusRow
            icon="cloud"
            tint="palm"
            title="QR photo delivery"
            detail={
              !cloud.data
                ? '…'
                : !cloud.data.connected
                  ? 'Not connected. Everything is saved on this computer.'
                  : cloud.data.lastError
                    ? cloud.data.lastError
                    : `${cloud.data.counts.uploaded} online · ${cloud.data.counts.waiting + cloud.data.counts.failed} waiting to upload`
            }
            badge={
              cloud.data?.ready ? (
                <Badge tone={cloud.data.lastError ? 'sunset' : 'palm'} dot>
                  {cloud.data.lastError ? 'Needs attention' : 'On'}
                </Badge>
              ) : (
                <Badge>{cloud.data?.connected ? 'No download page' : 'Local only'}</Badge>
              )
            }
          />
        </Card>

        <Card title="Upcoming events" actions={<Link to="/events" className="btn btn--ghost btn--sm">All events</Link>}>
          {data.upcomingEvents.length === 0 ? (
            <EmptyState icon="events" title="No upcoming events">
              Create an event to prepare branding and settings for a wedding, birthday or corporate booking.
            </EmptyState>
          ) : (
            data.upcomingEvents.map((e) => (
              <Link key={e.id} to={`/events/${e.id}`} className="list-link">
                <span className="date-chip">{formatCalendarDate(e.eventDate)}</span>
                <span className="list-link__title">{e.name}</span>
                <Badge tone={e.status === 'active' ? 'palm' : 'neutral'}>{e.status === 'active' ? 'Active' : 'Draft'}</Badge>
              </Link>
            ))
          )}
        </Card>
      </div>

      <Card title="Recent sessions">
        {data.recentSessions.length === 0 ? (
          <EmptyState icon="camera" title="No photo sessions yet">
            Sessions appear here when customers take photos on the booth screen.
          </EmptyState>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Session</th>
                <th>Mode</th>
                <th>Status</th>
                <th>Started</th>
              </tr>
            </thead>
            <tbody>
              {data.recentSessions.map((s) => (
                <tr key={s.id}>
                  <td>{s.shortCode}</td>
                  <td>{s.mode === 'event' ? s.eventName : 'Tourist'}</td>
                  <td>{s.status}</td>
                  <td>{formatManilaDateTime(s.startedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
