import { useRef, useState } from 'react';
import type { KioskConfig } from '@shared/schemas/booth';
import { parsePassInput, type KioskPass } from '@shared/schemas/customerApp';
import { GuestTop } from './GuestTop';
import { Icon } from '../design-system/Icon';
import { api, ApiError } from '../lib/api';
import { useQrScan } from './useQrScan';
import { OnScreenKeyboard } from './session/OnScreenKeyboard';

/**
 * Scans a Session Pass from the customer app: hold the phone's QR up to the camera, or type the 6-character code.
 * The booth asks the cloud for the design; nothing about the guest is stored in the QR.
 */
export function PassScan({
  config,
  onBack,
  onDesignHere,
  onPass,
  keepAlive
}: {
  config: KioskConfig;
  onBack: () => void;
  onDesignHere: () => void;
  onPass: (p: KioskPass) => void;
  keepAlive: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const [code, setCode] = useState('');
  const busyRef = useRef(false);

  const claim = async (text: string) => {
    const input = parsePassInput(text);
    if (!input) {
      setError('That QR code is not a SiquiCrafts Session Pass.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    keepAlive();
    try {
      onPass(await api('kiosk:claimPass', input));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. You can design here at the booth.');
      again();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const { failed: camError, again } = useQrScan(video, config.camera, true, (text) => {
    if (busyRef.current) again();
    else void claim(text);
  });

  return (
    <div className="ks passscan">
      <GuestTop title="Scan your Session Pass" onBack={onBack} />
      <div className="passscan__body">
        <div className="passscan__cam">
          {camError ? (
            <p className="ks__body">The camera is not available. Type your pass code instead.</p>
          ) : (
            <>
              <video ref={video} muted playsInline className="is-mirrored" aria-label="Camera" />
              <div className="passscan__frame" aria-hidden />
            </>
          )}
        </div>
        <div className="passscan__side">
          <h2 className="ks__h2">Designed yours already?</h2>
          <p className="ks__body">Show your QR code to the camera.</p>
          {busy && (
            <p className="passscan__status" role="status">
              <span className="kspinner kspinner--sm" /> Loading your design…
            </p>
          )}
          {error && (
            <p className="passscan__error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="kbtn kbtn--secondary" onClick={() => setTyping(true)} disabled={busy}>
            <Icon name="edit" size={28} /> Type my pass code
          </button>
          <button type="button" className="kbtn kbtn--primary" onClick={onDesignHere}>
            <Icon name="camera" size={28} /> Design here instead
          </button>
        </div>
      </div>
      {typing && (
        <OnScreenKeyboard
          label="Pass code (6 letters and numbers)"
          value={code}
          maxLength={6}
          onChange={(v) => setCode(v.toUpperCase())}
          onDone={() => {
            setTyping(false);
            if (code.length === 6) void claim(code);
          }}
        />
      )}
    </div>
  );
}
