import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { PaperCount, ReadyCheck, ReadyState } from '@shared/schemas/ready';
import type { SettingsMap } from '@shared/schemas/settings';
import { formatManilaDateTime } from '@shared/util/time';
import { cameraErrorMessage, captureFrame, openCamera, stopStream, streamInfo } from '../../camera/camera';
import { Alert, Badge, Button, Card, useToast } from '../../design-system/components';
import { api, ApiError } from '../../lib/api';

const LOOK: Record<ReadyState, { tone: 'palm' | 'sunset' | 'danger' | 'neutral'; text: string }> = {
  ok: { tone: 'palm', text: 'Ready' },
  attention: { tone: 'sunset', text: 'Look at this' },
  problem: { tone: 'danger', text: 'Fix first' },
  info: { tone: 'neutral', text: 'Info' }
};

type CameraResult = { ok: true; photo: string; label: string; width: number; height: number } | { ok: false; error: string };

/** Opens the booth's camera, takes one photo and closes it again. The photo is shown here only and never saved. */
async function testCamera(hw: SettingsMap['hardware']): Promise<CameraResult> {
  let stream: MediaStream | null = null;
  try {
    const [width, height] = hw.captureResolution.split('x').map(Number) as [number, number];
    stream = await openCamera({ deviceId: hw.cameraDeviceId, width, height });
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    await new Promise((r) => setTimeout(r, 700)); // let the camera settle its brightness
    if (!video.videoWidth) throw new Error('The camera opened but shows no picture');
    const photo = captureFrame(video).toDataURL('image/jpeg', 0.8);
    const i = streamInfo(stream);
    await api('devices:reportCamera', { ok: true, label: i.label, width: i.width, height: i.height, error: '' });
    return { ok: true, photo, label: i.label || 'Camera', width: video.videoWidth, height: video.videoHeight };
  } catch (e) {
    const error = e instanceof Error && !(e instanceof DOMException) ? e.message : cameraErrorMessage(e);
    await api('devices:reportCamera', { ok: false, label: '', width: 0, height: 0, error }).catch(() => {});
    return { ok: false, error };
  } finally {
    stopStream(stream);
  }
}

/** Run before an event: a test photo plus everything the booth can check by itself, and the paper staff loaded. */
export function ReadyCheckCard({ hardware, modeKey }: { hardware: SettingsMap['hardware']; modeKey: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ReadyCheck | null>(null);
  const [camera, setCamera] = useState<CameraResult | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // A result for another mode or event would mislead.
  useEffect(() => {
    setResult(null);
    setCamera(null);
  }, [modeKey]);

  const run = useCallback(async () => {
    setBusy(true);
    try {
      const [r, cam] = await Promise.all([api('ready:check'), testCamera(hardware)]);
      if (!mounted.current) return;
      setResult(r);
      setCamera(cam);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [hardware, toast]);

  const states = result && camera ? [...result.items.map((i) => i.state), camera.ok ? 'ok' : 'problem'] : [];
  const problems = states.filter((s) => s === 'problem').length;
  const attention = states.filter((s) => s === 'attention').length;

  return (
    <Card
      title="Ready check"
      subtitle="Run this before guests arrive. It takes a test photo and checks the booth."
      actions={
        <Button variant={result ? 'ghost' : 'primary'} icon="check" loading={busy} onClick={() => void run()}>
          {result ? 'Check again' : 'Check now'}
        </Button>
      }
    >
      {result && camera ? (
        <div className="stack">
          <Alert tone={problems ? 'error' : attention ? 'warn' : 'success'}>
            {problems
              ? `${problems} thing${problems === 1 ? '' : 's'} to fix before you open.`
              : attention
                ? `You can open. ${attention} thing${attention === 1 ? '' : 's'} to look at first.`
                : 'Everything the booth can check is ready.'}{' '}
            Checked {formatManilaDateTime(result.checkedAt)}.
          </Alert>
          <ul className="ready">
            <li className="ready__row">
              <Badge tone={LOOK[camera.ok ? 'ok' : 'problem'].tone}>{LOOK[camera.ok ? 'ok' : 'problem'].text}</Badge>
              <div>
                <strong>Camera</strong>
                <span>{camera.ok ? `${camera.label}, ${camera.width}×${camera.height}. Check the test photo for light and framing. It is not saved.` : camera.error}</span>
              </div>
              {camera.ok ? (
                <img className="ready__photo" src={camera.photo} alt="Test photo" />
              ) : (
                <Link className="btn btn--ghost btn--sm" to="/devices">
                  Open
                </Link>
              )}
            </li>
            {result.items.map((i) => (
              <li key={i.id} className="ready__row">
                <Badge tone={LOOK[i.state].tone}>{LOOK[i.state].text}</Badge>
                <div>
                  <strong>{i.label}</strong>
                  <span>{i.detail}</span>
                </div>
                {i.link && (
                  <Link className="btn btn--ghost btn--sm" to={i.link}>
                    Open
                  </Link>
                )}
              </li>
            ))}
            {result.paper.map((p) => (
              <PaperRow key={p.printerId} paper={p} onSaved={(paper) => setResult({ ...result, paper })} />
            ))}
          </ul>
        </div>
      ) : (
        <p className="page-sub">Checks the camera, printer, guest screen, power, storage, backup and uploads. You enter the paper yourself, because the printer does not report it.</p>
      )}
    </Card>
  );
}

function PaperRow({ paper, onSaved }: { paper: PaperCount; onSaved: (p: PaperCount[]) => void }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const left = paper.loaded === null ? null : Math.max(0, paper.loaded - paper.sentSince);
  const save = async () => {
    try {
      onSaved(await api('ready:setPaper', { printerId: paper.printerId, sheets: Number(text) }));
      setText('');
      toast('Paper saved');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    }
  };
  return (
    <li className="ready__row">
      <Badge tone={left === null || left < 5 ? 'sunset' : 'neutral'}>Entered by staff</Badge>
      <div>
        <strong>Paper in {paper.printerName}</strong>
        <span>
          {left === null
            ? 'Count the sheets loaded and enter them here.'
            : `About ${left} sheet${left === 1 ? '' : 's'} left: ${paper.loaded} entered ${formatManilaDateTime(paper.enteredAt)}, ${paper.sentSince} sent to the printer since.`}
        </span>
      </div>
      <form
        className="ready__paper"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <input className="input" inputMode="numeric" aria-label={`Sheets loaded in ${paper.printerName}`} placeholder="Sheets" value={text} onChange={(e) => setText(e.target.value.replace(/\D/g, '').slice(0, 4))} />
        <Button size="sm" type="submit" disabled={text === '' || Number(text) > 1000}>
          Save
        </Button>
      </form>
    </li>
  );
}
