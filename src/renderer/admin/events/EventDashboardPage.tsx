import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { EventJobsFilter } from '@shared/schemas/eventDashboard';
import type { PrintJob } from '@shared/schemas/printing';
import { formatCalendarDate } from '@shared/util/time';
import { Alert, Button, Card, Modal, NumberField, Segmented, Spinner, Stat, useToast } from '../../design-system/components';
import { Icon } from '../../design-system/Icon';
import { api, ApiError, useApi } from '../../lib/api';
import { PageHeader } from '../AdminLayout';
import { StatusBadge } from '../pages/EventsPage';
import { JobsTable } from '../production/PrintManagerPage';
import { Gallery, Pager, SessionHistory } from '../sessions/SessionsPage';

type View = 'sessions' | 'prints' | 'gallery';
const JOBS_PAGE = 50;
const POLL = { pollMs: 10_000 };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Everything that happened at one event. Other events and Tourist Mode never show here. */
export function EventDashboardPage() {
  const id = useParams().id!;
  const { data, error } = useApi('events:dashboard', { id }, POLL);
  const [view, setView] = useState<View>('sessions');
  const [jobStatus, setJobStatus] = useState<EventJobsFilter['status']>('all');
  if (error && !data) return <Alert tone="error">{error.message}</Alert>;
  if (!data) return <Spinner />;
  const { event, sessions, prints, layouts } = data;
  const showJobs = (s: EventJobsFilter['status']) => (setJobStatus(s), setView('prints'));

  return (
    <>
      <div className="crumbs">
        <Link to="/events">
          <Icon name="back" size={16} /> Events
        </Link>
      </div>
      <PageHeader
        title={event.name}
        subtitle={`Event dashboard · ${formatCalendarDate(event.eventDate)}`}
        actions={
          <div className="row">
            <StatusBadge status={event.status} live={event.isLive} />
            <Link className="btn btn--secondary" to={`/events/${id}`}>
              <Icon name="edit" size={18} /> Event setup
            </Link>
          </div>
        }
      />

      {prints.failed > 0 && (
        <Alert tone="warn">
          {plural(prints.failed, 'print')} failed.{' '}
          <button type="button" className="linklike" onClick={() => showJobs('failed')}>
            See failed prints
          </button>
        </Alert>
      )}

      <div className="grid-4">
        <Stat label="Sessions" value={sessions.completed} meta={[`${sessions.abandoned} not finished`, sessions.inProgress ? `${sessions.inProgress} in progress` : ''].filter(Boolean).join(' · ')} />
        <Stat label="Prints" value={prints.copies} meta={`${plural(prints.sheets, 'sheet')} sent to the printer`} />
        <Stat label="Waiting prints" value={prints.waiting} meta={prints.notPrinted ? `${plural(prints.notPrinted, 'session')} never sent to print` : 'In the print queue'} />
        <Stat label="Failed prints" value={prints.failed} meta={prints.failed ? 'Retry them under Prints' : 'None'} />
      </div>

      <Card title="Layouts used" subtitle="Finished sessions and prints for each layout">
        {layouts.length === 0 ? (
          <p className="field__hint">No finished sessions yet.</p>
        ) : (
          <table className="table table--compact layouts-used">
            <thead>
              <tr>
                <th>Layout</th>
                <th>Sessions</th>
                <th>Prints</th>
              </tr>
            </thead>
            <tbody>
              {layouts.map((l) => (
                <tr key={l.name}>
                  <td>
                    <strong>{l.name}</strong>
                  </td>
                  <td>{l.sessions}</td>
                  <td>{l.prints}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <div className="toolbar">
        <Segmented<View>
          label="Show"
          value={view}
          onChange={setView}
          options={[
            { value: 'sessions', label: 'Session history' },
            { value: 'prints', label: 'Prints' },
            { value: 'gallery', label: 'Gallery' }
          ]}
        />
      </div>
      {view === 'sessions' && <SessionHistory key={id} event={id} hidePaid={event.printsIncluded} />}
      {view === 'prints' && <EventPrints key={`${id}-${jobStatus}`} id={id} status={jobStatus} onStatus={setJobStatus} />}
      {view === 'gallery' && <Gallery key={id} event={id} />}
    </>
  );
}

function EventPrints({ id, status, onStatus }: { id: string; status: EventJobsFilter['status']; onStatus: (s: EventJobsFilter['status']) => void }) {
  const [page, setPage] = useState(0);
  const [reprint, setReprint] = useState<PrintJob | null>(null);
  const jobs = useApi('print:eventJobs', { id, status, limit: JOBS_PAGE, offset: page * JOBS_PAGE }, POLL);
  return (
    <>
      <div className="filters">
        <Segmented<EventJobsFilter['status']>
          label="Print status"
          value={status}
          onChange={onStatus}
          options={[
            { value: 'all', label: 'All prints' },
            { value: 'waiting', label: 'Waiting' },
            { value: 'failed', label: 'Failed' }
          ]}
        />
      </div>
      <Card title="Print history" subtitle="Newest first. “Sent to printer” means macOS accepted it; check the printer for paper or ink problems.">
        <JobsTable jobs={jobs.data?.items ?? null} onChange={() => void jobs.reload()} onReprint={setReprint} empty={status === 'all' ? 'Nothing has been printed at this event yet.' : 'None right now.'} />
        {jobs.data && <Pager page={page} total={jobs.data.total} size={JOBS_PAGE} onPage={setPage} />}
      </Card>
      {reprint && <ReprintModal job={reprint} onClose={() => setReprint(null)} />}
    </>
  );
}

function ReprintModal({ job, onClose }: { job: PrintJob; onClose: () => void }) {
  const toast = useToast();
  const [copies, setCopies] = useState(1);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      await api('print:session', { sessionId: job.sessionId!, reprint: true, copies });
      toast('Reprint sent to the queue');
      onClose();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Reprint session ${job.shortCode}`}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon="print" loading={busy} disabled={!(copies >= 1 && copies <= 10)} onClick={() => void send()}>
            Print
          </Button>
        </>
      }
    >
      <NumberField label="Copies" value={copies} onValue={setCopies} min={1} max={10} hint="1–10" />
    </Modal>
  );
}
