import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { KioskDelivery } from '@shared/schemas/delivery';
import { MAX_QUANTITY, type GuestPrintState, type PrintPlan, type StartedSession } from '@shared/schemas/session';
import { formatPeso } from '@shared/util/money';
import { formatCalendarDate, manilaDate } from '@shared/util/time';
import { QrCode } from '../../components/QrCode';
import { Icon } from '../../design-system/Icon';
import { Logo } from '../../design-system/Logo';
import { api } from '../../lib/api';
import { IslandScene } from '../IslandScene';
import { isStrip } from './choices';

/** "Happy with it?": the whole print, how many come out, and the price. Nothing is printed before this screen. */
export function CheckScreen({
  session,
  previewUrl,
  quantity,
  onQuantity,
  onBack,
  onConfirm
}: {
  session: StartedSession;
  previewUrl: string;
  quantity: number;
  onQuantity: (n: number) => void;
  onBack: () => void;
  onConfirm: () => void;
}) {
  const [plan, setPlan] = useState<PrintPlan | null>(null);
  useEffect(() => {
    let on = true;
    void api('kiosk:printPlan', { sessionId: session.sessionId })
      .then((p) => on && setPlan(p))
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [session]);
  const l = session.template.layout;
  const strip = isStrip(l);
  const product = session.product;
  const total = (plan?.copies ?? product?.copies ?? 1) * quantity;
  const twoUp = strip && plan?.perSheet === 2;
  const unit = `${strip ? 'strip' : 'print'}${total === 1 ? '' : 's'}`;
  return (
    <div className="ks ks--split">
      <div className="check__sheet">
        <div className="check__paper" style={{ ['--r' as string]: ((twoUp ? 2 : 1) * l.widthPx) / l.heightPx } as CSSProperties}>
          <img src={previewUrl} alt="Your print" draggable={false} />
          {twoUp && <img src={previewUrl} alt="" draggable={false} />}
        </div>
      </div>
      <div className="check__side">
        <h1 className="ks__title">Happy with it?</h1>
        <p className="ks__body">
          {twoUp ? 'One sheet makes two matching strips. We cut along the dotted line.' : 'This is your full print.'}
          {!product && total > 1 && ` You get ${total} ${unit}.`}
        </p>
        {product && (
          <>
            <div className="stepper" role="group" aria-label="How many">
              <button type="button" className="ks__back" aria-label="Fewer" disabled={quantity <= 1} onClick={() => onQuantity(quantity - 1)}>
                <span aria-hidden>−</span>
              </button>
              <strong aria-live="polite">
                {total} {unit}
              </strong>
              <button type="button" className="ks__back" aria-label="More" disabled={quantity >= MAX_QUANTITY} onClick={() => onQuantity(quantity + 1)}>
                <Icon name="plus" size={30} />
              </button>
            </div>
            <p className="check__price">
              {formatPeso(product.priceCentavos * quantity)}
              <span>Please pay our staff.</span>
            </p>
          </>
        )}
        <div className="check__actions">
          <button type="button" className="kbtn kbtn--secondary" onClick={onBack}>
            <Icon name="back" size={30} /> Change it
          </button>
          <button type="button" className="kbtn kbtn--hot" onClick={onConfirm}>
            <Icon name={session.autoPrint ? 'printer' : 'check'} size={30} /> {session.autoPrint ? 'Print' : 'Finish'}
          </button>
        </div>
      </div>
    </div>
  );
}

const PRINT_TEXT: Record<GuestPrintState, string> = {
  none: 'Your photos are saved on this booth. Please see our staff for your printed copy.',
  waiting: 'Your print is next in line.',
  sending: 'Sending your print to the printer…',
  sent: 'Your print is with the printer. Please wait there, and see our staff if it does not come out.',
  failed: 'The printer needs our staff. Your photos are safe, and we will print them for you.'
};

/** The last screen. It says where the print really is, from the booth's print queue. */
export function DoneScreen({
  sessionId,
  shortCode,
  previewUrl,
  printing,
  delivery,
  clip,
  name,
  event,
  seconds,
  onExit
}: {
  sessionId: string;
  shortCode: string;
  previewUrl: string;
  printing: boolean;
  delivery: KioskDelivery | null;
  clip: boolean;
  name: string;
  event: boolean;
  seconds: number;
  onExit: () => void;
}) {
  const [state, setState] = useState<GuestPrintState>(printing ? 'waiting' : 'none');
  const [left, setLeft] = useState(seconds);
  const exit = useRef(onExit);
  exit.current = onExit;
  // A touch gives the guest the full time again, for example to scan the code.
  const end = useRef(Date.now() + seconds * 1000);
  useEffect(() => {
    const more = () => {
      end.current = Date.now() + seconds * 1000;
    };
    window.addEventListener('pointerdown', more);
    const t = setInterval(() => {
      const s = Math.ceil((end.current - Date.now()) / 1000);
      setLeft(Math.max(0, s));
      if (s <= 0) {
        clearInterval(t);
        exit.current();
      }
    }, 250);
    return () => {
      window.removeEventListener('pointerdown', more);
      clearInterval(t);
    };
  }, [seconds]);
  useEffect(() => {
    if (!printing) return;
    let on = true;
    const ask = () =>
      void api('kiosk:printState', { sessionId })
        .then((r) => on && setState(r.state))
        .catch(() => {});
    ask();
    const t = setInterval(ask, 1500);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [printing, sessionId]);
  return (
    <div className="ks ks--done">
      <IslandScene decor={!event} />
      <Logo size={210} className="done__logo" />
      {/* A decoration, not printer progress: the words beside it say where the print really is. */}
      <div className={`done__out ${state === 'failed' ? 'is-still' : ''}`}>
        <img className="done__img" src={previewUrl} alt="Your print" draggable={false} />
      </div>
      <div className="done__text">
        <h1 className="ks__title">
          {event ? 'Thank you' : 'Salamat'}
          {name && `, ${name}`}!
        </h1>
        <p className="done__status" role="status" data-print-state={state}>
          {(state === 'waiting' || state === 'sending') && <span className="kspinner kspinner--sm" />}
          {PRINT_TEXT[state]}
        </p>
        <div className="done__row">
          {delivery && (
            <div className="done__qr">
              <QrCode value={delivery.url} size="9.5em" label="QR code to download your photo" />
              <div>
                <strong>{clip ? 'Scan for your photo and moving clip' : 'Scan for your photo'}</strong>
                <span>Not there yet? Open the same link again in a few minutes.</span>
                <span>Works until {formatCalendarDate(manilaDate(delivery.expiresAt))}</span>
              </div>
            </div>
          )}
          <div className="done__code">
            <span>Your session code</span>
            <strong>{shortCode}</strong>
          </div>
        </div>
        <button type="button" className="kbtn kbtn--secondary" onClick={onExit}>
          <Icon name="check" size={30} /> Finish <span className="done__left" aria-hidden>({left})</span>
        </button>
      </div>
    </div>
  );
}
