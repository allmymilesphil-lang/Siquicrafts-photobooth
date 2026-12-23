import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { SessionConfig } from '@shared/schemas/sessionConfig';
import { Alert, Badge, Button, Card, Segmented, SelectField, Spinner, useToast } from '../../design-system/components';
import { Icon } from '../../design-system/Icon';
import { api, ApiError, useApi } from '../../lib/api';
import { useCan } from '../auth';
import { PageHeader } from '../AdminLayout';
import { ReadyCheckCard } from './ReadyCheckCard';

export function SessionSummary({ c }: { c: SessionConfig }) {
  const rows: Array<[string, string]> = [
    ['Photos taken', `${c.shotsToTake} (guests pick the best for the design)`],
    ['Countdown', `${c.countdownSeconds} s`],
    ['Between photos', `${c.captureIntervalSeconds} s`],
    ['Retakes', c.retakesAllowed ? `Up to ${c.maxRetakes}` : 'Off'],
    ['Prints per session', String(c.printQuantity)],
    ['Auto print', c.autoPrint ? 'On' : 'Off'],
    ['Mirror preview', c.mirrorPreview ? 'On' : 'Off']
  ];
  return (
    <dl className="kv">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function LaunchPage() {
  const toast = useToast();
  const canChangeMode = useCan('mode.change');
  const overview = useApi('overview:get');
  const mode = useApi('mode:get');
  const settings = useApi('settings:getAll');
  const events = useApi('events:list', { status: 'active', search: '' });
  const available = useApi('templates:available');
  const [pick, setPick] = useState<'tourist' | 'event'>('tourist');
  const [eventId, setEventId] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (mode.data) {
      setPick(mode.data.mode);
      setEventId(mode.data.activeEventId ?? '');
    }
  }, [mode.data]);
  useEffect(() => {
    if (!eventId && events.data?.[0]) setEventId(events.data[0].id);
  }, [events.data, eventId]);

  if (!mode.data || !settings.data || !events.data || !overview.data) return <Spinner />;

  const current = mode.data;
  const dirty = pick !== current.mode || (pick === 'event' && eventId !== current.activeEventId);
  const selectedEvent = events.data.find((e) => e.id === eventId);

  const applyMode = async () => {
    setBusy(true);
    try {
      await api('mode:set', pick === 'tourist' ? { mode: 'tourist' } : { mode: 'event', eventId });
      toast(pick === 'tourist' ? 'Switched to Tourist Mode' : `Switched to Event Mode: ${selectedEvent?.name ?? ''}`);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const launch = async () => {
    try {
      await api('booth:launch');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    }
  };

  const t = settings.data.touristMode;

  return (
    <>
      <PageHeader title="Launch Photo Booth" subtitle="Choose the operating mode, check the settings, then open the customer screen." />

      <div className="grid-2 grid-2--wide-left">
        <Card title="1. Operating mode" subtitle="What customers will see on the booth">
          <div className="stack">
            <Segmented
              label="Operating mode"
              value={pick}
              onChange={setPick}
              options={[
                { value: 'tourist', label: 'Tourist Mode' },
                { value: 'event', label: 'Event Mode' }
              ]}
            />
            {pick === 'event' &&
              (events.data.length === 0 ? (
                <Alert tone="warn">
                  No active events. <Link to="/events">Create or activate an event</Link> first.
                </Alert>
              ) : (
                <SelectField
                  label="Event"
                  value={eventId}
                  onChange={(e) => setEventId(e.target.value)}
                  options={events.data.map((e) => ({ value: e.id, label: e.name }))}
                />
              ))}
            {dirty && (
              <div className="row">
                <Button
                  variant="primary"
                  loading={busy}
                  disabled={!canChangeMode || (pick === 'event' && !eventId)}
                  onClick={() => void applyMode()}
                >
                  Switch to {pick === 'tourist' ? 'Tourist Mode' : 'Event Mode'}
                </Button>
                <span className="field__hint">
                  {canChangeMode ? 'The booth screen updates right away if it is open.' : 'Your account cannot change the mode.'}
                </span>
              </div>
            )}
            {!dirty && (
              <Badge tone={current.mode === 'event' ? 'coral' : 'teal'} dot>
                Active now: {current.mode === 'event' ? current.activeEventName : 'Tourist Mode'}
              </Badge>
            )}
          </div>
        </Card>

        <Card title="2. Open the booth" subtitle="Fullscreen customer screen">
          <div className="stack">
            {overview.data.kioskOpen ? (
              <Alert tone="success">
                The booth screen is open. To close it, tap the top-left corner of the booth screen 5 times (or press Ctrl+Shift+E, Cmd+Shift+E on a Mac) and enter the kiosk exit PIN.
              </Alert>
            ) : (
              <p className="page-sub">With a second screen (touchscreen) connected, the booth opens there and this admin stays open here. With one screen, the admin hides while the booth is running. Staff close the booth screen with the kiosk exit PIN.</p>
            )}
            <Button variant="sunset" size="lg" icon="camera" block onClick={() => void launch()} disabled={dirty}>
              {overview.data.kioskOpen ? 'Show booth screen' : 'Launch Photo Booth'}
            </Button>
            {dirty && <span className="field__hint">Apply the mode change first.</span>}
            <Alert tone="info">
              Customers choose a product, take photos with the webcam, and their print is saved on this booth. With Print automatically on and a printer set up in Print Manager, it prints by itself; otherwise staff print it from Sessions.
            </Alert>
          </div>
        </Card>
      </div>

      <ReadyCheckCard hardware={settings.data.hardware} modeKey={`${current.mode}:${current.activeEventId ?? ''}`} />

      <Card
        title="Templates customers can choose"
        subtitle="Enabled templates on approved print sizes, for the current mode"
        actions={
          <Link className="btn btn--ghost btn--sm" to="/templates">
            <Icon name="library" size={16} /> Template Library
          </Link>
        }
      >
        {!available.data ? (
          <Spinner />
        ) : available.data.length === 0 ? (
          <Alert tone="warn">No designs are available yet. Enable at least one template, or customers will see “No designs are ready yet”.</Alert>
        ) : (
          <div className="mini-tpls">
            {available.data.map((t) => (
              <div key={t.id} className="mini-tpl">
                <span className="mini-tpl__thumb">{t.previewUrl ? <img src={t.previewUrl} alt="" /> : <Icon name="image" size={18} />}</span>
                <span>
                  <strong>{t.name}</strong>
                  <span className="field__hint"> · {t.formatName}</span>
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card
        title="Session settings that will be used"
        subtitle={current.mode === 'event' ? `From the event “${current.activeEventName}”` : 'From Settings → Tourist Mode'}
        actions={
          current.mode === 'event' && current.activeEventId ? (
            <Link className="btn btn--ghost btn--sm" to={`/events/${current.activeEventId}`}>
              <Icon name="edit" size={16} /> Edit event
            </Link>
          ) : (
            <Link className="btn btn--ghost btn--sm" to="/settings">
              <Icon name="edit" size={16} /> Edit Tourist Mode
            </Link>
          )
        }
      >
        {current.mode === 'event' && current.activeEventId ? <ActiveEventSummary id={current.activeEventId} /> : <SessionSummary c={t.sessionConfig} />}
      </Card>
    </>
  );
}

function ActiveEventSummary({ id }: { id: string }) {
  const ev = useApi('events:get', { id });
  return ev.data ? <SessionSummary c={ev.data.sessionConfig} /> : <Spinner />;
}
