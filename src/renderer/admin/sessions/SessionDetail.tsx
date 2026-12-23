import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { parsePayCode } from '@shared/schemas/customerApp';
import { openCamera, stopStream } from '../../camera/camera';
import { PAYMENT_METHOD_LABEL, PAYMENT_METHODS, type CreditInfo, type PaymentMethod, type SessionDetail, type SessionStatus, type SessionSummary } from '@shared/schemas/session';
import { PHOTO_FILTER_LABEL } from '@shared/schemas/template';
import { formatManilaDateTime } from '@shared/util/time';
import { Badge, Button, Modal, Spinner, TextField, useToast, type Tone } from '../../design-system/components';
import { api, ApiError, useApi } from '../../lib/api';
import { useCan } from '../auth';
import { JobsTable } from '../production/PrintManagerPage';
import { DELIVERY_STATUS, QrModal } from '../production/DeliveryPage';
import { formatPeso } from '@shared/util/money';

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
              <dt>Product</dt>
              <dd>{s.productName ? `${s.productName}${s.priceCentavos != null ? ` · ${formatPeso(s.priceCentavos)}` : ''}` : '—'}</dd>
              {s.status === 'completed' && !s.isDemo && (
                <>
                  <dt>Payment</dt>
                  <dd>
                    <PaymentControl session={s} onChange={(next) => d.setData(next)} />
                  </dd>
                </>
              )}
              {s.status !== 'completed' && s.paidAt && s.paymentMethod && (
                <>
                  <dt>Payment</dt>
                  <dd>
                    Paid · {PAYMENT_METHOD_LABEL[s.paymentMethod]} · {formatManilaDateTime(s.paidAt)}
                    {s.status === 'abandoned' && (
                      <div className="field__hint">
                        This session ended without a print, so it is not a sale. {s.paymentMethod === 'credits' ? 'The credits go back to the guest by themselves.' : 'Please give the guest their money back.'}
                      </div>
                    )}
                  </dd>
                </>
              )}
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
            {s.status === 'completed' && s.finalUrl && <SessionPrinting sessionId={s.id} />}
            {s.status === 'completed' && <SessionDelivery sessionId={s.id} />}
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

/** Print or reprint a finished session, and see its print jobs. */
function SessionPrinting({ sessionId }: { sessionId: string }) {
  const toast = useToast();
  const canPrint = useCan('booth.launch');
  const jobs = useApi('print:sessionJobs', { id: sessionId });
  const [copies, setCopies] = useState(1);
  const [busy, setBusy] = useState(false);
  const printed = (jobs.data ?? []).some((j) => j.reason === 'session');
  const send = async () => {
    setBusy(true);
    try {
      await api('print:session', { sessionId, reprint: printed, copies: printed ? copies : undefined });
      toast(printed ? 'Reprint sent to the print queue' : 'Sent to the print queue');
      await jobs.reload();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <h3 className="side-title">Printing</h3>
      {canPrint && (
        <div className="row" style={{ marginBottom: 8 }}>
          {printed && (
            <label className="row field__hint">
              Copies
              <input className="input" type="number" min={1} max={10} value={copies} aria-label="Reprint copies" onChange={(e) => setCopies(Math.max(1, Math.min(10, Number(e.target.value) || 1)))} style={{ width: 64 }} />
            </label>
          )}
          <Button size="sm" icon="printer" loading={busy} onClick={() => void send()}>
            {printed ? 'Reprint' : 'Print'}
          </Button>
        </div>
      )}
      {jobs.data && jobs.data.length === 0 ? <p className="field__hint">Not printed yet.</p> : <JobsTable jobs={jobs.data} onChange={() => void jobs.reload()} />}
    </>
  );
}

/** The session's QR download link, if one was given out. */
function SessionDelivery({ sessionId }: { sessionId: string }) {
  const d = useApi('delivery:session', { id: sessionId });
  const [show, setShow] = useState(false);
  if (!d.data) return null;
  const info = d.data;
  return (
    <>
      <h3 className="side-title">QR download</h3>
      <div className="row">
        <Badge tone={DELIVERY_STATUS[info.status].tone}>{DELIVERY_STATUS[info.status].text}</Badge>
        <span className="field__hint">until {formatManilaDateTime(info.expiresAt)}</span>
        {(info.status === 'uploaded' || info.status === 'waiting' || info.status === 'failed') && (
          <Button size="sm" variant="ghost" icon="qr" onClick={() => setShow(true)}>
            Show QR
          </Button>
        )}
      </div>
      {info.lastError && info.status !== 'uploaded' && <p className="field__hint">{info.lastError}</p>}
      {show && <QrModal d={info} onClose={() => setShow(false)} />}
    </>
  );
}

/** Paid with cash, GCash, other or the guest's SiquiCrafts credits, or not paid yet. Sent to SiquiCrafts Studio as a booth sale. */
function PaymentControl({ session: s, onChange }: { session: SessionDetail; onChange: (s: SessionDetail) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<PaymentMethod | 'none' | null>(null);
  const isCredits = s.paymentMethod === 'credits';
  const set = async (method: PaymentMethod | null) => {
    setBusy(method ?? 'none');
    try {
      onChange(await api('sessions:markPaid', { id: s.id, method }));
      toast(method ? `Marked paid (${PAYMENT_METHOD_LABEL[method]})` : 'Marked not paid');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {s.paidAt && s.paymentMethod ? (
          <Badge tone="palm">
            Paid · {PAYMENT_METHOD_LABEL[s.paymentMethod]} · {formatManilaDateTime(s.paidAt)}
          </Badge>
        ) : (
          <Badge tone="sunset">Not marked paid</Badge>
        )}
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {PAYMENT_METHODS.map((m) => (
          <Button key={m} size="sm" variant={s.paymentMethod === m ? 'primary' : undefined} disabled={isCredits} loading={busy === m} onClick={() => void set(m)}>
            {PAYMENT_METHOD_LABEL[m]}
          </Button>
        ))}
        {s.paidAt && (
          <Button size="sm" variant="ghost" loading={busy === 'none'} onClick={() => void set(null)}>
            {isCredits ? 'Give credits back' : 'Not paid'}
          </Button>
        )}
      </div>
      {!isCredits && <CreditsPay session={s} onChange={onChange} />}
      {isCredits && <span className="field__hint">Paid from the guest's SiquiCrafts credits. To change it, give the credits back first.</span>}
      <span className="field__hint">
        {s.saleSync === 'sent' ? 'Sent to SiquiCrafts Studio.' : 'Waiting to be sent to SiquiCrafts Studio (needs the booth connected to the cloud).'}
      </span>
    </div>
  );
}

/**
 * Pay with SiquiCrafts credits: from the account behind the guest's Session Pass, or by scanning the personal pay QR
 * the guest opens in the app (Profile > Pay at the booth). Staff confirm the amount with the guest first.
 */
function CreditsPay({ session: s, onChange }: { session: SessionDetail; onChange: (s: SessionDetail) => void }) {
  const toast = useToast();
  const [info, setInfo] = useState<CreditInfo | null>(null);
  const [payCode, setPayCode] = useState<string | undefined>(undefined);
  const [scanning, setScanning] = useState(false);
  const [checking, setChecking] = useState(false);
  const [paying, setPaying] = useState(false);
  const check = async (code?: string) => {
    setChecking(true);
    setPayCode(code);
    try {
      setInfo(await api('sessions:creditBalance', code ? { id: s.id, payCode: code } : { id: s.id }));
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setChecking(false);
    }
  };
  const pay = async () => {
    setPaying(true);
    try {
      onChange(await api('sessions:payWithCredits', payCode ? { id: s.id, payCode } : { id: s.id }));
      toast('Paid with credits');
      setInfo(null);
      setPayCode(undefined);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setPaying(false);
    }
  };
  const close = () => {
    setInfo(null);
    setPayCode(undefined);
  };
  const enough = info?.state === 'ok' && info.balance != null && info.price != null && info.price > 0 && info.balance >= info.price;
  if (scanning)
    return (
      <PayQrScan
        onCode={(c) => {
          setScanning(false);
          void check(c);
        }}
        onCancel={() => setScanning(false)}
      />
    );
  return (
    <div className="stack" style={{ gap: 6 }} data-testid="credits-pay">
      {!info ? (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <Button size="sm" loading={checking && !!payCode} onClick={() => setScanning(true)} data-testid="scan-pay-qr">
            Scan pay QR
          </Button>
          <span className="field__hint" data-testid="credits-hint">
            {s.hasPass
              ? 'The guest used a Session Pass: they can pay this session with credits in the SiquiCrafts app (My Session Passes > Pay with credits). It shows here as Paid · Credits by itself within a minute. If their pass was made without signing in, scan their pay QR instead.'
              : 'To pay with credits, the guest opens Profile > Pay at the booth in the SiquiCrafts app and you scan it.'}
          </span>
        </div>
      ) : info.state !== 'ok' ? (
        <div className="row" style={{ gap: 6, alignItems: 'center' }}>
          <span className="field__hint">{info.message}</span>
          <Button size="sm" variant="ghost" onClick={close}>
            Close
          </Button>
        </div>
      ) : (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <span>
            {info.name ? `${info.name} has ` : 'The guest has '}
            <b>{info.balance} credits</b>
            {info.price != null ? ` · this session is ${info.price}` : ''}
          </span>
          {enough ? (
            <Button size="sm" variant="primary" loading={paying} onClick={() => void pay()}>
              Pay {info.price} credits
            </Button>
          ) : (
            <span className="field__hint">{info.price ? 'Not enough credits for this session.' : 'This session has no price.'}</span>
          )}
          <Button size="sm" variant="ghost" onClick={close}>
            Close
          </Button>
        </div>
      )}
    </div>
  );
}

/** Reads the guest's pay QR with the booth camera, or takes the 8 letters typed. Nothing is saved. */
function PayQrScan({ onCode, onCancel }: { onCode: (code: string) => void; onCancel: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [camError, setCamError] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const done = useRef(false);
  const found = (text: string) => {
    const c = parsePayCode(text);
    if (!c) {
      setError('That is not a SiquiCrafts pay code.');
      return;
    }
    if (done.current) return;
    done.current = true;
    onCode(c);
  };
  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let alive = true;
    const canvas = document.createElement('canvas');
    void openCamera({ deviceId: '', width: 1280, height: 720 })
      .then((st) => {
        if (!alive) return stopStream(st);
        stream = st;
        const v = video.current;
        if (!v) return;
        v.srcObject = st;
        void v.play().catch(() => {});
        timer = setInterval(() => {
          if (done.current || !v.videoWidth) return;
          const k = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight));
          canvas.width = Math.round(v.videoWidth * k);
          canvas.height = Math.round(v.videoHeight * k);
          const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
          ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const qr = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
          if (qr?.data && parsePayCode(qr.data)) found(qr.data);
        }, 250);
      })
      .catch(() => setCamError(true));
    return () => {
      alive = false;
      if (timer) clearInterval(timer);
      stopStream(stream);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="stack" style={{ gap: 8, maxWidth: 420 }} data-testid="pay-qr-scan">
      <b>Scan the guest's pay QR</b>
      {camError ? (
        <span className="field__hint">The camera is not available here. Type the 8 letters under the guest's QR instead.</span>
      ) : (
        <video ref={video} muted playsInline style={{ width: '100%', borderRadius: 8, background: '#000', transform: 'scaleX(-1)' }} />
      )}
      <form
        className="row"
        style={{ gap: 6, alignItems: 'flex-end' }}
        onSubmit={(e) => {
          e.preventDefault();
          found(typed);
        }}
      >
        <TextField label="Or type the code" value={typed} maxLength={12} autoCapitalize="characters" onChange={(e) => setTyped(e.target.value)} />
        <Button size="sm" type="submit" variant="primary">
          Use code
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </form>
      {error && <span className="field__hint">{error}</span>}
    </div>
  );
}
