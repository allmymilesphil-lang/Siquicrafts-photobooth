import { Link } from 'react-router-dom';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SettingsMap } from '@shared/schemas/settings';
import { CAPTURE_RESOLUTIONS } from '@shared/schemas/settings';
import type { DevicesInfo } from '@shared/schemas/session';
import { formatManilaDateTime } from '@shared/util/time';
import { Alert, Badge, Button, Card, SelectField, Spinner, Toggle, useToast } from '../../design-system/components';
import { Icon } from '../../design-system/Icon';
import { api, ApiError, useApi } from '../../lib/api';
import { cameraErrorMessage, captureFrame, listCameras, openCamera, stopStream, streamInfo } from '../../camera/camera';
import { PageHeader } from '../AdminLayout';
import { useCan } from '../auth';

type Hardware = SettingsMap['hardware'];

const ACCESS_LABEL: Record<DevicesInfo['cameraAccess'], { tone: 'palm' | 'danger' | 'sunset' | 'neutral'; text: string }> = {
  granted: { tone: 'palm', text: 'Allowed' },
  denied: { tone: 'danger', text: 'Blocked' },
  restricted: { tone: 'danger', text: 'Restricted by the system' },
  'not-determined': { tone: 'sunset', text: 'Not asked yet' },
  'not-required': { tone: 'neutral', text: 'No system permission needed' }
};

export function DevicesPage() {
  const info = useApi('devices:info');
  const settings = useApi('settings:getAll');
  const canEdit = useCan('devices.manage');

  if (!info.data || !settings.data) return <Spinner />;
  return (
    <>
      <PageHeader title="Devices" subtitle="The camera and screens this booth uses. Printers are set up in Print Manager." />
      <div className="devices-grid">
        <CameraCard info={info.data} hw={settings.data.hardware} canEdit={canEdit} onInfo={info.setData} />
        <ScreenCard info={info.data} hw={settings.data.hardware} canEdit={canEdit} />
        <Card title="Printers" subtitle="Set up in Print Manager">
          <div className="device-empty">
            <Icon name="printer" size={28} />
            <p>
              Printers, their paper sizes and the print queue are in <Link to="/print">Print Manager</Link>.
            </p>
          </div>
        </Card>
      </div>
    </>
  );
}

function CameraCard({ info, hw, canEdit, onInfo }: { info: DevicesInfo; hw: Hardware; canEdit: boolean; onInfo: (d: DevicesInfo) => void }) {
  const toast = useToast();
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [cameras, setCameras] = useState<Array<{ deviceId: string; label: string }>>([]);
  const [live, setLive] = useState<{ label: string; width: number; height: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const [draft, setDraft] = useState<Hardware>(hw);
  useEffect(() => setDraft(hw), [hw]);

  const stop = useCallback(() => {
    stopStream(stream.current);
    stream.current = null;
    setLive(null);
  }, []);
  useEffect(() => stop, [stop]);

  const refreshInfo = async () => onInfo(await api('devices:info'));

  const start = async (deviceId = draft.cameraDeviceId, res = draft.captureResolution) => {
    stop();
    setBusy(true);
    setError(null);
    setSnapshot(null);
    try {
      const [w, h] = res.split('x').map(Number) as [number, number];
      const s = await openCamera({ deviceId, width: w, height: h });
      stream.current = s;
      if (video.current) {
        video.current.srcObject = s;
        await video.current.play().catch(() => {});
      }
      const i = streamInfo(s);
      setLive(i);
      setCameras(await listCameras());
      await api('devices:reportCamera', { ok: true, label: i.label, width: i.width, height: i.height, error: '' });
    } catch (e) {
      const msg = cameraErrorMessage(e);
      setError(msg);
      await api('devices:reportCamera', { ok: false, label: '', width: 0, height: 0, error: msg }).catch(() => {});
    } finally {
      setBusy(false);
      await refreshInfo().catch(() => {});
    }
  };

  const save = async (next: Hardware, message: string) => {
    try {
      setDraft(await api('devices:save', next));
      toast(message);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    }
  };

  const chooseCamera = async (deviceId: string) => {
    const label = cameras.find((c) => c.deviceId === deviceId)?.label ?? '';
    await save({ ...draft, cameraDeviceId: deviceId, cameraLabel: deviceId ? label : '' }, 'Camera saved');
    await start(deviceId);
  };

  const access = ACCESS_LABEL[info.cameraAccess];
  const resolutionOk = live && live.width >= 1280;

  return (
    <Card
      title="Camera"
      subtitle="Webcam: the Mac's built-in camera or a USB webcam"
      actions={
        <Badge tone={info.camera.state === 'connected' ? 'palm' : info.camera.state === 'disconnected' ? 'danger' : 'neutral'} dot>
          {info.camera.state === 'connected' ? 'Working' : info.camera.state === 'disconnected' ? 'Problem' : 'Not tested'}
        </Badge>
      }
    >
      <div className="cam-test">
        <div className="cam-test__view">
          <video ref={video} muted playsInline className={live ? '' : 'is-off'} aria-label="Camera preview" />
          {!live && (
            <div className="cam-test__off">
              <Icon name="camera" size={34} />
              <span>{busy ? 'Opening camera…' : 'Camera is off'}</span>
            </div>
          )}
        </div>
        {snapshot && (
          <figure className="cam-test__shot">
            <img src={snapshot} alt="Test photo" />
            <figcaption>Test photo (not saved)</figcaption>
          </figure>
        )}
      </div>

      <div className="row" style={{ marginTop: 12 }}>
        {live ? (
          <>
            <Button
              icon="camera"
              onClick={() => {
                if (!video.current) return;
                setSnapshot(captureFrame(video.current).toDataURL('image/jpeg', 0.85));
              }}
            >
              Take test photo
            </Button>
            <Button variant="ghost" onClick={stop}>
              Turn off camera
            </Button>
          </>
        ) : (
          <Button variant="primary" icon="camera" loading={busy} onClick={() => void start()}>
            Test camera
          </Button>
        )}
      </div>

      {error && (
        <div style={{ marginTop: 12 }}>
          <Alert tone="error">{error}</Alert>
        </div>
      )}
      {live && (
        <p className="field__hint" style={{ marginTop: 8 }}>
          Live: <strong>{live.label || 'camera'}</strong> at {live.width}×{live.height}.{' '}
          {resolutionOk ? 'Good for 300 dpi strips and 4R prints.' : 'Low resolution: prints may look soft. Try a higher setting or another webcam.'}
        </p>
      )}

      <dl className="dkv">
        <dt>System permission</dt>
        <dd>
          <Badge tone={access.tone}>{access.text}</Badge>
          {canEdit && info.cameraAccess === 'not-determined' && (
            <Button size="sm" variant="ghost" onClick={async () => onInfo(await api('devices:requestCameraAccess'))}>
              Ask for access
            </Button>
          )}
          {info.cameraAccess === 'denied' && <span className="field__hint"> Allow it in System Settings → Privacy & Security → Camera, then restart the app.</span>}
        </dd>
        <dt>Last check</dt>
        <dd>
          {info.camera.detail}
          {info.camera.checkedAt && <span className="field__hint"> · {formatManilaDateTime(info.camera.checkedAt)}</span>}
        </dd>
      </dl>

      <fieldset disabled={!canEdit} className="editor-fields grid-2" style={{ marginTop: 12 }}>
        <SelectField
          label="Camera used by the booth"
          value={draft.cameraDeviceId}
          onChange={(e) => void chooseCamera(e.target.value)}
          hint={cameras.length === 0 ? 'Press Test camera to list the connected cameras.' : undefined}
          options={[
            { value: '', label: 'System default camera' },
            ...cameras.map((c) => ({ value: c.deviceId, label: c.label })),
            ...(draft.cameraDeviceId && !cameras.some((c) => c.deviceId === draft.cameraDeviceId)
              ? [{ value: draft.cameraDeviceId, label: `${draft.cameraLabel || 'Saved camera'} (not seen yet)` }]
              : [])
          ]}
        />
        <SelectField
          label="Photo resolution"
          value={draft.captureResolution}
          hint="The camera gives the closest size it supports."
          onChange={async (e) => {
            const v = e.target.value as Hardware['captureResolution'];
            await save({ ...draft, captureResolution: v }, 'Resolution saved');
            if (live) await start(draft.cameraDeviceId, v);
          }}
          options={CAPTURE_RESOLUTIONS.map((r) => ({ value: r, label: r === '1920x1080' ? '1920×1080 (recommended)' : r.replace('x', '×') }))}
        />
      </fieldset>
      <p className="field__hint" style={{ marginTop: 8 }}>
        DSLR and mirrorless cameras need their maker's software development kit and will only be added after testing with the real camera.
      </p>
    </Card>
  );
}

const TOUCH_TEXT: Record<DevicesInfo['directTouch']['status'], { tone: 'info' | 'success' | 'warn'; text: string }> = {
  off: { tone: 'info', text: 'It starts when the booth screen opens.' },
  working: { tone: 'success', text: 'Touchscreen found. Taps go straight to the booth.' },
  'not-found': { tone: 'warn', text: 'Touchscreen not found. Check its USB cable.' },
  busy: { tone: 'warn', text: 'Another touch app is using the touchscreen. Quit that app.' },
  'no-permission': { tone: 'warn', text: 'Turn on SiquiCrafts Photo Booth in Input Monitoring, then quit and open the booth app again.' },
  'not-built': { tone: 'warn', text: 'The touchscreen reader is not installed. Update the booth app from Terminal.' }
};

function TouchNote({ status, canEdit }: { status: DevicesInfo['directTouch']['status']; canEdit: boolean }) {
  const t = TOUCH_TEXT[status];
  return (
    <Alert tone={t.tone}>
      {t.text}
      {status === 'no-permission' && canEdit && (
        <div style={{ marginTop: 8 }}>
          <Button size="sm" onClick={() => void api('devices:openTouchPermission')}>Open Input Monitoring</Button>
        </div>
      )}
    </Alert>
  );
}

function ScreenCard({ info, hw, canEdit }: { info: DevicesInfo; hw: Hardware; canEdit: boolean }) {
  const toast = useToast();
  const save = async (next: Hardware, message: string) => {
    try {
      await api('devices:save', next);
      toast(message);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    }
  };
  const options: Array<{ value: Hardware['kioskDisplay']; title: string; desc: string }> = [
    { value: 'auto', title: 'Automatic', desc: 'Use the second screen (touchscreen) when it is connected, otherwise this screen' },
    { value: 'primary', title: 'Main screen', desc: 'Always the screen with the menu bar' },
    ...info.displays.map((d) => ({
      value: d.id,
      title: d.label,
      desc: `${d.width}×${d.height}${d.internal ? ' · built-in' : ' · external'}${d.primary ? ' · main' : ''}${d.touch === 'available' ? ' · touch' : ''}`
    }))
  ];
  return (
    <Card title="Booth screen" subtitle="Where the customer screen opens">
      <fieldset disabled={!canEdit} className="editor-fields screen-list" aria-label="Booth screen">
        {options.map((o) => (
          <label key={String(o.value)} className={`screen-opt${hw.kioskDisplay === o.value ? ' is-on' : ''}`}>
            <input type="radio" name="kiosk-display" checked={hw.kioskDisplay === o.value} onChange={() => void save({ ...hw, kioskDisplay: o.value }, 'Booth screen saved')} />
            <Icon name="monitor" size={22} />
            <span>
              <strong>{o.title}</strong>
              <span className="field__hint">{o.desc}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="field__hint" style={{ marginTop: 10 }}>
        Next launch: <strong>{info.kioskTarget.reason}</strong>. {info.displays.length} screen{info.displays.length === 1 ? '' : 's'} connected.
      </p>
      <div style={{ marginTop: 12 }}>
        <Toggle
          label="Hide the mouse pointer on the booth screen"
          description="For touchscreens. Leave off while testing with a mouse or trackpad."
          checked={hw.hideCursor}
          disabled={!canEdit}
          onChange={(v) => void save({ ...hw, hideCursor: v }, v ? 'Pointer hidden on booth screen' : 'Pointer shown on booth screen')}
        />
      </div>
      {info.directTouch.supported && (
        <div style={{ marginTop: 12 }}>
          <Toggle
            label="Guests tap while you use the mouse (trial)"
            description="The booth reads the touchscreen itself, so taps don't use the mouse pointer. Quit other touch apps first."
            checked={hw.directTouch}
            disabled={!canEdit}
            onChange={(v) => void save({ ...hw, directTouch: v }, v ? 'The booth reads the touchscreen' : 'Touch is back to normal')}
          />
          {hw.directTouch && <TouchNote status={info.directTouch.status} canEdit={canEdit} />}
        </div>
      )}
      <Alert tone="info">
        Many touchscreen monitors need the maker's Mac driver before touch works on macOS. Without it, the screen still works as a display and you
        can test with the mouse. Every booth button is large enough for touch.
      </Alert>
    </Card>
  );
}
