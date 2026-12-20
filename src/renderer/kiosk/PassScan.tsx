import { useEffect, useRef, useState, type CSSProperties } from 'react';
import jsQR from 'jsqr';
import type { KioskConfig } from '@shared/schemas/booth';
import { parsePassInput, type KioskPass } from '@shared/schemas/customerApp';
import { Icon } from '../design-system/Icon';
import { api, ApiError } from '../lib/api';
import { openCamera, stopStream } from '../camera/camera';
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
  const [camError, setCamError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const [code, setCode] = useState('');
  const busyRef = useRef(false);
  const lastText = useRef('');
  const theme = { ['--k-primary' as string]: config.primaryColor, ['--k-accent' as string]: config.accentColor } as CSSProperties;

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
      lastText.current = '';
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let alive = true;
    const canvas = document.createElement('canvas');
    void openCamera(config.camera)
      .then((s) => {
        if (!alive) return stopStream(s);
        stream = s;
        const v = video.current;
        if (!v) return;
        v.srcObject = s;
        void v.play().catch(() => {});
        timer = setInterval(() => {
          if (busyRef.current || !v.videoWidth) return;
          const k = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight));
          canvas.width = Math.round(v.videoWidth * k);
          canvas.height = Math.round(v.videoHeight * k);
          const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
          ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const found = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
          if (found?.data && found.data !== lastText.current) {
            lastText.current = found.data;
            void claim(found.data);
          }
        }, 250);
      })
      .catch(() => setCamError(true));
    return () => {
      alive = false;
      if (timer) clearInterval(timer);
      stopStream(stream);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.camera]);

  return (
    <div className="ks passscan" style={theme}>
      <header className="ks__head">
        <button type="button" className="ks__back" onClick={onBack} aria-label="Back">
          <Icon name="back" size={34} />
        </button>
        <h1 className="ks__title">Scan your Session Pass</h1>
      </header>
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
          <p className="ks__body">Hold the QR code on your phone up to the camera.</p>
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
