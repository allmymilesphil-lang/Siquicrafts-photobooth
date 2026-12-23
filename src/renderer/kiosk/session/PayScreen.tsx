import { useEffect, useRef, useState } from 'react';
import type { KioskConfig } from '@shared/schemas/booth';
import { parsePayCode } from '@shared/schemas/customerApp';
import { MAX_QUANTITY, type PrintPlan, type StartedSession } from '@shared/schemas/session';
import { formatPeso } from '@shared/util/money';
import { Icon } from '../../design-system/Icon';
import { api, ApiError } from '../../lib/api';
import { GuestTop } from '../GuestTop';
import { PinPad } from '../PinPad';
import { useQrScan } from '../useQrScan';
import { isStrip } from './choices';
import { OnScreenKeyboard } from './OnScreenKeyboard';
import { Stepper } from './Stepper';

/** The guest pays before the camera opens: the pay QR from the SiquiCrafts app, or cash or GCash to staff (booth PIN). */
export function PayScreen({
  config,
  session,
  onPaid,
  onBack,
  keepAlive
}: {
  config: KioskConfig;
  session: StartedSession;
  onPaid: (quantity: number) => void;
  onBack: () => void;
  keepAlive: () => void;
}) {
  const product = session.product!;
  const { sessionId } = session;
  const [quantity, setQuantity] = useState(1);
  const [plan, setPlan] = useState<PrintPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [staff, setStaff] = useState(false);
  const [method, setMethod] = useState<'cash' | 'gcash'>('cash');
  const [typing, setTyping] = useState(false);
  const [code, setCode] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const paying = useRef(false);
  const credits = config.creditsEnabled;

  useEffect(() => {
    let on = true;
    void api('kiosk:printPlan', { sessionId })
      .then((p) => on && setPlan(p))
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [sessionId]);

  const pay = async (text: string) => {
    // One payment at a time, and none while staff are taking the money.
    if (paying.current || staff) return scan.again();
    keepAlive();
    if (!parsePayCode(text)) return setError('That is not a pay QR.');
    paying.current = true;
    setBusy(true);
    setError(null);
    try {
      await api('kiosk:payCredits', { sessionId, quantity, payCode: text });
      onPaid(quantity);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Please pay our staff.');
      setBusy(false);
      paying.current = false;
      // Not straight away: the guest needs a moment to read why, and the code is still in front of the camera.
      setTimeout(() => scan.again(), 6000);
    }
  };
  const scan = useQrScan(video, config.camera, credits, (t) => void pay(t));

  const total = (plan?.copies ?? product.copies) * quantity;
  const unit = `${isStrip(session.template.layout) ? 'strip' : 'print'}${total === 1 ? '' : 's'}`;
  return (
    <div className={`ks pay ${credits ? '' : 'pay--staff'}`}>
      <GuestTop title="Pay first" onBack={onBack} />
      <div className="passscan__body">
        {credits && (
          <div className="passscan__cam">
            {scan.failed ? (
              <p className="ks__body">The camera is not available.</p>
            ) : (
              <>
                <video ref={video} muted playsInline className="is-mirrored" aria-label="Camera" />
                <div className="passscan__frame" aria-hidden />
              </>
            )}
            <p className="pay__hint">Pay with credits: show your pay QR</p>
          </div>
        )}
        <div className="passscan__side">
          <Stepper label={`${total} ${unit}`} value={quantity} max={MAX_QUANTITY} disabled={busy} onChange={(n) => (setQuantity(n), keepAlive())} />
          <p className="check__price">{formatPeso(product.priceCentavos * quantity)}</p>
          {busy && (
            <p className="passscan__status" role="status">
              <span className="kspinner kspinner--sm" /> Paying…
            </p>
          )}
          {error && (
            <p className="passscan__error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="kbtn kbtn--hot" disabled={busy} onClick={() => setStaff(true)}>
            <Icon name="lock" size={28} /> Pay our staff
          </button>
          {credits && (
            <button type="button" className="kbtn kbtn--secondary" disabled={busy} onClick={() => setTyping(true)}>
              <Icon name="edit" size={28} /> Type my pay code
            </button>
          )}
        </div>
      </div>
      {typing && (
        <OnScreenKeyboard
          label="Pay code (8 letters and numbers)"
          value={code}
          maxLength={8}
          onChange={(v) => setCode(v.toUpperCase())}
          onDone={() => {
            setTyping(false);
            if (code) void pay(code);
          }}
        />
      )}
      {staff && (
        <PinPad
          title={`Staff: ${formatPeso(product.priceCentavos * quantity)} received`}
          action="Paid, open the camera"
          onClose={() => setStaff(false)}
          check={async (pin) => {
            const { ok } = await api('kiosk:payStaff', { sessionId, quantity, method, pin });
            if (ok) onPaid(quantity);
            return ok;
          }}
        >
          <div className="gtabs" role="group" aria-label="Paid with">
            {(['cash', 'gcash'] as const).map((m) => (
              <button key={m} type="button" aria-pressed={method === m} onClick={() => setMethod(m)}>
                {m === 'cash' ? 'Cash' : 'GCash'}
              </button>
            ))}
          </div>
        </PinPad>
      )}
    </div>
  );
}
